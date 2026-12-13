import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

export type WorktreeInfo = { repoRoot: string; path: string; branch: string };
export type DiffLine = { type: "ctx" | "add" | "del"; oldLine?: number; newLine?: number; text: string };
export type DiffHunk = { header: string; lines: DiffLine[] };
export type DiffFile = { path: string; oldPath?: string; status: "M" | "A" | "D" | "R" | "?"; add: number; del: number; binary?: boolean; hunks: DiffHunk[] };
export type DiffResult = { branch: string; base: string; ahead: number; scope: "uncommitted" | "branch"; files: DiffFile[]; add: number; del: number; truncated: boolean };

const GIT_ENV = () => ({ ...process.env, GIT_OPTIONAL_LOCKS: "0" });

function gitSync(args: string[], cwd: string) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: GIT_ENV() });
  return { ok: r.exitCode === 0, code: r.exitCode, out: r.stdout.toString("utf8"), err: r.stderr.toString("utf8").trim() };
}

async function gitAsync(args: string[], cwd: string, timeout = 8000) {
  try {
    const p = Bun.spawn(["git", ...args], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout, env: GIT_ENV() });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    return { ok: code === 0, code, out, err: err.trim() };
  } catch (e: any) { return { ok: false, code: -1, out: "", err: String(e?.message || e) }; }
}

export function validBranch(name: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,119}$/.test(name) && !name.includes("..") && !name.includes("//") && !name.endsWith("/") && !name.endsWith(".") && !name.endsWith(".lock");
}

// Creates a sibling git worktree off HEAD (or checks out an existing branch), symlinking gitignored node_modules so
// `bun test` / builds work immediately without duplicating dependencies or dirtying git status.
export function createWorktree(baseDir: string, branchInput?: string): WorktreeInfo | string {
  const top = gitSync(["-C", baseDir, "rev-parse", "--show-toplevel"], baseDir);
  if (!top.ok) return `not a git repository: ${baseDir}`;
  const repoRoot = top.out.trim();
  const auto = !branchInput || branchInput === "auto" || branchInput === "true";
  const branch = auto ? `overlook/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}` : branchInput.trim();
  if (!validBranch(branch)) return `invalid branch name: ${branch}`;

  const slug = branch.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "wt";
  const parent = dirname(repoRoot), prefix = `${basename(repoRoot)}-wt-${slug}`;
  let wtPath = resolve(parent, prefix);
  for (let i = 0; existsSync(wtPath) && i < 20; i++) wtPath = resolve(parent, `${prefix}-${Math.random().toString(36).slice(2, 6)}`);
  if (existsSync(wtPath)) return `could not pick a free worktree folder beside ${repoRoot}`;

  const exists = gitSync(["-C", repoRoot, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`], repoRoot).ok;
  const add = exists
    ? gitSync(["-C", repoRoot, "worktree", "add", wtPath, branch], repoRoot)
    : gitSync(["-C", repoRoot, "worktree", "add", wtPath, "-b", branch, "HEAD"], repoRoot);
  if (!add.ok) return add.err || `git worktree add failed for ${branch}`;

  // Symlink gitignored node_modules from the main checkout so deps work right away without showing up in git status.
  const srcNm = join(repoRoot, "node_modules"), dstNm = join(wtPath, "node_modules");
  if (existsSync(srcNm) && !existsSync(dstNm) && gitSync(["-C", repoRoot, "check-ignore", "-q", "node_modules"], repoRoot).ok) {
    try {
      symlinkSync(srcNm, dstNm);
      // `.gitignore` usually writes `node_modules/` (trailing slash), which matches dirs but not symlinks: add
      // `/node_modules` to local `.git/info/exclude` if needed so the symlink never shows up in `git status` or `git add .`.
      if (!gitSync(["-C", wtPath, "check-ignore", "-q", "node_modules"], wtPath).ok) {
        const ex = gitSync(["-C", wtPath, "rev-parse", "--git-path", "info/exclude"], wtPath);
        if (ex.ok) {
          const exPath = resolve(wtPath, ex.out.trim());
          mkdirSync(dirname(exPath), { recursive: true });
          const cur = existsSync(exPath) ? readFileSync(exPath, "utf8") : "";
          if (!cur.split("\n").includes("/node_modules")) writeFileSync(exPath, `${cur}${cur && !cur.endsWith("\n") ? "\n" : ""}/node_modules\n`);
        }
      }
    } catch {}
  }
  return { repoRoot, path: wtPath, branch };
}

// Removes an Overlook-owned worktree only when it has no uncommitted edits (committed work stays on its branch in git).
export function removeWorktree(info: WorktreeInfo, force = false): { removed: boolean; dirty?: boolean; note: string } {
  if (!existsSync(info.path)) {
    gitSync(["-C", info.repoRoot, "worktree", "prune"], info.repoRoot);
    return { removed: true, note: "worktree already gone" };
  }
  const st = gitSync(["-C", info.path, "status", "--porcelain"], info.path);
  if (!force && (!st.ok || st.out.trim().length > 0)) {
    return { removed: false, dirty: true, note: `worktree kept at ${info.path} (uncommitted changes)` };
  }
  // Drop our node_modules symlink first so `git worktree remove` succeeds without --force and never touches the source dir.
  const dstNm = join(info.path, "node_modules"), srcNm = join(info.repoRoot, "node_modules");
  try { if (lstatSync(dstNm).isSymbolicLink() && resolve(dirname(dstNm), readlinkSync(dstNm)) === resolve(srcNm)) unlinkSync(dstNm); } catch {}

  const args = ["-C", info.repoRoot, "worktree", "remove", ...(force ? ["--force"] : []), info.path];
  const rm = gitSync(args, info.repoRoot);
  if (!rm.ok) return { removed: false, note: rm.err || `could not remove worktree ${info.path}` };
  return { removed: true, note: `removed worktree ${info.path} (branch ${info.branch} kept)` };
}

// Persists which panes own an Overlook-created worktree across restarts (cache/worktrees.json).
export function worktreeStore(cacheDir: string) {
  const file = join(cacheDir, "worktrees.json");
  let map: Record<string, WorktreeInfo> = {};
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    if (raw && typeof raw === "object") map = raw;
  } catch {}
  const save = () => {
    try {
      mkdirSync(cacheDir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(map, null, 2));
      renameSync(tmp, file);
    } catch {}
  };
  return {
    get: (id: string) => map[id],
    set: (id: string, info: WorktreeInfo) => { map[id] = info; save(); },
    del: (id: string) => { const old = map[id]; if (!old) return undefined; delete map[id]; save(); return old; },
    all: () => ({ ...map }),
  };
}

// Parses unified diff output into structured files/hunks/lines with old/new line numbers for the in-canvas review card.
export function parseUnifiedDiff(raw: string, maxBytes = 256_000): { files: DiffFile[]; truncated: boolean } {
  const truncated = raw.length > maxBytes;
  const text = truncated ? raw.slice(0, maxBytes) : raw;
  const files: DiffFile[] = [];
  let cur: DiffFile | null = null, hunk: DiffHunk | null = null, oldLn = 0, newLn = 0;

  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const m = line.match(/^diff --git a\/(.+) b\/(.+)$/);
      cur = { path: m?.[2] ?? line.slice(11), status: "M", add: 0, del: 0, hunks: [] };
      hunk = null;
      files.push(cur);
      continue;
    }
    if (!cur) continue;
    if (line.startsWith("new file mode ")) { cur.status = "A"; continue; }
    if (line.startsWith("deleted file mode ")) { cur.status = "D"; continue; }
    if (line.startsWith("rename from ")) { cur.oldPath = line.slice(12); cur.status = "R"; continue; }
    if (line.startsWith("rename to ")) { cur.path = line.slice(10); continue; }
    if (line.startsWith("Binary files ") || line === "GIT binary patch") { cur.binary = true; continue; }
    if (line.startsWith("--- ") || line.startsWith("+++ ") || line.startsWith("index ") || line.startsWith("old mode ") || line.startsWith("new mode ") || line.startsWith("similarity index ")) continue;
    const hm = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (hm) {
      oldLn = Number(hm[1]); newLn = Number(hm[2]);
      hunk = { header: line, lines: [] };
      cur.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (line.startsWith("+")) { cur.add++; hunk.lines.push({ type: "add", newLine: newLn++, text: line.slice(1) }); }
    else if (line.startsWith("-")) { cur.del++; hunk.lines.push({ type: "del", oldLine: oldLn++, text: line.slice(1) }); }
    else if (line.startsWith(" ")) { hunk.lines.push({ type: "ctx", oldLine: oldLn++, newLine: newLn++, text: line.slice(1) }); }
    else if (line.startsWith("\\ No newline")) { hunk.lines.push({ type: "ctx", text: line }); }
  }
  return { files, truncated };
}

async function detectBase(dir: string, branch: string): Promise<{ base: string; mergeBase: string; ahead: number }> {
  for (const cand of ["origin/main", "main", "origin/master", "master"]) {
    if (cand === branch) continue;
    const ref = await gitAsync(["-C", dir, "rev-parse", "--verify", "--quiet", cand], dir, 3000);
    if (!ref.ok) continue;
    const mb = await gitAsync(["-C", dir, "merge-base", cand, "HEAD"], dir, 3000);
    if (!mb.ok) continue;
    const mergeBase = mb.out.trim();
    const cnt = await gitAsync(["-C", dir, "rev-list", "--count", `${mergeBase}..HEAD`], dir, 3000);
    return { base: cand, mergeBase, ahead: Number(cnt.out.trim()) || 0 };
  }
  return { base: "", mergeBase: "", ahead: 0 };
}

// Builds a structured diff for a terminal's folder: either uncommitted edits (HEAD + untracked files) or branch commits
// vs its base branch (main/master).
export async function gitDiff(dir: string, scope: "uncommitted" | "branch" = "uncommitted"): Promise<DiffResult | null> {
  const br = await gitAsync(["-C", dir, "rev-parse", "--abbrev-ref", "HEAD"], dir, 4000);
  if (!br.ok) return null;
  const branch = br.out.trim();
  const { base, mergeBase, ahead } = await detectBase(dir, branch);
  let files: DiffFile[] = [], truncated = false;

  if (scope === "branch") {
    if (mergeBase && ahead > 0) {
      const d = await gitAsync(["-C", dir, "diff", "--unified=3", "--no-color", `${mergeBase}...HEAD`], dir, 8000);
      if (d.ok) ({ files, truncated } = parseUnifiedDiff(d.out));
    }
  } else {
    const hasHead = (await gitAsync(["-C", dir, "rev-parse", "--verify", "--quiet", "HEAD"], dir, 3000)).ok;
    const d = hasHead
      ? await gitAsync(["-C", dir, "diff", "HEAD", "--unified=3", "--no-color"], dir, 8000)
      : await gitAsync(["-C", dir, "diff", "--unified=3", "--no-color"], dir, 8000);
    if (d.ok) ({ files, truncated } = parseUnifiedDiff(d.out));

    // Include untracked files (capped to text files <= 16 KB, max 20 files) so new files show up for review too.
    const st = await gitAsync(["-C", dir, "-c", "core.quotepath=false", "status", "--porcelain=v1", "-uall"], dir, 4000);
    if (st.ok) {
      const seen = new Set(files.map((f) => f.path));
      let extra = 0;
      for (const line of st.out.split("\n")) {
        if (!line.startsWith("?? ") || extra >= 20) continue;
        const rel = line.slice(3).replace(/^"|"$/g, "");
        if (!rel || seen.has(rel)) continue;
        const full = resolve(dir, rel);
        if (!full.startsWith(resolve(dir) + "/")) continue;
        try {
          const stat = statSync(full);
          if (!stat.isFile()) continue;
          extra++;
          if (stat.size > 16_384) {
            files.push({ path: rel, status: "?", add: 0, del: 0, binary: true, hunks: [] });
            continue;
          }
          const buf = readFileSync(full);
          if (buf.includes(0)) {
            files.push({ path: rel, status: "?", add: 0, del: 0, binary: true, hunks: [] });
            continue;
          }
          const lines = buf.toString("utf8").replace(/\r\n/g, "\n").split("\n");
          if (lines.length && lines.at(-1) === "") lines.pop();
          files.push({
            path: rel, status: "?", add: lines.length, del: 0,
            hunks: [{ header: `@@ -0,0 +1,${lines.length} @@ (new file)`, lines: lines.map((text, i) => ({ type: "add", newLine: i + 1, text })) }],
          });
        } catch {}
      }
    }
  }

  const add = files.reduce((s, f) => s + f.add, 0);
  const del = files.reduce((s, f) => s + f.del, 0);
  return { branch, base, ahead, scope, files, add, del, truncated };
}

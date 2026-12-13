import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorktree, gitDiff, parseUnifiedDiff, removeWorktree, validBranch, worktreeStore } from "../worktree";

const temps: string[] = [];
const mkTmp = () => { const d = mkdtempSync(join(tmpdir(), "overlook-wt-")); temps.push(d); return d; };
const git = (dir: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString("utf8").trim();
};

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe("worktree & diff", () => {
  test("validBranch rejects unsafe git ref patterns", () => {
    expect(validBranch("feat/login-1")).toBe(true);
    expect(validBranch("overlook/abc123")).toBe(true);
    expect(validBranch("../evil")).toBe(false);
    expect(validBranch("feat//double")).toBe(false);
    expect(validBranch("feat/lock.lock")).toBe(false);
    expect(validBranch("-flag")).toBe(false);
    expect(validBranch("has space")).toBe(false);
  });

  test("createWorktree symlinks gitignored node_modules and removeWorktree keeps dirty worktrees safe", () => {
    const base = mkTmp(), repo = join(base, "app");
    mkdirSync(join(repo, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(repo, ".gitignore"), "node_modules/\n");
    writeFileSync(join(repo, "node_modules", "pkg", "index.js"), "export default 1;\n");
    writeFileSync(join(repo, "a.txt"), "hello\n");
    git(repo, "init", "-q", "-b", "main");
    git(repo, "add", "."); git(repo, "commit", "-qm", "init");

    const wt = createWorktree(repo, "feat/clean");
    expect(typeof wt).toBe("object");
    if (typeof wt === "string") throw new Error(wt);
    expect(wt.branch).toBe("feat/clean");
    expect(existsSync(wt.path)).toBe(true);
    expect(lstatSync(join(wt.path, "node_modules")).isSymbolicLink()).toBe(true);
    expect(git(wt.path, "status", "--porcelain")).toBe("");

    // Commit on the worktree branch: removing clean worktree removes folder, preserves branch & source node_modules.
    writeFileSync(join(wt.path, "a.txt"), "hello world\n");
    git(wt.path, "add", "a.txt"); git(wt.path, "commit", "-qm", "update a");
    const rmClean = removeWorktree(wt);
    expect(rmClean.removed).toBe(true);
    expect(existsSync(wt.path)).toBe(false);
    expect(existsSync(join(repo, "node_modules", "pkg", "index.js"))).toBe(true);
    expect(git(repo, "show", "feat/clean:a.txt")).toBe("hello world");

    // Dirty worktree is never deleted without force.
    const dirty = createWorktree(repo, "feat/dirty");
    if (typeof dirty === "string") throw new Error(dirty);
    writeFileSync(join(dirty.path, "uncommitted.txt"), "precious\n");
    const rmDirty = removeWorktree(dirty);
    expect(rmDirty.removed).toBe(false);
    expect(rmDirty.dirty).toBe(true);
    expect(existsSync(join(dirty.path, "uncommitted.txt"))).toBe(true);
    expect(readFileSync(join(dirty.path, "uncommitted.txt"), "utf8")).toBe("precious\n");
  });

  test("worktreeStore persists entries atomically across instances", () => {
    const cache = mkTmp();
    const s1 = worktreeStore(cache);
    s1.set("term_1", { repoRoot: "/r", path: "/r-wt-a", branch: "feat/a" });
    const s2 = worktreeStore(cache);
    expect(s2.get("term_1")).toEqual({ repoRoot: "/r", path: "/r-wt-a", branch: "feat/a" });
    s2.del("term_1");
    expect(worktreeStore(cache).get("term_1")).toBeUndefined();
  });

  test("gitDiff returns uncommitted tracked + untracked changes and branch commits ahead of main", async () => {
    const base = mkTmp(), repo = join(base, "repo");
    mkdirSync(repo, { recursive: true });
    writeFileSync(join(repo, "file.ts"), "const a = 1;\nconst b = 2;\n");
    git(repo, "init", "-q", "-b", "main");
    git(repo, "add", "."); git(repo, "commit", "-qm", "init");

    git(repo, "checkout", "-q", "-b", "feat/diff");
    writeFileSync(join(repo, "file.ts"), "const a = 1;\nconst b = 20;\nconst c = 30;\n");
    git(repo, "add", "file.ts"); git(repo, "commit", "-qm", "branch commit");

    // Branch diff shows the committed change against main.
    const brDiff = await gitDiff(repo, "branch");
    expect(brDiff).not.toBeNull();
    expect(brDiff!.branch).toBe("feat/diff");
    expect(brDiff!.base).toBe("main");
    expect(brDiff!.ahead).toBe(1);
    expect(brDiff!.files.length).toBe(1);
    expect(brDiff!.files[0]).toMatchObject({ path: "file.ts", status: "M", add: 2, del: 1 });

    // Uncommitted diff shows both modified tracked file and newly added untracked file.
    writeFileSync(join(repo, "file.ts"), "const a = 1;\nconst b = 20;\nconst c = 30;\nconst d = 40;\n");
    writeFileSync(join(repo, "new.ts"), "export const x = 1;\n");
    const unc = await gitDiff(repo, "uncommitted");
    expect(unc).not.toBeNull();
    expect(unc!.files.map((f) => f.path).sort()).toEqual(["file.ts", "new.ts"]);
    expect(unc!.files.find((f) => f.path === "new.ts")?.status).toBe("?");
    expect(unc!.add).toBe(2);
    expect(unc!.del).toBe(0);
  });

  test("parseUnifiedDiff truncates cleanly past maxBytes", () => {
    const big = `diff --git a/x.txt b/x.txt\n@@ -1,1 +1,100 @@\n${"+line\n".repeat(100)}`;
    const r = parseUnifiedDiff(big, 120);
    expect(r.truncated).toBe(true);
    expect(r.files.length).toBe(1);
  });
});

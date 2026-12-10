// Portable OS and process helpers (Linux + macOS): binary discovery under minimal service PATHs (systemd/launchd),
// process table inspection (portable BSD/GNU ps + lsof on macOS instead of /proc), and macOS .app bundle lookup.
import { existsSync, readFileSync, readlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

export const IS_MAC = process.platform === "darwin";

const MAC_APP_BINS: Record<string, string[]> = {
  ghostty: ["Ghostty.app/Contents/MacOS/ghostty"],
  kitty: ["kitty.app/Contents/MacOS/kitty"],
  wezterm: ["WezTerm.app/Contents/MacOS/wezterm"],
  alacritty: ["Alacritty.app/Contents/MacOS/alacritty"],
  tailscale: ["Tailscale.app/Contents/MacOS/Tailscale"],
  antigravity: ["Antigravity.app/Contents/Resources/app/bin/antigravity"],
};

// Locate a macOS .app bundle in /Applications, ~/Applications, or /System/Applications(/Utilities).
export function findAppBundle(appName: string, exists: (p: string) => boolean = existsSync): string | null {
  const h = homedir();
  const candidates = [
    join("/Applications", appName),
    join(h, "Applications", appName),
    join("/System/Applications", appName),
    join("/System/Applications/Utilities", appName),
  ];
  return candidates.find(exists) ?? null;
}

// A service manager's PATH (systemd, launchd) often lacks Homebrew, ~/.local/bin, ~/.bun/bin, and macOS .app CLIs.
export function findBin(
  cmd: string,
  platform: NodeJS.Platform = process.platform,
  exists: (p: string) => boolean = existsSync,
  which: (c: string) => string | null = (c) => Bun.which(c),
): string | null {
  const onPath = which(cmd);
  if (onPath) return onPath;
  const h = homedir();
  const dirs = [
    join(h, ".local/bin"),
    join(h, ".bun/bin"),
    ...(platform === "darwin" ? ["/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin"] : []),
  ];
  for (const d of dirs) {
    const p = join(d, cmd);
    if (exists(p)) return p;
  }
  if (platform === "darwin" && MAC_APP_BINS[cmd]) {
    for (const rel of MAC_APP_BINS[cmd]) {
      for (const root of ["/Applications", join(h, "Applications")]) {
        const p = join(root, rel);
        if (exists(p)) return p;
      }
    }
  }
  return null;
}

// Parse POSIX/BSD/GNU ps `etime` ("[[dd-]hh:]mm:ss") into elapsed seconds.
export function parseEtime(raw: string): number {
  const m = raw.trim().match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/);
  if (!m) return 0;
  return Number(m[1] || 0) * 86400 + Number(m[2] || 0) * 3600 + Number(m[3]) * 60 + Number(m[4]);
}

export type ProcRow = { pid: number; ppid: number; pgid: number; tpgid: number; seconds: number; name: string };

// Parse `ps -eo pid=,ppid=,pgid=,tpgid=,etime=,comm=`, which works identically on Linux (procps) and macOS (BSD ps).
// On macOS `comm=` prints the full executable path and login shells start with "-"; normalize to the bare binary name.
export function parsePsTable(out: string): ProcRow[] {
  const rows: ProcRow[] = [];
  for (const line of out.split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(\S+)\s+(.+)$/);
    if (!m) continue;
    const raw = m[6].trim();
    const name = basename(raw).replace(/^-/, "");
    rows.push({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), tpgid: Number(m[4]), seconds: parseEtime(m[5]), name });
  }
  return rows;
}

let psCache: { at: number; rows: ProcRow[] } = { at: 0, rows: [] };
export function psTable(ttlMs = 0): ProcRow[] {
  const now = Date.now();
  if (ttlMs > 0 && now - psCache.at < ttlMs) return psCache.rows;
  try {
    const out = Bun.spawnSync(["ps", "-eo", "pid=,ppid=,pgid=,tpgid=,etime=,comm="]).stdout.toString();
    const rows = parsePsTable(out);
    psCache = { at: now, rows };
    return rows;
  } catch {
    return [];
  }
}

// Parse `lsof -a -p <pids> -d cwd -Fn` field output into a pid -> cwd map.
export function parseLsofCwds(out: string): Map<number, string> {
  const map = new Map<number, string>();
  let pid = 0, isCwd = false;
  for (const line of out.split("\n")) {
    if (line.startsWith("p")) { pid = Number(line.slice(1)); isCwd = false; }
    else if (line === "fcwd") { isCwd = true; }
    else if (line.startsWith("f")) { isCwd = false; }
    else if (isCwd && pid && line.startsWith("n")) { map.set(pid, line.slice(1)); isCwd = false; }
  }
  return map;
}

// Batch-read working directories for one or more PIDs: /proc on Linux, one lsof call on macOS.
export function procCwds(pids: number[], platform: NodeJS.Platform = process.platform): Map<number, string> {
  const uniq = [...new Set(pids.filter((p) => Number.isInteger(p) && p > 0))];
  const map = new Map<number, string>();
  if (!uniq.length) return map;
  if (platform === "linux") {
    for (const pid of uniq) {
      try { map.set(pid, readlinkSync(`/proc/${pid}/cwd`)); } catch {}
    }
    return map;
  }
  if (platform === "darwin") {
    try {
      const out = Bun.spawnSync(["lsof", "-a", "-p", uniq.join(","), "-d", "cwd", "-Fn"]).stdout.toString();
      return parseLsofCwds(out);
    } catch {
      return map;
    }
  }
  return map;
}

export const procCwd = (pid: number, platform: NodeJS.Platform = process.platform): string => procCwds([pid], platform).get(pid) ?? "";

// Map a process to the canvas PTY pane it runs inside by walking its parent chain up to a known PTY shell PID.
// Works identically on Linux and macOS (no /proc/<pid>/environ or SIP restrictions).
export function findAncestorPane(pid: number, ppidByPid: Map<number, number>, ptyByPid: Map<number, string>): string {
  let cur = pid;
  for (let depth = 0; depth < 32 && cur > 1; depth++) {
    const pane = ptyByPid.get(cur);
    if (pane) return pane;
    const next = ppidByPid.get(cur);
    if (!next || next === cur) break;
    cur = next;
  }
  return "";
}

// Foreground process info for a PTY shell from a parsed `ps` table (used on macOS; pure for unit testing).
export function fgFromPs(pid: number, rows: ProcRow[]): { atPrompt: boolean; name: string } {
  const self = rows.find((r) => r.pid === pid);
  if (!self || self.tpgid <= 0) return { atPrompt: false, name: "" };
  const leader = rows.find((r) => r.pid === self.tpgid) ?? rows.find((r) => r.pgid === self.tpgid);
  return { atPrompt: self.tpgid === pid, name: leader?.name ?? "" };
}

// Foreground process info for a PTY shell: /proc on Linux (fast, zero forks), cached `ps` on macOS.
export function fgProcess(pid: number, platform: NodeJS.Platform = process.platform): { atPrompt: boolean; name: string } {
  if (platform === "linux") {
    try {
      const tpgid = Number(readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ")[5]);
      if (!Number.isFinite(tpgid) || tpgid <= 0) return { atPrompt: false, name: "" };
      let name = "";
      try { name = readFileSync(`/proc/${tpgid}/comm`, "utf8").trim(); } catch {}
      return { atPrompt: tpgid === pid, name };
    } catch {
      return { atPrompt: false, name: "" };
    }
  }
  if (platform === "darwin") return fgFromPs(pid, psTable(300));
  return { atPrompt: false, name: "" };
}

// Whether ncurses on this machine can resolve `xterm-ghostty` (Linux uses letter dirs `x/`, macOS uses hex `78/`).
export function hasGhosttyTerminfo(exists: (p: string) => boolean = existsSync): boolean {
  const h = homedir();
  const extra = process.env.TERMINFO ? [join(process.env.TERMINFO, "x/xterm-ghostty"), join(process.env.TERMINFO, "78/xterm-ghostty")] : [];
  return [
    ...extra,
    "/usr/share/terminfo/x/xterm-ghostty",
    "/usr/share/terminfo/78/xterm-ghostty",
    join(h, ".terminfo/x/xterm-ghostty"),
    join(h, ".terminfo/78/xterm-ghostty"),
    "/opt/homebrew/share/terminfo/78/xterm-ghostty",
    "/usr/local/share/terminfo/78/xterm-ghostty",
  ].some(exists);
}

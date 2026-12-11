import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  findAncestorPane,
  findAppBundle,
  findBin,
  fgFromPs,
  hasGhosttyTerminfo,
  parseEtime,
  parseLsofCwds,
  parsePsTable,
} from "../platform";
import { buildTerminalArgs, detectTerminals } from "../tasks";
import { browserBin } from "../browser";

const REPO = resolve(import.meta.dir, "..");

describe("platform helpers (Linux + macOS)", () => {
  test("parseEtime handles mm:ss, hh:mm:ss, dd-hh:mm:ss and invalid values", () => {
    expect(parseEtime("00:07")).toBe(7);
    expect(parseEtime(" 02:35 ")).toBe(155);
    expect(parseEtime("01:02:03")).toBe(3723);
    expect(parseEtime("2-03:04:05")).toBe(2 * 86400 + 3 * 3600 + 4 * 60 + 5);
    expect(parseEtime("invalid")).toBe(0);
  });

  test("parsePsTable parses BSD/macOS full paths, login shells and spaces in comm", () => {
    const out = [
      "  500   499   500   501  01:12 -zsh",
      "  501   500   501   501  00:05 /Users/keps/.local/bin/claude",
      "  612     1   612    -1 1-02:03:04 /Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    ].join("\n");
    expect(parsePsTable(out)).toEqual([
      { pid: 500, ppid: 499, pgid: 500, tpgid: 501, seconds: 72, name: "zsh" },
      { pid: 501, ppid: 500, pgid: 501, tpgid: 501, seconds: 5, name: "claude" },
      { pid: 612, ppid: 1, pgid: 612, tpgid: -1, seconds: 93784, name: "Brave Browser" },
    ]);
  });

  test("parseLsofCwds maps multiple PIDs including spaces in folder names", () => {
    const out = [
      "p500",
      "fcwd",
      "n/Users/keps/My Vault/project",
      "f0",
      "n/dev/ttys001",
      "p501",
      "fcwd",
      "n/Users/keps/dev/overlook",
      "p999",
      "f1",
      "n/dev/null",
    ].join("\n");
    const cwds = parseLsofCwds(out);
    expect(cwds.get(500)).toBe("/Users/keps/My Vault/project");
    expect(cwds.get(501)).toBe("/Users/keps/dev/overlook");
    expect(cwds.has(999)).toBe(false);
  });

  test("findAncestorPane maps direct, child and grandchild processes to their canvas pane", () => {
    const ppid = new Map([[500, 1], [501, 500], [502, 501], [700, 1], [800, 800]]);
    const ptys = new Map([[500, "term_a"]]);
    expect(findAncestorPane(500, ppid, ptys)).toBe("term_a");
    expect(findAncestorPane(501, ppid, ptys)).toBe("term_a");
    expect(findAncestorPane(502, ppid, ptys)).toBe("term_a");
    expect(findAncestorPane(700, ppid, ptys)).toBe("");
    expect(findAncestorPane(800, ppid, ptys)).toBe("");
  });

  test("fgFromPs detects shell prompt vs foreground agent", () => {
    const rows = parsePsTable([
      "  500   499   500   500  01:12 -zsh",
      "  600   499   600   601  02:00 -zsh",
      "  601   600   601   601  00:15 /Users/keps/.local/bin/claude",
      "  700     1   700    -1  00:05 sleep",
    ].join("\n"));
    expect(fgFromPs(500, rows)).toEqual({ atPrompt: true, name: "zsh" });
    expect(fgFromPs(600, rows)).toEqual({ atPrompt: false, name: "claude" });
    expect(fgFromPs(700, rows)).toEqual({ atPrompt: false, name: "" });
  });

  test("findBin, findAppBundle and hasGhosttyTerminfo support macOS paths", () => {
    const present = new Set([
      "/opt/homebrew/bin/my-mac-tool",
      "/Applications/Ghostty.app",
      "/Applications/Ghostty.app/Contents/MacOS/ghostty",
      "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
      "/System/Applications/Utilities/Terminal.app",
      "/opt/homebrew/share/terminfo/78/xterm-ghostty",
    ]);
    const has = (p: string) => present.has(p);
    const noWhich = () => null;
    expect(findBin("my-mac-tool", "darwin", has, noWhich)).toBe("/opt/homebrew/bin/my-mac-tool");
    expect(findBin("tailscale", "darwin", has, noWhich)).toBe("/Applications/Tailscale.app/Contents/MacOS/Tailscale");
    expect(findBin("ghostty", "darwin", has, noWhich)).toBe("/Applications/Ghostty.app/Contents/MacOS/ghostty");
    expect(findAppBundle("Ghostty.app", has)).toBe("/Applications/Ghostty.app");
    expect(findAppBundle("Terminal.app", has)).toBe("/System/Applications/Utilities/Terminal.app");
    expect(hasGhosttyTerminfo(has)).toBe(true);
    expect(hasGhosttyTerminfo(() => false)).toBe(false);
  });

  test("macOS terminal detection and launch arguments (Ghostty.app, iTerm2, Warp, Terminal.app)", () => {
    const present = new Set([
      "/Applications/Ghostty.app",
      "/Applications/iTerm.app",
      "/Applications/Warp.app",
      "/System/Applications/Utilities/Terminal.app",
    ]);
    const terms = detectTerminals("darwin", (p) => present.has(p));
    expect(terms.map((t) => t.id)).toContain("ghostty");
    expect(terms.map((t) => t.id)).toContain("iterm2");
    expect(terms.map((t) => t.id)).toContain("warp");
    expect(terms.map((t) => t.id)).toContain("terminal");

    expect(
      buildTerminalArgs("ghostty", "/Users/a/proj", ["claude", "--resume", "abc"], {
        platform: "darwin",
        appPath: "/Applications/Ghostty.app",
      }),
    ).toEqual(["open", "-na", "/Applications/Ghostty.app", "--args", "--working-directory=/Users/a/proj", "-e", "claude", "--resume", "abc"]);

    expect(
      buildTerminalArgs("warp", "/Users/a/proj", [], { platform: "darwin", appPath: "/Applications/Warp.app" }),
    ).toEqual(["open", "-na", "/Applications/Warp.app", "/Users/a/proj"]);

    const termApp = buildTerminalArgs("terminal", "/Users/a/my 'dir'", ["claude", "--resume", "abc"]);
    expect(termApp[0]).toBe("osascript");
    expect(termApp[2]).toContain(`tell application "Terminal" to do script`);
    expect(termApp[2]).toContain("my '\\\\''dir'\\\\''");
    expect(termApp[2]).toContain("'claude' '--resume' 'abc'");

    const iterm = buildTerminalArgs("iterm2", "/Users/a/proj", ["claude"]);
    expect(iterm[0]).toBe("osascript");
    expect(iterm.join(" ")).toContain('tell application "iTerm"');
    expect(iterm.join(" ")).toContain("write text");
  });

  test("browserBin discovers macOS .app browsers", () => {
    const origEnv = process.env.BROWSER_BIN;
    delete process.env.BROWSER_BIN;
    try {
      const noWhich = () => null;
      const chromeOnly = (p: string) => p === "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
      expect(browserBin("darwin", chromeOnly, noWhich)).toBe("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
      const braveAndChrome = (p: string) =>
        p === "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" ||
        p === "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
      expect(browserBin("darwin", braveAndChrome, noWhich)).toBe("/Applications/Brave Browser.app/Contents/MacOS/Brave Browser");
      process.env.BROWSER_BIN = "/custom/browser";
      expect(browserBin("darwin", () => false, noWhich)).toBe("/custom/browser");
    } finally {
      if (origEnv === undefined) delete process.env.BROWSER_BIN;
      else process.env.BROWSER_BIN = origEnv;
    }
  });

  test("desktop launcher and Electron files parse cleanly and include macOS support", () => {
    const sh = Bun.spawnSync(["sh", "-n", `${REPO}/desktop/run`]);
    expect(sh.exitCode).toBe(0);
    for (const f of ["desktop/main.cjs", "desktop/guest.cjs", "desktop/preload.cjs"]) {
      const src = readFileSync(`${REPO}/${f}`, "utf8");
      expect(() => new Function("require", "module", "exports", "__filename", "__dirname", src)).not.toThrow();
    }
    const main = readFileSync(`${REPO}/desktop/main.cjs`, "utf8");
    expect(main).toContain("find-generic-password");
    expect(main).toContain("1003");
    expect(main).toContain("Library/Application Support/zen");
    expect(main).toContain('label: "Edit"');
  });

  test("canvas terminal clipboard supports macOS Cmd+C / Cmd+V without breaking Ctrl+C SIGINT", async () => {
    const src = readFileSync(`${REPO}/app.js`, "utf8");
    const i = src.indexOf("function bindTerminalKeys(");
    const j = src.indexOf("\nasync function mountTerminalPane(", i);
    const code = src.slice(i, j);

    const copied: string[] = [], pasted: string[] = [], sent: string[] = [];
    let sel = "MAC_SEL", cleared = 0;
    const pasteListeners: ((e: any) => void)[] = [];
    const st: any = {
      el: { addEventListener: (ev: string, fn: any) => { if (ev === "paste") pasteListeners.push(fn); } },
      term: {
        getSelection: () => sel,
        clearSelection: () => { cleared++; sel = ""; },
        paste: (t: string) => pasted.push(t),
        focus: () => {},
        parser: { registerOscHandler: () => {} },
        attachCustomKeyEventHandler: (fn: any) => { st._kh = fn; },
      },
    };
    const nav = {
      platform: "MacIntel",
      clipboard: {
        writeText: (t: string) => { copied.push(t); return Promise.resolve(); },
        readText: () => Promise.resolve("MAC_CLIP"),
      },
    };
    const fn = new Function(
      "st", "p", "orchMode", "orchMax", "orchSelected", "paneKey", "updateSelectionUI", "deleteSelectedPanes",
      "termSend", "terms", "toast", "navigator",
      `${code}; bindTerminalKeys(st, p); return (e) => st._kh(e);`,
    );
    const onKey = fn(st, { id: "p1" }, "free", "", new Set(), () => "terminal:p1", () => {}, () => {},
      (_s: any, d: string) => sent.push(d), new Map([["p1", st]]), () => {}, nav);

    const kd = (codeKey: string, mods: Record<string, boolean>) => ({
      type: "keydown", code: codeKey, key: codeKey === "KeyC" ? "c" : "v",
      ctrlKey: false, shiftKey: false, altKey: false, metaKey: false,
      defaultPrevented: false, stopped: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...mods,
    });

    // Cmd+C copies selection and clears it
    const cmdC = kd("KeyC", { metaKey: true });
    expect(onKey(cmdC)).toBe(false);
    expect([cmdC.defaultPrevented, cmdC.stopped]).toEqual([true, true]);
    expect(copied).toEqual(["MAC_SEL"]);
    expect(cleared).toBe(1);

    // Cmd+C with empty selection does NOT interrupt PTY (returns false)
    const cmdCEmpty = kd("KeyC", { metaKey: true });
    expect(onKey(cmdCEmpty)).toBe(false);

    // Ctrl+C with empty selection still forwards SIGINT to PTY (returns true)
    expect(onKey(kd("KeyC", { ctrlKey: true }))).toBe(true);

    // Cmd+V falls back to clipboard.readText once if browser doesn't fire paste
    expect(onKey(kd("KeyV", { metaKey: true }))).toBe(false);
    await Bun.sleep(20);
    expect(pasted).toEqual(["MAC_CLIP"]);
    expect(sent).toEqual([]);
  });
});

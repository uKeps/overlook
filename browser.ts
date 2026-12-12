// The browser card: one windowless Chromium-family browser (Brave, Chromium or Chrome from the PATH; BROWSER_BIN picks
// another) driven over the DevTools protocol, no dependency. Each card is one of its tabs: its screen is streamed to the
// card as JPEG frames (Page.startScreencast, only when something changes), the card's mouse and keys go back as input
// events, and agents wired to the card drive the same tab (overlook browser ...). Its own profile, so logins made in the
// card stay, apart from the user's own browser. Tabs nobody watches close after 10 min; the browser, once it has none.
// Its sound plays on this machine (the server's speakers), not on a phone or another PC watching the card.
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const ROOT = import.meta.dir, PROFILE = `${ROOT}/cache/browser-profile`, SHOTS = `${ROOT}/cache/shots`, IDLE = 10 * 60_000;
type Sub = { out: (m: string | Uint8Array) => void; busy: number; stale?: Uint8Array };
type ConsoleEntry = { level: string; text: string; at: number };
type Tab = {
  id: string; target: string; ws: WebSocket; seq: number; calls: Map<number, (r: any) => void>; subs: Set<Sub>;
  url: string; title: string; icon: string; back: boolean; fwd: boolean; loading: boolean;
  w: number; h: number; z: number; mobile: boolean; used: number; ready: Promise<void>;
  logs: ConsoleEntry[]; loadWaiters: Set<() => void>;
  win?: number; fw: number; fh: number; // its window, and what the window's frame takes around the page
  pop?: boolean; // a page another card's page opened: its card goes when it closes
  desk?: boolean; // the desktop app's webview for the card (deskTab): never closed or resized from here
};
let proc: ReturnType<typeof Bun.spawn> | null = null, base: Promise<string> | null = null, lastTab = Date.now();
const tabs = new Map<string, Tab>(), opening = new Map<string, Promise<Tab>>();

const MAC_BROWSERS = [
  "Brave Browser.app/Contents/MacOS/Brave Browser",
  "Google Chrome.app/Contents/MacOS/Google Chrome",
  "Chromium.app/Contents/MacOS/Chromium",
];
export const browserBin = (
  platform: NodeJS.Platform = process.platform,
  exists: (p: string) => boolean = existsSync,
  which: (c: string) => string | null = (c) => Bun.which(c),
) => {
  if (process.env.BROWSER_BIN) return process.env.BROWSER_BIN;
  const onPath = ["brave", "brave-browser", "chromium", "google-chrome-stable", "google-chrome"].map((b) => which(b)).find(Boolean);
  if (onPath) return onPath;
  if (platform === "darwin") {
    const h = homedir();
    for (const rel of MAC_BROWSERS) {
      for (const root of ["/Applications", join(h, "Applications")]) {
        const p = join(root, rel);
        if (exists(p)) return p;
      }
    }
  }
  return "";
};
// Only pages a card may load: the web, and about:blank. Anything else (file:, chrome:, javascript:) is refused.
export const safeUrl = (u: unknown) => { const s = String(u ?? "").trim(); return /^(https?:\/\/|about:blank$)/i.test(s) ? s.slice(0, 2000) : ""; };
export const normalizeUrl = (u: unknown) => {
  const s = String(u ?? "").trim();
  if (!s) return "";
  if (/^(https?:\/\/|about:blank$)/i.test(s)) return safeUrl(s);
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(s)) return safeUrl(`http://${s}`);
  if (/^[\w.-]+\.[a-z]{2,}(:|\/|$)/i.test(s)) return safeUrl(`https://${s}`);
  return "";
};

// The browser, started on first use; it writes the port it chose into its profile (DevToolsActivePort).
function devtools(): Promise<string> {
  base ??= (async () => {
    const bin = browserBin();
    if (!bin) throw new Error("no Chromium-family browser on the PATH (brave, chromium, google-chrome): set BROWSER_BIN");
    mkdirSync(PROFILE, { recursive: true });
    rmSync(`${PROFILE}/DevToolsActivePort`, { force: true });
    // Not --headless: its HeadlessChrome user agent, navigator.webdriver and software GPU get it stopped by bot checks
    // (a Cloudflare "verify you are human" box never passes). On Linux a normal browser drawing to no window looks real.
    const hidden = process.platform === "linux" ? ["--ozone-platform=headless", "--window-size=1920,1080"] : ["--headless=new"];
    proc = Bun.spawn([bin, ...hidden, "--disable-blink-features=AutomationControlled", "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", `--user-data-dir=${PROFILE}`,
      "--no-first-run", "--no-default-browser-check", "--disable-features=Translate,MediaRouter", "about:blank"], { stdout: "ignore", stderr: "ignore" });
    proc.exited.then(() => { proc = null; base = null; for (const t of tabs.values()) drop(t); });
    for (let i = 0; i < 100; i++) {
      if (existsSync(`${PROFILE}/DevToolsActivePort`)) {
        const port = readFileSync(`${PROFILE}/DevToolsActivePort`, "utf8").split("\n")[0].trim();
        if (/^\d+$/.test(port)) return `http://127.0.0.1:${port}`;
      }
      await Bun.sleep(100);
    }
    proc.kill();
    throw new Error(`${bin} didn't start its DevTools endpoint`);
  })().catch((e) => { base = null; throw e; });
  return base;
}

function call(t: Tab, method: string, params: object = {}): Promise<any> {
  const id = ++t.seq;
  return new Promise((res) => {
    t.calls.set(id, res);
    try { t.ws.send(JSON.stringify({ id, method, params })); } catch { t.calls.delete(id); res({ error: { message: "the tab is gone" } }); }
    setTimeout(() => { if (t.calls.delete(id)) res({ error: { message: `${method} timed out` } }); }, 15_000);
  });
}
const send = (t: Tab, m: string) => { for (const s of t.subs) s.out(m); };
// A frame goes to a card only once it has drawn the one before (it says "drawn"); a busy card keeps only the newest.
// Without that a page that animates (cursor.com: 15 frames of ~77 KB a second) piled frames up in a slow socket (another
// PC over the tailnet) and the card showed the page, and what clicks did, seconds late. The browser is still acked at
// once: acked late, its capturer backs off and sends nothing for seconds. A card silent for FRAME_WAIT gets frames anyway
// (an app.js from before "drawn").
const FRAME_WAIT = 2000;
export function frame(t: Pick<Tab, "subs">, f: Uint8Array) {
  const now = Date.now();
  for (const s of t.subs) {
    if (!s.busy || now - s.busy > FRAME_WAIT) { s.busy = now; s.stale = undefined; s.out(f); }
    else s.stale = f;
  }
}
export function drawn(s: Sub) {
  s.busy = 0;
  if (s.stale) { s.busy = Date.now(); s.out(s.stale); s.stale = undefined; }
}
// The page's address, title, icon and whether back/forward can go anywhere (the card greys out its buttons).
async function meta(t: Tab) {
  const h = (await call(t, "Page.getNavigationHistory")).result;
  if (h?.entries) { t.back = h.entries.slice(0, h.currentIndex).some((e: any) => e.url !== "about:blank"); t.fwd = h.currentIndex < h.entries.length - 1; }
  send(t, JSON.stringify({ t: "nav", url: t.url, title: t.title, icon: t.icon, back: t.back, fwd: t.fwd }));
}
// The page's own icon (its <link rel=icon>, else /favicon.ico); the card shows it as an <img>, so http(s) only.
const ICON = `(() => { const l = [...document.querySelectorAll("link[rel~=icon]")].pop(); return l ? l.href : /^https?:/.test(location.href) ? location.origin + "/favicon.ico" : ""; })()`;
function drop(t: Tab) {
  tabs.delete(t.id);
  try { t.ws.close(); } catch {}
  for (const r of t.calls.values()) r({ error: { message: "the tab closed" } });
  send(t, JSON.stringify({ t: t.pop ? "closed" : "gone" }));
}

// The title and icon, read again on every navigation (a page back from the back/forward cache fires no load event).
const look = (t: Tab) => call(t, "Runtime.evaluate", { expression: `[document.title, ${ICON}]`, returnByValue: true }).then((r) => {
  const [title, icon] = r.result?.result?.value ?? [];
  t.title = String(title ?? ""); t.icon = /^https?:\/\//.test(String(icon)) ? String(icon).slice(0, 2000) : ""; meta(t);
});

// Each card's tab in a window of its own: a tab behind another in the same window is hidden, and a hidden page paints
// no screencast frames (a card froze on its last frame as soon as another card opened, while its clicks still went in).
async function newTab(b: string, url: string) {
  const { webSocketDebuggerUrl } = await (await fetch(`${b}/json/version`)).json() as any;
  const ws = new WebSocket(webSocketDebuggerUrl);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const r: any = await new Promise((res, rej) => {
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "Target.createTarget", params: { url, newWindow: true } }));
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.id === 1) res(m); };
    ws.onerror = () => rej(new Error("couldn't reach the browser"));
    timer = setTimeout(() => rej(new Error("the browser didn't open a tab")), 15_000);
  }).finally(() => { clearTimeout(timer); ws.close(); });
  if (!r.result?.targetId) throw new Error(r.error?.message || "the browser didn't open a tab");
  return { id: r.result.targetId as string, webSocketDebuggerUrl: `${b.replace(/^http/, "ws")}/devtools/page/${r.result.targetId}` };
}
// A page a card's page opens (window.open, a target=_blank link: LinkedIn's "Sign in with Google" popup) becomes a card of
// its own: the opener's card hears {t: "popup", id}, adds a browser card with that id, and tabFor takes the page that is
// already open (so it keeps its opener, and the sign-in can hand its result back) instead of a new tab.
const adopt = new Map<string, string>(); // card id -> the open page's target
let watching: WebSocket | null = null;
async function watch(b: string) {
  if (watching) return;
  const { webSocketDebuggerUrl } = await (await fetch(`${b}/json/version`)).json() as any;
  const ws = watching = new WebSocket(webSocketDebuggerUrl);
  ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "Target.setDiscoverTargets", params: { discover: true } }));
  ws.onclose = () => { if (watching === ws) watching = null; };
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.method !== "Target.targetCreated") return;
    const { targetId, openerId, type } = m.params.targetInfo;
    const from = openerId && type === "page" && [...tabs.values()].find((t) => t.target === openerId && t.subs.size);
    if (!from) return;
    const id = `brp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    adopt.set(id, targetId);
    send(from, JSON.stringify({ t: "popup", id }));
  };
}
// In the desktop app a card is its own webview: the app registers it (its DevTools port and the page's target) and the
// card's tab is that page, so agents and a phone drive and see what's on the desktop card, not a hidden copy.
const desk = new Map<string, { ws: string; target: string }>();
export function deskTab(id: string, port: unknown, target: unknown) {
  if (!/^\d{2,5}$/.test(String(port)) || !/^[\w-]{8,64}$/.test(String(target))) return false;
  const t = tabs.get(id);
  if (t && t.target !== target) {
    if (!t.desk) fetch(`${t.ws.url.replace(/^ws(s?):\/\/([^/]+).*$/, "http$1://$2")}/json/close/${t.target}`).catch(() => {}); // the hidden copy goes
    drop(t);
  }
  desk.set(id, { ws: `ws://127.0.0.1:${port}/devtools/page/${target}`, target: String(target) });
  return true;
}
// The card's tab (opened at `url` the first time).
export function tabFor(id: string, url = "about:blank"): Promise<Tab> {
  const have = tabs.get(id);
  if (have) return have.ready.then(() => have);
  if (opening.has(id)) return opening.get(id)!;
  const p = (async () => {
    const d = desk.get(id), b = d ? "" : await devtools();
    if (b) watch(b).catch(() => {});
    const pop = adopt.get(id); adopt.delete(id);
    const start = safeUrl(url) || "about:blank";
    const info = d ? { id: d.target, webSocketDebuggerUrl: d.ws } : pop ? { id: pop, webSocketDebuggerUrl: `${b.replace(/^http/, "ws")}/devtools/page/${pop}` } : await newTab(b, start);
    const ws = new WebSocket(info.webSocketDebuggerUrl);
    const t: Tab = { id, target: info.id, ws, seq: 0, calls: new Map(), subs: new Set(), url: start, title: "", icon: "", back: false, fwd: false, loading: false, w: 900, h: 600, z: 1, mobile: false, fw: 0, fh: 0, used: Date.now(), ready: Promise.resolve(), logs: [], loadWaiters: new Set(), pop: !!pop, desk: !!d };
    t.ready = new Promise<void>((res, rej) => { ws.onopen = () => res(); ws.onerror = () => rej(new Error("couldn't reach the tab")); });
    ws.onclose = () => { if (tabs.get(id) === t) drop(t); if (d && desk.get(id) === d) desk.delete(id); }; // a closed webview is gone for good
    const pushLog = (level: string, text: string) => {
      t.logs.push({ level, text: text.slice(0, 2000), at: Date.now() });
      if (t.logs.length > 200) t.logs.shift();
    };
    ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id) { t.calls.get(m.id)?.(m); t.calls.delete(m.id); return; }
      if (m.method === "Page.screencastFrame") {
        call(t, "Page.screencastFrameAck", { sessionId: m.params.sessionId });
        frame(t, Buffer.from(m.params.data, "base64"));
      } else if (m.method === "Page.frameNavigated" && !m.params.frame.parentId) { t.url = m.params.frame.url; look(t); }
      else if (m.method === "Page.navigatedWithinDocument") { t.url = m.params.url; look(t); }
      else if (m.method === "Page.loadEventFired" || m.method === "Page.domContentEventFired") {
        look(t);
        if (m.method === "Page.loadEventFired") { for (const f of t.loadWaiters) f(); t.loadWaiters.clear(); }
      } else if ((m.method === "Page.frameStartedLoading" || m.method === "Page.frameStoppedLoading") && m.params.frameId === t.target) {
        t.loading = m.method === "Page.frameStartedLoading";
        send(t, JSON.stringify({ t: "load", on: t.loading }));
        if (!t.loading) { for (const f of t.loadWaiters) f(); t.loadWaiters.clear(); }
      } else if (m.method === "Runtime.consoleAPICalled") {
        const args = (m.params?.args ?? []).map((a: any) => a.value !== undefined ? String(a.value) : a.description || a.type || "").join(" ");
        if (args) pushLog(String(m.params?.type || "log"), args);
      } else if (m.method === "Runtime.exceptionThrown") {
        const d = m.params?.exceptionDetails;
        pushLog("error", d?.exception?.description || d?.text || "uncaught exception");
      }
    };
    await t.ready;
    tabs.set(id, t);
    await call(t, "Page.enable");
    await call(t, "Runtime.enable");
    if (d) { t.url = (await call(t, "Runtime.evaluate", { expression: "location.href", returnByValue: true })).result?.result?.value || t.url; look(t); await size(t, t.w, t.h); return t; }
    // The window's page area is what gets painted and captured, whatever the emulated viewport: a window smaller than
    // the card's page clipped it (the card showed the page's top-left corner stretched, and clicks landed elsewhere).
    // size() keeps the page area at the card's size; the frame around it (headless still has one) is measured here.
    const win = (await call(t, "Browser.getWindowForTarget", { targetId: t.target })).result, vp = (await call(t, "Page.getLayoutMetrics")).result?.cssLayoutViewport;
    if (win?.windowId && vp?.clientWidth) { t.win = win.windowId; t.fw = Math.max(0, win.bounds.width - vp.clientWidth); t.fh = Math.max(0, win.bounds.height - vp.clientHeight); }
    await size(t, t.w, t.h);
    if (pop) { t.url = (await call(t, "Runtime.evaluate", { expression: "location.href", returnByValue: true })).result?.result?.value || t.url; look(t); } // it loaded before we came
    return t;
  })().finally(() => opening.delete(id));
  opening.set(id, p);
  return p;
}

// w × h in the page's CSS pixels; z is the card's page zoom (the page renders at z device pixels per CSS pixel, so frames
// stay the card's size); mobile lays the page out as a phone would (viewport meta, no scrollbars), touch stays off.
async function size(t: Tab, w: number, h: number, z = t.z, mobile = t.mobile) {
  if (t.desk) { // the desktop card sizes its page: frames come at that size, and the card maps clicks onto it
    const vp = (await call(t, "Page.getLayoutMetrics")).result?.cssLayoutViewport;
    if (vp?.clientWidth) { t.w = vp.clientWidth; t.h = vp.clientHeight; }
    t.z = 1; send(t, JSON.stringify({ t: "vp", w: t.w, h: t.h }));
    if (t.subs.size) await cast(t);
    return;
  }
  t.z = Math.max(0.25, Math.min(3, z)); t.mobile = mobile;
  t.w = Math.max(200, Math.min(4000, Math.round(w))); t.h = Math.max(150, Math.min(3000, Math.round(h)));
  if (t.win) await call(t, "Browser.setWindowBounds", { windowId: t.win, bounds: { width: t.w + t.fw, height: t.h + t.fh } });
  await call(t, "Emulation.setDeviceMetricsOverride", { width: t.w, height: t.h, deviceScaleFactor: t.z, mobile: t.mobile });
  if (t.subs.size) await cast(t);
}
// Frames at the card's size; a fresh one right away (the screencast only sends when the page changes).
async function cast(t: Tab) {
  await call(t, "Page.stopScreencast");
  await call(t, "Page.startScreencast", { format: "jpeg", quality: 72, maxWidth: Math.round(t.w * t.z), maxHeight: Math.round(t.h * t.z), everyNthFrame: 1 });
  const r = await call(t, "Page.captureScreenshot", { format: "jpeg", quality: 72 });
  if (r.result?.data) frame(t, Buffer.from(r.result.data, "base64"));
}

// A card's socket: frames and the page's address to it, its input to the tab. Returns how to detach, and what to call
// when the card has drawn a frame.
export async function attach(id: string, url: string, out: Sub["out"]) {
  const t = await tabFor(id, url), sub: Sub = { out, busy: 0 };
  t.subs.add(sub); t.used = Date.now();
  meta(t);
  if (t.loading) out(JSON.stringify({ t: "load", on: true }));
  cast(t); // not awaited: the socket takes `drawn` before the first frame comes, or the card's answer to it was lost
  return { detach: () => { t.subs.delete(sub); t.used = Date.now(); if (!t.subs.size) call(t, "Page.stopScreencast"); }, drawn: () => drawn(sub) };
}

// Virtual key codes by the physical key (e.code). From the character they were wrong for punctuation: "." got 46
// (Delete), "(" 40 (ArrowDown), "%" 37 (ArrowLeft), so the page saw those keys instead.
const VK_CODE: Record<string, number> = { Semicolon: 186, Equal: 187, Comma: 188, Minus: 189, Period: 190, Slash: 191, Backquote: 192,
  BracketLeft: 219, Backslash: 220, BracketRight: 221, Quote: 222, IntlBackslash: 226, IntlRo: 193, NumpadDecimal: 110, NumpadAdd: 107,
  NumpadSubtract: 109, NumpadMultiply: 106, NumpadDivide: 111, NumpadComma: 194, Space: 32 };
export const vkOf = (k: string, code: string) => VK[k] ?? VK_CODE[code] ?? (/^Key[A-Z]$/.test(code) ? code.charCodeAt(3) : /^Digit\d$/.test(code) ? code.charCodeAt(5)
  : /^Numpad\d$/.test(code) ? 96 + Number(code[6]) : /^F(\d{1,2})$/.test(code) ? 111 + Number(code.slice(1)) : /^[a-z0-9]$/i.test(k) ? k.toUpperCase().charCodeAt(0) : 0);
const VK: Record<string, number> = { Enter: 13, Backspace: 8, Tab: 9, Escape: 27, " ": 32, PageUp: 33, PageDown: 34, End: 35, Home: 36,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46 };
const MOUSE = new Set(["mousePressed", "mouseReleased", "mouseMoved"]), BTN = new Set(["left", "middle", "right", "none"]);
const num = (v: unknown, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
// Input from the card (one JSON message each); unknown kinds are ignored.
export async function input(id: string, raw: string) {
  const t = tabs.get(id) ?? await opening.get(id)?.catch(() => null); // input sent while the tab was still opening waits for it
  if (!t) return;
  let m: any;
  try { m = JSON.parse(raw); } catch { return; }
  t.used = Date.now();
  const mods = num(m.m) & 15;
  if (m.t === "mouse" && MOUSE.has(m.e)) {
    await call(t, "Input.dispatchMouseEvent", { type: m.e, x: num(m.x), y: num(m.y), button: BTN.has(m.b) ? m.b : "none", buttons: num(m.bs), clickCount: Math.min(3, num(m.n)), modifiers: mods });
  } else if (m.t === "wheel") {
    await call(t, "Input.dispatchMouseEvent", { type: "mouseWheel", x: num(m.x), y: num(m.y), deltaX: num(m.dx), deltaY: num(m.dy), modifiers: mods });
  } else if (m.t === "key" && typeof m.key === "string" && m.key.length <= 32) await key(t, m.key, String(m.code ?? "").slice(0, 32), m.e === "up", mods);
  else if (m.t === "text" && typeof m.text === "string") await call(t, "Input.insertText", { text: m.text.slice(0, 20_000) });
  else if (m.t === "size") await size(t, num(m.w, 900), num(m.h, 600), num(m.z, 1), m.mobile === true);
  else if (m.t === "go" && safeUrl(m.url)) await call(t, "Page.navigate", { url: safeUrl(m.url) });
  else if (m.t === "reload") await call(t, "Page.reload");
  else if (m.t === "back" || m.t === "fwd") {
    const h = (await call(t, "Page.getNavigationHistory")).result, e = h?.entries?.[h.currentIndex + (m.t === "back" ? -1 : 1)];
    if (e) await call(t, "Page.navigateToHistoryEntry", { entryId: e.id });
  }
}
// A key as the page would get it: printable ones (without Ctrl/Alt/Meta) type their character; the rest are raw keys.
async function key(t: Tab, k: string, code: string, up: boolean, mods: number) {
  const printable = k.length === 1 && !(mods & 7), vk = vkOf(k, code);
  const base = { key: k, code, modifiers: mods, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  if (up) return call(t, "Input.dispatchKeyEvent", { type: "keyUp", ...base });
  return call(t, "Input.dispatchKeyEvent", printable || k === "Enter" ? { type: "keyDown", text: k === "Enter" ? "\r" : k, ...base } : { type: "rawKeyDown", ...base });
}

// Parses a key spec like "Enter", "ctrl+a", "cmd+shift+z", "alt+ArrowLeft", "Space" into { key, code, mods }.
// CDP modifier bits: 1 = Alt, 2 = Control, 4 = Meta/Cmd, 8 = Shift.
const KEY_ALIASES: Record<string, string> = {
  enter: "Enter", return: "Enter", tab: "Tab", esc: "Escape", escape: "Escape",
  backspace: "Backspace", del: "Delete", delete: "Delete", space: " ",
  up: "ArrowUp", arrowup: "ArrowUp", down: "ArrowDown", arrowdown: "ArrowDown",
  left: "ArrowLeft", arrowleft: "ArrowLeft", right: "ArrowRight", arrowright: "ArrowRight",
  home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown",
};
export function parseKeyCombo(raw: string): { key: string; code: string; mods: number } | null {
  const s = raw.trim();
  if (!s) return null;
  const parts = s.split("+").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  let mods = 0;
  const last = parts.pop()!;
  for (const m of parts) {
    const ml = m.toLowerCase();
    if (ml === "alt" || ml === "option") mods |= 1;
    else if (ml === "ctrl" || ml === "control") mods |= 2;
    else if (ml === "meta" || ml === "cmd" || ml === "command" || ml === "super") mods |= 4;
    else if (ml === "shift") mods |= 8;
    else return null;
  }
  const k = KEY_ALIASES[last.toLowerCase()] ?? (last in VK ? last : last.length === 1 ? last : "");
  if (!k) return null;
  const code = k === " " ? "Space" : /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : /^\d$/.test(k) ? `Digit${k}` : k;
  return { key: k, code, mods };
}

// What agents do with a card's tab (overlook browser ... / MCP browser_*). Each returns text (and optional image) or throws.
const evaluate = async (t: Tab, expression: string) => {
  const r = await call(t, "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.error || r.result?.exceptionDetails) throw new Error(r.error?.message || r.result.exceptionDetails.exception?.description || "the page threw");
  return r.result?.result?.value;
};
const settle = (ms = 450) => Bun.sleep(ms);
const waitLoad = (t: Tab, maxMs = 4000) => new Promise<void>((res) => {
  const done = () => { clearTimeout(timer); t.loadWaiters.delete(done); res(); };
  const timer = setTimeout(done, maxMs);
  t.loadWaiters.add(done);
});

// Resolves a target inside the page: @eN ref from the last snapshot, text=..., or CSS selector.
const RESOLVE_JS = (target: string) => `(() => {
  const raw = ${JSON.stringify(target.trim())};
  if (/^@e\\d+$/i.test(raw)) {
    const el = window.__overlookRefs && window.__overlookRefs.get(raw.toLowerCase());
    if (!el || !el.isConnected) return { error: "ref " + raw + " is stale or missing; run snapshot again" };
    return { el };
  }
  if (raw.startsWith("text=")) {
    const q = raw.slice(5).trim().toLowerCase();
    const els = [...document.querySelectorAll("a,button,[role=button],[role=link],[role=menuitem],[role=tab],input[type=submit],input[type=button],summary,label,[onclick]")];
    const el = els.find((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (e.innerText || e.value || e.getAttribute("aria-label") || "").trim().toLowerCase().includes(q);
    });
    return el ? { el } : { error: "nothing matches " + raw };
  }
  try {
    const el = document.querySelector(raw);
    return el ? { el } : { error: "nothing matches " + raw };
  } catch (e) { return { error: "invalid selector: " + String(e && e.message || e) }; }
})()`;

const SNAPSHOT_JS = `(() => {
  const refs = new Map();
  window.__overlookRefs = refs;
  const sel = "a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=textbox],[role=searchbox],[role=combobox],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[contenteditable=true],[onclick],h1,h2,h3";
  const out = [];
  let n = 0;
  const active = document.activeElement;
  for (const el of document.querySelectorAll(sel)) {
    if (n >= 250) break;
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute("role") || "";
    const label = (el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("title")
      || (tag === "input" || tag === "textarea" ? (el.labels && el.labels[0]?.innerText) || el.name || "" : el.innerText || el.textContent || ""))
      .replace(/\\s+/g, " ").trim().slice(0, 80);
    if ((tag === "h1" || tag === "h2" || tag === "h3") && !label) continue;
    const ref = "@e" + (++n);
    refs.set(ref, el);
    const parts = [ref, role && role !== tag ? tag + "[" + role + "]" : tag];
    if (tag === "input") parts.push("type=" + (el.type || "text"));
    if (label) parts.push(JSON.stringify(label));
    if ((tag === "input" || tag === "textarea") && el.type !== "password" && el.value) parts.push("value=" + JSON.stringify(String(el.value).slice(0, 50)));
    if (tag === "select" && el.selectedOptions?.[0]) parts.push("selected=" + JSON.stringify(el.selectedOptions[0].text.trim().slice(0, 40)));
    if (tag === "input" && (el.type === "checkbox" || el.type === "radio")) parts.push(el.checked ? "*checked*" : "*unchecked*");
    if (tag === "a" && el.getAttribute("href")) parts.push("href=" + el.getAttribute("href").slice(0, 80));
    parts.push("[" + Math.round(r.x) + "," + Math.round(r.y) + " " + Math.round(r.width) + "x" + Math.round(r.height) + "]");
    if (el === active) parts.push("*focused*");
    if (el.disabled) parts.push("*disabled*");
    out.push(parts.join(" "));
  }
  return {
    vw: window.innerWidth, vh: window.innerHeight,
    url: location.href, title: document.title || "",
    lines: out, truncated: n >= 250
  };
})()`;

export type BrowserResult = { text: string; imagePath?: string; imageBase64?: string; mimeType?: string };
export type BrowserExtra = { target?: string; value?: string; clear?: boolean; width?: number; height?: number; mobile?: boolean; px?: number; direction?: string };

async function targetPoint(t: Tab, target: string): Promise<[number, number]> {
  const xy = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(target)?.slice(1).map(Number);
  if (xy) return [xy[0], xy[1]];
  const res = await evaluate(t, `(() => {
    const found = ${RESOLVE_JS(target)};
    if (found.error) return { error: found.error };
    const el = found.el;
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    return { pt: [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)] };
  })()`);
  if (res?.error) throw new Error(res.error);
  if (!res?.pt) throw new Error(`nothing matches ${target}`);
  return res.pt;
}

export async function agentDoRich(id: string, url: string, cmd: string, arg: string, extra: BrowserExtra = {}): Promise<BrowserResult> {
  const t = await tabFor(id, url);
  t.used = Date.now();
  if (cmd === "open") {
    const u = normalizeUrl(arg);
    if (!u) throw new Error("open takes an http(s) address");
    const loaded = waitLoad(t, 4000);
    await call(t, "Page.navigate", { url: u });
    await loaded;
    await settle(250);
    await look(t);
    return { text: `opened ${t.url}${t.title ? ` — ${t.title}` : ""}` };
  }
  if (cmd === "snapshot") {
    const s = await evaluate(t, SNAPSHOT_JS);
    const head = `viewport: ${s.vw}x${s.vh}  url: ${s.url}  title: ${s.title || "(no title)"}`;
    const body = s.lines?.length ? s.lines.join("\n") : "(no interactive elements found)";
    return { text: `${head}\n${body}${s.truncated ? "\n[truncated at 250 elements]" : ""}` };
  }
  if (cmd === "read") {
    const text = String(await evaluate(t, "document.body ? document.body.innerText : ''") ?? "");
    return { text: `${t.title || "(no title)"} — ${t.url}\n\n${text.slice(0, 20_000)}${text.length > 20_000 ? "\n[cut at 20000 characters]" : ""}` };
  }
  if (cmd === "text") {
    const target = (extra.target || arg || "").trim();
    if (!target) throw new Error("text takes a target (@e1, CSS selector, or text=...)");
    const res = await evaluate(t, `(() => {
      const found = ${RESOLVE_JS(target)};
      if (found.error) return { error: found.error };
      return { text: String(found.el.innerText || found.el.textContent || found.el.value || "").trim().slice(0, 20000) };
    })()`);
    if (res?.error) throw new Error(res.error);
    return { text: res?.text ?? "" };
  }
  if (cmd === "html") {
    const target = (extra.target || arg || "").trim();
    const res = target
      ? await evaluate(t, `(() => { const found = ${RESOLVE_JS(target)}; return found.error ? { error: found.error } : { html: String(found.el.outerHTML || "").slice(0, 40000) }; })()`)
      : { html: String(await evaluate(t, "document.documentElement ? document.documentElement.outerHTML : ''") ?? "").slice(0, 40_000) };
    if (res?.error) throw new Error(res.error);
    return { text: res.html };
  }
  if (cmd === "info") {
    const vp = await evaluate(t, "({ vw: window.innerWidth, vh: window.innerHeight, url: location.href, title: document.title })").catch(() => ({ vw: t.w, vh: t.h, url: t.url, title: t.title }));
    return { text: `url: ${vp.url || t.url}\ntitle: ${vp.title || t.title || "(no title)"}\nviewport: ${vp.vw}x${vp.vh}${t.mobile ? " (mobile)" : ""}\nloading: ${t.loading}  back: ${t.back}  forward: ${t.fwd}  console_logs: ${t.logs.length}` };
  }
  if (cmd === "shot") {
    mkdirSync(SHOTS, { recursive: true });
    const r = await call(t, "Page.captureScreenshot", { format: "png" });
    if (!r.result?.data) throw new Error("no screenshot");
    const f = `${SHOTS}/${id}-${Date.now()}.png`;
    await Bun.write(f, Buffer.from(r.result.data, "base64"));
    return { text: f, imagePath: f, imageBase64: r.result.data, mimeType: "image/png" };
  }
  if (cmd === "click") {
    const target = (extra.target || arg || "").trim();
    if (!target) throw new Error("click takes a target (@e1, x,y, CSS selector, or text=...)");
    const at = await targetPoint(t, target);
    for (const type of ["mousePressed", "mouseReleased"]) await call(t, "Input.dispatchMouseEvent", { type, x: at[0], y: at[1], button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
    await settle(450);
    return { text: `clicked ${target} at ${at[0]},${at[1]} — now ${t.url}` };
  }
  if (cmd === "hover") {
    const target = (extra.target || arg || "").trim();
    if (!target) throw new Error("hover takes a target (@e1, x,y, CSS selector, or text=...)");
    const at = await targetPoint(t, target);
    await call(t, "Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0], y: at[1], button: "none", buttons: 0 });
    await settle(200);
    return { text: `hovered ${target} at ${at[0]},${at[1]}` };
  }
  if (cmd === "fill") {
    let target = (extra.target || "").trim(), value = extra.value;
    if (!target) {
      const m = /^(\S+)\s+([\s\S]*)$/.exec(arg.trim());
      if (!m) throw new Error("fill takes <target> <value>");
      target = m[1]; value = m[2];
    }
    const res = await evaluate(t, `(() => {
      const found = ${RESOLVE_JS(target)};
      if (found.error) return { error: found.error };
      const el = found.el, val = ${JSON.stringify(String(value ?? ""))};
      el.scrollIntoView({ block: "center" });
      el.focus();
      if (el.isContentEditable) {
        el.textContent = val;
      } else {
        const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (setter) setter.call(el, val); else el.value = val;
      }
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true };
    })()`);
    if (res?.error) throw new Error(res.error);
    return { text: `filled ${target}` };
  }
  if (cmd === "type") {
    if (extra.target) {
      const at = await targetPoint(t, extra.target);
      for (const type of ["mousePressed", "mouseReleased"]) await call(t, "Input.dispatchMouseEvent", { type, x: at[0], y: at[1], button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
    }
    const text = extra.value ?? arg;
    await call(t, "Input.insertText", { text });
    return { text: "typed" };
  }
  if (cmd === "key") {
    const spec = parseKeyCombo(extra.value || arg);
    if (!spec) throw new Error(`key takes a key name (${Object.keys(VK).join(", ")}, single char) or modifier combo like ctrl+a, shift+tab`);
    await key(t, spec.key, spec.code, false, spec.mods);
    await key(t, spec.key, spec.code, true, spec.mods);
    await settle(300);
    return { text: `pressed ${extra.value || arg}` };
  }
  if (cmd === "select") {
    let target = (extra.target || "").trim(), value = extra.value;
    if (!target) {
      const m = /^(\S+)\s+([\s\S]*)$/.exec(arg.trim());
      if (!m) throw new Error("select takes <target> <option>");
      target = m[1]; value = m[2];
    }
    const res = await evaluate(t, `(() => {
      const found = ${RESOLVE_JS(target)};
      if (found.error) return { error: found.error };
      const el = found.el;
      if (el.tagName !== "SELECT") return { error: "target is not a <select>" };
      const q = ${JSON.stringify(String(value ?? "").trim())}, ql = q.toLowerCase();
      const opt = [...el.options].find((o) => o.value === q || o.text.trim() === q || o.text.trim().toLowerCase().includes(ql));
      if (!opt) return { error: "no option matches " + q + " (available: " + [...el.options].map((o) => o.text.trim()).join(", ") + ")" };
      el.value = opt.value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { picked: opt.text.trim() };
    })()`);
    if (res?.error) throw new Error(res.error);
    return { text: `selected "${res.picked}" in ${target}` };
  }
  if (cmd === "scroll") {
    const parts = arg.trim().split(/\s+/).filter(Boolean);
    const dir = (extra.direction || parts[0] || "down").toLowerCase();
    const px = Math.min(5000, Math.max(10, Number(extra.px ?? parts[1]) || 400));
    const target = extra.target || parts[2] || "";
    const [x, y] = target ? await targetPoint(t, target) : [Math.round(t.w / 2), Math.round(t.h / 2)];
    const dx = dir === "left" ? -px : dir === "right" ? px : 0;
    const dy = dir === "up" ? -px : dir === "down" ? px : 0;
    if (!dx && !dy) throw new Error("scroll direction must be up, down, left, or right");
    await call(t, "Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: dx, deltaY: dy });
    await settle(250);
    return { text: `scrolled ${dir} ${px}px` };
  }
  if (cmd === "back" || cmd === "forward" || cmd === "fwd") {
    const h = (await call(t, "Page.getNavigationHistory")).result;
    const e = h?.entries?.[h.currentIndex + (cmd === "back" ? -1 : 1)];
    if (!e) throw new Error(cmd === "back" ? "cannot go back" : "cannot go forward");
    const loaded = waitLoad(t, 3000);
    await call(t, "Page.navigateToHistoryEntry", { entryId: e.id });
    await loaded;
    await settle(200);
    await look(t);
    return { text: `navigated ${cmd === "back" ? "back" : "forward"} — now ${t.url}` };
  }
  if (cmd === "reload") {
    const loaded = waitLoad(t, 4000);
    await call(t, "Page.reload");
    await loaded;
    await settle(250);
    await look(t);
    return { text: `reloaded ${t.url}` };
  }
  if (cmd === "eval") {
    const expr = (extra.value || arg || "").trim();
    if (!expr) throw new Error("eval takes a JavaScript expression");
    const v = await evaluate(t, expr);
    const out = v === undefined ? "undefined" : typeof v === "string" ? v : JSON.stringify(v, null, 2);
    return { text: out.slice(0, 20_000) + (out.length > 20_000 ? "\n[cut at 20000 characters]" : "") };
  }
  if (cmd === "console") {
    const lines = t.logs.map((l) => `[${l.level}] ${l.text}`);
    if (extra.clear || arg.trim() === "clear") t.logs.length = 0;
    return { text: lines.length ? lines.join("\n") : "(no console logs captured)" };
  }
  if (cmd === "wait") {
    const q = (extra.target || extra.value || arg || "").trim();
    if (!q) throw new Error("wait takes milliseconds or a selector/@e1/text=...");
    if (/^\d+$/.test(q)) {
      const ms = Math.min(15_000, Math.max(50, Number(q)));
      await Bun.sleep(ms);
      return { text: `waited ${ms}ms` };
    }
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const ok = await evaluate(t, `(() => { const found = ${RESOLVE_JS(q)}; if (found.error) return false; const r = found.el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })()`).catch(() => false);
      if (ok) return { text: `found ${q}` };
      await Bun.sleep(200);
    }
    throw new Error(`timed out waiting for ${q}`);
  }
  if (cmd === "resize") {
    const parts = arg.trim().split(/\s+/);
    const w = Number(extra.width ?? parts[0]), h = Number(extra.height ?? parts[1]);
    const mobile = extra.mobile ?? (parts[2] === "mobile" || parts[2] === "true");
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 200 || h < 150) throw new Error("resize takes <width> <height> [mobile]");
    if (t.desk) await call(t, "Emulation.setDeviceMetricsOverride", { width: Math.round(w), height: Math.round(h), deviceScaleFactor: 1, mobile: !!mobile });
    else await size(t, w, h, 1, !!mobile);
    return { text: `viewport: ${Math.round(w)}x${Math.round(h)}${mobile ? " (mobile)" : ""}` };
  }
  throw new Error("commands: open <url> | snapshot | read | text <target> | html [target] | info | shot | click <target> | fill <target> <value> | type <text> | key <key> | hover <target> | select <target> <opt> | scroll <dir> [px] | back | forward | reload | eval <js> | console [clear] | wait <ms|target> | resize <w> <h> [mobile]");
}
export async function agentDo(id: string, url: string, cmd: string, arg: string): Promise<string> {
  return (await agentDoRich(id, url, cmd, arg)).text;
}
export const tabInfo = (id: string) => { const t = tabs.get(id); return t ? { url: t.url, title: t.title } : null; };

// Idle tabs close, and the browser once it has none.
setInterval(() => {
  const now = Date.now();
  for (const t of tabs.values()) if (!t.subs.size && now - t.used > IDLE) {
    if (!t.desk) fetch(`${t.ws.url.replace(/^ws(s?):\/\/([^/]+).*$/, "http$1://$2")}/json/close/${t.target}`).catch(() => {});
    drop(t);
  }
  if (tabs.size) lastTab = now;
  else if (proc && now - lastTab > IDLE) { proc.kill(); proc = null; base = null; }
}, 60_000).unref?.();

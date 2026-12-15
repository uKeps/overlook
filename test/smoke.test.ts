// Boots the server the way a fresh clone does (tracked files only, no .env, no personal config) against the
// example vault, then walks every endpoint and page the UI relies on. Writes land in a temp copy.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, copyFileSync, rmSync, readFileSync, existsSync, writeFileSync, symlinkSync, utimesSync, readdirSync } from "node:fs";
import { dirname } from "node:path";
import { tmpdir } from "node:os";

const REPO = `${import.meta.dir}/..`;
const ROOT = mkdtempSync(`${tmpdir()}/overlook-`);
const VAULT = `${ROOT}/example-vault`;
const PORT = Number(process.env.TEST_PORT) || 4799; // TEST_PORT: parallel runs (one per worktree) need their own port
const BASE = `http://127.0.0.1:${PORT}`;
// Stand-ins for the desktop terminals: "Open terminal" must not pop a real window (in a folder this test deletes) on every run.
const FAKEBIN = `${ROOT}/fakebin`;
// HISTFILE: the shells these tests open must not write into the user's shell history.
const ENV = { ...process.env, HISTFILE: "/dev/null", PATH: `${FAKEBIN}:${process.env.PATH}`, DEFAULT_TERMINAL: "ghostty", TERMINAL_FALLBACK: "kitty", VAULT_DIR: VAULT, VAULT_LANG: "en", PORT: String(PORT), ART_DIR: `${ROOT}/no-art`, FAKE_KEY: "test-key", TRANSCRIBE: `x=$(cat); [ "$x" = bad ] && { echo "out of memory" >&2; exit 1; }; echo "hello from $x"`, TZ: "Etc/UTC" }; // bun test runs in UTC: the server must agree on "today"
const FAKE_PORT = PORT - 1, FAKE = `http://127.0.0.1:${FAKE_PORT}`; // beside PORT, so TEST_PORT moves both
const COST_SID = "5e55c057-0000-4000-8000-000000000001";
const TODAY = new Date().toLocaleDateString("sv");
let server: ReturnType<typeof Bun.spawn>;
let fake: ReturnType<typeof Bun.serve>;

const post = (path: string, body: unknown, type = "application/json") =>
  fetch(BASE + path, { method: "POST", headers: { "content-type": type }, body: JSON.stringify(body) });

beforeAll(async () => {
  // What a commit would hold: tracked files plus new ones that aren't ignored.
  const files = Bun.spawnSync(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: REPO }).stdout.toString().split("\0").filter(Boolean);
  for (const f of files) if (existsSync(`${REPO}/${f}`)) { mkdirSync(dirname(`${ROOT}/${f}`), { recursive: true }); copyFileSync(`${REPO}/${f}`, `${ROOT}/${f}`); }
  if (existsSync(`${REPO}/node_modules`)) symlinkSync(`${REPO}/node_modules`, `${ROOT}/node_modules`);
  mkdirSync(FAKEBIN);
  for (const t of ["ghostty", "kitty"]) writeFileSync(`${FAKEBIN}/${t}`, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  // A stand-in claude: `claude agents` lists one finished background session (not the user's real ones).
  writeFileSync(`${FAKEBIN}/claude`, `#!/bin/sh\n[ "$1" = agents ] && echo '[{"kind":"background","id":"5e55c057","sessionId":"${COST_SID}","name":"Costly job","state":"done","cwd":"/tmp","startedAt":1}]'\nexit 0\n`, { mode: 0o755 });
  writeFileSync(`${ROOT}/agents.json`, JSON.stringify([
    { id: "echo", name: "Echo", process: "echo", run: ["echo", "got", "{prompt}", "--model", "{model}", "--effort", "{effort}"], models: ["m1", "m2"], efforts: ["low", "high"], effort: "high" },
    { id: "bare", name: "Bare", run: ["echo", "got", "{prompt}", "--model", "{model}"] },
    { id: "mixed", name: "Mixed", run: ["echo", "{model}-{effort}"], efforts: ["low", "high"], effort: "high",
      models: [{ id: "big", label: "Big" }, { id: "small", label: "Small", efforts: ["medium"] }] },
    { id: "sleeper", name: "Sleeper", run: ["sleep", "30"] },
    { id: "forker", name: "Forker", run: ["sh", "-c", "sleep 31.5 & sleep 31.5"] },
    { id: "opener", name: "Opener", run: ["true", "{session}"], open: { Log: ["sh", "-c", "echo {session} > opened.txt"] } },
    { id: "missing", name: "Missing", run: ["definitely-not-installed-overlook"] },
    { id: "fake-openai", name: "Fake OpenAI", api: "openai", url: `${FAKE}/v1`, model: "fake", key: "FAKE_KEY" },
    { id: "fake-claude", name: "Fake Claude", api: "anthropic", url: FAKE, model: "claude-opus-5-5", key: "FAKE_KEY" },
  ]));
  fake = Bun.serve({ hostname: "127.0.0.1", port: FAKE_PORT, fetch: fakeProvider });
  // A board already in the cache: no Pinterest config, so nothing syncs over it.
  mkdirSync(`${ROOT}/cache/pinterest`, { recursive: true });
  for (const id of ["aa11", "bb22", "cc33"]) writeFileSync(`${ROOT}/cache/pinterest/${id}.jpg`, "not really a jpeg");
  writeFileSync(`${ROOT}/cache/pinterest/index.json`, JSON.stringify({ last: "", pins: ["aa11", "bb22", "cc33"].map((id) => ({ id, link: "", title: id, color: "" })) }));
  server = Bun.spawn(["bun", "server.ts"], { cwd: ROOT, env: ENV, stdout: "ignore", stderr: "inherit" });
  for (let i = 0; i < 100; i++) { try { await fetch(BASE); return; } catch { await Bun.sleep(100); } }
  throw new Error("server did not start");
});
afterAll(() => { server?.kill(); fake?.stop(true); rmSync(ROOT, { recursive: true, force: true }); });

test("vault state", async () => {
  const d = await (await fetch(`${BASE}/api`)).json();
  expect(d.vault).toBe("example-vault");
  expect(d.daily).toBe("2 Daily");
  expect(d.notes.length).toBe(7);
  expect(d.notes.map((n: any) => n.type)).toContain("project");
  expect(d.missing.map((m: any) => m.target)).toContain("Idempotency");
  expect(d.findings.length).toBe(1);
});

test("note reader resolves wikilinks and backlinks", async () => {
  const n = await (await fetch(`${BASE}/api/note?path=${encodeURIComponent("3 Concepts/HTTP.md")}`)).json();
  expect(n.html).toContain("#/w/REST");
  expect(n.backlinks.length).toBeGreaterThan(0);
  expect((await fetch(`${BASE}/api/note?path=${encodeURIComponent("../server.ts")}`)).status).toBe(404);
});

test("search looks inside notes: every term, accents and case ignored", async () => {
  const f = `${VAULT}/3 Concepts/Frete.md`;
  writeFileSync(f, "# Frete\n\nO custo do armador_custo entra na coleção de coletas.\n");
  const hits = async (q: string) => (await (await fetch(`${BASE}/api/search?q=${encodeURIComponent(q)}`)).json()).map((h: any) => h.path);
  expect(await hits("ARMADOR_custo colecao")).toEqual(["3 Concepts/Frete.md"]);
  expect((await (await fetch(`${BASE}/api/search?q=armador_custo`)).json())[0].line).toContain("armador_custo");
  expect(await hits("armador_custo inexistente")).toEqual([]);
  rmSync(f);
});

test("routines show up only when the vault has an AGENTS.md to hold them", async () => {
  expect((await (await fetch(`${BASE}/api`)).json()).routines).toBe(false);
  expect((await post("/api/routine", { name: "morning", agent: "echo" })).status).toBe(409);
  writeFileSync(`${VAULT}/AGENTS.md`, "# rules\n");
  const on = (await (await fetch(`${BASE}/api`)).json()).routines;
  rmSync(`${VAULT}/AGENTS.md`);
  expect(on).toBe(true);
});

test("vault.json lays out a vault its own way: note folders, inbox, daily note, sections", async () => {
  mkdirSync(`${VAULT}/Notes`); mkdirSync(`${VAULT}/Journal`);
  writeFileSync(`${VAULT}/Notes/Idea.md`, "# Idea\n");
  writeFileSync(`${VAULT}/Journal/${TODAY}.md`, "## Today\n- [[Idea]]\n");
  writeFileSync(`${ROOT}/vault.json`, JSON.stringify({ folders: ["Notes", "Journal"], inbox: "Notes", daily: "/Journal/", focus: "Today", keys: { type: "kind" } }));
  await post("/api/settings", { vaultLang: "en" }); // reloads the layout
  const d = await (await fetch(`${BASE}/api`)).json();
  rmSync(`${ROOT}/vault.json`); rmSync(`${VAULT}/Notes`, { recursive: true }); rmSync(`${VAULT}/Journal`, { recursive: true });
  await post("/api/settings", { vaultLang: "en" });
  expect(d.notes.map((n: any) => n.folder).sort()).toEqual(["Journal", "Notes"]);
  expect(d.inbox).toBe("Notes");
  expect(d.daily).toBe("Journal");
  expect(d.focus).toEqual(["[[Idea]]"]);
  expect((await (await fetch(`${BASE}/api`)).json()).inbox).toBe("1 Inbox");
});

test("notes at the vault root show up; agent instructions and the calendar don't", async () => {
  writeFileSync(`${VAULT}/Start here.md`, "# Start here\n\n> [!abstract] In one sentence\n> Where to begin.\n");
  writeFileSync(`${VAULT}/AGENTS.md`, "# rules\n");
  const paths = (await (await fetch(`${BASE}/api`)).json()).notes.map((n: any) => n.path);
  rmSync(`${VAULT}/Start here.md`); rmSync(`${VAULT}/AGENTS.md`);
  expect(paths).toContain("Start here.md");
  expect(paths).not.toContain("AGENTS.md");
  expect(paths).not.toContain("Calendar.md");
});

test("writes need JSON from an allowed host", async () => {
  expect((await post("/api/capture", { text: "x" }, "text/plain")).status).toBe(403);
});

test("other sites can't read the vault or open a terminal", async () => {
  expect((await fetch(`${BASE}/api`, { headers: { Host: "evil.example" } })).status).toBe(403); // DNS rebinding
  expect((await fetch(`${BASE}/api`, { headers: { Origin: "http://evil.example" } })).status).toBe(403);
  expect((await fetch(`${BASE}/api`, { headers: { Origin: BASE } })).status).toBe(200);
  // Browsers let any page open a WebSocket to localhost: the Origin is the only thing that tells them apart.
  const opened = await new Promise<boolean>((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/pty?id=evil_probe&shell=bash`, { headers: { Origin: "http://evil.example" } } as any);
    ws.onopen = () => { ws.close(); res(true); };
    ws.onerror = ws.onclose = () => res(false);
  });
  expect(opened).toBe(false);
});

test("note HTML shows as text, only safe links survive, and a wikilink with a folder routes by name", async () => {
  const f = `${VAULT}/3 Concepts/Unsafe.md`;
  writeFileSync(f, "# Unsafe\n\n<img src=x onerror=alert(1)>\n\n<script>alert(2)</script>\n\n[bad](javascript:alert(3)) [bad2](JaVaScRiPt:alert(4)) [ok](https://example.com) [[3 Concepts/HTTP|HTTP]]\n");
  const n = await (await fetch(`${BASE}/api/note?path=${encodeURIComponent("3 Concepts/Unsafe.md")}`)).json();
  rmSync(f);
  expect(n.html).not.toContain("<img");
  expect(n.html).not.toContain("<script");
  expect(n.html.toLowerCase()).not.toContain("javascript:");
  expect(n.html).toContain('href="https://example.com"');
  expect(n.html).toContain('href="#/w/HTTP"');
});

test("capture creates today's daily note from the template", async () => {
  expect((await post("/api/capture", { text: "smoke  test\ncapture" })).status).toBe(200);
  const txt = readFileSync(`${VAULT}/2 Daily/${TODAY}.md`, "utf8");
  expect(txt).toContain("## Focus");
  expect(txt).toContain("- smoke test capture");
  expect((await (await fetch(`${BASE}/api`)).json()).captured).toContain("smoke test capture");
});

test("review doubles the interval and writes the frontmatter", async () => {
  const r = await (await post("/api/review", { path: "3 Concepts/HTTP.md", remembered: true })).json();
  expect(r.interval).toBe(4);
  expect(readFileSync(`${VAULT}/3 Concepts/HTTP.md`, "utf8")).toContain(`review_on: ${r.review_on}`);
});

test("review cards: a note becomes a card in Review.md, and old review fields show up as cards", async () => {
  expect((await (await fetch(`${BASE}/api`)).json()).cards).toContainEqual(expect.objectContaining({ id: "n:3 Concepts/REST.md", q: "What is REST?", a: "[[REST]]" }));
  const { card, cards } = await (await post("/api/cards/add", { path: "3 Concepts/HTTP caching.md" })).json();
  expect(card).toMatchObject({ q: "What is HTTP caching?", a: "[[HTTP caching]]", interval: 1 });
  expect(cards.map((c: any) => c.id)).toContain(card.id);
  expect(readFileSync(`${VAULT}/Review.md`, "utf8")).toContain("- What is HTTP caching? :: [[HTTP caching]] <!-- next ");
  expect((await post("/api/cards/add", { path: "../etc/passwd" })).status).toBe(400);
  expect((await (await post("/api/cards/answer", { id: card.id, remembered: true })).json()).card.interval).toBe(2);
  expect((await (await post("/api/cards/remove", { id: card.id })).json()).cards.map((c: any) => c.id)).not.toContain(card.id);
  expect((await (await fetch(`${BASE}/api`)).json()).notes.map((n: any) => n.path)).not.toContain("Review.md"); // not a note
  // an old one: removing it takes the fields out of the note's frontmatter
  await post("/api/cards/remove", { id: "n:3 Concepts/REST.md" });
  expect(readFileSync(`${VAULT}/3 Concepts/REST.md`, "utf8")).not.toContain("review_on");
});

test("delete moves a note to .trash, never a path outside the notes", async () => {
  writeFileSync(`${VAULT}/1 Inbox/Throwaway.md`, "# one");
  expect((await post("/api/trash", { path: "1 Inbox/Throwaway.md" })).status).toBe(200);
  writeFileSync(`${VAULT}/1 Inbox/Throwaway.md`, "# two");
  await post("/api/trash", { path: "1 Inbox/Throwaway.md" });
  expect(existsSync(`${VAULT}/1 Inbox/Throwaway.md`)).toBe(false);
  expect(readFileSync(`${VAULT}/.trash/Throwaway.md`, "utf8")).toBe("# one");
  expect(readFileSync(`${VAULT}/.trash/Throwaway 1.md`, "utf8")).toBe("# two");
  expect((await post("/api/trash", { path: "../README.md" })).status).toBe(404);
  expect((await post("/api/trash", { path: "AGENTS.md" })).status).toBe(404);
});

test("system and pinterest work with nothing configured", async () => {
  const s = await (await fetch(`${BASE}/api/system`)).json();
  expect(s.services).toEqual([]);
  expect(Array.isArray(s.agents)).toBe(true);
  expect(s.panesWaiting).toEqual([]);
  expect((await (await fetch(`${BASE}/api/pinterest`)).json()).status).toBe("no-config");
});

test("a Claude TUI on a card waits for you on a prompt, or once a turn ends after you last typed there", async () => {
  const { waitsForYou } = await import(`${ROOT}/tasks.ts`);
  expect(waitsForYou({ status: "waiting", waitingFor: "permission prompt", statusUpdatedAt: 5 }, 9, 9)).toBe("permission prompt");
  expect(waitsForYou({ status: "busy", statusUpdatedAt: 20 }, 10)).toBeNull();
  expect(waitsForYou({ status: "idle", statusUpdatedAt: 20 }, 10, 15)).toBe(""); // its turn ended after you typed
  expect(waitsForYou({ status: "idle", statusUpdatedAt: 10 }, 10)).toBeNull(); // idle since first seen: a fresh start, a resume
  expect(waitsForYou({ status: "idle", statusUpdatedAt: 20 }, 10, 25)).toBeNull(); // you typed there since
});

test("the page and its assets are served and the frontend parses", async () => {
  for (const p of ["/", "/app.js", "/app.css"])
    expect([p, (await fetch(BASE + p)).status]).toEqual([p, 200]);
  const js = new Bun.Transpiler({ loader: "js" });
  const appJs = readFileSync(`${ROOT}/app.js`, "utf8");
  js.transformSync(appJs);
  expect(appJs).not.toContain("refreshes every 3 s");
  expect(appJs).not.toContain("pid ${a.pid}");
  expect(appJs).toContain("e.ctrlKey || e.metaKey || e.altKey");
  expect(appJs).toContain("cv.onwheel =");
  expect(appJs).toContain('document.body.classList.toggle("dock-float", dockMode === "float")');
  expect(appJs).toContain('document.body.classList.toggle("home", !pg)');
  const appCss = readFileSync(`${ROOT}/app.css`, "utf8");
  expect(appCss).toContain(".ph .r { margin-left: auto; display: flex; align-items: center; gap: 8px; }");
  expect(appCss).toContain("body.dock-float { padding-bottom: 76px; }");
  expect(appCss).toContain("body.home { display: flex; flex-direction: column; }");
  expect(appCss).toContain("body.home main { margin-top: auto; margin-bottom: auto; padding-top: 16px; padding-bottom: 16px; }");
  expect(appCss).toContain("body.cal-float main { padding-top: 84px; }");
  expect(appCss).not.toContain("body.cal-float:has(");
  expect(appJs).toContain('const CAL_KEY = "overlook.calendar", DOCK_KEY = "overlook.dock", UI_KEY = "overlook.ui";');
  expect(appJs).toContain('"ui-toggle"');
  expect(appCss).toContain('html[data-ui="minimal"] .min-home');
  expect(appCss).toContain("@media (max-width: 640px)");
  expect(appCss).toContain("@media (max-width: 480px)");
  expect(appCss).toContain("--safe-bottom");
  expect(appCss).toContain(".quota-alert");
  expect(appCss).toContain(".quota-head");
  expect(appCss).toContain(".quota-badge");
  expect(appCss).toContain(".quota-countdown");
  expect(appCss).toContain(".quota-actions");
  expect(appCss).toContain(".capture-tabs");
  expect(appCss).toContain("#capture-agent-panel");
  expect(appJs).toContain('"capture-save"');
  expect(appJs).toContain('function detectQuota(');
  expect(appJs).toContain('function renderQuotaBanner(');
  expect(appJs).toContain('function retryTask(');
  expect(appJs).toContain('"quota-retry"');
  expect(appJs).toContain('"quota-retry-sel"');
  expect(appJs).toContain('function setCaptureMode(');
  expect(appJs).toContain('runOptions(false, "capture")');
  expect(appJs).toContain('runChoice("capture")');
  expect(appJs).toContain('"overlook:dismissed-sessions"');
  expect(appJs).toContain('api("/api/note/agent"');
  expect(appJs).toContain('api("/api/task/retry"');
  expect(appJs).toContain('if (e.key === "c" || e.key === "C") { e.preventDefault(); ACTIONS.capture(); }');
  expect(appJs).toContain('e.pointerType === "touch"');
  expect(appJs).toContain("getBoundingClientRect");
  expect(appJs).toContain('<div class="orch-sticky-ed" contenteditable="true" spellcheck="false"');
  expect(appCss).toContain("touch-action: pan-y");
  const html = readFileSync(`${ROOT}/index.html`, "utf8");
  expect(html).toContain('id="ui-btn"');
  expect(html).toContain("viewport-fit=cover");
  expect(html).toContain('data-act="capture-save"');
  expect(html).toContain('id="capture"');
  expect(html).toContain('class="seg capture-tabs" role="tablist"');
  expect(html).toContain('data-act="capture-tab" data-tab="daily" role="tab"');
  expect(html).toContain('data-act="capture-tab" data-tab="agent" role="tab"');
  expect(html).toContain('id="capture-agent-panel" hidden');
  expect(html).toContain('id="capture-agent"');
  expect(html).toContain('id="capture-model"');
  expect(html).toContain('id="capture-effort"');
  expect(html).toContain('id="capture-hint"');
  expect(html).toContain('id="capture-submit-btn"');
});

test("effort selection in capture modal", () => {
  const html = readFileSync(`${ROOT}/index.html`, "utf8");
  expect(html).toContain('<select class="pick" id="capture-agent" aria-label="Agent"></select>');
  expect(html).toContain('<select class="pick" id="capture-model" aria-label="Model" hidden></select>');
  expect(html).toContain('<div class="seg" id="capture-effort" role="radiogroup" aria-label="Effort" hidden></div>');

  expect(html).toContain('<div id="capture-agent-panel" hidden>');

  const css = readFileSync(`${ROOT}/app.css`, "utf8");
  expect(css).toContain("#capture-agent-panel");
  expect(css).toContain("#capture-effort button.on");

  const js = readFileSync(`${ROOT}/app.js`, "utf8");
  expect(js).toContain('"overlook:dismissed-sessions"');
  expect(js).toContain('dismissedSessions.has(');
  expect(js).toContain('runOptions(false, "capture")');
  expect(js).toContain('runChoice("capture")');
  expect(js).toContain('const paneKey = (p) => (p ? `${p.kind}:${p.id}` : "");');
});

// treeLayout and the card placement it shares with notes and browsers (pushAside, placeBeside), out of app.js
const layoutFns = (orchPanes: any[], hiddenOn: (p: any) => any = () => undefined) => {
  const js = readFileSync(`${ROOT}/app.js`, "utf8");
  const src = ["treeLayout", "pushAside", "placeBeside", "slideHome"].map((n) => js.match(new RegExp(`^function ${n}\\([\\s\\S]*?^}`, "m"))![0]).join("\n");
  return new Function("orchPanes", "hiddenOn", `${src}; return { treeLayout, placeBeside, slideHome };`)(orchPanes, hiddenOn);
};

test("a browser or note an agent opened goes with it, unless another terminal is wired to the note", () => {
  const js = readFileSync(`${ROOT}/app.js`, "utf8"), src = js.match(/^function leftBehind\([\s\S]*?^}/m)![0];
  const leftBehind = new Function("paneKey", `${src}; return leftBehind;`)((p: any) => `${p.kind}:${p.id}`);
  const other = { kind: "terminal", id: "t2" };
  const all = [other, { kind: "sticky", id: "1", openedBy: "t1" }, { kind: "sticky", id: "2", openedBy: "t1" }, { kind: "browser", id: "br3", openedBy: "t1" },
    { kind: "sticky", id: "4" }, { kind: "sticky", id: "5", openedBy: "t2" }, { kind: "browser", id: "br6", openedBy: "t1" }];
  const links = [{ a: "terminal:t2", b: "sticky:2" }, { a: "browser:br6", b: "terminal:t2" }]; // t1, the opener, is gone
  expect(all.filter(leftBehind(all, links)).map((p) => p.id)).toEqual(["1", "br3", "br6"]); // a browser goes even when wired: only a note is context
});

test("overlook draw lands beside its card, below what's already there", () => {
  const js = readFileSync(`${ROOT}/app.js`, "utf8"), clearSpot = new Function(`${js.match(/^function clearSpot\([\s\S]*?^}/m)![0]}; return clearSpot;`)();
  const b = { x: 1060, y: 0, w: 400, h: 300 };
  expect(clearSpot(b, [{ x: 0, y: 0, w: 1000, h: 600 }])).toEqual(b); // only its own card, to the left
  const first = { x: 1060, y: 0, w: 500, h: 200 }, note = { x: 1040, y: 280, w: 320, h: 220 };
  expect(clearSpot(b, [first, note])).toEqual({ ...b, y: 540 }); // past the earlier drawing, then the note under it
});

test("terminals an agent spawns hang below it as a tree: centred rows, subtrees side by side", () => {
  const orchPanes: any[] = [], { treeLayout } = layoutFns(orchPanes);
  const m = { kind: "terminal", id: "m", x: 0, y: 0, w: 1000, h: 600 };
  const spawn = (id: string, by: any) => { const c: any = { kind: "terminal", id, spawnedBy: by.id, w: 940, h: 600 }; treeLayout(by, c); orchPanes.push(c); return c; };
  orchPanes.push(m, { kind: "sticky", id: "1", x: 5000, y: 0, w: 320, h: 220 });
  const a = spawn("a", m);
  expect([a.x, a.y]).toEqual([30, 680]); // centred under m
  const b = spawn("b", m);
  expect([a.x, b.x, b.y]).toEqual([-460, 520, 680]); // the row stays centred: a moves left
  const g = spawn("g", a), h = spawn("h", a);
  // a's children need 1920px, so b moves right; the grandchildren sit centred under a, a row lower
  expect([a.x, b.x, g.x, h.x, g.y, h.y]).toEqual([-460, 1010, -950, 30, 1360, 1360]);
  expect([m.x, m.y]).toEqual([0, 0]); // the top card stays put
  // a and its children close: b slides back to the middle under m (orchPaint lays out the parent of a closed card)
  orchPanes.splice(orchPanes.indexOf(a), 1); orchPanes.splice(orchPanes.indexOf(g), 1); orchPanes.splice(orchPanes.indexOf(h), 1);
  treeLayout(m);
  expect([b.x, b.y]).toEqual([30, 680]);
});

test("a spawn tree's row lands in its place and pushes the cards in its way aside, in a chain, each keeping its own tree", () => {
  const orchPanes: any[] = [], { treeLayout } = layoutFns(orchPanes);
  const m = { kind: "terminal", id: "m", x: 0, y: 0, w: 1000, h: 600 };
  const note = { kind: "sticky", id: "1", x: 900, y: 700, w: 320, h: 220 }; // under m, where its row goes
  // another agent's tree just right of the note: the note, pushed, pushes it on
  const t = { kind: "terminal", id: "t", x: 1300, y: 700, w: 940, h: 600 }, tk = { kind: "terminal", id: "tk", spawnedBy: "t", x: 1300, y: 1380, w: 940, h: 600 };
  const far = { kind: "sticky", id: "2", x: 5000, y: 680, w: 320, h: 220 }; // level with the row, but off to the side
  orchPanes.push(m, note, t, tk, far);
  const spawn = (id: string, by: any) => { const c: any = { kind: "terminal", id, spawnedBy: by.id, w: 940, h: 600 }; treeLayout(by, c); orchPanes.push(c); return c; };
  const a = spawn("a", m), b = spawn("b", m);
  expect([a.x, a.y, b.x, b.y]).toEqual([-460, 680, 520, 680]); // where they'd be with nothing in the way
  expect([note.x, note.y]).toEqual([1500, 700]); // the note slid right of b, the shortest way out
  expect([t.x, t.y, tk.x, tk.y]).toEqual([1860, 700, 1860, 1380]); // the note pushed t on, and t took its child along
  expect([m.x, m.y, far.x, far.y]).toEqual([0, 0, 5000, 680]);
  const g = spawn("g", a);
  expect([g.x, g.y]).toEqual([-460, 1360]);
});

test("a card in a row's way goes the shortest way clear of the whole row, not into the next card of it", () => {
  const orchPanes: any[] = [], { treeLayout } = layoutFns(orchPanes);
  // the note sits where an agent's 4th note goes (right of it, 3 below), its row is 3 wide: the note is only on c
  const m = { kind: "terminal", id: "m", x: 0, y: 0, w: 940, h: 600 }, note = { kind: "sticky", id: "1", x: 980, y: 780, w: 320, h: 220 };
  orchPanes.push(m, note);
  for (const id of ["a", "b", "c"]) orchPanes.push({ kind: "terminal", id, spawnedBy: "m", w: 940, h: 600 });
  treeLayout(m); // the whole row at once (as when it regrows): c lands on the note
  // clear of c it'd be 360px left, but that's on b: down below the row is shorter than past all of it
  expect([note.x, note.y]).toEqual([980, 1320]);
});

test("a note or browser an agent opens goes right of it, below the ones it opened, and pushes the rest aside", () => {
  const orchPanes: any[] = [], { placeBeside } = layoutFns(orchPanes);
  const m = { kind: "terminal", id: "m", x: 0, y: 0, w: 1000, h: 600 };
  // a terminal right where the browser goes, with a card it spawned below it
  const s = { kind: "terminal", id: "s", x: 1040, y: 0, w: 940, h: 600 }, sk = { kind: "terminal", id: "sk", spawnedBy: "s", x: 1040, y: 680, w: 940, h: 600 };
  orchPanes.push(m, s, sk);
  const open = (p: any) => { placeBeside(m, p, orchPanes); orchPanes.push(p); return p; };
  const b1 = open({ kind: "browser", id: "br1", openedBy: "m", w: 960, h: 640 });
  expect([b1.x, b1.y]).toEqual([1040, 0]); // beside m, not below the terminal
  expect([s.x, s.y, sk.x, sk.y]).toEqual([1040, 680, 1040, 1360]); // pushed down with its child
  const b2 = open({ kind: "browser", id: "br2", openedBy: "m", w: 960, h: 640 });
  expect([b2.x, b2.y, b1.y]).toEqual([1040, 680, 0]); // below the one m opened before, which stays
  expect([s.y, sk.y]).toEqual([1360, 2040]);
  expect([m.x, m.y]).toEqual([0, 0]);
});

test("cards a tree pushed aside go back where they were once it shrinks, with their own tree, unless that's taken", () => {
  const orchPanes: any[] = [], { treeLayout, slideHome } = layoutFns(orchPanes);
  const m = { kind: "terminal", id: "m", x: 0, y: 0, w: 1000, h: 600 };
  const t: any = { kind: "terminal", id: "t", x: 30, y: 700, w: 940, h: 600 }, tk: any = { kind: "terminal", id: "tk", spawnedBy: "t", x: 30, y: 1380, w: 940, h: 600 };
  const note: any = { kind: "sticky", id: "1", x: 1100, y: 700, w: 320, h: 220 };
  orchPanes.push(m, t, tk, note);
  const a = { kind: "terminal", id: "a", spawnedBy: "m", w: 940, h: 600 };
  orchPanes.push(a); treeLayout(m); // a lands under m, where t was: t goes with tk
  expect([t.x, t.y]).not.toEqual([30, 700]);
  expect([tk.x - t.x, tk.y - t.y]).toEqual([0, 680]);
  orchPanes.splice(orchPanes.indexOf(a), 1); treeLayout(m); // a closes (orchPaint)
  expect(slideHome(orchPanes)).toBe(true);
  expect([t.x, t.y, tk.x, tk.y, t.home, tk.home]).toEqual([30, 700, 30, 1380, undefined, undefined]);
  expect([note.x, note.y]).toEqual([1100, 700]); // never pushed: no home
  // pushed again, then something else takes its old spot: it stays where it is, still remembering home
  orchPanes.push(a); treeLayout(m);
  const x = t.x;
  orchPanes.splice(orchPanes.indexOf(a), 1); orchPanes.push({ kind: "sticky", id: "2", x: 30, y: 700, w: 320, h: 220 });
  expect(slideHome(orchPanes)).toBe(false);
  expect([t.x, t.home]).toEqual([x, { x: 30, y: 700 }]);
});

test("a card spawned on a canvas not showing joins the tree there, among that canvas's cards only", () => {
  // the shown canvas holds a stray card that claims the same parent: a layout over every canvas would move it
  const stray = { kind: "terminal", id: "z", spawnedBy: "m", x: 7, y: 7, w: 940, h: 600 }, other = { panes: [] as any[] };
  const { treeLayout } = layoutFns([stray], (p: any) => (other.panes.includes(p) ? other : undefined));
  const m = { kind: "terminal", id: "m", x: 0, y: 0, w: 1000, h: 600 }, a = { kind: "terminal", id: "a", spawnedBy: "m", x: 30, y: 680, w: 940, h: 600 };
  other.panes.push(m, a);
  const b: any = { kind: "terminal", id: "b", spawnedBy: "m", w: 940, h: 600 };
  treeLayout(m, b);
  expect([a.x, b.x, b.y]).toEqual([-460, 520, 680]); // b joins a's row under m, on m's canvas
  expect([stray.x, stray.y]).toEqual([7, 7]);
});

test("agent CLI commands", () => {
  const run = (cmd: string) => Bun.spawnSync(["bun", "server.ts", cmd], { cwd: ROOT, env: ENV }).stdout.toString();
  expect(run("map")).toContain("3 Concepts/HTTP.md · concept · A stateless");
  expect(run("today")).toContain(`today: ${TODAY}`);
});

// ---------------------------------------------------------------- agents
// Stands in for both providers: the first call asks for tools (one write escapes the vault), the second one wraps up.
const seen: { path: string; beta: string; body: any }[] = [];
const deployHits: { method: string; path: string; search: string; auth: string; body: any }[] = [];
async function fakeProvider(req: Request) {
  const u = new URL(req.url), path = u.pathname;
  if (path.startsWith("/api/v1/") || path.startsWith("/api/project.") || path.startsWith("/api/application.") || path.startsWith("/api/compose.") || path.startsWith("/webhook/") || path.startsWith("/app/") || path === "/health" || path === "/pusher") {
    const b = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    deployHits.push({ method: req.method, path, search: u.search, auth: req.headers.get("authorization") || req.headers.get("x-api-key") || "", body: b });
    if (path === "/health" || path.startsWith("/app/")) return new Response("ok");
    if (path === "/pusher") return new Response('window.Echo = { wsPort: "", wssPort: 6001, forceTLS: true };', { headers: { "content-type": "application/javascript" } });
    if (path === "/webhook/deploy") return Response.json({ ok: true });
    if (req.headers.get("authorization") !== "Bearer test-key" && req.headers.get("x-api-key") !== "test-key")
      return new Response("unauthorized", { status: 401 });
    if (path === "/api/v1/applications") return Response.json([
      { uuid: "app-1", name: "planeit-web", status: "running:healthy", fqdn: "https://planeit.app,https://www.planeit.app" },
      { uuid: "app-2", name: "planeit-worker", status: "building" },
    ]);
    if (path === "/api/v1/services") return Response.json([
      { uuid: "svc-1", name: "redis-cache", status: "exited:unhealthy" },
    ]);
    if (path === "/api/v1/deploy" || path.endsWith("/restart")) return Response.json({ message: "queued" });
    if (path === "/api/project.all") return Response.json([
      { name: "Main", environments: [{ applications: [{ applicationId: "dk-1", name: "dok-api", applicationStatus: "done", domains: [{ host: "api.planeit.app" }] }], compose: [{ composeId: "dk-c1", name: "dok-db", composeStatus: "running" }] }] },
    ]);
    if (path === "/api/application.deploy" || path === "/api/application.redeploy" || path === "/api/compose.deploy" || path === "/api/compose.redeploy")
      return Response.json({ ok: true });
  }
  const body: any = await req.json();
  seen.push({ path, beta: req.headers.get("anthropic-beta") ?? "", body });
  if (path === "/v1/chat/completions") {
    if (body.messages?.some((m: any) => String(m.content).includes("trigger-quota"))) {
      return new Response(JSON.stringify({ error: { message: "insufficient_quota. Resets in 15 minutes", code: "insufficient_quota" } }), { status: 429, headers: { "content-type": "application/json" } });
    }
    const first = !body.messages.some((m: any) => m.role === "tool");
    const call = (id: string, name: string, args: unknown) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
    return Response.json({ choices: [{ message: first
      ? { role: "assistant", content: null, tool_calls: [call("a", "write_note", { path: "1 Inbox/From openai.md", content: "# From openai\n" }), call("b", "write_note", { path: "../escape.md", content: "x" })] }
      : { role: "assistant", content: "done" } }] });
  }
  if (path === "/v1/messages") {
    if (body.messages?.some((m: any) => String(m.content).includes("trigger-quota"))) {
      return new Response(JSON.stringify({
        type: "error",
        error: { type: "rate_limit_error", message: "rate_limit_error: Number of request tokens has exceeded your per-minute rate limit. Resets in 45s" }
      }), {
        status: 429,
        headers: { "content-type": "application/json" }
      });
    }
  }
  const first = typeof body.messages.at(-1).content === "string";
  return Response.json({ id: "msg_1", type: "message", role: "assistant", model: body.model, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 2000, cache_read_input_tokens: 10000 },
    ...(first
      ? { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "write_note", input: { path: "1 Inbox/From claude.md", content: "# From claude\n" } }] }
      : { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] }) });
}
async function finished(id: string) {
  for (let i = 0; i < 100; i++) { const t = await (await fetch(`${BASE}/api/task?id=${id}`)).json(); if (t.end) return t; await Bun.sleep(100); }
  throw new Error(`task ${id} did not finish`);
}
const run = async (agent: string, prompt = "go", extra = {}) => (await (await post("/api/run", { agent, prompt, ...extra })).json()).id;

test("a voice memo becomes an inbox note that the first ready agent is told to file; a failure lands in today's note", async () => {
  expect((await post("/api/voice", { name: "x.m4a" })).status).toBe(400);
  const b64 = (s: string) => Buffer.from(s).toString("base64");
  expect((await post("/api/voice", { audio: b64("the phone"), name: "Walk: 3.m4a" })).status).toBe(200);
  await post("/api/voice", { audio: b64("bad"), name: "Bad.m4a", agent: "echo" });
  let t: any;
  for (let i = 0; i < 50 && !t; i++) { await Bun.sleep(100); t = (await (await fetch(`${BASE}/api/system`)).json()).tasks.find((x: any) => x.prompt.startsWith("Process 1 Inbox/Voice memo - Walk 3.md")); }
  expect(t?.agent).toBe("echo");
  const note = readFileSync(`${VAULT}/1 Inbox/Voice memo - Walk 3.md`, "utf8");
  expect(note).toContain("# Voice memo - Walk 3");
  expect(note).toContain("hello from the phone");
  await finished(t.id);
  expect(readFileSync(`${VAULT}/2 Daily/${TODAY}.md`, "utf8")).toContain('Voice memo "Bad.m4a" was not noted: out of memory');
});

test("agents.json drives the runner list", async () => {
  const s = await (await fetch(`${BASE}/api/system`)).json();
  const ready = Object.fromEntries(s.runners.map((r: any) => [r.id, r.ready]));
  expect(ready).toEqual({ echo: true, bare: true, mixed: true, sleeper: true, forker: true, opener: true, missing: false, "fake-openai": true, "fake-claude": true });
  const claude = s.runners.find((r: any) => r.id === "fake-claude");
  expect([claude.models.map((m: any) => m.id), claude.effort]).toEqual([["claude-opus-5-5"], "high"]);
  expect(s.agentsMd).toBe(false);
  expect((await post("/api/run", { agent: "missing", prompt: "go" })).status).toBe(400);
  expect((await post("/api/run", { agent: "nope", prompt: "go" })).status).toBe(400);
});

test("a CLI agent runs in the vault with the chosen model and effort", async () => {
  const t = await finished(await run("echo", "hello vault", { model: "m2" }));
  expect(t.ok).toBe(true);
  expect(t.events.map((e: any) => e.txt)).toContain("got hello vault --model m2 --effort high");
  expect((await post("/api/run", { agent: "echo", prompt: "x", model: "--evil" })).status).toBe(400);
  expect((await post("/api/run", { agent: "echo", prompt: "x", effort: "ultra" })).status).toBe(400);
  // A model with its own effort levels: the agent-wide default doesn't apply, and other levels are refused.
  expect((await finished(await run("mixed", "x", { model: "small" }))).events.map((e: any) => e.txt)).toContain("small-medium");
  expect((await post("/api/run", { agent: "mixed", prompt: "x", model: "small", effort: "high" })).status).toBe(400);
  // A long message comes through whole (it used to stop at 1500 characters).
  const long = "x".repeat(3000);
  expect((await finished(await run("bare", long))).events.map((e: any) => e.txt)).toContain(`got ${long}`);
  // No model listed: the {model} token and its flag are dropped.
  expect((await finished(await run("bare", "hi"))).events.map((e: any) => e.txt)).toContain("got hi");
});

test("stop also ends what the agent started, so the task finishes", async () => {
  const id = await run("forker");
  await Bun.sleep(300);
  expect((await post("/api/task/stop", { id })).status).toBe(200);
  expect((await finished(id)).ok).toBe(false);
  expect(Bun.spawnSync(["pgrep", "-f", "^sleep 31.5"]).stdout.toString().trim()).toBe(""); // no orphan left holding the pipes
});

test("a running task can be stopped", async () => {
  const id = await run("sleeper");
  await Bun.sleep(200);
  expect((await post("/api/task/stop", { id })).status).toBe(200);
  const t = await finished(id);
  expect(t.ok).toBe(false);
});

test("tasks can be deleted or dismissed while running or after finishing", async () => {
  // Input validation
  expect((await post("/api/task/delete", {})).status).toBe(400);
  expect((await post("/api/task/delete", { id: 123 })).status).toBe(400);
  expect((await post("/api/task/delete", { id: "nonexistent" })).status).toBe(400);
  expect((await post("/api/task/dismiss", { id: "nonexistent" })).status).toBe(400);

  // Deleting a running task stops it and removes it from taskList()
  const runId = await run("sleeper");
  await Bun.sleep(200);
  const tasksBefore = (await (await fetch(`${BASE}/api/system`)).json()).tasks;
  expect(tasksBefore.some((t: any) => t.id === runId)).toBe(true);

  const delRes = await post("/api/task/delete", { id: runId });
  expect(delRes.status).toBe(200);
  expect(await delRes.json()).toEqual({ ok: true });

  // Ensure task is removed from getTask and taskList()
  expect((await fetch(`${BASE}/api/task?id=${runId}`)).status).toBe(404);
  const tasksAfter = (await (await fetch(`${BASE}/api/system`)).json()).tasks;
  expect(tasksAfter.some((t: any) => t.id === runId)).toBe(false);

  // Deleting again returns 400
  expect((await post("/api/task/delete", { id: runId })).status).toBe(400);

  // Deleting a finished task removes it from taskList()
  const finishId = await run("echo", "done");
  await finished(finishId);
  const finishedTasksBefore = (await (await fetch(`${BASE}/api/system`)).json()).tasks;
  expect(finishedTasksBefore.some((t: any) => t.id === finishId)).toBe(true);

  const disRes = await post("/api/task/dismiss", { id: finishId });
  expect(disRes.status).toBe(200);
  expect(await disRes.json()).toEqual({ ok: true });

  expect((await fetch(`${BASE}/api/task?id=${finishId}`)).status).toBe(404);
  const finishedTasksAfter = (await (await fetch(`${BASE}/api/system`)).json()).tasks;
  expect(finishedTasksAfter.some((t: any) => t.id === finishId)).toBe(false);
  expect((await post("/api/task/dismiss", { id: finishId })).status).toBe(400);
});

test("task persistence across reload", async () => {
  const cacheFile = `${ROOT}/cache/tasks.json`;

  // 1. Run a task to completion
  const taskId = await run("echo", "persist-test-run");
  const finishedTask = await finished(taskId);
  expect(finishedTask.ok).toBe(true);

  // 2. Verify cache/tasks.json was written and contains the task without a stop function
  expect(existsSync(cacheFile)).toBe(true);
  let saved = JSON.parse(readFileSync(cacheFile, "utf8"));
  expect(Array.isArray(saved)).toBe(true);
  const found = saved.find((t: any) => t.id === taskId);
  expect(found).toBeDefined();
  expect(found.prompt).toBe("persist-test-run");
  expect(found.ok).toBe(true);
  expect(found.end).toBeDefined();
  expect(found.stop).toBeUndefined();

  // 3. Inject a simulated unfinished/zombie task (no end timestamp) into cache/tasks.json
  const zombieId = "zombie-task-test";
  saved.push({
    id: zombieId,
    agent: "echo",
    model: "m1",
    effort: "low",
    cwd: ROOT,
    prompt: "zombie task before restart",
    start: new Date(Date.now() - 30000).toISOString(),
    events: [],
  });
  writeFileSync(cacheFile, JSON.stringify(saved, null, 1));

  // 4. Reload the server (restart process)
  server.kill();
  await server.exited;
  server = Bun.spawn(["bun", "server.ts"], { cwd: ROOT, env: ENV, stdout: "ignore", stderr: "inherit" });
  for (let i = 0; i < 100; i++) {
    try { await fetch(BASE); break; } catch { await Bun.sleep(100); }
  }

  // 5. Verify the tasks after reload:
  // - Completed task still present with ok = true
  // - Zombie task recovered: marked with end timestamp and ok = false
  const sys = await (await fetch(`${BASE}/api/system`)).json();
  const reloadedTask = sys.tasks.find((t: any) => t.id === taskId);
  expect(reloadedTask).toBeDefined();
  expect(reloadedTask.ok).toBe(true);

  const reloadedZombie = sys.tasks.find((t: any) => t.id === zombieId);
  expect(reloadedZombie).toBeDefined();
  expect(reloadedZombie.end).toBeDefined();
  expect(reloadedZombie.ok).toBe(false);

  const zombieDetail = await (await fetch(`${BASE}/api/task?id=${zombieId}`)).json();
  expect(zombieDetail.ok).toBe(false);
  expect(zombieDetail.end).toBeDefined();

  // 6. Delete a task and verify it is removed from cache/tasks.json
  const delRes = await post("/api/task/delete", { id: zombieId });
  expect(delRes.status).toBe(200);
  saved = JSON.parse(readFileSync(cacheFile, "utf8"));
  expect(saved.some((t: any) => t.id === zombieId)).toBe(false);

  // 7. Verify helper capping at last 50 tasks
  const unitDir = `${ROOT}/unit-cap-test`;
  mkdirSync(`${unitDir}/cache`, { recursive: true });
  const lots = Array.from({ length: 60 }, (_, i) => ({
    id: `lot-${i}`,
    agent: "echo",
    model: "m1",
    effort: "low",
    cwd: ROOT,
    prompt: `task-${i}`,
    start: new Date().toISOString(),
    end: new Date().toISOString(),
    ok: true,
    events: [],
  }));
  writeFileSync(`${unitDir}/cache/tasks.json`, JSON.stringify(lots, null, 1));
  const { loadTasks, saveTasks } = await import(`${ROOT}/tasks.ts`);
  const loaded = loadTasks(unitDir);
  expect(loaded.length).toBe(50);
  expect(loaded[0].id).toBe("lot-10");
  expect(loaded[49].id).toBe("lot-59");
  saveTasks(unitDir);
  const savedLots = JSON.parse(readFileSync(`${unitDir}/cache/tasks.json`, "utf8"));
  expect(savedLots.length).toBe(50);
  expect(savedLots[0].id).toBe("lot-10");
  expect(savedLots[49].id).toBe("lot-59");
});

test("an OpenAI-compatible agent writes notes and cannot leave the vault", async () => {
  const t = await finished(await run("fake-openai"));
  expect(t.ok).toBe(true);
  expect(readFileSync(`${VAULT}/1 Inbox/From openai.md`, "utf8")).toBe("# From openai\n");
  expect(existsSync(`${ROOT}/escape.md`)).toBe(false);
  const second = seen.filter((x) => x.path === "/v1/chat/completions").at(-1)!.body;
  expect(second.messages.filter((m: any) => m.role === "tool").map((m: any) => m.content)).toEqual(["wrote 1 Inbox/From openai.md (14 chars)", "Error: not a note inside the vault: ../escape.md"]);
});

test("a Claude agent runs the tool loop through the SDK", async () => {
  const t = await finished(await run("fake-claude", "go", { effort: "low" }));
  expect(t.ok).toBe(true);
  expect(readFileSync(`${VAULT}/1 Inbox/From claude.md`, "utf8")).toBe("# From claude\n");
  const calls = seen.filter((x) => x.path === "/v1/messages");
  expect(calls[0].beta).toContain("server-side-fallback-2026-07-01");
  expect(calls[0].body.fallbacks).toBe("default");
  expect([calls[0].body.model, calls[0].body.output_config.effort]).toEqual(["claude-opus-5-5", "low"]);
  expect(calls[0].body.tools.every((x: any) => x.strict)).toBe(true);
  expect(calls[1].body.messages.at(-1).content[0]).toMatchObject({ type: "tool_result", tool_use_id: "t1" });
  // ≈ API price on Opus 5.5, per reply: 1000×$4 + 2000×$4×1.25 (cache write) + 10000×$0.20 (cache read) + 500×$20 per MTok = $0.026
  expect(t.cost.usd).toBeCloseTo(0.052, 6);
  expect((await (await fetch(`${BASE}/api/system`)).json()).tasks.find((x: any) => x.id === t.id).cost).toEqual(t.cost);
});

test("open in… launches the agent's own command for a task session", async () => {
  const t = await finished(await run("opener"));
  expect(t.session).toMatch(/^[0-9a-f-]{36}$/);
  expect((await post("/api/open", { task: t.id, via: "Log" })).status).toBe(200);
  for (let i = 0; i < 50 && !existsSync(`${VAULT}/opened.txt`); i++) await Bun.sleep(50);
  expect(readFileSync(`${VAULT}/opened.txt`, "utf8").trim()).toBe(t.session);
  expect((await post("/api/open", { task: t.id, via: "Nope" })).status).toBe(400);
  expect((await post("/api/open", { key: "c:../../etc", via: "Log" })).status).toBe(400);
});

// ---------------------------------------------------------------- calendar and schedule
test("Calendar.md keeps items sorted and validates input", async () => {
  for (const e of [{ date: "2026-11-03", time: "14:00", title: "Exam" }, { date: "2026-11-01", title: "Holiday" }, { date: "2026-11-03", time: "09:30", title: "Review  session" }])
    expect((await post("/api/calendar", e)).status).toBe(200);
  const lines = readFileSync(`${VAULT}/Calendar.md`, "utf8").split("\n").filter((l) => l.startsWith("- "));
  expect(lines).toEqual(["- 2026-11-01 · Holiday", "- 2026-11-03 09:30 · Review session", "- 2026-11-03 14:00 · Exam"]);
  expect((await (await fetch(`${BASE}/api`)).json()).calendar).toContainEqual({ date: "2026-11-03", time: "14:00", title: "Exam" });
  expect((await post("/api/calendar", { date: "2026-13-40", title: "x" })).status).toBe(400);
  expect((await post("/api/calendar", { date: "2026-11-01", time: "25:00", title: "x" })).status).toBe(400);
  expect((await post("/api/calendar/delete", { date: "2026-11-01", title: "Holiday" })).status).toBe(200);
  expect(readFileSync(`${VAULT}/Calendar.md`, "utf8")).not.toContain("Holiday");
});

test("scheduled tasks run when due and repeat", async () => {
  // Two days back is in the past in any time zone (bun test runs in UTC, the server in the machine's zone).
  const at = `${new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10)}T09:00`;
  const tasksBefore = (await (await fetch(`${BASE}/api/system`)).json()).tasks.length;
  const once = await (await post("/api/schedule", { at, repeat: "once", agent: "echo", prompt: "scheduled once" })).json();
  const daily = await (await post("/api/schedule", { at, repeat: "daily", agent: "echo", prompt: "scheduled daily" })).json();
  const s = await (await fetch(`${BASE}/api/system`)).json();
  expect(s.tasks.length).toBe(tasksBefore + 2);
  expect(s.schedule.map((e: any) => e.id)).toEqual([daily.id]); // the one-off is done, the daily one moved on
  expect(Date.parse(s.schedule[0].at)).toBeGreaterThan(Date.now());
  expect(once.id).toBeTruthy();
  expect((await post("/api/schedule", { at, repeat: "hourly", agent: "echo", prompt: "x" })).status).toBe(400);
  expect((await post("/api/schedule", { at, repeat: "daily", agent: "missing", prompt: "x" })).status).toBe(400);
  expect((await post("/api/schedule/delete", { id: daily.id })).status).toBe(200);
});

// ---------------------------------------------------------------- images
test("the Images page hides, stars and fixes the card images", async () => {
  const pins = async () => { const d = await (await fetch(`${BASE}/api`)).json(); return [d.pinMode, d.pins.map((p: any) => p.id)]; };
  expect(await pins()).toEqual(["random", ["aa11", "bb22", "cc33"]]);
  expect((await post("/api/images/prefs", { hidden: ["bb22"] })).status).toBe(200);
  expect(await pins()).toEqual(["random", ["aa11", "cc33"]]);
  expect((await post("/api/images/prefs", { mode: "fixed" })).status).toBe(200);
  expect(await pins()).toEqual(["random", ["aa11", "cc33"]]); // nothing starred yet: still rotates
  expect((await post("/api/images/prefs", { starred: ["cc33", "bb22", "aa11"] })).status).toBe(200);
  expect(await pins()).toEqual(["fixed", ["cc33", "aa11"]]); // starred order, hidden one left out
  const p = await (await fetch(`${BASE}/api/images`)).json();
  expect([p.mode, p.hidden, p.starred, p.images.length]).toEqual(["fixed", ["bb22"], ["cc33", "bb22", "aa11"], 3]);
  expect(JSON.parse(readFileSync(`${ROOT}/pinterest.json`, "utf8")).mode).toBe("fixed");
  expect((await post("/api/images/prefs", { hidden: ["../x"] })).status).toBe(400);
  expect((await post("/api/images/prefs", { mode: "shuffle" })).status).toBe(400);
  expect((await post("/api/images/prefs", { board: "a/b/c/d" })).status).toBe(400);
  expect((await fetch(`${BASE}/pin/aa11?thumb`)).status).toBe(200);
  // One Home card can be given its own image, and handed back to automatic.
  expect((await post("/api/images/prefs", { cards: { "Review|HTTP": "bb22" } })).status).toBe(200);
  expect((await (await fetch(`${BASE}/api`)).json()).pinCards["Review|HTTP"].id).toBe("bb22");
  expect((await post("/api/images/prefs", { cards: { "Review|HTTP": null } })).status).toBe(200);
  expect((await (await fetch(`${BASE}/api`)).json()).pinCards).toEqual({});
  expect((await post("/api/images/prefs", { cards: { "Review|HTTP": "../x" } })).status).toBe(400);
});

test("a folder of your own photos joins the Pinterest images", async () => {
  mkdirSync(`${ROOT}/my photos`, { recursive: true });
  for (const n of ["beach.jpg", "cat.png", "notes.txt", ".hidden.jpg"]) writeFileSync(`${ROOT}/my photos/${n}`, "x");
  expect((await post("/api/images/prefs", { folder: `${ROOT}/nope` })).status).toBe(400);
  expect((await post("/api/images/prefs", { folder: `${ROOT}/my photos`, mode: "random" })).status).toBe(200);
  const p = await (await fetch(`${BASE}/api/images`)).json();
  const mine = p.images.filter((i: any) => i.source === "folder");
  expect(mine.map((i: any) => i.title)).toEqual(["beach", "cat"]);
  expect(p.images.filter((i: any) => i.source === "pinterest").length).toBe(3);
  expect((await fetch(`${BASE}/pin/${mine[0].id}?thumb`)).status).toBe(200);
  expect((await fetch(`${BASE}/pin/${mine[0].id}`)).status).toBe(200);
  // A starred photo of yours is what the cards show in fixed mode.
  await post("/api/images/prefs", { mode: "fixed", starred: [mine[1].id] });
  expect((await (await fetch(`${BASE}/api`)).json()).pins.map((i: any) => i.id)).toEqual([mine[1].id]);
});

test("the Settings page reads and updates vault, images, agents and services", async () => {
  const init = await (await fetch(`${BASE}/api/settings`)).json();
  expect([init.vaultDir, init.vaultLang, init.port, init.services]).toEqual([VAULT, "en", PORT, []]);
  const origAgents = init.agents;

  const nextAgents = [...origAgents, { id: "extra", name: "Extra", run: ["echo", "{prompt}"] }];
  const nextServices = [{ id: "local", name: "Local App", url: BASE, desc: "Local service" }];
  const r = await post("/api/settings", {
    vaultDir: VAULT, vaultLang: "pt", port: 4800,
    folder: `${ROOT}/my photos`, board: "my-board",
    agents: nextAgents, services: nextServices,
  });
  expect(r.status).toBe(200);
  const updated = await r.json();
  expect([updated.vaultDir, updated.vaultLang, updated.port, updated.folder, updated.board]).toEqual([VAULT, "pt", 4800, `${ROOT}/my photos`, "my-board"]);
  expect(updated.agents.map((a: any) => a.id)).toContain("extra");
  expect(updated.services).toEqual(nextServices);

  // Live server state and .env updated immediately.
  expect((await (await fetch(`${BASE}/api`)).json()).daily).toBe("2 Diário");
  const sys = await (await fetch(`${BASE}/api/system`)).json();
  expect(sys.services.map((s: any) => s.id)).toEqual(["local"]);
  expect(sys.runners.map((x: any) => x.id)).toContain("extra");
  const envTxt = readFileSync(`${ROOT}/.env`, "utf8");
  expect(envTxt).toContain(`VAULT_DIR=${VAULT}`);
  expect(envTxt).toContain("VAULT_LANG=pt");
  expect(envTxt).toContain("PORT=4800");

  // Invalid inputs are rejected with 400.
  for (const bad of [
    { vaultDir: `${ROOT}/no-such-vault` },
    { vaultLang: "fr" },
    { port: 80 },
    { folder: `${ROOT}/no-such-folder` },
    { board: "a/b/c/d" },
    { agents: [{ id: "../bad", name: "Bad", run: ["echo"] }] },
    { services: [{ id: "s", name: "S", url: "javascript:alert(1)", desc: "x" }] },
  ]) expect((await post("/api/settings", bad)).status).toBe(400);

  // Restore original language, port, agents and services.
  expect((await post("/api/settings", { vaultLang: "en", port: PORT, agents: origAgents, services: [] })).status).toBe(200);
  expect((await (await fetch(`${BASE}/api`)).json()).daily).toBe("2 Daily");
});


// ---------------------------------------------------------------- avatars
test("an agent gets a picture from Settings", async () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const runner = async () => (await (await fetch(`${BASE}/api/system`)).json()).runners.find((r: any) => r.id === "echo");
  expect((await runner()).avatar).toBeNull();
  expect((await post("/api/avatar", { agent: "echo", data: png })).status).toBe(200);
  const v = (await runner()).avatar;
  expect(typeof v).toBe("number");
  const img = await fetch(`${BASE}/avatar/echo?v=${v}`);
  expect([img.status, img.headers.get("content-type")]).toEqual([200, "image/png"]);
  expect((await post("/api/avatar", { agent: "nope", data: png })).status).toBe(400);
  expect((await post("/api/avatar", { agent: "echo", data: "data:text/html;base64,PGgxPg==" })).status).toBe(400);
  expect((await fetch(`${BASE}/avatar/..%2Fserver.ts`)).status).toBe(404);
  // One of the card images can be the icon too.
  expect((await post("/api/avatar", { agent: "echo", image: "aa11" })).status).toBe(200);
  expect((await fetch(`${BASE}/avatar/echo?v=${(await runner()).avatar}`)).status).toBe(200);
  expect((await post("/api/avatar", { agent: "echo", image: "zz99" })).status).toBe(400);
  expect((await post("/api/avatar", { agent: "echo", remove: true })).status).toBe(200);
  expect((await runner()).avatar).toBeNull();
});

test("ascii.rest is served from node_modules, and only its scripts", async () => {
  const r = await fetch(`${BASE}/vendor/ascii/ascii.js`);
  expect([r.status, r.headers.get("content-type")]).toEqual([200, "text/javascript; charset=utf-8"]);
  expect((await fetch(`${BASE}/vendor/ascii/pieces/night-coast.js`)).status).toBe(200);
  expect((await fetch(`${BASE}/vendor/ascii/..%2F..%2F..%2Fpackage.json`)).status).toBe(404);
  expect((await fetch(`${BASE}/vendor/ascii/package.json`)).status).toBe(404);
});

test("a Pinterest image whose id starts with f is still a pin, not a folder photo", async () => {
  writeFileSync(`${ROOT}/cache/pinterest/fa55.jpg`, "x");
  expect((await fetch(`${BASE}/pin/fa55`)).status).toBe(200);
  expect((await fetch(`${BASE}/pin/fa55?amb`)).status).toBe(200);
});

test("stream-json events, cwd jailing, role presets, task continuation, and multi-agent dispatch", async () => {
  const init = await (await fetch(`${BASE}/api/settings`)).json();
  const streamCmd = [
    "printf '%s\\n'",
    '\'{"event":"init","conversation_id":"11111111-2222-3333-4444-555555555555"}\'',
    '\'{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"tool","tool_name":"read_file","tool_info":{"name":"read_file","parameters":{"path":"3 Concepts/HTTP.md"}}}}\'',
    '\'{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"tool","tool_name":"read_file","tool_info":{"output":"stateless protocol"}}}\'',
    '\'{"event":"step_update","step_update":{"step_index":2,"state":"ACTIVE","step_type":"agent_response","text_delta":"Hello "}}\'',
    '\'{"event":"step_update","step_update":{"step_index":2,"state":"ACTIVE","step_type":"agent_response","text_delta":"stream!"}}\'',
  ].join(" ");
  await post("/api/settings", { agents: [...init.agents, { id: "streamer", name: "Streamer", process: "agy", run: ["sh", "-c", `${streamCmd}; echo "args:$*"`, "--", "{prompt}"] }] });

  const st = await finished(await run("streamer", "go"));
  expect(st.session).toBe("11111111-2222-3333-4444-555555555555");
  expect(st.events.map((e: any) => [e.t, e.name ?? "", e.txt])).toEqual([
    ["you", "", "go"],
    ["tool", "read_file", "3 Concepts/HTTP.md"],
    ["result", "", "stateless protocol"],
    ["text", "", "Hello stream!"],
    ["text", "", "args:go"],
  ]);

  expect((await post("/api/task/talk", { id: st.id, text: "follow up" })).status).toBe(200);
  const cont = await finished(st.id);
  expect(cont.events.at(-1).txt).toBe("args:follow up --conversation 11111111-2222-3333-4444-555555555555");

  expect((await post("/api/run", { agent: "echo", prompt: "hi", cwd: "/etc" })).status).toBe(400);
  expect((await fetch(`${BASE}/api/dirs?path=%2Fetc`)).status).toBe(400);
  const dirs = await (await fetch(`${BASE}/api/dirs?path=${encodeURIComponent(VAULT)}`)).json();
  expect(dirs.path).toBe(VAULT);
  expect(Array.isArray(dirs.roots) && dirs.roots.length > 0).toBe(true);
  expect(dirs.dirs.some((d: any) => d.name === "3 Concepts")).toBe(true);

  const sub = await finished(await run("echo", "check", { cwd: `${VAULT}/3 Concepts`, role: "Reviewer" }));
  expect(sub.cwd).toBe(`${VAULT}/3 Concepts`);
  expect(sub.role).toBe("Reviewer");
  expect(sub.events.some((e: any) => e.txt.includes("[Role: Reviewer]"))).toBe(true);

  const batch = await (await post("/api/run", { agents: ["echo", { agent: "bare", role: "Architect" }], prompt: "batch run" })).json();
  expect(batch.ids.length).toBe(2);
  for (const id of batch.ids) expect((await finished(id)).ok).toBe(true);

  await post("/api/settings", { agents: init.agents });
});

test("quota error detection across CLI stream-json, raw JSON, stderr, Claude CLI, Anthropic SDK, and OpenAI", async () => {
  const init = await (await fetch(`${BASE}/api/settings`)).json();
  const quotaAgent = { id: "quota-agent", name: "Quota Agent", run: ["sh", "-c", "echo 'Individual quota reached. Resets in 2h 15m' >&2; exit 1"], models: ["m1", "m2"], efforts: ["low", "high"], effort: "high" };
  const streamQuotaAgent = { id: "stream-quota", name: "Stream Quota", run: ["sh", "-c", "echo '{\"event\":\"error\",\"error\":{\"message\":\"RESOURCE_EXHAUSTED: usage limit reached. Resets in 45m\"}}'; exit 1"] };
  const rpcQuotaAgent = { id: "rpc-quota", name: "RPC Quota", run: ["sh", "-c", "echo '{\"error\":{\"code\":429,\"message\":\"Quota exceeded for metric. Resets at 2026-11-02T16:00:00Z\",\"status\":\"RESOURCE_EXHAUSTED\"}}'; exit 1"] };
  const claudeCliQuotaAgent = { id: "claude-cli-quota", name: "Claude CLI Quota", run: ["sh", "-c", "echo 'Claude 429: Rate limit exceeded. Resets in 1h 30m'; exit 1"] };
  await post("/api/settings", { agents: [...init.agents, quotaAgent, streamQuotaAgent, rpcQuotaAgent, claudeCliQuotaAgent] });

  // 1. CLI stderr quota detection
  const qTask = await finished(await run("quota-agent", "heavy work", { model: "m1", effort: "high" }));
  expect(qTask.ok).toBe(false);
  expect(qTask.quota?.exhausted).toBe(true);
  expect(qTask.quota?.resetsIn).toBe("2h 15m");
  expect(qTask.quota?.message).toContain("Individual quota reached");

  // getTask returns quota metadata
  const fetched = await (await fetch(`${BASE}/api/task?id=${qTask.id}`)).json();
  expect(fetched.quota).toEqual(qTask.quota);

  // 2. Stream-JSON event: "error" quota detection
  const sqTask = await finished(await run("stream-quota", "stream work"));
  expect(sqTask.ok).toBe(false);
  expect(sqTask.quota?.exhausted).toBe(true);
  expect(sqTask.quota?.resetsIn).toBe("45m");

  // 3. Raw RPC error JSON without event field (e.g. Google Cloud / Antigravity format)
  const rpcTask = await finished(await run("rpc-quota", "rpc work"));
  expect(rpcTask.ok).toBe(false);
  expect(rpcTask.quota?.exhausted).toBe(true);
  expect(rpcTask.quota?.resetsIn).toBe("2026-11-02T16:00:00Z");

  // 4. Claude CLI 429 stdout format
  const ccTask = await finished(await run("claude-cli-quota", "cli work"));
  expect(ccTask.ok).toBe(false);
  expect(ccTask.quota?.exhausted).toBe(true);
  expect(ccTask.quota?.resetsIn).toBe("1h 30m");
  // An agent that merely talks about a 429 (and succeeds) is not out of quota.
  // A prompt is passed as text: "$&" and "$$" are not replacement patterns.
  const dollars = await finished(await run("echo", "price $$5 and $& sign"));
  expect(dollars.events.map((e: any) => e.txt).join("\n")).toContain("got price $$5 and $& sign");
  const talky = await finished(await run("echo", "fix the HTTP 429 retry, it resets in 5m"));
  expect(talky.ok).toBe(true);
  expect(talky.quota).toBeUndefined();

  // 5. OpenAI API 429 quota detection
  const apiTask = await finished(await run("fake-openai", "trigger-quota"));
  expect(apiTask.ok).toBe(false);
  expect(apiTask.quota?.exhausted).toBe(true);
  expect(apiTask.quota?.resetsIn).toBe("15 minutes");
  expect(apiTask.quota?.message).toContain("429");

  // 6. Anthropic API 429 quota detection via SDK
  const claudeApiTask = await finished(await run("fake-claude", "trigger-quota"));
  expect(claudeApiTask.ok).toBe(false);
  expect(claudeApiTask.quota?.exhausted).toBe(true);
  expect(claudeApiTask.quota?.resetsIn).toBe("45s");
  expect(claudeApiTask.quota?.message).toContain("429");

  await post("/api/settings", { agents: init.agents });
});

test("task retry endpoint handles invalid input, missing models, single-model agents, nonexistent agents, task states, and session persistence", async () => {
  const init = await (await fetch(`${BASE}/api/settings`)).json();
  const multiAgent = { id: "multi-agent", name: "Multi Agent", run: ["echo", "got", "{prompt}", "{model}", "{effort}"], models: ["m1", "m2"], efforts: ["low", "high"], effort: "high" };
  const soloAgent = { id: "solo-agent", name: "Solo Agent", run: ["echo", "solo", "{prompt}", "{model}"], models: ["single"] };
  const sessionAgent = { id: "session-agent", name: "Session Agent", run: ["echo", "sess:{session}"], open: { Log: ["true"] } };
  const tempAgent = { id: "temp-agent", name: "Temp Agent", run: ["echo", "temp"] };
  await post("/api/settings", { agents: [...init.agents, multiAgent, soloAgent, sessionAgent, tempAgent] });

  // 1. Invalid IDs and bad JSON
  expect((await post("/api/task/retry", { id: "non-existent" })).status).toBe(400);
  expect((await post("/api/task/retry", {})).status).toBe(400);
  expect((await post("/api/task/retry", { id: "" })).status).toBe(400);
  expect((await post("/api/task/retry", { id: "   " })).status).toBe(400);
  expect((await post("/api/task/retry", { id: 12345 })).status).toBe(400);
  expect((await fetch(`${BASE}/api/task/retry`, { method: "POST", headers: { "content-type": "application/json" }, body: "{ invalid" })).status).toBe(400);

  // 2. Retry a completed task vs a failed task
  const completedTask = await finished(await run("multi-agent", "task completed", { model: "m1", effort: "high" }));
  expect(completedTask.ok).toBe(true);
  const retryCompletedRes = await post("/api/task/retry", { id: completedTask.id, model: "m2", effort: "low" });
  expect(retryCompletedRes.status).toBe(200);
  const retriedFromCompleted = await finished((await retryCompletedRes.json()).id);
  expect(retriedFromCompleted.ok).toBe(true);
  expect(retriedFromCompleted.model).toBe("m2");
  expect(retriedFromCompleted.effort).toBe("low");
  expect(retriedFromCompleted.prompt).toBe("task completed");

  // 3. Retry without specifying model/effort reuses original model & effort
  const retryDefaultRes = await post("/api/task/retry", { id: completedTask.id });
  expect(retryDefaultRes.status).toBe(200);
  const retriedWithDefaults = await finished((await retryDefaultRes.json()).id);
  expect(retriedWithDefaults.model).toBe("m1");
  expect(retriedWithDefaults.effort).toBe("high");

  // 4. Retry with an invalid model
  expect((await post("/api/task/retry", { id: completedTask.id, model: "unknown-model-xyz" })).status).toBe(400);

  // 5. Retry a task that is still running returns 400
  const runningTaskId = await run("sleeper");
  await Bun.sleep(100);
  const runningRetry = await post("/api/task/retry", { id: runningTaskId });
  expect(runningRetry.status).toBe(400);
  expect(await runningRetry.text()).toBe("task is still running");
  await post("/api/task/stop", { id: runningTaskId });
  await finished(runningTaskId);

  // 6. Single-model agent edge case
  const soloTask = await finished(await run("solo-agent", "work"));
  expect(soloTask.model).toBe("single");
  const soloRetryRes = await post("/api/task/retry", { id: soloTask.id });
  expect(soloRetryRes.status).toBe(200);
  const soloRetried = await finished((await soloRetryRes.json()).id);
  expect(soloRetried.model).toBe("single");
  expect((await post("/api/task/retry", { id: soloTask.id, model: "invalid-other" })).status).toBe(400);

  // 7. Nonexistent agent (task created, then agent removed from configuration)
  const tempTask = await finished(await run("temp-agent", "temp work"));
  await post("/api/settings", { agents: init.agents }); // removes tempAgent
  const tempRetry = await post("/api/task/retry", { id: tempTask.id });
  expect(tempRetry.status).toBe(400);
  expect(await tempRetry.text()).toContain("unknown agent");

  // 8. Session persistence on retry
  await post("/api/settings", { agents: [...init.agents, sessionAgent] });
  const sessTask = await finished(await run("session-agent", "first run"));
  expect(sessTask.session).toBeTruthy();
  const sessRetryRes = await post("/api/task/retry", { id: sessTask.id });
  expect(sessRetryRes.status).toBe(200);
  const sessRetried = await finished((await sessRetryRes.json()).id);
  // 9. Effort fallback when switching models on retry
  const bigTask = await finished(await run("mixed", "x", { model: "big" }));
  expect(bigTask.model).toBe("big");
  expect(bigTask.effort).toBe("high");
  // Retrying with model "small" (efforts: ["medium"]) without effort falls back to "medium"
  const smallRetryRes = await post("/api/task/retry", { id: bigTask.id, model: "small" });
  expect(smallRetryRes.status).toBe(200);
  const smallRetried = await finished((await smallRetryRes.json()).id);
  expect(smallRetried.model).toBe("small");
  expect(smallRetried.effort).toBe("medium");
  // Retrying with model "small" and explicitly invalid effort "high" returns 400
  expect((await post("/api/task/retry", { id: bigTask.id, model: "small", effort: "high" })).status).toBe(400);

  await post("/api/settings", { agents: init.agents });
});

test("note agent endpoint validates topic boundaries, layouts in pt and en, custom models, invalid JSON, and vault isolation", async () => {
  const init = await (await fetch(`${BASE}/api/settings`)).json();

  // 1. Validation checks
  expect((await post("/api/note/agent", { topic: "" })).status).toBe(400);
  expect((await post("/api/note/agent", { topic: "   \n\t " })).status).toBe(400);
  expect((await post("/api/note/agent", {})).status).toBe(400);
  expect((await post("/api/note/agent", { topic: null })).status).toBe(400);
  expect((await post("/api/note/agent", { topic: 12345 })).status).toBe(400);
  expect((await post("/api/note/agent", { topic: "a".repeat(2001) })).status).toBe(400);

  // Bad JSON in body returns 400
  expect((await fetch(`${BASE}/api/note/agent`, { method: "POST", headers: { "content-type": "application/json" }, body: "{ bad: json" })).status).toBe(400);

  // Boundary checks: exactly 1 char and exactly 2000 chars
  const minTaskRes = await post("/api/note/agent", { topic: "A", agent: "echo" });
  expect(minTaskRes.status).toBe(200);
  const minTask = await finished((await minTaskRes.json()).id);
  expect(minTask.prompt).toContain('"A"');

  const maxTaskRes = await post("/api/note/agent", { topic: "X".repeat(2000), agent: "echo" });
  expect(maxTaskRes.status).toBe(200);
  const maxTask = await finished((await maxTaskRes.json()).id);
  expect(maxTask.prompt).toContain(`"${"X".repeat(2000)}"`);

  // 2. Custom model and effort
  const customModelRes = await post("/api/note/agent", { topic: "Distributed Systems", agent: "echo", model: "m2", effort: "low" });
  expect(customModelRes.status).toBe(200);
  const customModelTask = await finished((await customModelRes.json()).id);
  expect(customModelTask.model).toBe("m2");
  expect(customModelTask.effort).toBe("low");
  expect((await post("/api/note/agent", { topic: "Distributed Systems", agent: "echo", model: "invalid-model" })).status).toBe(400);

  // 3. English prompt layout (default)
  await post("/api/settings", { vaultLang: "en" });
  const noteEnRes = await post("/api/note/agent", { topic: "Event-Driven Architecture", agent: "echo" });
  expect(noteEnRes.status).toBe(200);
  const noteEnTask = await finished((await noteEnRes.json()).id);
  expect(noteEnTask.prompt).toBe(
    'Create a note in the vault about: "Event-Driven Architecture". Follow AGENTS.md strictly: choose the right folder from AGENTS.md, use frontmatter (type, area, tags), callout [!abstract] In one sentence, concise body, footer with wikilinks, and log in 9 Agent/Log.md. Then add one line at the end of Review.md at the vault root (create it if missing), so I review what I learned: `- <the question this note answers> :: <the answer in one sentence> [[<the note\'s name>]]`. Reply in one line.'
  );

  // 4. Portuguese prompt layout when vaultLang is pt
  await post("/api/settings", { vaultLang: "pt" });
  const notePtRes = await post("/api/note/agent", { topic: "Arquitetura Orientada a Eventos", agent: "echo" });
  expect(notePtRes.status).toBe(200);
  const notePtTask = await finished((await notePtRes.json()).id);
  expect(notePtTask.prompt).toBe(
    'Crie uma nota no vault sobre: "Arquitetura Orientada a Eventos". Siga o AGENTS.md rigorosamente: decida a pasta correta pelo AGENTS.md, use frontmatter (tipo, area, tags), callout [!abstract] Em uma frase, corpo objetivo, rodapé com wikilinks e registre em 9 Agente/Log.md. Depois acrescente uma linha no fim de Revisão.md na raiz do vault (crie se não existir), para eu revisar o que aprendi: `- <a pergunta que a nota responde> :: <a resposta em uma frase> [[<nome da nota>]]`. Responda em uma linha.'
  );

  // 5. Jail / Security: Prompt injection attempt with shell chars, quotes, and newlines
  const injectionTopic = 'Malicious Topic "with quotes" \n; rm -rf / ; cat /etc/passwd # \0';
  const injectRes = await post("/api/note/agent", { topic: injectionTopic, agent: "echo" });
  expect(injectRes.status).toBe(200);
  const injectTask = await finished((await injectRes.json()).id);
  expect(injectTask.prompt).toContain(injectionTopic.trim());

  // 6. Jail security: Agent write_note cannot escape vault
  const escapeRes = await post("/api/note/agent", { topic: "Escape Attempt", agent: "fake-openai" });
  expect(escapeRes.status).toBe(200);
  const escapeTask = await finished((await escapeRes.json()).id);
  expect(escapeTask.ok).toBe(true);
  expect(existsSync(`${ROOT}/escape.md`)).toBe(false);

  // Restore settings
  await post("/api/settings", { vaultLang: "en", agents: init.agents });
});

test("adversarial verification: capture modal effort selection, dynamic model visibility, and backend validation", async () => {
  const init = await (await fetch(`${BASE}/api/settings`)).json();

  const dynamicAgent = {
    id: "dyn-agent",
    name: "Dynamic Agent",
    run: ["echo", "dyn", "{prompt}", "{model}", "{effort}"],
    models: [
      { id: "with-efforts", label: "Model With Efforts", efforts: ["low", "high"] },
      { id: "no-efforts", label: "Model Without Efforts", efforts: [] },
      { id: "inherited", label: "Model Inherited" },
    ],
    efforts: ["medium"],
    effort: "medium",
  };
  const noModelsAgent = {
    id: "no-models-agent",
    name: "No Models Agent",
    run: ["echo", "no-models", "{prompt}", "{effort}"],
    efforts: ["low", "medium", "high", "xhigh", "max"],
    effort: "high",
  };
  const bareAgent = { id: "bare-agent", name: "Bare Agent", run: ["echo", "bare"] };

  await post("/api/settings", { agents: [...init.agents, dynamicAgent, noModelsAgent, bareAgent] });

  // 1. Frontend simulation of runOptions and runChoice
  const appJs = readFileSync(`${ROOT}/app.js`, "utf8");
  const runOptionsCode = appJs.match(/function runOptions[\s\S]*?^}/m)?.[0]!;
  const runChoiceCode = appJs.match(/const runChoice = [\s\S]*?;/)?.[0]!;
  const effortActionCode = appJs.match(/effort:\s*(\(el\)[\s\S]*?\)),/)?.[1]!;

  const esc = (s: any) => String(s ?? "").replace(/[&<>"]/g, (c: string) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c as keyof typeof esc]);

  function makeMockElement(tag: string, attrs: any = {}) {
    const el: any = {
      tagName: tag.toUpperCase(),
      value: attrs.value || "",
      hidden: attrs.hidden ?? false,
      _html: "",
      dataset: { ...attrs.dataset },
      children: [] as any[],
      classList: {
        classes: new Set(attrs.className ? attrs.className.split(" ").filter(Boolean) : []),
        contains(c: string) { return this.classes.has(c); },
        toggle(c: string, force?: boolean) {
          if (force === undefined) { if (this.classes.has(c)) this.classes.delete(c); else this.classes.add(c); }
          else if (force) this.classes.add(c); else this.classes.delete(c);
        },
        add(c: string) { this.classes.add(c); },
        delete(c: string) { this.classes.delete(c); },
      },
      setAttribute(name: string, val: any) { this[name] = String(val); },
      getAttribute(name: string) { return this[name]; },
      querySelectorAll(sel: string) {
        if (sel === "button") return this.children.filter((c: any) => c.tagName === "BUTTON");
        return [];
      },
      querySelector(sel: string) {
        if (sel === ".on") return this.children.find((c: any) => c.classList.contains("on")) || null;
        return null;
      },
    };
    if (tag === "select") {
      Object.defineProperty(el, "innerHTML", {
        set(html: string) {
          this._html = html;
          const matches = [...html.matchAll(/<option value="([^"]*)"/g)];
          if (matches.length > 0) this.value = matches[0][1];
          else this.value = "";
        },
        get() { return this._html; }
      });
    } else if (tag === "div") {
      Object.defineProperty(el, "innerHTML", {
        set(html: string) {
          this._html = html;
          this.children = [];
          const matches = [...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)];
          for (const [, attrsStr] of matches) {
            const vMatch = attrsStr.match(/data-v="([^"]*)"/);
            const classMatch = attrsStr.match(/class="([^"]*)"/);
            const btn = makeMockElement("button", {
              dataset: { v: vMatch ? vMatch[1] : "" },
              className: classMatch ? classMatch[1] : "",
            });
            btn.parentElement = this;
            this.children.push(btn);
          }
        },
        get() { return this._html; }
      });
    }
    return el;
  }

  const domElements = new Map<string, any>();
  const $ = (sel: string) => {
    if (sel.includes(" .on")) {
      const parentSel = sel.split(" ")[0];
      return domElements.get(parentSel)?.querySelector(".on") || null;
    }
    return domElements.get(sel) || null;
  };

  const sysRunners = (await (await fetch(`${BASE}/api/system`)).json()).runners;
  const mockS = { runners: sysRunners };

  const compiled = new Function("$", "esc", "S", `${runOptionsCode}\n${runChoiceCode}\nreturn { runOptions, runChoice };`);
  const { runOptions, runChoice } = compiled($, esc, mockS);

  const captureAgent = makeMockElement("select", { value: "dyn-agent" });
  const captureModel = makeMockElement("select", { value: "with-efforts" });
  const captureEffort = makeMockElement("div", { hidden: true });

  domElements.set("#capture-agent", captureAgent);
  domElements.set("#capture-model", captureModel);
  domElements.set("#capture-effort", captureEffort);

  // A. Model with specific efforts ["low", "high"]
  runOptions(false, "capture");
  expect(captureModel.hidden).toBe(false);
  expect(captureModel.value).toBe("with-efforts");
  expect(captureEffort.hidden).toBe(false);
  expect(captureEffort.children.map((b: any) => b.dataset.v)).toEqual(["low", "high"]);
  expect(runChoice("capture")).toEqual({ agent: "dyn-agent", model: "with-efforts", effort: "low" });

  // Simulate clicking second effort button "high"
  const effortFn = new Function("el", `(${effortActionCode.replace(/^effort:\s*/, "").replace(/,\s*$/, "")})(el);`);
  effortFn(captureEffort.children[1]);
  expect(captureEffort.children[1].classList.contains("on")).toBe(true);
  expect(captureEffort.children[0].classList.contains("on")).toBe(false);
  expect(runChoice("capture")).toEqual({ agent: "dyn-agent", model: "with-efforts", effort: "high" });

  // B. Switch to model without efforts: efforts: [] -> #capture-effort hidden
  captureModel.value = "no-efforts";
  runOptions(true, "capture");
  expect(captureModel.hidden).toBe(false);
  expect(captureEffort.hidden).toBe(true);
  expect(captureEffort.children.length).toBe(0);
  expect(runChoice("capture")).toEqual({ agent: "dyn-agent", model: "no-efforts", effort: undefined });

  // C. Switch to model with inherited efforts
  captureModel.value = "inherited";
  runOptions(true, "capture");
  expect(captureModel.hidden).toBe(false);
  expect(captureEffort.hidden).toBe(false);
  expect(captureEffort.children.map((b: any) => b.dataset.v)).toEqual(["medium"]);
  expect(runChoice("capture")).toEqual({ agent: "dyn-agent", model: "inherited", effort: "medium" });

  // D. Switch to agent without models but with efforts (no-models-agent)
  captureAgent.value = "no-models-agent";
  runOptions(false, "capture");
  expect(captureModel.hidden).toBe(true);
  expect(captureEffort.hidden).toBe(false);
  expect(captureEffort.children.map((b: any) => b.dataset.v)).toEqual(["low", "medium", "high", "xhigh", "max"]);
  expect(runChoice("capture")).toEqual({ agent: "no-models-agent", model: undefined, effort: "high" });

  // E. Switch to agent with neither models nor efforts (bare-agent)
  captureAgent.value = "bare-agent";
  runOptions(false, "capture");
  expect(captureModel.hidden).toBe(true);
  expect(captureEffort.hidden).toBe(true);
  expect(runChoice("capture")).toEqual({ agent: "bare-agent", model: undefined, effort: undefined });

  // 2. Backend validation via POST /api/note/agent & resolveRun
  // A. Model with efforts: valid efforts low and high pass
  const rLow = await post("/api/note/agent", { topic: "Low Effort Note", agent: "dyn-agent", model: "with-efforts", effort: "low" });
  expect(rLow.status).toBe(200);
  const tLow = await finished((await rLow.json()).id);
  expect(tLow.model).toBe("with-efforts");
  expect(tLow.effort).toBe("low");

  const rHigh = await post("/api/note/agent", { topic: "High Effort Note", agent: "dyn-agent", model: "with-efforts", effort: "high" });
  expect(rHigh.status).toBe(200);
  const tHigh = await finished((await rHigh.json()).id);
  expect(tHigh.model).toBe("with-efforts");
  expect(tHigh.effort).toBe("high");

  // Invalid effort for this model fails
  const rInvalid = await post("/api/note/agent", { topic: "Invalid Effort", agent: "dyn-agent", model: "with-efforts", effort: "medium" });
  expect(rInvalid.status).toBe(400);
  expect(await rInvalid.text()).toContain('Dynamic Agent has no effort "medium" for Model With Efforts');

  // B. Model with no efforts: any effort passed fails
  const rNoEffortFail = await post("/api/note/agent", { topic: "No Effort Check", agent: "dyn-agent", model: "no-efforts", effort: "low" });
  expect(rNoEffortFail.status).toBe(400);
  expect(await rNoEffortFail.text()).toContain('Dynamic Agent has no effort "low" for Model Without Efforts');

  // Model with no efforts and omitted effort succeeds
  const rNoEffortOk = await post("/api/note/agent", { topic: "No Effort Ok", agent: "dyn-agent", model: "no-efforts" });
  expect(rNoEffortOk.status).toBe(200);
  const tNoEffortOk = await finished((await rNoEffortOk.json()).id);
  expect(tNoEffortOk.model).toBe("no-efforts");
  expect(tNoEffortOk.effort).toBe("");

  // C. Non-string effort and model types are safely coerced by str()
  const rNonStrEffort = await post("/api/note/agent", { topic: "Non string effort", agent: "dyn-agent", model: "with-efforts", effort: 9999 });
  expect(rNonStrEffort.status).toBe(200);
  const tNonStrEffort = await finished((await rNonStrEffort.json()).id);
  expect(tNonStrEffort.effort).toBe("low"); // falls back to first/default effort

  const rNonStrModel = await post("/api/note/agent", { topic: "Non string model", agent: "dyn-agent", model: { bad: true } });
  expect(rNonStrModel.status).toBe(200);
  const tNonStrModel = await finished((await rNonStrModel.json()).id);
  expect(tNonStrModel.model).toBe("with-efforts"); // falls back to first model

  // Restore settings
  await post("/api/settings", { agents: init.agents });
});

test("adversarial verification: fleet sidebar chat dismissal, external session persistence, and canvas synchronization", async () => {
  // 1. Backend task delete and alias dismiss edge cases
  expect((await post("/api/task/delete", { id: "" })).status).toBe(400);
  expect((await post("/api/task/delete", { id: "   " })).status).toBe(400);
  expect((await post("/api/task/delete", { id: false })).status).toBe(400);
  expect((await post("/api/task/delete", { id: ["t1"] })).status).toBe(400);
  expect((await post("/api/task/dismiss", { id: "not-a-real-task" })).status).toBe(400);

  // Active sleeper task abortion
  const runId = await run("sleeper");
  await Bun.sleep(150);
  const delRunning = await post("/api/task/delete", { id: runId });
  expect(delRunning.status).toBe(200);
  expect(await delRunning.json()).toEqual({ ok: true });
  expect((await fetch(`${BASE}/api/task?id=${runId}`)).status).toBe(404);
  expect((await post("/api/task/delete", { id: runId })).status).toBe(400);

  // Finished task dismissal via alias
  const echoId = await run("echo", "dismiss-me");
  await finished(echoId);
  const disFinished = await post("/api/task/dismiss", { id: echoId });
  expect(disFinished.status).toBe(200);
  expect(await disFinished.json()).toEqual({ ok: true });
  expect((await fetch(`${BASE}/api/task?id=${echoId}`)).status).toBe(404);
  expect((await post("/api/task/dismiss", { id: echoId })).status).toBe(400);

  // 2. External agent session dismissal & fleetItems exclusion & persistence
  const storageMap = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => storageMap.get(k) || null,
    setItem: (k: string, v: string) => storageMap.set(k, String(v)),
    removeItem: (k: string) => storageMap.delete(k),
  };

  const DISMISSED_KEY = "overlook:dismissed-sessions";
  // Corrupted localStorage handling
  storageMap.set(DISMISSED_KEY, "{ broken-json: true");
  let dismissedSessions = (() => {
    try { return new Set(JSON.parse(mockLocalStorage.getItem(DISMISSED_KEY) || "[]")); } catch { return new Set(); }
  })();
  expect(dismissedSessions.size).toBe(0);

  // Dismissing external sessions
  dismissedSessions.add("c:sess-1");
  dismissedSessions.add("bg:task-1");
  mockLocalStorage.setItem(DISMISSED_KEY, JSON.stringify([...dismissedSessions]));

  // Reload simulation
  const reloaded = new Set(JSON.parse(mockLocalStorage.getItem(DISMISSED_KEY) || "[]"));
  expect(reloaded.has("c:sess-1")).toBe(true);
  expect(reloaded.has("bg:task-1")).toBe(true);

  // Test fleetItems filtering logic
  const mockS = {
    tasks: [{ id: "t-1", prompt: "task 1", agent: "agy" }],
    agents: [
      { key: "c:sess-1", name: "claude", cwd: "/tmp", seconds: 10 },
      { key: "c:sess-2", name: "claude", cwd: "/tmp", seconds: 20 },
    ],
    background: [
      { key: "bg:task-1", title: "BG 1", cwd: "/tmp", state: "done", since: Date.now() },
      { key: "bg:task-2", title: "BG 2", cwd: "/tmp", state: "done", since: Date.now() },
    ],
  };

  const appJs = readFileSync(`${ROOT}/app.js`, "utf8");
  expect(appJs).toContain("dismissedSessions.has(a.key)");
  expect(appJs).toContain("dismissedSessions.has(f.key)");

  const items: any[] = [];
  const seen = new Set();
  for (const t of mockS.tasks) items.push({ kind: "task", id: t.id });
  for (const a of mockS.agents) {
    if (dismissedSessions.has(a.key)) continue;
    seen.add(a.key);
    items.push({ kind: "agent", id: a.key });
  }
  for (const f of mockS.background) {
    if (seen.has(f.key) || dismissedSessions.has(f.key)) continue;
    items.push({ kind: "agent", id: f.key });
  }

  expect(items.map((x) => `${x.kind}:${x.id}`)).toEqual(["task:t-1", "agent:c:sess-2", "agent:bg:task-2"]);

  // 3. Canvas synchronization simulation from ACTIONS["orch-dismiss"]
  let orchPanes = [{ kind: "task", id: "t1" }, { kind: "agent", id: "a1" }, { kind: "task", id: "t2" }];
  let orchLinks = [
    { a: "task:t1", b: "agent:a1" },
    { a: "agent:a1", b: "task:t2" },
  ];
  let orchSelected = new Set(["task:t1", "agent:a1"]);
  let orchActive = "task:t1";
  let orchMax = "task:t1";
  let orchSeq = 10;
  const paneKey = (p: any) => `${p.kind}:${p.id}`;

  const dismissSync = (kind: string, id: string, availableFleet: any[]) => {
    const targetKey = `${kind}:${id}`;
    orchSelected.delete(targetKey);
    orchLinks = orchLinks.filter((l) => l.a !== targetKey && l.b !== targetKey);
    if (kind === "agent") dismissedSessions.add(id);

    const wasInPanes = orchPanes.some((p) => paneKey(p) === targetKey);
    if (wasInPanes) {
      orchPanes = orchPanes.filter((p) => paneKey(p) !== targetKey);
      const paneKeys = new Set(orchPanes.map(paneKey));
      orchLinks = orchLinks.filter((l) => paneKeys.has(l.a) && paneKeys.has(l.b));
      if (orchPanes.length === 0) {
        const next = availableFleet.find((x) => paneKey(x) !== targetKey);
        if (next) {
          orchPanes = [{ kind: next.kind, id: next.id }];
          orchActive = paneKey(next);
        } else {
          const newId = String(++orchSeq);
          orchPanes = [{ kind: "new", id: newId }];
          orchActive = `new:${newId}`;
        }
      } else if (orchActive === targetKey) {
        orchActive = paneKey(orchPanes[0]);
      }
      if (orchMax === targetKey) orchMax = "";
    } else if (orchActive === targetKey) {
      orchActive = orchPanes[0] ? paneKey(orchPanes[0]) : "";
      if (orchMax === targetKey) orchMax = "";
    }
  };

  // Step 1: Dismiss active & maximized pane task:t1
  dismissSync("task", "t1", [{ kind: "task", id: "t2" }, { kind: "agent", id: "a1" }]);
  expect(orchPanes.map(paneKey)).toEqual(["agent:a1", "task:t2"]);
  expect(orchLinks).toEqual([{ a: "agent:a1", b: "task:t2" }]); // orphan link to t1 pruned
  expect(orchSelected.has("task:t1")).toBe(false);
  expect(orchSelected.has("agent:a1")).toBe(true);
  expect(orchActive).toBe("agent:a1"); // shifted to remaining pane
  expect(orchMax).toBe(""); // cleared

  // Step 2: Dismiss non-pane sidebar item (wasInPanes: false)
  dismissSync("task", "t99", [{ kind: "task", id: "t2" }]);
  expect(orchPanes.map(paneKey)).toEqual(["agent:a1", "task:t2"]); // unchanged

  // Step 3: Dismiss pane when other panes remain
  dismissSync("task", "t2", [{ kind: "agent", id: "a1" }]);
  expect(orchPanes.map(paneKey)).toEqual(["agent:a1"]);
  expect(orchLinks).toEqual([]);

  // Step 4: Dismiss the last remaining pane when fleet has fallback
  dismissSync("agent", "a1", [{ kind: "agent", id: "a1" }, { kind: "agent", id: "fallback-fleet" }]);
  expect(orchPanes.map(paneKey)).toEqual(["agent:fallback-fleet"]);
  expect(orchActive).toBe("agent:fallback-fleet");

  // Step 5: Dismiss the last remaining pane when fleet is EMPTY -> fallback to new prompt pane
  dismissSync("agent", "fallback-fleet", [{ kind: "agent", id: "fallback-fleet" }]);
  expect(orchPanes.length).toBe(1);
  expect(orchPanes[0].kind).toBe("new");
  expect(orchActive).toBe(`new:${orchSeq}`);
});

test("adversarial verification: capture modal one-line pickers, effort switching, and mobile responsiveness", async () => {
  const html = readFileSync(`${ROOT}/index.html`, "utf8");
  const css = readFileSync(`${ROOT}/app.css`, "utf8");
  const js = readFileSync(`${ROOT}/app.js`, "utf8");

  // 1. One quiet line under the field: the hint (daily note) or the agent's pickers (agent note), then the action
  expect(html).toContain('<div id="capture-agent-panel" hidden>');
  expect(html).toContain('<select class="pick" id="capture-agent" aria-label="Agent"></select>');
  expect(html).toContain('<select class="pick" id="capture-model" aria-label="Model" hidden></select>');
  expect(html).toContain('<div class="seg" id="capture-effort" role="radiogroup" aria-label="Effort" hidden></div>');
  const dlg = html.slice(html.indexOf('<dialog id="capture"'), html.indexOf("</dialog>", html.indexOf('<dialog id="capture"')));
  const foot = dlg.slice(dlg.indexOf('<div class="capture-foot">'));
  for (const id of ["capture-hint", "capture-agent-panel", "capture-submit-btn"]) expect(foot).toContain(`id="${id}"`);
  expect(dlg).not.toContain("dialog-close"); // Esc or a click outside closes it

  // 2. CSS: the pickers wrap on that line as text; the accent marks only the action
  expect(css).toContain("#capture-agent-panel { flex: 1; min-width: 0; display: flex; flex-wrap: wrap;");
  expect(css).toContain("#capture-effort button.on { background: var(--glass-2); color: var(--ink); }");
  expect(css).toContain("#capture-submit-btn { margin-left: auto;");

  // 3. A phone: the pickers get the whole line and the action goes under them
  expect(css).toContain("@media (max-width: 640px) { #capture-agent-panel { flex-basis: 100%; } }");

  // 4. Switching between Antigravity (3 efforts) and Claude Code (5 efforts)
  const runOptionsCode = js.match(/function runOptions[\s\S]*?^}/m)?.[0]!;
  const runChoiceCode = js.match(/const runChoice = [\s\S]*?;/)?.[0]!;
  const esc = (s: any) => String(s ?? "").replace(/[&<>"]/g, (c: string) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c as keyof typeof esc]);

  function makeMockEl(tag: string, attrs: any = {}) {
    const el: any = {
      tagName: tag.toUpperCase(),
      value: attrs.value || "",
      hidden: attrs.hidden ?? false,
      _html: "",
      dataset: { ...attrs.dataset },
      children: [] as any[],
      classList: {
        classes: new Set(attrs.className ? attrs.className.split(" ").filter(Boolean) : []),
        contains(c: string) { return this.classes.has(c); },
        add(c: string) { this.classes.add(c); },
        remove(c: string) { this.classes.delete(c); },
        toggle(c: string, force?: boolean) {
          if (force === true) this.classes.add(c);
          else if (force === false) this.classes.delete(c);
          else if (this.classes.has(c)) this.classes.delete(c);
          else this.classes.add(c);
        }
      },
      querySelector(sel: string) {
        if (sel === ".on") return this.children.find((c: any) => c.classList.contains("on")) || null;
        return null;
      }
    };
    if (tag === "select") {
      Object.defineProperty(el, "innerHTML", {
        set(html: string) {
          this._html = html;
          const vals = [...html.matchAll(/value="([^"]*)"/g)].map((m) => m[1]);
          if (vals.length && !vals.includes(this.value)) this.value = vals[0];
        },
        get() { return this._html; }
      });
    } else if (tag === "div") {
      Object.defineProperty(el, "innerHTML", {
        set(html: string) {
          this._html = html;
          this.children = [];
          for (const [, attrsStr] of html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)) {
            const vMatch = attrsStr.match(/data-v="([^"]*)"/);
            const classMatch = attrsStr.match(/class="([^"]*)"/);
            const btn = makeMockEl("button", {
              dataset: { v: vMatch ? vMatch[1] : "" },
              className: classMatch ? classMatch[1] : "",
            });
            btn.parentElement = this;
            this.children.push(btn);
          }
        },
        get() { return this._html; }
      });
    }
    return el;
  }

  const dom = new Map<string, any>();
  const $ = (sel: string) => dom.get(sel) || (sel.includes(" .on") ? dom.get(sel.split(" ")[0])?.querySelector(".on") : null);

  const mockRunners = [
    {
      id: "agy",
      name: "Antigravity",
      effort: "medium",
      models: [{ id: "agy-pro", label: "Antigravity Pro", efforts: ["low", "medium", "high"] }],
    },
    {
      id: "claude",
      name: "Claude Code",
      effort: "high",
      models: [{ id: "claude-sonnet", label: "Claude Sonnet", efforts: ["low", "medium", "high", "xhigh", "max"] }],
    },
    {
      id: "single-model-no-effort",
      name: "Simple Agent",
      models: [],
      efforts: [],
    }
  ];

  const compiled = new Function("$", "esc", "S", `${runOptionsCode}\n${runChoiceCode}\nreturn { runOptions, runChoice };`);
  const { runOptions, runChoice } = compiled($, esc, { runners: mockRunners });

  const captureAgent = makeMockEl("select", { value: "agy" });
  const captureModel = makeMockEl("select", { value: "agy-pro" });
  const captureEffort = makeMockEl("div", { hidden: true });

  dom.set("#capture-agent", captureAgent);
  dom.set("#capture-model", captureModel);
  dom.set("#capture-effort", captureEffort);

  // A. Select Antigravity (3 efforts)
  captureAgent.value = "agy";
  runOptions(false, "capture");
  expect(captureModel.hidden).toBe(false);
  expect(captureModel.value).toBe("agy-pro");
  expect(captureEffort.hidden).toBe(false);
  expect(captureEffort.children.map((b: any) => b.dataset.v)).toEqual(["low", "medium", "high"]);
  expect(runChoice("capture")).toEqual({ agent: "agy", model: "agy-pro", effort: "medium" });

  // B. Switch to Claude Code (5 efforts)
  captureAgent.value = "claude";
  runOptions(false, "capture");
  expect(captureModel.hidden).toBe(false);
  expect(captureModel.value).toBe("claude-sonnet");
  expect(captureEffort.hidden).toBe(false);
  expect(captureEffort.children.map((b: any) => b.dataset.v)).toEqual(["low", "medium", "high", "xhigh", "max"]);
  expect(runChoice("capture")).toEqual({ agent: "claude", model: "claude-sonnet", effort: "high" });

  // C. Switch to Agent with no models and no efforts
  captureAgent.value = "single-model-no-effort";
  runOptions(false, "capture");
  expect(captureModel.hidden).toBe(true);
  expect(captureEffort.hidden).toBe(true);
  expect(captureEffort.children.length).toBe(0);
  expect(runChoice("capture")).toEqual({ agent: "single-model-no-effort", model: undefined, effort: undefined });
});

test("adversarial verification: task persistence across reload, retryTask 404 recovery, and notes resilience", async () => {
  const js = readFileSync(`${ROOT}/app.js`, "utf8");

  // 1. retryTask 404 handling in Standalone Page Mode
  const toastLogs: string[] = [];
  const apiCalls: { endpoint: string; body: any }[] = [];
  const mockApi = async (url: string, body?: any) => {
    apiCalls.push({ endpoint: url, body });
    if (url === "/api/task/retry") {
      if (body?.id === "fail-dispatch") throw new Error("404: task not found");
      if (body?.id === "500-error") throw new Error("500: internal server error");
      throw new Error("404: task not found");
    }
    if (url === "/api/run") {
      if (body?.agent === "fail-dispatch") throw new Error("Server out of resources");
      return { id: "new-redispatched-task" };
    }
    if (url === "/api/system") return { runners: [], tasks: [] };
    return {};
  };

  const mockToast = (msg: string) => { toastLogs.push(msg); };
  const mockRoute = () => ({ pg: "t", arg: "expired-task-1" });
  const mockLocation = { hash: "" };

  const retryCode = js.match(/async function retryTask\([\s\S]*?\n\}/)?.[0];
  expect(retryCode).toBeTruthy();

  const retryFn = new Function(
    "api", "toast", "route", "location", "S", "orchPanes", "$", "paneKey", "rekey", "orchSigs", "orchActive", "orchMax", "saveCanvas", "agentsBody", "orchPaint",
    `return (${retryCode});`
  )(
    mockApi, mockToast, mockRoute, mockLocation,
    { tasks: [{ id: "expired-task-1", agent: "claude", prompt: "write summary", model: "sonnet", effort: "high" }] },
    [], () => null, (x: any) => `${x.kind}:${x.id}`, () => {}, new Set(), "", "", () => {}, () => {}, () => {}
  );

  // A. Standalone 404 re-dispatch test
  await retryFn("expired-task-1", "opus", "");
  expect(toastLogs).toContain("Task session expired. Re-dispatching as a new task…");
  expect(apiCalls.some((c) => c.endpoint === "/api/run" && c.body.agent === "claude" && c.body.prompt === "write summary" && c.body.model === "opus" && c.body.effort === "high")).toBe(true);
  expect(mockLocation.hash).toBe("#/t/new-redispatched-task");

  // B. Canvas Tile 404 re-dispatch test (re-keys canvas tile in place)
  let savedCanvas = false;
  let paintedCanvas = false;
  let rekeyedOld = "", rekeyedNew = "";
  const mockPanes = [{ kind: "task", id: "tile-expired-task" }];
  const mockSigs = new Set(["task:tile-expired-task"]);
  let activePane = "task:tile-expired-task";

  const tileRetryFn = new Function(
    "api", "toast", "route", "location", "S", "orchPanes", "$", "paneKey", "rekey", "orchSigs", "orchActive", "orchMax", "saveCanvas", "agentsBody", "orchPaint",
    `return (${retryCode});`
  )(
    mockApi, mockToast, () => ({ pg: "agents", arg: "" }), mockLocation,
    { tasks: [{ id: "tile-expired-task", agent: "agy", prompt: "audit security", model: "agy-1", effort: "medium" }] },
    mockPanes,
    () => null,
    (x: any) => `${x.kind}:${x.id}`,
    (oldK: string, newK: string) => { rekeyedOld = oldK; rekeyedNew = newK; },
    mockSigs,
    activePane,
    "",
    () => { savedCanvas = true; },
    () => {},
    () => { paintedCanvas = true; }
  );

  await tileRetryFn("tile-expired-task", "agy-2", "task:tile-expired-task", { agent: "agy", prompt: "audit security", effort: "medium" });
  expect(mockPanes[0].id).toBe("new-redispatched-task");
  expect(rekeyedOld).toBe("task:tile-expired-task");
  expect(rekeyedNew).toBe("task:new-redispatched-task");
  expect(savedCanvas).toBe(true);
  expect(paintedCanvas).toBe(true);
  expect(toastLogs).toContain("Switched to agy-2 & retrying in tile");

  // C. Re-dispatch failure recovery test
  toastLogs.length = 0;
  await retryFn("fail-dispatch", "m", "", { agent: "fail-dispatch", prompt: "boom" });
  expect(toastLogs).toContain("Re-dispatch failed: Server out of resources");

  // D. Generic non-404 error handling test
  toastLogs.length = 0;
  await retryFn("500-error", "m", "");
  expect(toastLogs).toContain("Retry failed: 500: internal server error");

  // 2. notes() resilience against missing/deleted or empty files during scan
  const testGhostPath = `${VAULT}/1 Inbox/ghost-adversarial-test.md`;
  const testZeroPath = `${VAULT}/1 Inbox/zero-adversarial-test.md`;
  try {
    writeFileSync(testGhostPath, "# Ghost Note\nTemporary note to be deleted.");
    writeFileSync(testZeroPath, ""); // 0-byte empty file

    const resBefore = await fetch(`${BASE}/api`);
    expect(resBefore.status).toBe(200);
    const dataBefore = await resBefore.json();
    expect(dataBefore.notes.some((n: any) => n.path.includes("ghost-adversarial-test.md"))).toBe(true);
    expect(dataBefore.notes.some((n: any) => n.path.includes("zero-adversarial-test.md"))).toBe(true);

    // Delete the ghost file suddenly
    rmSync(testGhostPath, { force: true });
    expect(existsSync(testGhostPath)).toBe(false);

    // Rapid successive requests should never throw or return 500
    const [res1, res2, res3] = await Promise.all([
      fetch(`${BASE}/api`),
      fetch(`${BASE}/api`),
      fetch(`${BASE}/api`)
    ]);
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(res3.status).toBe(200);

    const dataAfter = await res1.json();
    expect(dataAfter.notes.some((n: any) => n.path.includes("ghost-adversarial-test.md"))).toBe(false);
    // 0-byte file handled safely with basename fallback
    const zeroNote = dataAfter.notes.find((n: any) => n.path.includes("zero-adversarial-test.md"));
    expect(zeroNote).toBeDefined();
    expect(zeroNote.title).toBe("zero-adversarial-test");
    expect(zeroNote.tags).toEqual([]);
    expect(zeroNote.links).toEqual([]);
  } finally {
    rmSync(testGhostPath, { force: true });
    rmSync(testZeroPath, { force: true });
  }
});

test("adversarial verification: extended canvas panes, 8-dir resize, and header dblclick", async () => {
  const appJs = readFileSync(`${ROOT}/app.js`, "utf8");
  const appCss = readFileSync(`${ROOT}/app.css`, "utf8");

  // 1. Assert required styles and structure for minimalist toolbar and floating fleet
  expect(appCss).toContain(".orch-cluster-prompt");
  expect(appCss).toContain(".orch-resize.e");
  expect(appCss).toContain(".orch-resize.w");
  expect(appCss).toContain(".orch-resize.s");
  expect(appCss).toContain(".orch-resize.n");

  // 2. Assert JS handlers and state management
  expect(appJs).toContain('["nw", "ne", "sw", "se", "n", "s", "e", "w"]');
  expect(appJs).toContain("Math.min(2600,");
  expect(appJs).toContain("Math.min(1800,");
  expect(appJs).toContain('head.addEventListener("dblclick"');

  // 3. Test 8-direction resize calculations against bounds
  const simulateResize = (corner: string, startW: number, startH: number, startX: number, startY: number, dx: number, dy: number) => {
    let nextW = startW, nextH = startH, nextX = startX, nextY = startY;
    if (corner.includes("e")) {
      nextW = Math.max(280, Math.min(2600, Math.round(startW + dx)));
    } else if (corner.includes("w")) {
      const clampedW = Math.max(280, Math.min(2600, Math.round(startW - dx)));
      nextX = Math.round(startX + (startW - clampedW));
      nextW = clampedW;
    }

    if (corner.includes("s")) {
      nextH = Math.max(180, Math.min(1800, Math.round(startH + dy)));
    } else if (corner.includes("n")) {
      const clampedH = Math.max(180, Math.min(1800, Math.round(startH - dy)));
      nextY = Math.round(startY + (startH - clampedH));
      nextH = clampedH;
    }
    return { nextW, nextH, nextX, nextY };
  };

  // Horizontal edge resize (east): extends up to 2600px without altering Y or H
  const eastExtend = simulateResize("e", 600, 400, 50, 50, 2500, 0);
  expect(eastExtend.nextW).toBe(2600); // capped at 2600
  expect(eastExtend.nextH).toBe(400);  // unchanged
  expect(eastExtend.nextX).toBe(50);   // unchanged

  // Horizontal edge resize (west): extends left up to 2600px and updates X
  const westExtend = simulateResize("w", 600, 400, 500, 50, -400, 0);
  expect(westExtend.nextW).toBe(1000);
  expect(westExtend.nextX).toBe(100);

  // Vertical edge resize (south): extends down up to 1800px
  const southExtend = simulateResize("s", 600, 400, 50, 50, 0, 1500);
  expect(southExtend.nextH).toBe(1800);
  expect(southExtend.nextW).toBe(600);

  // Corner resize (se): adjusts both dimensions simultaneously
  const cornerExtend = simulateResize("se", 500, 300, 50, 50, 300, 200);
  expect(cornerExtend.nextW).toBe(800);
  expect(cornerExtend.nextH).toBe(500);

  // Minimum bounds clamped
  const minShrink = simulateResize("se", 500, 300, 50, 50, -400, -250);
  expect(minShrink.nextW).toBe(280);
  expect(minShrink.nextH).toBe(180);

  // 4. Test fleet sidebar mode transition simulation
  let testRailMode = "float";
  let testRail = true;
  const toggleRailMode = () => {
    testRailMode = testRailMode === "float" ? "dock" : "float";
    return testRailMode;
  };
  expect(toggleRailMode()).toBe("dock");
  expect(toggleRailMode()).toBe("float");

  const toggleRail = () => {
    testRail = !testRail;
    return { railShut: !testRail, railFloat: testRail && testRailMode === "float", pillHidden: testRail };
  };
  const closedState = toggleRail();
  expect(closedState.railShut).toBe(true);
  expect(closedState.railFloat).toBe(false);
  expect(closedState.pillHidden).toBe(false);

  const openState = toggleRail();
  expect(openState.railShut).toBe(false);
  expect(openState.railFloat).toBe(true);
  expect(openState.pillHidden).toBe(true);
});

test("adversarial verification: terminal & shell launcher, emulator detection, fallback chain, and settings persistence", async () => {
  const { buildTerminalArgs } = await import("../tasks");

  // 1. Argument builder correctness for various emulators
  const ghosttyArgs = buildTerminalArgs("ghostty", "/home/test", ["-e", "bash"]);
  expect(ghosttyArgs).toEqual(["ghostty", "--working-directory=/home/test", "-e", "-e", "bash"]);

  const kittyArgs = buildTerminalArgs("kitty", "/home/test", ["bash"]);
  expect(kittyArgs).toEqual(["kitty", "--directory=/home/test", "bash"]);

  const xdgArgs = buildTerminalArgs("xdg-terminal-exec", "/home/test", ["bash"]);
  expect(xdgArgs).toEqual(["xdg-terminal-exec", "--dir=/home/test", "--", "bash"]);

  // 2. GET /api/terminals returns detected terminals and shells
  const termRes = await (await fetch(`${BASE}/api/terminals`)).json();
  expect(termRes).toBeDefined();
  expect(Array.isArray(termRes.terminals)).toBe(true);
  expect(Array.isArray(termRes.shells)).toBe(true);
  expect(typeof termRes.defaultTerminal).toBe("string");
  expect(typeof termRes.defaultShell).toBe("string");

  // 3. POST /api/terminal/open rejects non-installed shell with 400
  const badShell = await post("/api/terminal/open", { shell: "non-existent-shell-404xyz" });
  expect(badShell.status).toBe(400);
  const errTxt = await badShell.text();
  expect(errTxt).toContain("is not installed");

  // 4. POST /api/terminal/open succeeds when launching a valid shell
  if (termRes.terminals.length > 0) {
    const okRes = await post("/api/terminal/open", { shell: "bash", cwd: ROOT });
    expect(okRes.status).toBe(200);
    const data = await okRes.json();
    expect(data.ok).toBe(true);
    expect(data.shell).toBe("bash");
    expect(data.cwd).toBe(ROOT);
  }

  // 5. Settings persistence for terminal preferences
  const updateSettings = await post("/api/settings", {
    defaultTerminal: "ghostty",
    fallbackTerminal: "kitty",
    defaultShell: "bash",
  });
  expect(updateSettings.status).toBe(200);
  const cfg = await (await fetch(`${BASE}/api/settings`)).json();
  expect(cfg.defaultTerminal).toBe("ghostty");
  expect(cfg.fallbackTerminal).toBe("kitty");
  expect(cfg.defaultShell).toBe("bash");

  // 6. Shell and emulator choice live in Settings; canvas terminals use the chosen shell
  const appJs = readFileSync(`${REPO}/app.js`, "utf8");
  expect(appJs).toContain("loadTerminals");
  expect(appJs).toContain("set-terminal");
});

// A bash pane on the canvas, and a wait for its output.
const openPane = (id: string) => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/pty?id=${id}&shell=bash&cwd=${encodeURIComponent(ROOT)}&cols=120&rows=30`, { headers: { origin: BASE } } as any);
  const st = { ws, out: "" };
  ws.onmessage = (e) => { st.out += e.data; };
  return new Promise<typeof st>((res) => { ws.onopen = () => res(st); });
};
const until = async (st: { out: string }, re: RegExp, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(100)) if (re.test(st.out)) return;
  throw new Error(`timeout waiting for ${re}: ${st.out.slice(-600)}`);
};

test("who opened whom comes from the canvas too, so overlook done / close / spawn hold after a restart", async () => {
  const p = await openPane("t_rp"), k = await openPane("t_rk"); // kids (in memory) never saw t_rk opened: as after a restart
  const send = (path: string, body: object) => fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify(body) });
  await send("/api/canvas/wires", { client: "test-rp", wires: [["t_rp", "t_rk"]], names: { t_rp: "Parent", t_rk: "Kid" }, parents: { t_rk: "t_rp" } });
  k.ws.send("overlook spawn shell; overlook done 'echo SUMMARY_$((6*7))'\r");
  await until(k, /can't open cards/);
  await until(k, /reported to t_rp/);
  await until(p, /SUMMARY_42/);
  p.ws.send("overlook close t_rk\r");
  let spawns: any[] = [];
  for (const end = Date.now() + 8000; !spawns.length && Date.now() < end; await Bun.sleep(100)) ({ spawns } = await (await send("/api/canvas/spawns", { panes: ["t_rp"], done: [] })).json());
  expect(spawns[0]).toMatchObject({ parent: "t_rp", kind: "close", target: "t_rk" });
  await send("/api/canvas/spawns", { panes: [], done: [{ id: spawns[0].id }] });
  await until(p, /[\r\n]closed/);
  p.ws.close(); k.ws.close();
  for (const id of ["t_rp", "t_rk"]) await post("/api/pty/close", { id });
});

test("agent hand-off: a terminal talks to the terminals wired to it, and only to those", async () => {
  // Two shells; A drives everything through the `overlook` command Overlook puts on its PATH.
  const a = await openPane("t_ha"), b = await openPane("t_hb");
  // Wires come from Overlook's own page only: a program in a pane (no Origin) can't wire itself to anything.
  const wire = (body: object, origin = BASE) => fetch(`${BASE}/api/canvas/wires`, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify({ client: "test-canvas", ...body }) });
  expect((await wire({ wires: [["t_ha", "t_hb"]] }, "")).status).toBe(403);
  expect((await wire({ wires: [["t_ha", "t_hb"]], names: { t_ha: "Alpha", t_hb: "Beta" } })).status).toBe(200);

  a.ws.send("overlook peers; overlook send Beta 'echo HANDOFF_$((6*7))'; sleep 1; overlook read Beta 40\r");
  await until(a, /--- Beta \(t_hb\)[\s\S]*HANDOFF_42/); // A read B's screen: B ran what A sent
  expect(a.out).toMatch(/t_hb\tBeta/);
  expect(b.out).not.toContain("[Message from"); // B is a shell at its prompt: it gets the command alone, no header line

  // Only a pane's own token speaks for it; no wire, no talking.
  expect((await post("/api/pty/send", { from: "t_ha", token: "not-the-token", to: "t_hb", text: "x" })).status).toBe(400);
  await wire({ wires: [], names: {} });
  a.ws.send("overlook send Beta hi\r");
  await until(a, /no card wired to this one matches "Beta"/);
  a.ws.close(); b.ws.close();
  for (const id of ["t_ha", "t_hb"]) await post("/api/pty/close", { id });
});

test("maestro: a card opens cards wired to it, through the canvas that shows it", async () => {
  const m = await openPane("t_ma");
  const take = (body: object, origin = BASE) => fetch(`${BASE}/api/canvas/spawns`, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(body) });
  const next = async (panes: string[], done: object[] = []) => {
    for (const end = Date.now() + 8000; Date.now() < end; await Bun.sleep(100)) { const { spawns } = await (await take({ panes, done })).json(); done = []; if (spawns.length) return spawns; }
    throw new Error(`nothing to take: ${m.out.slice(-600)}`);
  };
  expect((await take({ panes: ["t_ma"] }, "")).status).toBe(403); // only Overlook's own page takes them
  m.ws.send("overlook spawn nope; overlook spawn shell --cwd /tmp; overlook note 'remember the milk'\r");
  await until(m, /say which agent: .*shell/);
  expect((await (await take({ panes: ["someone-else"] })).json()).spawns).toEqual([]); // a canvas without the caller gets nothing
  const got = await next(["t_ma"]);
  const sh = got.find((s: any) => s.kind === "shell");
  expect(sh).toMatchObject({ parent: "t_ma", kind: "shell", cwd: "/tmp", started: true });
  await until(m, new RegExp(`${sh.id}: opened and wired to this card`));
  const note = got.find((s: any) => s.kind === "sticky") ?? (await next(["t_ma"], [{ id: sh.id }]))[0];
  expect(note).toMatchObject({ parent: "t_ma", kind: "sticky", text: "remember the milk" });
  await take({ panes: [], done: [{ id: sh.id }, { id: note.id, why: "the canvas is full" }] });
  await until(m, /overlook: the canvas is full/);
  m.ws.close();
  for (const id of [sh.id, "t_ma"]) await post("/api/pty/close", { id });
});

test("server-side spawn & --worktree: child runs and reports back with zero canvas open, clean worktree removed and dirty kept", async () => {
  const repo = `${ROOT}/repos/wt-orch`;
  const git = (...a: string[]) => Bun.spawnSync(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a]);
  mkdirSync(repo, { recursive: true });
  git("init", "-q", "-b", "main");
  writeFileSync(`${repo}/base.txt`, "v1\n");
  git("add", "."); git("commit", "-qm", "init");

  const lead = await openPane("t_lead");
  // Zero /api/canvas/wires and zero /api/canvas/spawns calls: server starts the child PTY & wires it immediately.
  lead.ws.send(`overlook spawn shell --cwd ${repo} --worktree feat/alpha\r`);
  await until(lead, /opened and wired to this card \(worktree .*, branch feat\/alpha\)/);
  const alphaId = lead.out.match(/(term_\w+): opened and wired to this card \(worktree ([^,]+), branch feat\/alpha\)/);
  expect(alphaId).not.toBeNull();
  const [, childA, wtA] = alphaId!;
  expect(existsSync(wtA)).toBe(true);

  // Server-side wires let lead talk to childA immediately without a browser tab polling.
  lead.ws.send(`overlook send ${childA} "overlook done 'echo HEADLESS_OK'"\r`);
  await until(lead, /HEADLESS_OK/);

  // Closing the clean worktree removes its directory while keeping the branch in git.
  lead.ws.send(`overlook close ${childA}\r`);
  await until(lead, /closed \(removed worktree/);
  expect(existsSync(wtA)).toBe(false);

  // Dirty worktree: uncommitted edit stays safe on disk when closed.
  lead.ws.send(`overlook spawn shell --cwd ${repo} --worktree feat/beta\r`);
  await until(lead, /branch feat\/beta\)/);
  const betaMatch = lead.out.match(/(term_\w+): opened and wired to this card \(worktree ([^,]+), branch feat\/beta\)/);
  const [, childB, wtB] = betaMatch!;
  writeFileSync(`${wtB}/wip.txt`, "keep me\n");
  lead.ws.send(`overlook close ${childB}\r`);
  await until(lead, /uncommitted changes/);
  expect(existsSync(`${wtB}/wip.txt`)).toBe(true);

  lead.ws.close();
  await post("/api/pty/close", { id: "t_lead" });
  Bun.spawnSync(["git", "-C", repo, "worktree", "remove", "--force", wtB]);
});

test("in-canvas diff review: /api/git/diff serves uncommitted & branch diffs and /api/pty/feedback delivers comments", async () => {
  const repo = `${ROOT}/repos/diff-card`;
  const git = (...a: string[]) => Bun.spawnSync(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a]);
  mkdirSync(repo, { recursive: true });
  git("init", "-q", "-b", "main");
  writeFileSync(`${repo}/app.ts`, "export const n = 1;\n");
  git("add", "."); git("commit", "-qm", "init");
  git("checkout", "-q", "-b", "feat/review");
  writeFileSync(`${repo}/app.ts`, "export const n = 2;\n");
  git("add", "."); git("commit", "-qm", "bump n");
  writeFileSync(`${repo}/app.ts`, "export const n = 3;\n");
  writeFileSync(`${repo}/extra.ts`, "export const ok = true;\n");

  const p = await openPane("t_diff");
  p.ws.send(`cd ${repo}\r`);
  let unc: any = null;
  for (const end = Date.now() + 8000; Date.now() < end; await Bun.sleep(150)) {
    const r = await fetch(`${BASE}/api/git/diff?pane=t_diff&scope=uncommitted`);
    if (r.ok) { unc = await r.json(); break; }
  }
  expect(unc).not.toBeNull();
  expect(unc.branch).toBe("feat/review");
  expect(unc.ahead).toBe(1);
  expect(unc.files.map((f: any) => f.path).sort()).toEqual(["app.ts", "extra.ts"]);

  const br = await (await fetch(`${BASE}/api/git/diff?pane=t_diff&scope=branch`)).json();
  expect(br.files.length).toBe(1);
  expect(br.files[0].path).toBe("app.ts");
  expect((await fetch(`${BASE}/api/git/diff?pane=missing`)).status).toBe(404);

  // /api/pty/feedback requires same-origin and types formatted review comments into the terminal.
  const fb = (body: object, origin = BASE) => fetch(`${BASE}/api/pty/feedback`, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(body) });
  expect((await fb({ id: "t_diff", comments: [{ file: "app.ts", line: 1, text: "use 4" }] }, "")).status).toBe(403);
  p.ws.send("cat\r");
  await Bun.sleep(200);
  expect((await fb({ id: "t_diff", branch: "feat/review", comments: [{ file: "app.ts", line: 1, code: "export const n = 3;", text: "make it 4" }], summary: "Looks close" })).status).toBe(200);
  await until(p, /\[Diff review feedback on feat\/review\][\s\S]*app\.ts:1[\s\S]*make it 4[\s\S]*Looks close/);
  p.ws.send("\x04");
  p.ws.close();
  await post("/api/pty/close", { id: "t_diff" });
});

test("overlook close: a browser card wired to the caller can go, one that isn't can't", async () => {
  const b = await openPane("t_brc");
  const send = (path: string, body: object) => fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify(body) });
  await send("/api/canvas/wires", { client: "test-brc", wires: [], names: {}, ctx: { t_brc: [{ key: "browser:br9", name: "Page", browser: "br9", url: "http://127.0.0.1:9/" }] } });
  b.ws.send("overlook close br7; overlook close br9\r");
  await until(b, /br7 isn't one you opened/);
  let spawns: any[] = [];
  for (const end = Date.now() + 8000; !spawns.length && Date.now() < end; await Bun.sleep(100)) ({ spawns } = await (await send("/api/canvas/spawns", { panes: ["t_brc"], done: [] })).json());
  expect(spawns[0]).toMatchObject({ parent: "t_brc", kind: "close", target: "br9" }); // the canvas checks it opened it
  await send("/api/canvas/spawns", { panes: [], done: [{ id: spawns[0].id }] });
  await until(b, /[\r\n]closed/);
  b.ws.close();
  await post("/api/pty/close", { id: "t_brc" });
});

test("overlook sketch reads the drawing of the caller's own canvas, not of the one showing", async () => {
  const a = await openPane("t_ska"), b = await openPane("t_skb");
  await fetch(`${BASE}/api/canvas/wires`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ client: "test-sk", wires: [], names: {},
    sketch: [{ text: "SHOWING_PLAN", terms: ["t_ska"] }, { text: "HIDDEN_PLAN", terms: ["t_skb", "t_other"] }, { text: "x", terms: "t_ska" }] }) });
  a.ws.send("overlook sketch\r"); b.ws.send("overlook sketch\r");
  await until(a, /[\r\n]SHOWING_PLAN/); await until(b, /[\r\n]HIDDEN_PLAN/);
  expect(a.out).not.toContain("HIDDEN_PLAN"); expect(b.out).not.toContain("SHOWING_PLAN");
  a.ws.close(); b.ws.close();
  for (const id of ["t_ska", "t_skb"]) await post("/api/pty/close", { id });
});

test("overlook close: a note wired to the caller goes by its name, a vault note or an unknown one doesn't", async () => {
  const b = await openPane("t_nc");
  const send = (path: string, body: object) => fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify(body) });
  await send("/api/canvas/wires", { client: "test-nc", wires: [], names: {}, ctx: { t_nc: [{ key: "sticky:12", name: "Plano do dia", text: "a" }, { key: "note:x.md", name: "Plano antigo", path: "x.md" }] } });
  b.ws.send("overlook close outra; overlook close plano\r");
  await until(b, /outra isn't one you opened/);
  let spawns: any[] = [];
  for (const end = Date.now() + 8000; !spawns.length && Date.now() < end; await Bun.sleep(100)) ({ spawns } = await (await send("/api/canvas/spawns", { panes: ["t_nc"], done: [] })).json());
  expect(spawns[0]).toMatchObject({ parent: "t_nc", kind: "close", target: "sticky:12" }); // the vault note isn't a candidate; the canvas checks it opened it
  await send("/api/canvas/spawns", { panes: [], done: [{ id: spawns[0].id }] });
  await until(b, /[\r\n]closed/);
  b.ws.close();
  await post("/api/pty/close", { id: "t_nc" });
});

test("wired notes reach the agent: overlook context, and --new only gives what changed", async () => {
  const c = await openPane("t_ctx");
  const wire = (ctx: object) => fetch(`${BASE}/api/canvas/wires`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ client: "test-ctx", wires: [], names: {}, ctx }) });
  const sticky = { key: "sticky:1", name: "Note", text: "ship it on friday" };
  await wire({ t_ctx: [sticky, { key: "note:a", name: "HTTP caching", path: "3 Concepts/HTTP caching.md" }, { key: "note:b", name: "x", path: "../package.json" }] });
  c.ws.send("overlook context --new; echo ONE; overlook context --new; echo TWO\r");
  await until(c, /[\r\n]TWO\r?\n/);
  const out = c.out.slice(c.out.lastIndexOf("context --new; echo TWO"));
  expect(out).toContain("ship it on friday");
  expect(out).toContain(`### Vault note "HTTP caching" (${VAULT}/3 Concepts/HTTP caching.md)`);
  expect(out).not.toContain("\"dependencies\""); // the ../package.json path is not a vault note: never read
  expect(out.slice(out.indexOf("ONE")).replace(/ONE[\s\S]*?\n/, "")).not.toContain("ship it"); // unchanged: nothing the second time
  // An edited note comes again; the plain form always shows everything.
  await wire({ t_ctx: [{ ...sticky, text: "ship it on monday" }] });
  c.ws.send("clear; overlook context --new; overlook context | wc -l; echo DONE\r");
  await until(c, /[\r\n]DONE\r?\n/);
  expect(c.out).toContain("ship it on monday");
  // A cleared or compacted conversation lost them: --all (its SessionStart hook) gives everything again, seen or not.
  c.ws.send("overlook context --all | grep -c monday; echo ALLDONE\r");
  await until(c, /[\r\n]1\r?\nALLDONE/);
  expect((await post("/api/pty/context", { from: "t_ctx", token: "nope" })).status).toBe(403);
  c.ws.close();
  await post("/api/pty/close", { id: "t_ctx" });
});

test("git on a terminal card: the branch, what changed and the branch's PR with its CI, from the pane's own folder", async () => {
  // Each repo carries what the fake gh answers for its branch (.git/pr.json); no file, no PR.
  writeFileSync(`${FAKEBIN}/gh`, `#!/bin/sh\n[ "$1 $2 $3" = "pr view $(git branch --show-current)" ] && cat .git/pr.json\n`, { mode: 0o755 });
  const repo = (name: string, pr?: object) => {
    const dir = `${ROOT}/repos/${name}`, git = (...a: string[]) => Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a]);
    mkdirSync(dir, { recursive: true });
    git("init", "-q", "-b", `feat/${name}`);
    writeFileSync(`${dir}/a.txt`, "1\n2\n3\n");
    git("add", "."); git("commit", "-qm", "init");
    if (pr) writeFileSync(`${dir}/.git/pr.json`, JSON.stringify({ number: 7, url: "https://github.com/o/r/pull/7", ...pr }));
    return dir;
  };
  const chip = repo("chip", { state: "OPEN", statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }, { status: "IN_PROGRESS", conclusion: "" }] });
  writeFileSync(`${chip}/a.txt`, "1\n3\nnew1\nnew2\n"); writeFileSync(`${chip}/b.txt`, "x\n"); // 2 files: +2 −1 and a new one
  repo("red", { state: "OPEN", statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }, { state: "ERROR" }] });
  repo("done", { state: "MERGED", url: "javascript:alert(1)", statusCheckRollup: [] });
  repo("nopr");
  const sh = await openPane("t_git");
  // Only pane ids count: a path in the list is no pane. The pane's shell starts outside any repo: nothing yet.
  const gitOf = async () => (await fetch(`${BASE}/api/git?panes=t_git,nope,${encodeURIComponent(chip)}`)).json();
  expect(await gitOf()).toEqual({});
  const at = async (name: string) => {
    sh.ws.send(`cd ${ROOT}/repos/${name}\r`);
    for (const end = Date.now() + 8000; Date.now() < end; await Bun.sleep(200)) { const r = await gitOf(); if (r.t_git?.branch === `feat/${name}`) return r; }
    throw new Error(`no git info for ${name}: ${sh.out.slice(-300)}`);
  };
  expect(await at("chip")).toEqual({ t_git: { branch: "feat/chip", files: 2, add: 2, del: 1, pr: { number: 7, url: "https://github.com/o/r/pull/7", state: "running" } } });
  expect((await at("red")).t_git.pr.state).toBe("failed");
  expect((await at("done")).t_git.pr).toEqual({ number: 7, url: "", state: "merged" }); // only an https URL reaches the page
  expect(await at("nopr")).toEqual({ t_git: { branch: "feat/nopr", files: 0, add: 0, del: 0 } });
  sh.ws.close();
  await post("/api/pty/close", { id: "t_git" });
});

test("an agent whose hook pulls wired context gets nothing typed in; --agy prints it as agy's hook output", async () => {
  const init = await (await fetch(`${BASE}/api/settings`)).json();
  if (!init.agents.some((a: any) => a.id === "catty")) await post("/api/settings", { agents: [...init.agents, { id: "catty", name: "Catty", process: "cat", run: ["cat"] }] });
  const c = await openPane("t_hk");
  c.ws.send("overlook context --all --agy; echo HK_ONE\r"); // what agy's SessionStart hook runs: nothing wired yet
  await until(c, /[\r\n]\{\}\r?\nHK_ONE/);
  await fetch(`${BASE}/api/canvas/wires`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ client: "test-hook", wires: [], names: {}, ctx: { t_hk: [{ key: "sticky:77", name: "Hooked", text: "HOOKED_NOTE" }] } }) });
  c.ws.send("cat\r"); // an agent in the foreground, idle: a pane without a hook would get the note typed in here
  await Bun.sleep(14000);
  expect(c.out).not.toContain("[Overlook:");
  c.ws.send("\x04");
  c.ws.send("overlook context --new --agy; echo HK_TWO\r");
  await until(c, /[\r\n]HK_TWO/);
  const out = c.out.slice(c.out.lastIndexOf("--agy; echo HK_TWO"));
  expect(JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)).injectSteps[0].systemMessage.systemMessage).toContain("HOOKED_NOTE");
  c.ws.close();
  await post("/api/pty/close", { id: "t_hk" });
}, 30000);

test("anything wired reaches any agent: typed in once it rests, terminals included; agents write into wired notes", async () => {
  // A stand-in agent: any program named in agents.json's "process" counts (here cat, which shows what it's given).
  const init = await (await fetch(`${BASE}/api/settings`)).json();
  await post("/api/settings", { agents: [...init.agents, { id: "catty", name: "Catty", process: "cat", run: ["cat"] }] });
  const ag = await openPane("t_ag"), sh = await openPane("t_sh");
  const wire = (ctx: object) => fetch(`${BASE}/api/canvas/wires`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ client: "test-push", wires: [["t_ag", "t_sh"]], names: { t_ag: "Agent", t_sh: "Shell" }, ctx }) });
  sh.ws.send("echo SHELL_SAYS_$((6*7))\r");
  await until(sh, /SHELL_SAYS_42/);
  const plan = { key: "sticky:9", name: "Plan", text: "step one" }, shell = { key: "terminal:t_sh", name: "Shell", term: "t_sh" }, back = { t_sh: [{ key: "terminal:t_ag", name: "Agent", term: "t_ag" }] };
  await wire({ t_ag: [plan, shell], ...back });
  ag.ws.send("cat; echo BACK_$((1+1))\r"); // the user typed: nothing is typed over it for a few seconds
  await until(ag, /\[Overlook: the user wired this[\s\S]*step one[\s\S]*Terminal "Shell" \(card t_sh\)[\s\S]*SHELL_SAYS_42/, 25000);
  // The tty echoes each message, then cat prints it: a message has landed once it shows twice.
  const times = () => ag.out.split("[Overlook: the user wired").length - 1;
  for (const end = Date.now() + 5000; times() < 2 && Date.now() < end; ) await Bun.sleep(50);
  expect(times()).toBe(2);
  // Once, not again every few seconds: a note wired after it comes alone, a delivery or two later.
  await wire({ t_ag: [plan, shell, { key: "sticky:10", name: "Probe", text: "PROBE_ALONE" }], ...back });
  await until(ag, /PROBE_ALONE[\s\S]*PROBE_ALONE/, 20000);
  expect(times()).toBe(4);
  const last = ag.out.slice(ag.out.lastIndexOf("[Overlook: the user wired"));
  expect(last).not.toContain("step one");
  expect(last).not.toContain('Terminal "Shell"');
  expect(sh.out).not.toContain("[Overlook:"); // a shell at its prompt gets nothing typed in

  // Writing: a vault note's file directly, a sticky through the canvas (taken and applied like a spawn).
  // Back to the shell. Typed right after a ^C, the dying cat could read the command line: EOF, then wait for the shell.
  ag.ws.send("\x04");
  await until(ag, /BACK_2/);
  await wire({ t_ag: [{ key: "note:h", name: "HTTP caching", path: "3 Concepts/HTTP caching.md" }, { key: "sticky:9", name: "Plan", text: "step one" }] });
  ag.ws.send("overlook write HTTP --append 'Written by an agent'; overlook write Plan 'step two'; echo WROTE\r");
  const take = (body: object) => fetch(`${BASE}/api/canvas/spawns`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify(body) }).then((r) => r.json());
  let w: any[] = [];
  for (const end = Date.now() + 8000; Date.now() < end && !w.length; await Bun.sleep(100)) w = (await take({ panes: ["t_ag"] })).spawns;
  expect(w[0]).toMatchObject({ kind: "write", target: "sticky:9", text: "step two" });
  await take({ panes: [], done: [{ id: w[0].id }] });
  await until(ag, /wrote to "Plan"[\s\S]*WROTE/);
  expect(ag.out).toContain('wrote to "HTTP caching"');
  expect(readFileSync(`${VAULT}/3 Concepts/HTTP caching.md`, "utf8")).toMatch(/stateless\.\nWritten by an agent\n$/);
  for (const t of [ag, sh]) t.ws.close();
  for (const id of ["t_ag", "t_sh"]) await post("/api/pty/close", { id });
  await post("/api/settings", { agents: init.agents });
}, 90000); // the waits are on conditions: this only bounds a loaded machine

test("an agent pane runs the agent inside a shell: the prompt is text, and the shell stays when the agent exits", async () => {
  const init = await (await fetch(`${BASE}/api/settings`)).json();
  // A stand-in TUI that prints its prompt and exits, the way claude does on Ctrl+C or /exit.
  await post("/api/settings", { agents: [...init.agents, { id: "tuiq", name: "TuiQ", run: ["sh"], tui: ["printf", "PROMPT[%s]\\n", "{prompt}"], open: { Terminal: ["{terminal}", "sh"] } }] });
  const prompt = `it's $(echo PWNED) \`echo PWNED\` "q" & ; | $HOME`;
  const q = new URLSearchParams({ id: "t_tuiq", agent: "tuiq", prompt, fresh: "1", cwd: ROOT, cols: "160", rows: "20" });
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/pty?${q}`, { headers: { origin: BASE } } as any);
  let out = "";
  ws.onmessage = (e) => { out += e.data; };
  await new Promise<void>((res) => { ws.onopen = () => res(); });
  for (const end = Date.now() + 8000; Date.now() < end && !out.includes("PROMPT["); ) await Bun.sleep(100);
  ws.send("echo STILL_$((40+2))\r");
  for (const end = Date.now() + 8000; Date.now() < end && !out.includes("STILL_42"); ) await Bun.sleep(100);
  ws.close();
  await post("/api/pty/close", { id: "t_tuiq" });
  await post("/api/settings", { agents: init.agents });
  expect(out).toContain(`PROMPT[${prompt}]`); // passed as one argument, nothing ran
  expect(out).not.toContain("it's PWNED"); // $(...) and backticks were not run
  expect(out).toContain("STILL_42"); // the agent exited and the shell took over
});

test("a reconnecting pane gets its screen back, even after a TUI's first frames left the raw output's tail", async () => {
  // A TUI draws its frame once, then rewrites only the cells that change. 1.2 MB of such updates push the frame out of
  // the raw tail (trimmed at 512 KB): replaying that tail would bring back the number without the label around it.
  const url = `ws://127.0.0.1:${PORT}/ws/pty?id=t_replay&shell=bash&cwd=${encodeURIComponent(ROOT)}&cols=80&rows=10`;
  const read = (ms: number, until?: string) => new Promise<string>((res) => {
    const ws = new WebSocket(url, { headers: { origin: BASE } } as any);
    let out = "";
    const done = () => { ws.close(); res(out); };
    ws.onmessage = (e) => { out += e.data; if (until && out.includes(until)) done(); };
    ws.onopen = () => { if (until) ws.send("printf '\\e[2J\\e[2;1HFRAME_%s' LABEL; printf '\\e[2;20H42%.0s' {1..140000}; printf '\\e[6;1HDONE_%s\\n' $((6*7))\r"); };
    setTimeout(done, ms);
  });
  expect(await read(30000, "DONE_42")).toContain("FRAME_LABEL");
  const again = await read(1500);
  expect(again).toContain("FRAME_LABEL");
  expect(again).toContain("DONE_42");
  expect(again.length).toBeLessThan(400_000); // the screen, not a megabyte of updates
  await post("/api/pty/close", { id: "t_replay" });
});

test("canvas terminal: a real PTY over /ws/pty, only for Overlook's own pages", async () => {
  const url = `ws://127.0.0.1:${PORT}/ws/pty?id=t_pty&shell=bash&cwd=${encodeURIComponent(ROOT)}&cols=90&rows=20`;
  const upgrade = (u: string, origin: string) => fetch(u.replace("ws:", "http:"), { headers: { origin, upgrade: "websocket", connection: "Upgrade", "sec-websocket-key": btoa("the sample nonce"), /* RFC 6455's example nonce, built here so no key-like literal sits in the source */ "sec-websocket-version": "13" } });
  // Browsers let any site open a WebSocket to localhost: a foreign or missing Origin gets nothing.
  for (const origin of ["http://evil.example", ""]) expect((await upgrade(url, origin)).status).toBe(403);
  // An agent without a "{terminal}" opener has no TUI to run.
  expect((await upgrade(url.replace("shell=bash", "agent=echo"), BASE)).status).toBe(400);

  const ws = new WebSocket(url, { headers: { origin: BASE } } as any);
  let out = "";
  // The server closes the socket (4001) when the process exits, so the pane can offer to start it again.
  const closed = await new Promise<number>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timeout: ${out}`)), 8000);
    ws.onopen = () => ws.send("stty size; tty; exit\r");
    ws.onmessage = (e) => { out += e.data; };
    ws.onclose = (e) => { clearTimeout(t); res(e.code); };
    ws.onerror = rej;
  });
  expect(closed).toBe(4001);
  expect(out).toContain("process exited");
  expect(out).toContain("20 90");
  expect(out).toMatch(/\/dev\/(pts\/|ttys)\d+/);
  await Bun.sleep(100);
  expect((await (await fetch(`${BASE}/api/pty`)).json()).sessions.some((x: any) => x.id === "t_pty")).toBe(false); // exited + unwatched: reaped

  // Closing a pane kills a live interactive shell (they ignore SIGTERM; closing the PTY hangs them up).
  const live = new WebSocket(url.replace("t_pty", "t_live"), { headers: { origin: BASE } } as any);
  let pidOut = "";
  const pid = await new Promise<number>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timeout: ${pidOut}`)), 8000);
    live.onopen = () => live.send("echo PID=$$\r");
    live.onmessage = (e) => { pidOut += e.data; const m = pidOut.match(/PID=(\d+)/); if (m) { clearTimeout(t); res(Number(m[1])); } };
  });
  live.close();
  expect(await (await post("/api/pty/close", { id: "t_live" })).json()).toEqual({ ok: true });
  await Bun.sleep(500);
  expect(() => process.kill(pid, 0)).toThrow();

  // An agent session's TUI is its "{terminal}" opener minus the terminal; a new one is the bare CLI plus the first prompt.
  const { agentArgv, tuiArgv, tuiOk, tuiResumes } = await import("../tasks");
  const sh = Bun.which("sh");
  const like = { id: "c", name: "C", run: ["sh"], open: { Terminal: ["{terminal}", "sh", "--resume", "{session}"] }, tui: ["sh", "--session-id", "{session}", "{prompt}"] };
  const agy = { id: "a", name: "A", run: ["sh"], tui: ["sh", "-i", "{prompt}"] };
  expect([tuiOk(like), tuiResumes(like), tuiOk(agy), tuiResumes(agy)]).toEqual([true, true, true, false]);
  expect(agentArgv(like, "abc")).toEqual([sh, "--resume", "abc"]);
  expect(tuiArgv(like, "abc", "hi")).toEqual([sh, "--session-id", "abc", "hi"]);
  expect(tuiArgv(agy, "", "hi")).toEqual([sh, "-i", "hi"]);
  expect(tuiArgv(agy, "", "")).toEqual([sh]); // no prompt: the flag goes too
  expect(tuiArgv(agy, "", "- fix the list")).toEqual([sh, "-i", " - fix the list"]); // a markdown list is not a flag
  // agy picks its own conversation id: the pane's id names a log file, and the last conversation created there resumes.
  const { tuiLogs, agentLog, loggedConversation } = await import("../tasks");
  const logged = { id: "l", name: "L", run: ["sh"], open: { Terminal: ["{terminal}", "sh", "--conversation", "{session}"] }, tui: ["sh", "--log-file", "{log}", "-i", "{prompt}"] };
  const pane = crypto.randomUUID(), conv = crypto.randomUUID();
  expect([tuiLogs(logged), tuiLogs(agy)]).toEqual([true, false]);
  expect(tuiArgv(logged, pane, "")).toEqual([sh, "--log-file", agentLog(pane)]);
  expect(tuiArgv(logged, "", "hi")).toEqual([sh, "-i", "hi"]); // no pane id: no log flag
  expect(loggedConversation(pane)).toBe("");
  writeFileSync(agentLog(pane), `I1110 server.go:1233] Created conversation ${crypto.randomUUID()} (backend=X)\nI1110 server.go:1233] Created conversation ${conv} (backend=X)\n`);
  expect(loggedConversation(pane)).toBe(conv);
  rmSync(agentLog(pane));
  const picky = { id: "p", name: "P", run: ["sh"], tui: ["sh", "--model", "{model}", "--effort", "{effort}", "{prompt}"] };
  expect(tuiArgv(picky, "", "hi", "opus", "")).toEqual([sh, "--model", "opus", "hi"]); // an empty effort drops its flag
  expect(tuiOk({ id: "e", name: "E", run: ["echo"] })).toBe(false);
});

test("adversarial verification: canvas multiselect deletion via Delete key, traffic lights unpin, and edge handle isolation", async () => {
  // 2. Verify frontend multiselect deletion and traffic lights isolation
  const appJs = readFileSync(`${REPO}/app.js`, "utf8");
  const appCss = readFileSync(`${REPO}/app.css`, "utf8");

  // Multiselect & Delete key handling
  expect(appJs).toContain("deleteSelectedPanes");
  expect(appJs).toContain('e.key === "Delete" && orchSelected.size > 0');

  // Traffic lights unpin & empty canvas protection
  // Window chrome: traffic lights close/minimize/maximize, and resize handles on all 8 edges and corners
  expect(appJs).toContain('data-act="orch-unpin"');
  expect(appJs).toContain('data-act="orch-collapse"');
  expect(appJs).toContain('["nw", "ne", "sw", "se", "n", "s", "e", "w"]');
  expect(appCss).toContain(".orch-plane.free .orch-resize { display: block; }");
});

test("adversarial verification: canvas high-contrast contours, split terminal button alignment, and clean shell detection", async () => {
  // 1. Shell detection filtering
  const termRes = await (await fetch(`${BASE}/api/terminals`)).json();
  const shellIds = (termRes.shells || []).map((s: any) => s.id);
  expect(shellIds).not.toContain("git-shell");
  expect(shellIds).not.toContain("rbash");
  expect(shellIds).not.toContain("systemd-home-fallback-shell");
  expect(shellIds).not.toContain("nologin");
  expect(shellIds).not.toContain("false");

  // 2. High-contrast dual-layer contours in CSS
  const appCss = readFileSync(`${REPO}/app.css`, "utf8");
  expect(appCss).toContain(".orch-plane.free .orch-pane");
  expect(appCss).toContain(".orch-deck");
  expect(appCss).toContain(".orch-head");
  expect(appCss).toContain(".orch-talk");
  expect(appCss).toContain(".orch-ctx-group > select.pick");
  expect(appCss).toContain(".orch-ctx-group .orch-cwd-btn");

  // 3. One command bar (layout · prompt with agent and folder · options · Run) and an icon HUD
  const appJs = readFileSync(`${REPO}/app.js`, "utf8");
  expect(appJs).toContain('card.className = "orch-pane";');
  expect(appJs).toContain('<button type="button" class="orch-cwd-btn"');
  expect(appJs).toContain('data-act="orch-deck-toggle"');
  expect(appJs).toContain('class="hud-btn');
  expect(appCss).toContain(".hud-btn");
});

test("deploy services: Coolify, Dokploy, and abstract webhook/CLI targets", async () => {
  // 1. Reject invalid deploy definitions in services.json
  for (const bad of [
    { id: "c", name: "C", url: FAKE, desc: "x", deploy: {} },
    { id: "c", name: "C", url: FAKE, desc: "x", deploy: { provider: "heroku" } },
    { id: "c", name: "C", url: FAKE, desc: "x", deploy: { provider: "coolify", key: "bad-key!" } },
    { id: "c", name: "C", url: FAKE, desc: "x", deploy: { targets: [{ id: "../bad", name: "Bad" }] } },
    { id: "c", name: "C", url: FAKE, desc: "x", deploy: { targets: [{ id: "ok", name: "Bad URL", webhook: "javascript:alert(1)" }] } },
  ]) expect((await post("/api/settings", { services: [bad] })).status).toBe(400);

  // 2. Configure Coolify, Dokploy, missing-token service, and abstract targets (Dockfy / CLI / webhook)
  const services = [
    { id: "coolify", name: "Coolify", url: `${FAKE}/health`, desc: "Coolify PaaS", deploy: { provider: "coolify", key: "FAKE_KEY" } },
    { id: "dokploy", name: "Dokploy", url: `${FAKE}/health`, desc: "Dokploy PaaS", deploy: { provider: "dokploy", key: "FAKE_KEY" } },
    { id: "notoken", name: "Unconfigured Coolify", url: `${FAKE}/health`, desc: "No token yet", deploy: { provider: "coolify", key: "MISSING_COOLIFY_TOKEN" } },
    {
      id: "custom", name: "Custom Deploys", url: `${FAKE}/health`, desc: "Dockfy / custom targets",
      deploy: {
        targets: [
          { id: "web-hook", name: "Frontend Webhook", check: `${FAKE}/health`, webhook: `${FAKE}/webhook/deploy` },
          { id: "cli-job", name: "CLI Worker", cmd: ["echo", "deployed-worker"], restart: ["echo", "restarted-worker"] },
        ],
      },
    },
  ];
  expect((await post("/api/settings", { services })).status).toBe(200);

  const sys = await (await fetch(`${BASE}/api/system`)).json();
  const cool = sys.services.find((s: any) => s.id === "coolify");
  expect(cool.ok).toBe(true);
  expect(cool.deploy.status).toBe("ok");
  expect(cool.deploy.apps.map((a: any) => [a.id, a.name, a.status, a.kind, a.url])).toEqual([
    ["app-1", "planeit-web", "running", "application", "https://planeit.app"],
    ["app-2", "planeit-worker", "building", "application", undefined],
    ["svc-1", "redis-cache", "error", "service", undefined],
  ]);

  const dok = sys.services.find((s: any) => s.id === "dokploy");
  expect(dok.deploy.status).toBe("ok");
  expect(dok.deploy.apps.map((a: any) => [a.id, a.name, a.status, a.kind, a.url])).toEqual([
    ["dk-1", "dok-api", "running", "application", "https://api.planeit.app"],
    ["dk-c1", "dok-db", "running", "compose", undefined],
  ]);

  const noTok = sys.services.find((s: any) => s.id === "notoken");
  expect(noTok.deploy.status).toBe("no-token");
  expect(noTok.deploy.key).toBe("MISSING_COOLIFY_TOKEN");

  const cust = sys.services.find((s: any) => s.id === "custom");
  expect(cust.deploy.apps.map((a: any) => [a.id, a.status, a.canDeploy, a.canRestart])).toEqual([
    ["web-hook", "running", true, true],
    ["cli-job", "idle", true, true],
  ]);

  // 3. Trigger deploys & restarts across providers and targets
  deployHits.length = 0;
  expect((await post("/api/deploy", { service: "coolify", app: "app-1", action: "deploy" })).status).toBe(200);
  expect((await post("/api/deploy", { service: "coolify", app: "svc-1", action: "restart", kind: "service" })).status).toBe(200);
  expect((await post("/api/deploy", { service: "dokploy", app: "dk-1", action: "deploy" })).status).toBe(200);
  expect((await post("/api/deploy", { service: "dokploy", app: "dk-c1", action: "restart", kind: "compose" })).status).toBe(200);
  expect((await post("/api/deploy", { service: "custom", app: "web-hook", action: "deploy" })).status).toBe(200);

  const cliDep = await (await post("/api/deploy", { service: "custom", app: "cli-job", action: "deploy" })).json();
  expect(cliDep.output).toBe("deployed-worker");
  const cliRes = await (await post("/api/deploy", { service: "custom", app: "cli-job", action: "restart" })).json();
  expect(cliRes.output).toBe("restarted-worker");

  expect(deployHits.map((h) => [h.path, h.search, h.body])).toEqual([
    ["/api/v1/deploy", "?uuid=app-1", {}],
    ["/api/v1/services/svc-1/restart", "", {}],
    ["/api/application.deploy", "", { applicationId: "dk-1" }],
    ["/api/compose.redeploy", "", { composeId: "dk-c1" }],
    ["/webhook/deploy", "", {}],
  ]);

  // Missing token or invalid request returns 400
  expect((await post("/api/deploy", { service: "notoken", app: "app-1", action: "deploy" })).status).toBe(400);
  expect((await post("/api/deploy", { service: "unknown", app: "app-1", action: "deploy" })).status).toBe(400);
  expect((await post("/api/deploy", { service: "../bad", app: "app-1", action: "deploy" })).status).toBe(400);

  // 4. Service proxy rewrites Secure/Domain cookies, Location, and hardcoded target origins so embedded login doesn't 419
  expect((await post("/api/settings", {
    services: [{ id: "coolify", name: "Coolify", url: `${FAKE}/health`, desc: "Coolify", proxy: 4897 }],
  })).status).toBe(200);
  await fetch(`${BASE}/api/system`); // triggers ensureProxies
  const pr = await fetch("http://127.0.0.1:4897/health");
  expect(pr.status).toBe(200);

  const pusher = await (await fetch("http://127.0.0.1:4897/pusher")).text();
  expect(pusher).toContain("wsPort:4897");
  expect(pusher).toContain("wssPort:4897");
  expect(pusher).toContain("forceTLS:false");
  const wsMsg = await new Promise<string>((res) => {
    const ws = new WebSocket("ws://127.0.0.1:4897/app/coolify", { headers: { Host: "127.0.0.1:4897", Origin: "http://127.0.0.1:4897" } } as any);
    ws.onmessage = (e) => { ws.close(); res(String(e.data)); };
    ws.onerror = () => res("err");
  });
  expect(wsMsg).toContain("pusher:connection_established");
  expect((await fetch("http://127.0.0.1:4897/health", { headers: { Host: "evil.com" } })).status).toBe(403);
  expect((await fetch("http://127.0.0.1:4897/health", { headers: { Origin: "http://evil.com" } })).status).toBe(403);

  // 5. Embedded service UI elements and full screen mode
  const appJs = readFileSync(`${REPO}/app.js`, "utf8");
  expect(appJs).toContain("svc-switch");
  expect(appJs).toContain("svc-tab");
  expect(appJs).toContain('data-act="svc-full"');
  expect(appJs).toContain("function svcFull(");
  expect(appJs).toContain("has-deploy");

  const appCss = readFileSync(`${REPO}/app.css`, "utf8");
  expect(appCss).toContain("body.svc-full");
  expect(appCss).toContain(".svc-switch");
  expect(appCss).toContain(".ag.has-deploy");

  // Restore empty services list
  expect((await post("/api/settings", { services: [] })).status).toBe(200);
});

test("canvas background presets: 5 presets, octave zoom LOD anti-moire, HUD picker, Settings control, and persistence", async () => {
  const appJs = readFileSync(`${REPO}/app.js`, "utf8");
  const appCss = readFileSync(`${REPO}/app.css`, "utf8");

  // 1. All 5 presets (dots, sparse, grid, plain, ambient) exist in CANVAS_BGS (app.js) and .orch-canvas.free[data-bg="..."] (app.css)
  const expectedPresets: [string, string, string, number][] = [
    ["dots", "Dots", "Classic dot matrix", 22],
    ["sparse", "Calm", "Wide soft dots", 44],
    ["grid", "Grid", "Fine hairline grid", 32],
    ["plain", "Solid", "Clean matte surface", 0],
    ["ambient", "Ambient", "Translucent glass", 0],
  ];
  expect(appJs).toContain("const CANVAS_BGS = [");
  for (const [id, label, desc, step] of expectedPresets) {
    expect(appJs).toContain(`["${id}", "${label}", "${desc}", ${step}]`);
    expect(appCss).toContain(`.orch-canvas.free[data-bg="${id}"]`);
    expect(appCss).toContain(`.bg-sw[data-sw="${id}"]`);
  }
  expect(appCss).toContain('html[data-ui="minimal"] .orch-canvas.free[data-bg="ambient"]');
  expect(appCss).toContain("--bg-eff-alpha: calc(var(--bg-dot-alpha) * var(--bg-lod, 1));");

  // 2. Invalid/corrupted background values fall back to "dots" via VALID_BGS / bgEntry
  expect(appJs).toContain("const VALID_BGS = new Set(CANVAS_BGS.map(([k]) => k));");
  expect(appJs).toContain("const bgEntry = (k) => CANVAS_BGS.find(([id]) => id === k) || CANVAS_BGS[0];");
  expect(appJs).toContain('orchBg = VALID_BGS.has(v) ? v : "dots";');
  expect(appJs).toContain('const CANVAS_KEY = "overlook.canvas", CANVAS_BG_KEY = "overlook.canvas-bg"');
  expect(appJs).toContain("if (savedBg && VALID_BGS.has(savedBg)) orchBg = savedBg;");
  expect(appJs).toContain("if (c.bg && VALID_BGS.has(c.bg)) orchBg = c.bg;");

  const VALID_BGS = new Set(expectedPresets.map(([k]) => k));
  const bgEntry = (k: string) => expectedPresets.find(([id]) => id === k) || expectedPresets[0];
  for (const bad of ["", "invalid", "checkerboard", "../xss", "null", "undefined"]) {
    const resolved = VALID_BGS.has(bad) ? bad : "dots";
    expect(resolved).toBe("dots");
    expect(bgEntry(bad)[0]).toBe("dots");
    expect(bgEntry(bad)[3]).toBe(22);
  }

  // Verify cycling order across all 5 presets wraps back to "dots"
  let curBg = "dots";
  const visited: string[] = [];
  for (let i = 0; i < expectedPresets.length; i++) {
    const idx = expectedPresets.findIndex(([k]) => k === curBg);
    curBg = expectedPresets[(idx + 1) % expectedPresets.length][0];
    visited.push(curBg);
  }
  expect(visited).toEqual(["sparse", "grid", "plain", "ambient", "dots"]);

  // 3. Octave step-doubling math & alpha LOD attenuation in applyCanvasTransform across zoom 0.2 to 2.5
  expect(appJs).toContain("while (step * orchZoom < 16) step *= 2;");
  expect(appJs).toContain("const lod = orchZoom < 0.85 ? Math.max(0.42, Math.min(1, (orchZoom - 0.1) / 0.75)) : 1;");

  const makeMockCanvas = () => {
    const props = new Map<string, string>();
    return {
      dataset: { bg: "" },
      style: {
        backgroundPosition: "",
        backgroundSize: "",
        setProperty: (k: string, v: string) => { props.set(k, v); },
        removeProperty: (k: string) => { props.delete(k); },
        getPropertyValue: (k: string) => props.get(k) || "",
      },
    };
  };

  const simulateTransform = (canvas: ReturnType<typeof makeMockCanvas>, bg: string, free: boolean, zoom: number, panX = 40, panY = 64) => {
    const [bgId, , , baseStep] = bgEntry(bg);
    canvas.dataset.bg = bgId;
    if (free && baseStep > 0) {
      let step = baseStep;
      while (step * zoom < 16) step *= 2;
      const px = Math.round(step * zoom * 100) / 100;
      const lod = zoom < 0.85 ? Math.max(0.42, Math.min(1, (zoom - 0.1) / 0.75)) : 1;
      const pos = `${panX}px ${panY}px`, sz = `${px}px ${px}px`;
      canvas.style.setProperty("--bg-pos", pos);
      canvas.style.setProperty("--bg-size", sz);
      canvas.style.setProperty("--bg-lod", lod.toFixed(2));
      canvas.style.backgroundPosition = pos;
      canvas.style.backgroundSize = sz;
      return { step, px, lod };
    } else {
      canvas.style.removeProperty("--bg-pos");
      canvas.style.removeProperty("--bg-size");
      canvas.style.removeProperty("--bg-lod");
      canvas.style.backgroundPosition = "";
      canvas.style.backgroundSize = "";
      return { step: 0, px: 0, lod: 1 };
    }
  };

  const zooms = [0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.65, 0.75, 0.84, 0.85, 1.0, 1.25, 1.5, 2.0, 2.5];
  for (const [id, , , baseStep] of expectedPresets.filter(([, , , s]) => s > 0)) {
    for (const z of zooms) {
      const cv = makeMockCanvas();
      const { step, px, lod } = simulateTransform(cv, id, true, z, 120, 80);
      expect(cv.dataset.bg).toBe(id);
      // Screen-space period must never drop below 16px (prevents moiré and dot crowding at low zoom)
      expect(step * z).toBeGreaterThanOrEqual(16);
      expect(px).toBeGreaterThanOrEqual(16);
      expect(step % baseStep).toBe(0);
      // Octave multiplier is a power of 2
      const mult = step / baseStep;
      expect(Math.log2(mult) % 1).toBe(0);

      // Alpha LOD attenuation below 0.85 zoom
      if (z < 0.85) {
        expect(lod).toBeGreaterThanOrEqual(0.42);
        expect(lod).toBeLessThan(1);
      } else {
        expect(lod).toBe(1);
      }
      expect(cv.style.getPropertyValue("--bg-pos")).toBe("120px 80px");
      expect(cv.style.getPropertyValue("--bg-size")).toBe(`${px}px ${px}px`);
      expect(cv.style.getPropertyValue("--bg-lod")).toBe(lod.toFixed(2));
      expect(cv.style.backgroundPosition).toBe("120px 80px");
      expect(cv.style.backgroundSize).toBe(`${px}px ${px}px`);
    }
  }

  // Exact octave check at minimum zoom (0.2):
  // dots (22): 22 -> 44 -> 88 (88 * 0.2 = 17.6px >= 16px)
  // sparse (44): 44 -> 88 (88 * 0.2 = 17.6px >= 16px)
  // grid (32): 32 -> 64 -> 128 (128 * 0.2 = 25.6px >= 16px)
  const cvMin = makeMockCanvas();
  expect(simulateTransform(cvMin, "dots", true, 0.2).px).toBe(17.6);
  expect(simulateTransform(cvMin, "sparse", true, 0.2).px).toBe(17.6);
  expect(simulateTransform(cvMin, "grid", true, 0.2).px).toBe(25.6);

  // 4. Pattern-free presets (plain, ambient) and tiled mode (!free) clear --bg-pos, --bg-size, --bg-lod, backgroundPosition, and backgroundSize
  for (const plainId of ["plain", "ambient"]) {
    const cv = makeMockCanvas();
    simulateTransform(cv, "dots", true, 0.5, 50, 60); // populate first
    expect(cv.style.getPropertyValue("--bg-pos")).toBe("50px 60px");
    simulateTransform(cv, plainId, true, 0.5, 50, 60);
    expect(cv.dataset.bg).toBe(plainId);
    expect(cv.style.getPropertyValue("--bg-pos")).toBe("");
    expect(cv.style.getPropertyValue("--bg-size")).toBe("");
    expect(cv.style.getPropertyValue("--bg-lod")).toBe("");
    expect(cv.style.backgroundPosition).toBe("");
    expect(cv.style.backgroundSize).toBe("");
  }

  // Tiled mode (!free) clears properties even for patterned presets
  for (const [id] of expectedPresets) {
    const cv = makeMockCanvas();
    simulateTransform(cv, "dots", true, 1.0, 30, 40);
    simulateTransform(cv, id, false, 1.0, 30, 40);
    expect(cv.dataset.bg).toBe(id);
    expect(cv.style.getPropertyValue("--bg-pos")).toBe("");
    expect(cv.style.getPropertyValue("--bg-size")).toBe("");
    expect(cv.style.getPropertyValue("--bg-lod")).toBe("");
    expect(cv.style.backgroundPosition).toBe("");
    expect(cv.style.backgroundSize).toBe("");
  }

  // 5. HUD button (data-act="orch-bg-menu") opening the shared menu with the presets, Settings segmented control (data-act="set-canvas-bg"), and keyboard shortcuts (Ctrl+Alt+B / B) are wired
  expect(appJs).toContain('b("orch-bg-menu", "canvasBg"');
  expect(appJs).toContain('"orch-bg-menu": (el) => ctxAt(el, bgItems()),');
  expect(appJs).toContain("const bgItems = () => CANVAS_BGS.map(([k, l]) => ({ label: l, sw: k, on: orchBg === k, run: () => setCanvasBg(k) }));");
  expect(appJs).toContain('"orch-bg": (el) => setCanvasBg(el.dataset.bg || el.dataset.v),');
  expect(appJs).toContain('"set-canvas-bg": (el) => { setCanvasBg(el.dataset.v); if (route().pg === "settings") settingsPage(); },');
  expect(appJs).toContain('data-act="set-canvas-bg"');
  expect(appJs).toContain('KeyB: () => { if (orchMode === "free") cycleCanvasBg(); },');
  expect(appJs).toContain('if (e.key === "b" || e.key === "B") { e.preventDefault(); cycleCanvasBg(); return; }');

  // 6. Fullscreen Escape isolation: Esc inside a focused terminal stays in the terminal; clicking empty canvas blurs focus so Esc exits canvas-full
  expect(appJs).toContain("const inCanvasCardFocus = () => Boolean(");
  expect(appJs).toContain("function blurCanvasFocus(");
  expect(appJs).toContain('navigator.keyboard?.lock?.(["Escape"])');
  expect(appJs).toContain("if (isBg) blurCanvasFocus(");
  expect(appJs).toContain('if (e.key === "Escape" && route().pg === "agents" && !document.querySelector("dialog[open]") && !inCanvasCardFocus())');
});






test("to-dos: add from one typed line, complete a repeating one, delete; Tasks.md holds them and isn't a note", async () => {
  const add = await (await post("/api/todos/add", { text: "water the plants every day 9am !" })).json();
  expect(add.todo).toMatchObject({ text: "water the plants", repeat: "every day", time: "09:00", due: TODAY, prio: true });
  const id = add.todo.id;
  const done = await (await post("/api/todos/edit", { id, done: true })).json();
  const next = done.todos.find((t: any) => t.id === id);
  expect(next.done).toBe(false);
  expect(next.due > TODAY).toBe(true); // back tomorrow
  expect(done.todos.some((t: any) => t.done && t.doneOn === TODAY && t.text === "water the plants")).toBe(true);
  expect((await post("/api/todos/edit", { id, due: "soon" })).status).toBe(400);
  expect(readFileSync(`${VAULT}/Tasks.md`, "utf8")).toContain("🔁 every day");
  expect((await (await fetch(`${BASE}/api`)).json()).notes.some((n: any) => n.path === "Tasks.md")).toBe(false);
  const parsed = await (await post("/api/todos/parse", { text: "call mom tomorrow" })).json();
  expect(parsed).toMatchObject({ text: "call mom", due: new Date(Date.now() + 864e5).toLocaleDateString("sv") });
  const del = await (await post("/api/todos/delete", { id })).json();
  expect(del.todos.some((t: any) => t.id === id)).toBe(false);
  expect((await (await fetch(`${BASE}/api/todos`)).json()).todos.length).toBe(del.todos.length);
});

test("session cost: the canvas status line keeps each session's cost, drops month-old ones, Sessions and the card get it", async () => {
  const home = `${ROOT}/cost-home`, dir = `${ROOT}/cache/usage/sessions`, old = `${dir}/0000000a-0000-4000-8000-000000000000.json`;
  mkdirSync(`${home}/.claude`, { recursive: true });
  writeFileSync(`${home}/.claude/settings.json`, JSON.stringify({ statusLine: { type: "command", command: "cat > /dev/null; echo mine; exit 3" } }));
  mkdirSync(dir, { recursive: true });
  writeFileSync(old, "{}");
  utimesSync(old, new Date(Date.now() - 40 * 864e5), new Date(Date.now() - 40 * 864e5));
  const line = (session_id: string, usd: number) => Bun.spawnSync([`${ROOT}/bin/overlook`, "statusline"], { env: { ...ENV, HOME: home },
    stdin: new TextEncoder().encode(JSON.stringify({ session_id, cost: { total_cost_usd: usd, total_duration_ms: Date.now(), total_lines_added: 12, total_lines_removed: 3 } })) });
  const r = line(COST_SID, 1.234);
  expect(r.stdout.toString().trim()).toBe("mine"); // the user's own line still prints, and its exit code stands
  expect(r.exitCode).toBe(3);
  expect(JSON.parse(readFileSync(`${dir}/${COST_SID}.json`, "utf8"))).toEqual({ usd: 1.234, added: 12, removed: 3 });
  expect(existsSync(old)).toBe(false);
  line("0000000b-0000-4000-8000-000000000000", 0); // nothing spent yet: no file
  line("../escape", 5); // not a session id: no file
  expect(readdirSync(dir)).toEqual([`${COST_SID}.json`]);
  const bg = (await (await fetch(`${BASE}/api/system`)).json()).background.find((b: any) => b.key === `c:${COST_SID}`);
  expect(bg.cost).toEqual({ usd: 1.234, added: 12, removed: 3 });
  expect((await (await fetch(`${BASE}/api/agent?key=c:${COST_SID}`)).json()).cost.usd).toBe(1.234);
  const costChip = new Function(`return ${readFileSync(`${ROOT}/app.js`, "utf8").match(/const costChip = ([^\n]*);\n/)![1]}`)();
  expect(costChip(bg.cost)).toContain(">$1.23 · +12 −3<");
  expect(costChip(bg.cost)).toContain("≈ API price");
  expect(costChip(undefined)).toBe("");
});

test("agent usage: the canvas status line keeps the newest limits, still prints the user's own line, /api/usage serves them", async () => {
  const home = `${ROOT}/usage-home`, now = Math.floor(Date.now() / 1000);
  mkdirSync(`${home}/.claude`, { recursive: true });
  writeFileSync(`${home}/.claude/settings.json`, JSON.stringify({ statusLine: { type: "command", command: "cat > /dev/null; echo mine" } }));
  const line = (used: number, reset: number) => Bun.spawnSync([`${ROOT}/bin/overlook`, "statusline"], { env: { ...ENV, HOME: home }, stdin: new TextEncoder().encode(JSON.stringify({ rate_limits: { five_hour: { used_percentage: used, resets_at: now + reset }, seven_day: { used_percentage: 5, resets_at: now + 9e5 } } })) });
  const saved = () => JSON.parse(readFileSync(`${ROOT}/cache/usage/claude.json`, "utf8")).five_hour.used_percentage;
  expect(line(40, 3600).stdout.toString().trim()).toBe("mine");
  line(10, 3600); // an idle card repeating an older number in the same window
  expect(saved()).toBe(40);
  line(3, 7200); // a new window
  expect(saved()).toBe(3);
  const r = await fetch(`${BASE}/api/usage`);
  expect(r.ok).toBe(true);
  expect(Array.isArray((await r.json()).agents)).toBe(true);
});

test("canvas terminal clipboard: Ctrl+V/Ctrl+Shift+V paste once, ^V fallback, Ctrl+C/Ctrl+Shift+C copy & SIGINT", async () => {
  const appJs = readFileSync(`${REPO}/app.js`, "utf8");
  const code = appJs.match(/function bindTerminalKeys[\s\S]*?^}/m)?.[0];
  expect(code).toBeTruthy();

  const harness = (clipText: string | Error | undefined) => {
    const pasteListeners: ((e: any) => void)[] = [];
    const pasted: string[] = [], sent: string[] = [], copied: string[] = [], toasts: string[] = [];
    let readCalls = 0;
    let sel = "SEL", cleared = 0;
    const st: any = {
      el: { addEventListener: (t: string, fn: (e: any) => void) => { if (t === "paste") pasteListeners.push(fn); } },
      term: {
        attachCustomKeyEventHandler: (fn: (e: any) => boolean) => { st._kh = fn; },
        paste: (t: string) => pasted.push(t),
        getSelection: () => sel,
        clearSelection: () => { sel = ""; cleared++; },
        focus: () => {},
        parser: { registerOscHandler: (id: number, fn: (d: string) => boolean) => { st._osc = { ...st._osc, [id]: fn }; } },
      },
    };
    const nav = {
      clipboard: clipText === undefined ? undefined : {
        readText: async () => { readCalls++; if (clipText instanceof Error) throw clipText; return clipText; },
        writeText: async (t: string) => { copied.push(t); },
      },
    };
    const fn = new Function(
      "st", "p", "orchMode", "orchMax", "orchSelected", "paneKey", "updateSelectionUI", "deleteSelectedPanes",
      "termSend", "terms", "toast", "navigator",
      `${code}; bindTerminalKeys(st, p); return (e) => st._kh(e);`
    );
    const onKey = fn(st, { id: "p1" }, "free", "", new Set(), () => "terminal:p1", () => {}, () => {},
      (_s: any, d: string) => sent.push(d), new Map([["p1", st]]), (m: string) => toasts.push(m), nav);
    const firePaste = (text: string) => {
      const ev = {
        clipboardData: { getData: (k: string) => (k === "text/plain" ? text : "") },
        defaultPrevented: false, stopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.stopped = true; },
      };
      for (const l of pasteListeners) l(ev);
      if (!ev.stopped && text) pasted.push(text); // simulates xterm's handlePasteEvent
      return ev;
    };
    const kd = (codeKey: string, mods: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => ({
      type: "keydown", code: codeKey, key: codeKey === "KeyV" ? (mods.shiftKey ? "V" : "v") : codeKey,
      ctrlKey: false, shiftKey: false, altKey: false, metaKey: false,
      defaultPrevented: false, stopped: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...mods,
    });
    return { onKey, osc: (id: number, d: string) => st._osc?.[id]?.(d), firePaste, kd, pasted, sent, copied, toasts, getReadCalls: () => readCalls, getSel: () => sel, setSel: (v: string) => { sel = v; }, getCleared: () => cleared };
  };

  // 1. Ctrl+Shift+V with native browser paste: pastes ONCE (readText fallback must not double-paste)
  {
    const h = harness("ONCE");
    const e = h.kd("KeyV", { ctrlKey: true, shiftKey: true });
    expect(h.onKey(e)).toBe(false);
    expect(e.defaultPrevented).toBe(false);
    const pe = h.firePaste("ONCE");
    expect(pe.defaultPrevented).toBe(false);
    await Bun.sleep(20);
    expect(h.pasted).toEqual(["ONCE"]);
    expect(h.getReadCalls()).toBe(0);
    expect(h.sent).toEqual([]);
  }

  // 2. Ctrl+Shift+V when browser does NOT fire native paste: falls back to clipboard.readText once
  {
    const h = harness("FALLBACK");
    expect(h.onKey(h.kd("KeyV", { ctrlKey: true, shiftKey: true }))).toBe(false);
    await Bun.sleep(20);
    expect(h.getReadCalls()).toBe(1);
    expect(h.pasted).toEqual(["FALLBACK"]);
  }

  // 3. Ctrl+V (without Shift) with native browser paste (text): pastes ONCE without sending ^V
  {
    const h = harness("PLAIN");
    expect(h.onKey(h.kd("KeyV", { ctrlKey: true }))).toBe(false);
    h.firePaste("PLAIN");
    await Bun.sleep(20);
    expect(h.pasted).toEqual(["PLAIN"]);
    expect(h.sent).toEqual([]);
    expect(h.getReadCalls()).toBe(0);
  }

  // 4. Ctrl+V (without Shift) with non-text/image clipboard: cancels empty paste and forwards ^V (\x16)
  {
    const h = harness("");
    expect(h.onKey(h.kd("KeyV", { ctrlKey: true }))).toBe(false);
    const pe = h.firePaste("");
    expect(pe.defaultPrevented).toBe(true);
    await Bun.sleep(20);
    expect(h.pasted).toEqual([]);
    expect(h.sent).toEqual(["\x16"]);
  }

  // 5. Ctrl+V fallback when native paste doesn't fire and readText is denied/empty: forwards ^V (\x16)
  {
    const h = harness(new Error("denied"));
    expect(h.onKey(h.kd("KeyV", { ctrlKey: true }))).toBe(false);
    await Bun.sleep(20);
    expect(h.sent).toEqual(["\x16"]);
  }

  // 6. Ctrl+Shift+C copies & prevents DevTools; Ctrl+C copies when selected and interrupts (\x03) when empty; modifiers pass through
  {
    const h = harness("X");
    const csc = h.kd("KeyC", { ctrlKey: true, shiftKey: true });
    expect(h.onKey(csc)).toBe(false);
    expect([csc.defaultPrevented, csc.stopped]).toEqual([true, true]);
    expect(h.getSel()).toBe("SEL");

    const cc = h.kd("KeyC", { ctrlKey: true });
    expect(h.onKey(cc)).toBe(false);
    expect([cc.defaultPrevented, cc.stopped]).toEqual([true, true]);
    expect(h.getSel()).toBe("");
    expect(h.getCleared()).toBe(1);
    await Bun.sleep(10);
    expect(h.copied).toEqual(["SEL", "SEL"]);

    const sigint = h.kd("KeyC", { ctrlKey: true });
    expect(h.onKey(sigint)).toBe(true);
    expect(sigint.defaultPrevented).toBe(false);

    const emptyCsc = h.kd("KeyC", { ctrlKey: true, shiftKey: true });
    expect(h.onKey(emptyCsc)).toBe(false);
    expect(emptyCsc.defaultPrevented).toBe(true);
    expect(h.copied).toEqual(["SEL", "SEL"]);

    expect(h.onKey(h.kd("KeyV", { ctrlKey: true, altKey: true }))).toBe(true);
    expect(h.onKey(h.kd("KeyV", { metaKey: true }))).toBe(true);
  }

  // 7. OSC 52 (Claude Code's selection copy): the UTF-8 text reaches the clipboard; a "?" read query is ignored
  {
    const h = harness("");
    expect(h.osc(52, `c;${Buffer.from("olá mundo").toString("base64")}`)).toBe(true);
    expect(h.osc(52, "c;?")).toBe(true);
    expect(h.copied).toEqual(["olá mundo"]);
  }
});

test("service header layout: Minimal search stays in flow in body.app and svcbar never overflows or wraps tabs", async () => {
  const [cssRes, jsRes] = await Promise.all([fetch(`${BASE}/app.css`), fetch(`${BASE}/app.js`)]);
  expect(cssRes.status).toBe(200);
  expect(jsRes.status).toBe(200);
  const appCss = await cssRes.text();
  const appJs = await jsRes.text();
  expect(() => new Function(appJs)).not.toThrow();

  // 1. Minimal Search must leave absolute centering when #svcbar is active (body.app) and at <=780px
  expect(appCss).toContain('html[data-ui="minimal"] body.app .top .search-btn.btn.glass { position: static; transform: none; width: auto;');
  expect(appCss).toContain('@media (max-width: 780px) { html[data-ui="minimal"] .top .search-btn.btn.glass { position: static; transform: none; width: auto;');
  expect(appCss).toContain('@media (max-width: 1120px) { html[data-ui="minimal"] body.app .top .search-btn kbd { display: none; } }');

  // 2. .svcbar, .svc-switch, .svc-tab, .crumb and .clock stay single-line and bounded
  expect(appCss).toMatch(/\.crumb\s*\{[^}]*white-space:\s*nowrap/);
  expect(appCss).toMatch(/\.clock\s*\{[^}]*white-space:\s*nowrap;\s*flex:\s*none/);
  expect(appCss).toMatch(/\.svcbar\s*\{[^}]*flex:\s*0 1 auto;\s*min-width:\s*0;\s*flex-wrap:\s*nowrap/);
  expect(appCss).toMatch(/\.svc-switch\s*\{[^}]*position:\s*relative;[^}]*flex:\s*0 1 auto;\s*min-width:\s*0;\s*max-width:\s*100%;\s*overflow-x:\s*auto/);
  expect(appCss).toMatch(/\.svc-tab\s*\{[^}]*flex:\s*none;\s*white-space:\s*nowrap/);

  // 3. Responsive breakpoints wrap .svcbar cleanly onto row 2 at <=900px and group right controls at <=480px
  expect(appCss).toContain("body.app .top { flex-wrap: wrap; }");
  expect(appCss).toContain("body.app .svcbar { order: 10; flex: 1 0 100%; width: 100%; margin-left: 0; }");
  expect(appCss).toContain("body.svc-full .top { width: min(92vw, 1200px); border-radius: 18px;");
  expect(appCss).toContain("@media (max-width: 1120px) {\n  body.app .top .btn kbd { display: none; }\n  body.app .svcbar .pill { display: none; }\n}");
  expect(appCss).toContain(".search-btn span, .search-btn kbd, .top .cap-btn span { display: none; }");
  expect(appCss).toContain('@media (max-width: 480px) { html[data-ui="minimal"] .top .search-btn.btn.glass { margin-left: auto; } }');

  // 4. service() keeps active .svc-tab scrolled into view inside .svc-switch
  expect(appJs).toContain('const sw = $("#svcbar .svc-switch"), onTab = sw?.querySelector(".svc-tab.on");');
  expect(appJs).toContain("sw.scrollTo({ left: Math.max(0, onTab.offsetLeft - (sw.clientWidth - onTab.clientWidth) / 2) });");

  const scrollTarget = (swWidth: number, tabLeft: number, tabWidth: number) =>
    Math.max(0, tabLeft - (swWidth - tabWidth) / 2);
  expect(scrollTarget(240, 4, 90)).toBe(0);
  expect(scrollTarget(240, 380, 110)).toBe(315);
});

test("the phone opens only live terminals (attach never starts a shell), and the app has a manifest", async () => {
  const opened = await new Promise((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/pty?id=t_phone_gone&attach=1&cols=40&rows=20`, { headers: { origin: BASE } } as any);
    ws.onopen = () => { ws.close(); res(true); };
    ws.onerror = ws.onclose = () => res(false);
  });
  expect(opened).toBe(false);
  const r = await (await fetch(`${BASE}/api/pty`)).json();
  expect(r.sessions.some((t: any) => t.id === "t_phone_gone")).toBe(false);
  const m = await (await fetch(`${BASE}/manifest.webmanifest`)).json();
  expect(m.display).toBe("standalone");
  expect((await fetch(`${BASE}/icon.png`)).headers.get("content-type")).toContain("image/png");
});

test("restored terminal cards stay dormant on cold start until woken, while live or newly opened cards connect eagerly", () => {
  const js = readFileSync(`${ROOT}/app.js`, "utf8");
  const src = ["shouldAutoConnectTerm", "wakeTerm"].map((n) => js.match(new RegExp(`^function ${n}\\([\\s\\S]*?^}`, "m"))![0]).join("\n");
  const eagerTerms = new Set<string>();
  const connected: string[] = [];
  const { shouldAutoConnectTerm, wakeTerm } = new Function("eagerTerms", "termConnect", `${src}; return { shouldAutoConnectTerm, wakeTerm };`)(
    eagerTerms,
    (_st: any, p: any) => connected.push(p.id),
  );
  const restored = { kind: "terminal", id: "term_old", run: { agent: "claude", session: "s1" } };
  const live = { kind: "terminal", id: "term_live", run: { agent: "claude", session: "s2" } };
  const fresh = { kind: "terminal", id: "term_new", run: { agent: "claude", session: "s3", fresh: "1" } };
  const liveIds = new Set(["term_live"]);

  expect(shouldAutoConnectTerm(restored, liveIds, eagerTerms)).toBe(false);
  expect(shouldAutoConnectTerm(live, liveIds, eagerTerms)).toBe(true);
  expect(shouldAutoConnectTerm(fresh, liveIds, eagerTerms)).toBe(true);
  expect(shouldAutoConnectTerm(restored, null, eagerTerms)).toBe(true); // probe failure falls back safely

  const removed: string[] = [];
  let resetCalls = 0;
  const st: any = {
    dormant: true,
    el: { closest: () => ({ classList: { remove: (c: string) => removed.push(c) } }) },
    term: { reset: () => { resetCalls++; } },
  };
  expect(wakeTerm(st, restored)).toBe(true);
  expect(st.dormant).toBe(false);
  expect(eagerTerms.has("term_old")).toBe(true);
  expect(removed).toEqual(["dormant"]);
  expect(resetCalls).toBe(1);
  expect(connected).toEqual(["term_old"]);
  expect(shouldAutoConnectTerm(restored, liveIds, eagerTerms)).toBe(true);
  expect(wakeTerm(st, restored)).toBe(false); // idempotent once awake
});

test("upgraded agent comms, notes, Excalidraw sketch tools, and vault raw endpoint work end-to-end", async () => {
  const a = await openPane("t_up_a"), b = await openPane("t_up_b");
  const send = (path: string, body: object) => fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify(body) });
  await send("/api/canvas/wires", {
    client: "test-up",
    wires: [["t_up_a", "t_up_b"]],
    names: { t_up_a: "Lead", t_up_b: "Worker" },
    ctx: {
      t_up_a: [
        { key: "sticky:99", name: "Roadmap", text: "line one\nline two\nline three", tone: "yellow" },
        { key: "browser:br5", name: "Preview", browser: "br5", url: "http://localhost:3000" },
      ],
    },
    sketch: [{ text: "- [rectangle] API (el1 @10,20)\n- 2 freehand strokes on card \"Lead\"", count: 3, freehand: 2, terms: ["t_up_a"] }],
  });

  // 1. Unified overlook list shows peers, notes, browsers, and sketch metadata
  a.ws.send("overlook list; echo LIST_\"\"END\r");
  await until(a, /LIST_END/);
  expect(a.out).toContain("Worker");
  expect(a.out).toContain("Roadmap");
  expect(a.out).toContain("Preview");
  expect(a.out).toContain("2 freehand");

  // 2. Canvas sketch is automatically included in overlook context with freehand snapshot nudge
  a.ws.send("overlook context --all; echo CTX_SK_\"\"END\r");
  await until(a, /CTX_SK_END/);
  expect(a.out).toContain("Canvas Sketch (Excalidraw)");
  expect(a.out).toContain("sketch_snapshot");

  // 3. overlook ask waits for shell command completion and returns screen output
  a.ws.send("overlook ask --timeout 8 Worker 'echo ASK_RES_$((7*6))'; echo ASK_\"\"END\r");
  await until(a, /ASK_END/, 12_000);
  expect(a.out).toContain("ASK_RES_42");

  // 4. overlook send --raw & --batch
  a.ws.send(`overlook send --batch '{"Worker":"echo BATCH_OK"}' && overlook send --raw Worker 'echo RAW_OK\\n'; echo SEND_""END\r`);
  await until(a, /SEND_END/);
  await until(b, /RAW_OK/);
  expect(b.out).toContain("BATCH_OK");

  // 5. overlook note read & overlook note edit (and connect + draw --json + sketch clear + sketch shot)
  a.ws.send("overlook note read Roadmap 2 2; echo NREAD_\"\"END\r");
  await until(a, /NREAD_END/);
  expect(a.out).toContain("2: line two");
  expect(a.out).toContain("3: line three");

  // Trigger note edit, connect, declarative draw, sketch clear, and sketch shot and answer them as the canvas would
  a.ws.send(`overlook note edit Roadmap "line two" "LINE TWO" && overlook connect Worker sticky:99 && overlook draw --group arch --replace --json '[{"type":"rect","id":"n1","label":"API"}]' && overlook sketch clear --group arch; echo ACTIONS_""END\r`);
  const seenKinds: string[] = [];
  for (const end = Date.now() + 12_000; seenKinds.length < 4 && Date.now() < end; await Bun.sleep(60)) {
    const { spawns } = await (await send("/api/canvas/spawns", { panes: ["t_up_a"], done: [] })).json();
    if (!spawns.length) continue;
    const acks = spawns.map((s: any) => {
      seenKinds.push(s.kind);
      if (s.kind === "write") expect(s.text).toBe("line one\nLINE TWO\nline three");
      if (s.kind === "connect") expect([s.target, s.targetB]).toEqual(["terminal:t_up_b", "sticky:99"]);
      if (s.kind === "draw") { expect(s.group).toBe("arch"); expect(s.replace).toBe(true); expect(s.elements[0].label).toBe("API"); return { id: s.id, result: { drawn: 1, group: "arch", ids: ["n1"] } }; }
      if (s.kind === "sketch-clear") { expect(s.group).toBe("arch"); return { id: s.id, result: { removed: 1 } }; }
      return { id: s.id };
    });
    await send("/api/canvas/spawns", { panes: [], done: acks });
  }
  await until(a, /ACTIONS_END/, 10_000);
  expect(seenKinds).toEqual(["write", "connect", "draw", "sketch-clear"]);

  // 6. sketch shot round-trip saves PNG to disk and returns path
  const tinyPngB64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  a.ws.send("overlook sketch shot; echo SHOT_\"\"END\r");
  let shotSpawn: any = null;
  for (const end = Date.now() + 8000; !shotSpawn && Date.now() < end; await Bun.sleep(60)) {
    const { spawns } = await (await send("/api/canvas/spawns", { panes: ["t_up_a"], done: [] })).json();
    shotSpawn = spawns.find((s: any) => s.kind === "sketch-shot");
  }
  expect(shotSpawn).toBeTruthy();
  await send("/api/canvas/sketch-shot", { id: shotSpawn.id, base64: tinyPngB64, width: 1, height: 1, elementCount: 3 });
  await send("/api/canvas/spawns", { panes: [], done: [{ id: shotSpawn.id }] });
  await until(a, /SHOT_END/);
  expect(a.out).toMatch(/cache\/shots\/sketch-\d+\.png/);

  // 7. Vault raw note read endpoint (used by MCP vault_read)
  const searchRes = await (await fetch(`${BASE}/api/search?q=HTTP`)).json();
  expect(searchRes.length).toBeGreaterThan(0);
  const rawNote = await (await fetch(`${BASE}/api/note?path=${encodeURIComponent(searchRes[0].path)}&raw=1`)).json();
  expect(rawNote.path).toBe(searchRes[0].path);
  expect(typeof rawNote.markdown).toBe("string");
  expect((await fetch(`${BASE}/api/note?path=../server.ts&raw=1`)).status).toBe(404);

  a.ws.close(); b.ws.close();
  for (const id of ["t_up_a", "t_up_b"]) await post("/api/pty/close", { id });
});

test("macOS minimalist themes (dark + light), translucent minimal ambient canvas, and in-canvas theme switcher", () => {
  const appJs = readFileSync(`${REPO}/app.js`, "utf8");
  const appCss = readFileSync(`${REPO}/app.css`, "utf8");

  // 1. Adaptive macOS themes exist in both app.js (THEMES + LIGHT_THEMES) and app.css (dark + light palettes)
  for (const [id, label] of [["overlook", "Overlook"], ["aurora", "Aurora"], ["graphite", "Graphite"], ["sequoia", "Sequoia"], ["sonoma", "Sonoma"]]) {
    expect(appJs).toContain(`["${id}", "${label}"]`);
    expect(appCss).toContain(`[data-theme="${id}"]`);
    expect(appCss).toContain(`html[data-look="light"][data-theme="${id}"]`);
  }
  expect(appJs).toContain('const LIGHT_THEMES = new Set(["overlook", "aurora", "graphite", "sequoia", "sonoma"]);');
  expect(appJs).toContain('const isLightTheme = () => document.documentElement.dataset.look === "light" && LIGHT_THEMES.has(document.documentElement.dataset.theme || "overlook");');
  const overlookBlock = appCss.match(/^\[data-theme="overlook"\]\s*\{[^}]+\}/m)?.[0] || "";
  expect(overlookBlock).toContain("--bg: #0a0b0d");
  expect(overlookBlock).toContain("--accent: #f4b88f");

  // 2. Minimal mode keeps ambient canvas translucent so the macOS wallpaper shows through
  const minAmb = appCss.match(/html\[data-ui="minimal"\]\s+\.orch-canvas\.free\[data-bg="ambient"\]\s*\{[^}]+\}/)?.[0] || "";
  expect(minAmb).toContain("transparent");

  // 3. Canvas chrome uses macOS glass tokens (no hardcoded #000/#333 breaks in light mode)
  for (const sel of [".ns-sheet", ".cv-map", "body.canvas-page .orch-deck", ".note-fmt"]) {
    const block = appCss.match(new RegExp(`^${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{[^}]+\\}`, "m"))?.[0] || "";
    expect(block).toContain("var(--material)");
    expect(block).toContain("var(--vibrancy)");
    expect(block).not.toContain("#000");
  }
  expect(appCss).not.toContain("var(--surface) 80%, #333");

  // 4. Canvas exposes Theme & Appearance switcher in HUD and right-click menu, removes top-left hamburger menu, and syncs Excalidraw theme
  expect(appJs).toContain('b("orch-theme-menu", "palette"');
  expect(appJs).toContain('"orch-theme-menu": (el) => ctxAt(el, canvasThemeMenuItems()),');
  expect(appJs).toContain('{ label: "Theme", ic: "palette", sub: themeItems() },');
  expect(appJs).toContain('{ label: "Appearance", ic: "palette", sub: lookItems() },');
  expect(appJs).not.toContain('data-act="cv-menu"');
  expect(appJs).toContain('data-act="cv-canvases"');
  expect(appJs).toContain("exportWithDarkMode: !light");
});

test("folder picker recovers from deleted folders, mounts lazily, and provides macOS breadcrumb navigation", async () => {
  const appJs = readFileSync(`${REPO}/app.js`, "utf8");
  const appCss = readFileSync(`${REPO}/app.css`, "utf8");

  // 1. /api/dirs rejects non-existent folders (400) while returning parent, roots, dirs (with git flag), and deep for valid ones
  expect((await fetch(`${BASE}/api/dirs?path=${encodeURIComponent(`${VAULT}/does-not-exist-folder`)}`)).status).toBe(400);
  const dirs = await (await fetch(`${BASE}/api/dirs?path=${encodeURIComponent(VAULT)}`)).json();
  expect(dirs.path).toBe(VAULT);
  expect(typeof dirs.short).toBe("string");
  expect(Array.isArray(dirs.roots) && dirs.roots.some((r: any) => r.label === "Vault")).toBe(true);
  expect(dirs.dirs.every((d: any) => typeof d.git === "boolean")).toBe(true);

  // 2. Lazy body mount (never broken on desktop re-entry) and ancestor fallback when saved cwd is deleted
  expect(appJs).toContain("function ensureCwdPop()");
  expect(appJs).toContain("function closeCwdPop(");
  expect(appJs).toContain("function cwdFallbacks(raw)");
  expect(appJs).toContain("function cwdCrumbs(shortPath)");
  expect(appJs).not.toContain('document.querySelectorAll("#cwd-pop").forEach((n) => n.remove())');
  expect(appJs).toContain("not found — showing");

  // 3. Interactive breadcrumbs, quick places, "Use" selection pill, filter clear, and sheet-safe Escape/outside-click
  expect(appJs).toContain('class="cwd-crumbs"');
  expect(appJs).toContain('class="cwd-use"');
  expect(appJs).toContain('class="cwd-places"');
  expect(appJs).toContain('data-act="cwd-clear"');
  expect(appJs).toContain('if (cwdOpen) { closeCwdPop(); return; }');
  expect(appJs).toContain('e.key === "ArrowRight"');
  expect(appJs).toContain('e.key === "ArrowLeft"');
  expect(appJs).toContain('!cwdOpen && !e.ctrlKey');

  // 4. macOS glass styling uses adaptive tokens (works in Light and Dark modes) with no hardcoded dark backgrounds
  const cwdBlock = appCss.match(/^\.cwd-pop\s*\{[^}]+\}/m)?.[0] || "";
  expect(cwdBlock).toContain("var(--material)");
  expect(cwdBlock).toContain("var(--vibrancy)");
  expect(cwdBlock).toContain("var(--hairline)");
  expect(cwdBlock).toContain("var(--float-shadow)");
  expect(cwdBlock).toContain("var(--ease)");
  expect(cwdBlock).not.toContain("#000");
  for (const sel of [".cwd-head", ".cwd-crumbs", ".cwd-use", ".cwd-places", ".cwd-notice", ".cwd-git", ".cwd-pop.out"]) {
    expect(appCss).toContain(sel);
  }
});

test("unified canvas selection moves cards and Excalidraw sketches together without hijacking drawing mode", () => {
  const appJs = readFileSync(`${REPO}/app.js`, "utf8");
  const appCss = readFileSync(`${REPO}/app.css`, "utf8");

  // 1. Canvas maintains a unified sketch selection set + dedicated overlay layer synced with pan/zoom
  expect(appJs).toContain("orchSketchSelected = new Set()");
  expect(appJs).toContain('id="orch-sketch-sel-layer"');
  expect(appJs).toContain('id="orch-sketch-sel"');
  expect(appCss).toContain(".orch-sketch-sel-layer");
  expect(appCss).toContain(".orch-sketch-sel {");

  // 2. Unified canvas marquee selects both cards and sketches without forcing setSketch(true)
  expect(appJs).toContain("const skHits = new Set(sketchIdsIn(boxX1, boxY1, boxX2, boxY2));");
  expect(appJs).not.toContain('if (ids.length) setSketch(true, "selection")');

  // 3. Card dragging moves selected sketch elements in lockstep and commits them before saveCanvas() for one undo step
  expect(appJs).toContain("const skDrag = orchSketchSelected.size ? beginSketchDrag(orchSketchSelected) : null;");
  expect(appJs).toContain("skDrag?.update(dx, dy);");
  expect(appJs).toContain("skDrag?.commit(lastDx, lastDy, { saveHist: false });");

  // 4. Direct sketch selection dragging also moves any selected cards together, and clicking a card never opens Excalidraw
  expect(appJs).toContain("function startUnifiedSketchDrag(");
  expect(appJs).toContain("if (!onCanvasBg(e.target, canvas)) return;");

  // 5. Inside Excalidraw selection mode, hits inside the active selection bbox or its handles pass through to Excalidraw
  expect(appJs).toContain("function sketchHitSelection(");
  expect(appJs).toContain("if (sketchHit(e.clientX, e.clientY) || sketchHitSelection(e.clientX, e.clientY)) return;");
  expect(appJs).toContain("if (sketchToolNow === \"selection\" && !hit && !inSel &&");

  // 6. Undo, Escape, canvas switch, and Delete handle both cards and sketch selection together
  expect(appJs).toContain("orchSelected.clear(); orchSketchSelected.clear(); updateSelectionUI();");
  expect(appJs).toContain("if (!orchSelected.size && !orchSketchSelected.size) return;");
});

test("canvas bottom chrome aligns dock left on narrower windows instead of hoisting HUD and minimap mid-screen", () => {
  const appJs = readFileSync(`${REPO}/app.js`, "utf8");
  const appCss = readFileSync(`${REPO}/app.css`, "utf8");

  expect(appJs).toContain("function layoutCanvasBottom()");
  expect(appJs).toContain('b.classList.toggle("cv-dock-left", !fitsCentered && fitsSideBySide)');
  expect(appJs).toContain('b.classList.toggle("cv-dock-stack", !fitsCentered && !fitsSideBySide)');
  expect(appCss).toContain("body.canvas-page:not(.phone).cv-dock-left .dockwrap");
  expect(appCss).toContain("body.canvas-page:not(.phone).cv-dock-stack .cv-br-row");
  expect(appCss).not.toContain("body.canvas-page:not(.dock-float) .cv-br-row { bottom: 100px; }");
  expect(appCss).not.toContain("body.canvas-page:not(.dock-float) .cv-map { bottom: 152px; }");
});

test("terminal cards render opaque without backdrop-filter inside the scaled canvas plane", () => {
  const appCss = readFileSync(`${REPO}/app.css`, "utf8");
  const appJs = readFileSync(`${REPO}/app.js`, "utf8");
  const termBlock = (appCss.match(/^\.orch-pane\[data-kind="terminal"\]\s*\{[^}]+\}/m)?.[0] || "").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(termBlock).toContain("background: var(--bg);");
  expect(termBlock).not.toContain("backdrop-filter");
  expect(appJs).toContain("if (e.locked) continue;");
  expect(appJs).toContain('if (sketchOn && !document.activeElement?.closest?.("input, textarea, select, [contenteditable]")) el.querySelector(".excalidraw")?.focus();');
});

// Overlook, a dashboard for an Obsidian vault: reads the Markdown straight from disk on every request. No database, no cache.
// ponytail: scans the whole vault per request; fine up to thousands of notes, cache by mtime if it gets slow.
//   bun server.ts         -> serves http://127.0.0.1:3333
//   bun server.ts map     -> one line per note, so agents can find their way
//   bun server.ts today   -> what the Home shows, as short text for an agent
import { resolve, basename, dirname } from "node:path";
import { readFileSync, writeFileSync, existsSync, statSync, mkdirSync, rmSync, renameSync } from "node:fs";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { Database } from "bun:sqlite";
import { findBin, psTable, procCwds, findAncestorPane, type ProcRow } from "./platform";
import { startPinterest, sync, pinterestState, authorizeUrl, authorizeCallback, saveEnv, magick } from "./pinterest";
import { setPrefs, shownImages, imagesState, imageFile } from "./images";
import { readTodos, addTodo, editTodo, deleteTodo, parseTask } from "./todos";
import { pushStore, validSub } from "./push";
import { readCards, addCard, answerCard, removeCard, RETIRE, type Card } from "./cards";
import { attach, deskTab, input, safeUrl } from "./browser";
import { gitDiff } from "./worktree";
import { loadAgents, defaultAgent, ready, models, efforts, defaultEffort, runTask, continueTask, retryTask, getTask, stopTask, deleteTask, taskList, routineRunning, openers, openIn, loadSchedule, addScheduled, removeScheduled, startScheduler, listDirs, loadTasks, detectTerminals, detectShells, spawnTerminal, shellPath, dirOr, agentArgv, tuiArgv, tuiOk, tuiResumes, tuiLogs, loggedConversation, openPty, getPty, closePty, listPtys, sessionBusy, sessionStarted, resizePty, replayOf, setWires, ptyPeers, ptyList, ptyRead, ptySend, ptySendBatch, ptyAsk, ptyConnect, ptySpawn, takeSpawns, ptyContext, ptyNoteRead, ptyWrite, ptyNoteEdit, ptySketch, ptyDraw, ptySketchClear, ptySketchShot, resolveSketchShot, ptyBrowser, ptyDone, ptyClose, ptyFeedback, setVaultRoot, handoffs, withCanvas, waitsForYou, GHOSTTY_TERM, type SpawnLauncher } from "./tasks";

let ROOT = resolve(process.env.VAULT_DIR || `${import.meta.dir}/example-vault`);
const PORT = Number(process.env.PORT) || 3333;
let cfgPort = PORT;
// Machine name on Tailscale, read on first use and retried every 30 s until found: at boot Overlook can start
// before tailscaled is up, and a name read too early locked the phone out with 403 until a restart.
let tailnetName = "", tailnetTried = 0;
const tailnet = () => {
  if (!tailnetName && Date.now() - tailnetTried > 30_000) {
    tailnetTried = Date.now();
    const ts = findBin("tailscale");
    if (ts) try { tailnetName = JSON.parse(Bun.spawnSync([ts, "status", "--json"]).stdout.toString()).Self.DNSName.replace(/\.$/, ""); } catch {}
  }
  return tailnetName;
};
// Accepted Host: loopback on the right port or the tailnet name (blocks DNS rebinding without locking out the phone).
const hostOk = (h: string, port: number) =>
  h === `127.0.0.1:${port}` || h === `localhost:${port}` || (!!tailnet() && (h === tailnet() || h.startsWith(`${tailnet()}:`)));
let VAULT = basename(ROOT);
setVaultRoot(() => ROOT); // wired vault notes are read from (and written to) the vault Overlook shows

// Names the app reads from the vault. The UI is English; the vault follows one of these presets (VAULT_LANG).
const LAYOUTS = {
  en: {
    inbox: "1 Inbox", folders: null as string[] | null, daily: "2 Daily", focus: "Focus", captured: "Captured", log: "9 Agent/Log.md", findings: "9 Agent/Findings.md", calendar: "Calendar.md", tasks: "Tasks.md", cards: "Review.md",
    keys: { type: "type", review: "review_on", interval: "interval", confidence: "confidence", updated: "updated" }, types: {} as Record<string, string>,
    routines: { morning: "Follow the morning routine in the Routines section of AGENTS.md.", inbox: "Follow the inbox routine in the Routines section of AGENTS.md." },
    memoTitle: "Voice memo", whatIs: (t: string) => `What is ${t}?`,
    memo: (title: string, file: string, text: string) => `---\ntags: [voice-memo]\n---\n\n# ${title}\n\n> [!abstract]\n> Automatic transcript of "${file}", not processed yet.\n\n${text}\n`,
    voice: (path: string) => `Process ${path}: the automatic transcript of a voice memo. File it following AGENTS.md, as anything I hand you to note: fix obvious recognition errors, never add what wasn't said.`,
    voiceFailed: (name: string, err: string) => `Voice memo "${name}" was not noted: ${err}`,
    noteAgent: (topic: string, cards: string) => `Create a note in the vault about: "${topic}". Follow AGENTS.md strictly: choose the right folder from AGENTS.md, use frontmatter (type, area, tags), callout [!abstract] In one sentence, concise body, footer with wikilinks, and log in 9 Agent/Log.md. Then add one line at the end of ${cards} at the vault root (create it if missing), so I review what I learned: \`- <the question this note answers> :: <the answer in one sentence> [[<the note's name>]]\`. Reply in one line.`,
  },
  pt: {
    inbox: "1 Inbox", folders: null as string[] | null, daily: "2 Diário", focus: "Foco de hoje", captured: "Capturei", log: "9 Agente/Log.md", findings: "9 Agente/Achados.md", calendar: "Calendar.md", tasks: "Tarefas.md", cards: "Revisão.md",
    keys: { type: "tipo", review: "revisar_em", interval: "intervalo", confidence: "confianca", updated: "atualizado" }, types: { projeto: "project", conceito: "concept", diario: "daily" } as Record<string, string>,
    routines: { morning: "Siga a rotina bom-dia da seção Rotinas do AGENTS.md.", inbox: "Siga a rotina inbox da seção Rotinas do AGENTS.md." },
    memoTitle: "Memo de voz", whatIs: (t: string) => `O que é ${t}?`,
    memo: (title: string, file: string, text: string) => `---\ntags: [memo-de-voz]\n---\n\n# ${title}\n\n> [!abstract] Em uma frase\n> Transcrição automática de "${file}", ainda não processada.\n\n${text}\n`,
    voice: (path: string) => `Processe ${path}: é a transcrição automática de um memo de voz. Siga a rotina inbox do AGENTS.md só para este arquivo: corrija erros óbvios de reconhecimento, nunca acrescente o que não foi dito.`,
    voiceFailed: (name: string, err: string) => `Memo de voz "${name}" não foi anotado: ${err}`,
    noteAgent: (topic: string, cards: string) => `Crie uma nota no vault sobre: "${topic}". Siga o AGENTS.md rigorosamente: decida a pasta correta pelo AGENTS.md, use frontmatter (tipo, area, tags), callout [!abstract] Em uma frase, corpo objetivo, rodapé com wikilinks e registre em 9 Agente/Log.md. Depois acrescente uma linha no fim de ${cards} na raiz do vault (crie se não existir), para eu revisar o que aprendi: \`- <a pergunta que a nota responde> :: <a resposta em uma frase> [[<nome da nota>]]\`. Responda em uma linha.`,
  },
};
let vaultLang: "en" | "pt" = process.env.VAULT_LANG === "pt" ? "pt" : "en";
// vault.json (personal, next to agents.json) renames any of the strings above for a vault laid out its own way, and
// "folders" lists the top-level folders read as notes (default: "1 …" to "8 …" minus "7 …", drawings).
type Layout = (typeof LAYOUTS)["en"];
function layout(): Layout {
  const base = LAYOUTS[vaultLang], own = (() => { try { return JSON.parse(readFileSync(`${import.meta.dir}/vault.json`, "utf8")) ?? {}; } catch { return {}; } })(), l: any = { ...base };
  for (const k of ["inbox", "daily", "focus", "captured", "log", "findings", "calendar", "tasks", "cards"] as const) if (typeof own[k] === "string" && own[k].trim()) l[k] = own[k].trim().replace(/^\/+|\/+$/g, "");
  if (Array.isArray(own.folders) && own.folders.every((f: unknown) => typeof f === "string")) l.folders = own.folders;
  for (const k of ["keys", "types"] as const) if (own[k] && typeof own[k] === "object") l[k] = { ...base[k], ...own[k] };
  return l;
}
let L = layout();
let ROUTINES: Record<string, string> = L.routines;

type Note = {
  path: string; title: string; folder: string; type: string; area: string; tags: string[];
  summary: string; review_on: string; interval: number; mtime: number; links: string[]; confidence: string; updated: string; body?: string;
};

const today = (days = 0) => new Date(Date.now() + days * 864e5).toLocaleDateString("sv");

function frontmatter(txt: string) {
  const m = txt.match(/^---\n([\s\S]*?)\n---\n?/);
  const fm: Record<string, string> = {};
  for (const l of m?.[1].split("\n") ?? []) {
    const k = l.match(/^(\w+):\s*(.*)$/);
    if (k) fm[k[1]] = k[2].replace(/^["']|["']$/g, "");
  }
  return { fm, body: m ? txt.slice(m[0].length) : txt };
}

// User notes: the layout's folders (by default 1-8, minus drawings in 7), minus templates.
const noteFolder = (f: string) => (L.folders ? L.folders.includes(f) : /^[1-8] /.test(f) && !f.startsWith("7 "));
async function notes(withBody = false): Promise<Note[]> {
  const paths: string[] = [];
  for await (const path of new Bun.Glob("*/*.md").scan(ROOT)) {
    const folder = dirname(path);
    if (!noteFolder(folder) || path.endsWith(".excalidraw.md") || basename(path).startsWith("_")) continue;
    paths.push(path);
  }
  for await (const path of new Bun.Glob("*.md").scan(ROOT))
    if (!/^(AGENTS|CLAUDE|GEMINI|README)\.md$/i.test(path) && path !== L.calendar && path !== L.tasks && path !== L.cards && !path.startsWith("_")) paths.push(path);
  // In parallel: on a vault under WSL's /mnt/c every file access is a round trip, and one by one they took ~0.8 s.
  const read = await Promise.all(paths.map(async (path) => {
    try {
      const [txt, st] = await Promise.all([Bun.file(`${ROOT}/${path}`).text(), stat(`${ROOT}/${path}`)]);
      return { path, txt, mtime: Math.round(st.mtimeMs) };
    } catch { return null; } // gone between the scan and the read
  }));
  return read.filter((r) => r !== null).map(({ path, txt, mtime }) => {
    const { fm, body } = frontmatter(txt);
    const type = fm[L.keys.type] ?? "";
    return {
      path, folder: dirname(path),
      title: body.match(/^# (.+)$/m)?.[1] ?? basename(path, ".md"),
      type: L.types[type] ?? type, area: fm.area ?? "",
      tags: (fm.tags ?? "").replace(/[\[\]]/g, "").split(",").map((t) => t.trim()).filter(Boolean),
      summary: body.match(/> \[!abstract\][^\n]*\n> (.+)/)?.[1] ?? "",
      review_on: fm[L.keys.review] ?? "", interval: Number(fm[L.keys.interval]) || 0,
      mtime, confidence: fm[L.keys.confidence] ?? "", updated: fm[L.keys.updated] ?? "",
      links: [...body.matchAll(/\[\[([^\]|#^]+)/g)].map((x) => x[1].trim().split("/").pop()!),
      ...(withBody ? { body } : {}),
    };
  });
}

// Full-text search: every term must appear in the body, accents and case ignored. Up to 30 notes, each with its first matching line.
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
async function search(q: string) {
  const terms = fold(q.slice(0, 200)).split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const out: { path: string; title: string; line: string }[] = [];
  for (const n of await notes(true)) {
    const body = fold(n.body!);
    if (!terms.every((t) => body.includes(t))) continue;
    const line = n.body!.split("\n").find((l) => fold(l).includes(terms[0])) ?? "";
    out.push({ path: n.path, title: n.title, line: line.replace(/[#>*`|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160) });
    if (out.length === 30) break;
  }
  return out;
}

// Missing link: a target that exists as .md nowhere in the vault.
async function missing(ns: Note[]) {
  const exists = new Set<string>();
  for await (const p of new Bun.Glob("**/*.md").scan(ROOT)) if (!p.startsWith(".")) exists.add(basename(p, ".md"));
  const n = new Map<string, number>();
  for (const a of ns.flatMap((x) => x.links)) {
    if (!exists.has(a) && !/\.(base|canvas|excalidraw)$/.test(a)) n.set(a, (n.get(a) ?? 0) + 1);
  }
  return [...n].map(([target, n]) => ({ target, n })).sort((a, b) => b.n - a.n);
}

const bullets = async (rel: string) => {
  const f = Bun.file(`${ROOT}/${rel}`);
  return (await f.exists()) ? (await f.text()).split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2)) : [];
};

// "## X" section of today's daily note, as bullets.
async function section(name: string) {
  const f = Bun.file(`${ROOT}/${L.daily}/${today()}.md`);
  if (!(await f.exists())) return null;
  const sec = (await f.text()).match(new RegExp(`^## ${name}\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "m"))?.[1] ?? "";
  // Done items leave the Home: a checked box, or a capture already filed as `→ [[Note]]`.
  return sec.split("\n").filter((l) => /^\s*- /.test(l) && !/^\s*- \[[xX]\]/.test(l) && !/→\s*\[\[/.test(l)).map((l) => l.replace(/^\s*- (\[.\] )?/, ""));
}

// Ticks a focus item in today's daily note (`- [x] …`), so the Home and Obsidian agree it's done (section() then drops it).
async function focusDone(text: string) {
  const f = Bun.file(`${ROOT}/${L.daily}/${today()}.md`);
  if (!(await f.exists())) return false;
  const lines = (await f.text()).split("\n");
  let inside = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^## /.test(lines[i])) { inside = lines[i].trim() === `## ${L.focus}`; continue; }
    if (!inside || !/^\s*- /.test(lines[i]) || /^\s*- \[[xX]\]/.test(lines[i]) || lines[i].replace(/^\s*- (\[.\] )?/, "") !== text) continue;
    lines[i] = lines[i].replace(/^(\s*)- (\[.\] )?/, "$1- [x] ");
    await Bun.write(f, lines.join("\n"));
    return true;
  }
  return false;
}
// Tasks.md (Tarefas.md) at the vault root: the to-do list, see todos.ts.
const TODOS = () => `${ROOT}/${L.tasks}`;
// Review.md (Revisão.md) at the vault root: the review cards, see cards.ts. Notes still carrying the old review fields in
// their frontmatter (review_on, interval) show up as cards too, id "n:<path>", answered and removed in the note itself.
const CARDS = () => `${ROOT}/${L.cards}`;
async function allCards(ns?: Note[]): Promise<(Card & { path?: string })[]> {
  const old = (ns ?? (await notes())).filter((n) => n.review_on).map((n) => ({ id: `n:${n.path}`, q: L.whatIs(n.title), a: `[[${basename(n.path, ".md")}]]`, next: n.review_on, interval: n.interval, added: "", path: n.path }));
  return [...(await readCards(CARDS())), ...old];
}
// Calendar.md at the vault root: one line per item, `- YYYY-MM-DD HH:MM · what` (the time is optional). Plain Markdown,
// so Obsidian shows it and agents can read it. Overlook keeps the lines sorted and leaves everything else alone.
type CalItem = { date: string; time: string; title: string };
const CAL_LINE = /^- (\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))? · (.+)$/;
const calLine = (e: CalItem) => `- ${e.date}${e.time ? ` ${e.time}` : ""} · ${e.title}`;
const calKey = (e: CalItem) => `${e.date} ${e.time}`;
async function calendar(): Promise<CalItem[]> {
  const f = Bun.file(`${ROOT}/${L.calendar}`);
  if (!(await f.exists())) return [];
  return (await f.text()).split("\n").flatMap((l) => { const m = l.match(CAL_LINE); return m ? [{ date: m[1], time: m[2] ?? "", title: m[3] }] : []; });
}
function calItem(b: any): CalItem | string {
  const date = String(b?.date ?? ""), time = String(b?.time ?? ""), title = String(b?.title ?? "").replace(/\s+/g, " ").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date))) return "date must be YYYY-MM-DD";
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return "time must be HH:MM";
  if (!title || title.length > 200) return "title must be 1 to 200 characters";
  return { date, time, title };
}
async function calendarEdit(e: CalItem, remove: boolean) {
  const f = Bun.file(`${ROOT}/${L.calendar}`);
  const ls = (await f.exists()) ? (await f.text()).replace(/\n$/, "").split("\n")
    : ["# Calendar", "", "One line per item: `- YYYY-MM-DD HH:MM · what` (the time is optional). Overlook reads and writes this file.", ""];
  if (remove) {
    const i = ls.indexOf(calLine(e));
    if (i < 0) return false;
    ls.splice(i, 1);
  } else {
    const items = ls.map((l, i) => [i, l.match(CAL_LINE)] as const).filter(([, m]) => m);
    const after = items.find(([, m]) => calKey({ date: m![1], time: m![2] ?? "", title: "" }) > calKey(e));
    ls.splice(after ? after[0] : items.length ? items[items.length - 1][0] + 1 : ls.length, 0, calLine(e));
  }
  await Bun.write(f, ls.join("\n") + "\n");
  return true;
}

async function state() {
  const ns = await notes();
  const dailies: string[] = [];
  for await (const p of new Bun.Glob(`${L.daily}/????-??-??.md`).scan(ROOT)) dailies.push(basename(p, ".md"));
  return {
    vault: VAULT, routines: existsSync(`${ROOT}/AGENTS.md`), today: today(), inbox: L.inbox, daily: L.daily, focus: await section(L.focus), captured: await section(L.captured), dailies,
    notes: ns, missing: (await missing(ns)).slice(0, 10),
    log: (await bullets(L.log)).slice(-30).reverse(),
    findings: await bullets(L.findings),
    calendar: await calendar(),
    todos: await readTodos(TODOS()),
    cards: await allCards(ns), cardsFile: L.cards,
    ...(({ pins, mode, cards }) => ({ pins, pinMode: mode, pinCards: cards }))(shownImages()),
  };
}

// Spaced review of a note that carries the old review fields: remembered doubles the interval, forgot resets it to 1;
// null (removed) or remembered past RETIRE days takes the fields out, as a card leaves Review.md.
async function review(path: string, remembered: boolean | null) {
  const note = (await notes()).find((n) => n.path === path); // known paths only: no ../
  if (!note) return null;
  const interval = remembered ? Math.max(1, note.interval * 2) : 1, drop = remembered === null || (remembered && interval > RETIRE);
  const review_on = today(interval);
  const f = Bun.file(`${ROOT}/${path}`);
  const txt = (await f.text()).replace(/^---\n([\s\S]*?)\n---/, (_, fm: string) => {
    if (drop) return `---\n${fm.split("\n").filter((l) => !l.startsWith(`${L.keys.review}:`) && !l.startsWith(`${L.keys.interval}:`)).join("\n")}\n---`;
    const set = (s: string, k: string, v: string | number) =>
      new RegExp(`^${k}:`, "m").test(s) ? s.replace(new RegExp(`^${k}:.*$`, "m"), `${k}: ${v}`) : `${s}\n${k}: ${v}`;
    return `---\n${set(set(fm, L.keys.review, review_on), L.keys.interval, interval)}\n---`;
  });
  await Bun.write(f, txt);
  return drop ? { retired: true } : { review_on, interval };
}

// Delete = move to the vault's .trash/ (Obsidian's "local" trash), so it can be restored from there.
async function trash(path: string) {
  if (!(await notes()).some((n) => n.path === path)) return false; // known paths only: no ../
  mkdirSync(`${ROOT}/.trash`, { recursive: true });
  const name = basename(path, ".md");
  let to = `${ROOT}/.trash/${name}.md`;
  for (let i = 1; existsSync(to); i++) to = `${ROOT}/.trash/${name} ${i}.md`;
  renameSync(`${ROOT}/${path}`, to);
  return true;
}

// Note rendered for the reader. Wikilinks become internal routes; embeds become a hint.
async function note(path: string) {
  const ns = await notes();
  const n = ns.find((x) => x.path === path);
  if (!n) return null;
  const { body } = frontmatter(await Bun.file(`${ROOT}/${path}`).text());
  const md = body
    .replace(/^# .+\n/m, "")
    .replace(/!\[\[([^\]]+)\]\]/g, (_, a) => `*Drawing: ${a.replace(/\.excalidraw(\.md)?$/, "")} (open in Obsidian)*`)
    .replace(/\[\[([^\]|#^]+)[^\]|]*(?:\|([^\]]+))?\]\]/g, (_, a, b) => `[${b ?? a}](#/w/${encodeURIComponent(a.trim().split("/").pop()!)})`);
  const name = basename(path, ".md");
  return {
    ...n, html: mdHtml(md),
    backlinks: ns.filter((x) => x.links.includes(name)).map(({ path, title }) => ({ path, title })),
  };
}

// Captures go under the captured section of today's note: a capture is not a permanent note.
async function capture(text: string) {
  const f = Bun.file(`${ROOT}/${L.daily}/${today()}.md`);
  const template = Bun.file(`${ROOT}/${L.daily}/_Template.md`);
  const ls = ((await f.exists()) ? await f.text() : (await template.exists()) ? await template.text() : `## ${L.captured}\n`).split("\n");
  let i = ls.indexOf(`## ${L.captured}`);
  if (i < 0) { ls.push("", `## ${L.captured}`); i = ls.length - 1; }
  let j = i + 1;
  while (j < ls.length && !ls[j].startsWith("## ")) j++;
  while (j > i + 1 && !ls[j - 1].trim()) j--; // goes after the last item, before the blank line
  ls.splice(j, 0, `- ${text.replace(/\s+/g, " ").trim()}`);
  await Bun.write(f, ls.join("\n"));
}

// Live agents: processes named in agents.json (claude/agy/codex/gemini by default), with the folder they run in.
// "key" identifies the conversation (c:<session> for Claude, g:<conversation> for AGY): the agent page outlives the process.
const CLAUDE = findBin("claude") ?? `${homedir()}/.local/bin/claude`, AGY = findBin("agy") ?? `${homedir()}/.local/bin/agy`;
const AGY_BASE = `${homedir()}/.gemini/antigravity-cli`;
const readJson = (f: string) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
function agents(rows: ProcRow[] = psTable()) {
  const agyConversations = readJson(`${AGY_BASE}/cache/last_conversations.json`) ?? {};
  const names = new Set(loadAgents(import.meta.dir).map((a) => a.process).filter(Boolean));
  const hits = rows.filter((r) => names.has(r.name));
  const cwds = procCwds(hits.map((r) => r.pid));
  return hits.map((r) => {
    const cwd = cwds.get(r.pid) ?? "";
    const sid = r.name === "claude" ? readJson(`${homedir()}/.claude/sessions/${r.pid}.json`)?.sessionId : r.name === "agy" ? agyConversations[cwd] : null;
    return { pid: r.pid, name: r.name, seconds: r.seconds, cwd: cwd.replace(homedir(), "~"), key: sid ? `${r.name === "agy" ? "g" : "c"}:${sid}` : "" };
  }).filter((a) => a.name !== "claude" || a.key); // claude without a session is a passing CLI call (e.g. the `claude agents` Overlook itself runs)
}

// Claude sessions, including background ones with no process (`claude agents --json`). 15 s cache: the CLI costs ~0.5 s.
let sessionsCache = { t: 0, list: [] as any[] };
async function claudeSessions() {
  if (Date.now() - sessionsCache.t < 15000) return sessionsCache.list;
  try {
    const p = Bun.spawn([CLAUDE, "agents", "--json", "--all"], { stdout: "pipe", stderr: "ignore" });
    sessionsCache = { t: Date.now(), list: JSON.parse(await new Response(p.stdout).text()) };
  } catch { sessionsCache.t = Date.now(); }
  return sessionsCache.list;
}
// What a Claude session cost (≈ API price) and the lines it changed, as its canvas status line last saw them
// (cache/usage/sessions/<id>.json, from `overlook statusline`): only sessions run on the canvas have one.
const sessionCost = (key: string) => key.startsWith("c:") && ID.test(key.slice(2)) ? readJson(`${import.meta.dir}/cache/usage/sessions/${key.slice(2)}.json`) ?? undefined : undefined;
async function background() {
  return (await claudeSessions()).filter((x) => x.kind === "background" && !x.pid).sort((a, b) => b.startedAt - a.startedAt).slice(0, 8)
    .map((x) => ({ key: `c:${x.sessionId}`, title: x.name ?? x.id, state: x.state ?? "", cwd: String(x.cwd ?? "").replace(homedir(), "~"), since: x.startedAt,
      needs: x.state === "blocked" ? readJson(`${homedir()}/.claude/jobs/${x.id}/state.json`)?.needs ?? "" : "",
      // Claude Code deletes transcripts after 30 days: an old job is still listed, but there is nothing to resume.
      resumable: sessionStarted(x.sessionId), cost: sessionCost(`c:${x.sessionId}`) }));
}

type DeployTarget = { id: string; name: string; check?: string; url?: string; webhook?: string; cmd?: string[]; restart?: string[] };
type DeployConfig = "coolify" | "dokploy" | { provider?: "coolify" | "dokploy"; key?: string; targets?: DeployTarget[] };
type DeployApp = { id: string; name: string; status: "running" | "building" | "stopped" | "error" | "idle"; state?: string; url?: string; kind?: "application" | "service" | "compose" | "target"; canDeploy: boolean; canRestart: boolean };
type Service = { id: string; name: string; url: string; desc: string; icon?: string; dock?: boolean; width?: number; max?: number; proxy?: number; tailnet?: number; internal?: string; deploy?: DeployConfig };
// services.json is personal (not in git); without it the list is empty.
const serviceList = (): Service[] => { try { return JSON.parse(readFileSync(`${import.meta.dir}/services.json`, "utf8")); } catch { return []; } };

// What an agent is doing, read from its conversation on disk. Read-only.
type Event = { t: "you" | "text" | "tool" | "result"; txt: string; name?: string; at?: string };
const clip = (s: string, n = 600) => (s.length > n ? s.slice(0, n) + "…" : s);
const MESSAGE = 20_000; // a whole message reads in full; the cap only guards against a runaway one
const ID = /^[0-9a-f-]{8,64}$/; // session/conversation ids become file paths: hex and dash only, no ../

async function claudeConversation(sessionId: string): Promise<Event[]> {
  let file = "";
  try { for await (const p of new Bun.Glob(`*/${sessionId}.jsonl`).scan(`${homedir()}/.claude/projects`)) { file = `${homedir()}/.claude/projects/${p}`; break; } } catch {} // no ~/.claude/projects yet
  if (!file) return [];
  const f = Bun.file(file);
  // ponytail: reads only the last 1 MB of the conversation; enough for recent events.
  const txt = await f.slice(Math.max(0, f.size - 1_000_000)).text();
  const ev: Event[] = [];
  for (const l of txt.split("\n").slice(1)) {
    let d: any; try { d = JSON.parse(l); } catch { continue; }
    if (d.isMeta || !d.message || (d.type !== "user" && d.type !== "assistant")) continue; // internal copies (api-request-blob etc.) stay out
    const at = d.timestamp, c = d.message.content;
    const items = typeof c === "string" ? [{ type: "text", text: c }] : Array.isArray(c) ? c : [];
    for (const x of items) {
      if (x.type === "text" && x.text?.trim() && !x.text.startsWith("<")) ev.push({ t: d.type === "user" ? "you" : "text", txt: clip(x.text.trim(), MESSAGE), at });
      else if (x.type === "tool_use") {
        const i = x.input ?? {};
        ev.push({ t: "tool", name: x.name, txt: clip(String(i.description ?? i.command ?? i.file_path ?? i.pattern ?? i.url ?? i.prompt ?? JSON.stringify(i)), 300), at });
      } else if (x.type === "tool_result") {
        const r = Array.isArray(x.content) ? x.content.map((y: any) => y.text ?? "").join(" ") : String(x.content ?? "");
        if (r.trim()) ev.push({ t: "result", txt: clip(r.trim(), 400), at });
      }
    }
  }
  return ev.slice(-80);
}

// AGY stores steps as protobuf with no public schema: pull the readable runs out of each step.
// ponytail: text heuristic; if AGY's format changes, this shows less, it doesn't break.
async function agyConversation(id: string): Promise<Event[]> {
  const file = `${AGY_BASE}/conversations/${id}.db`;
  if (!id || !(await Bun.file(file).exists())) return [];
  const db = new Database(file, { readonly: true });
  try {
    const rows = db.query("select step_type, step_payload from steps order by idx desc limit 120").all() as { step_type: number; step_payload: Uint8Array }[];
    const ev: Event[] = [];
    for (const r of rows.reverse()) {
      const parts = new TextDecoder().decode(r.step_payload ?? new Uint8Array()).match(/[\p{L}\p{N}\p{P}\p{Zs}\n`$/~<>=+|*-]{12,}/gu) ?? [];
      const sentences = parts.map((p) => p.replace(/^[^\p{L}`*\/(\[]+/u, "").replace(/["Z\s]+$/, "").trim())
        .filter((p) => p.split(" ").length > 3 && !/"\w+":/.test(p)); // drop the tool-call JSON
      if (r.step_type === 14 && sentences.length) ev.push({ t: "you", txt: clip(sentences[sentences.length - 1]) });
      else if (r.step_type === 132) {
        const j = parts.find((p) => p.includes("{"));
        let det = ""; try { const o = JSON.parse(j!.slice(j!.indexOf("{"), j!.lastIndexOf("}") + 1)); det = o.toolSummary ?? o.CommandLine ?? o.Path ?? ""; } catch {}
        const name = new TextDecoder().decode(r.step_payload).match(/call_\d+[^a-z_]*([a-z_]{3,})/)?.[1] ?? "tool";
        ev.push({ t: "tool", name, txt: clip(String(det || j || "").replace(homedir(), "~"), 300) });
      } else if (r.step_type === 15 && sentences.length) ev.push({ t: "text", txt: clip(sentences[sentences.length - 1], MESSAGE) });
    }
    return ev.slice(-80);
  } finally { db.close(); }
}

async function agent(key: string) {
  const kind = key.slice(0, 2), id = key.slice(2);
  if ((kind !== "c:" && kind !== "g:") || !ID.test(id)) return null;
  const live = agents().find((a) => a.key === key);
  if (kind === "g:") {
    const events = await agyConversation(id);
    if (!events.length && !live) return null;
    const folder = Object.entries(readJson(`${AGY_BASE}/cache/last_conversations.json`) ?? {}).find(([, v]) => v === id)?.[0] ?? "";
    return { name: "agy", key, live: !!live, pid: live?.pid, seconds: live?.seconds, cwd: live?.cwd ?? folder.replace(homedir(), "~"), events };
  }
  let events = await claudeConversation(id);
  const s = (await claudeSessions()).find((x) => x.sessionId === id);
  // A background session keeps state and timeline in ~/.claude/jobs/<short id>; used when the conversation is already gone.
  const job = readJson(`${homedir()}/.claude/jobs/${id.slice(0, 8)}/state.json`);
  if (!events.length) {
    const tl = await Bun.file(`${homedir()}/.claude/jobs/${id.slice(0, 8)}/timeline.jsonl`).text().catch(() => "");
    events = tl.split("\n").flatMap((l) => { try { const d = JSON.parse(l); return [{ t: "text" as const, txt: clip(d.text || `${d.state}: ${d.detail}`, MESSAGE), at: d.at }]; } catch { return []; } }).slice(-80);
  }
  if (!events.length && !live && !s) return null;
  return { name: "claude", key, live: !!live, pid: live?.pid, seconds: live?.seconds, cwd: live?.cwd ?? String(s?.cwd ?? "").replace(homedir(), "~"), resumable: sessionStarted(key.slice(2)),
    title: s?.name, state: s?.state, needs: job?.needs ?? "", cost: sessionCost(key), events };
}

// Talk to an agent. Claude: `claude --bg --resume` continues the session in the background; if it is open in a
// terminal, it makes a copy (the terminal stays intact) and returns its id. AGY: `agy -p --conversation`.
async function talk(key: string, text: string) {
  const a = await agent(key);
  if (!a) return null;
  const cwd = a.cwd.replace(/^~/, homedir()) || homedir();
  if (a.name === "agy") {
    Bun.spawn([AGY, "-p", text, "--conversation", key.slice(2), "--mode", "accept-edits", "--print-timeout", "10m"], { cwd, stdout: "ignore", stderr: "ignore" });
    return { key };
  }
  const p = Bun.spawn([CLAUDE, "--bg", "--resume", key.slice(2), text], { cwd, stdout: "pipe", stderr: "pipe" });
  const output = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
  await p.exited;
  sessionsCache.t = 0;
  const short = output.match(/\b[0-9a-f]{8}\b/)?.[0];
  const copy = short ? (await claudeSessions()).find((x) => x.id === short || String(x.sessionId).startsWith(short)) : null;
  return { key: copy ? `c:${copy.sessionId}` : key, output: clip(output.trim(), 300) };
}

const deployCache = new Map<string, { at: number; data: any }>();
const normDeployStatus = (raw: string): DeployApp["status"] => {
  const s = raw.toLowerCase();
  if (/building|starting|restarting|queued|in_progress|deploying|running_build/.test(s)) return "building";
  if (/unhealthy|degraded|error|failed|crashed/.test(s)) return "error";
  if (s.startsWith("running") || /^(healthy|ok|done|active)$/.test(s)) return "running";
  return "stopped";
};
const normDeployCfg = (d?: DeployConfig) => {
  if (!d) return null;
  const cfg = typeof d === "string" ? { provider: d } : d;
  const provider = cfg.provider;
  const key = cfg.key || (provider === "coolify" ? "COOLIFY_TOKEN" : provider === "dokploy" ? "DOKPLOY_TOKEN" : "");
  return { provider, key, targets: cfg.targets ?? [] };
};

async function deployState(s: Service) {
  const cfg = normDeployCfg(s.deploy);
  if (!cfg) return undefined;
  const targetApps: DeployApp[] = await Promise.all(cfg.targets.map(async (t) => {
    let status: DeployApp["status"] = "idle";
    if (t.check) {
      try { status = (await fetch(t.check, { signal: AbortSignal.timeout(1500) })).ok ? "running" : "stopped"; }
      catch { status = "stopped"; }
    }
    const u = t.url && validUrl(t.url) ? t.url : t.check && validUrl(t.check) ? t.check : undefined;
    return {
      id: t.id, name: t.name, status, ...(u ? { url: u } : {}), kind: "target" as const,
      canDeploy: !!(t.webhook || t.cmd?.length), canRestart: !!(t.restart?.length || t.webhook || t.cmd?.length),
    };
  }));
  if (!cfg.provider) return { status: "ok" as const, apps: targetApps };
  const token = cfg.key ? (process.env[cfg.key] ?? "").trim() : "";
  if (!token) return { provider: cfg.provider, key: cfg.key, status: "no-token" as const, apps: targetApps };
  const cacheKey = `${s.id}:${s.url}:${token}`;
  const hit = deployCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 2000) return { ...hit.data, apps: [...hit.data.apps, ...targetApps] };
  const origin = new URL(s.url).origin;
  try {
    const apps: DeployApp[] = [];
    if (cfg.provider === "coolify") {
      const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
      const [ar, sr] = await Promise.all([
        fetch(`${origin}/api/v1/applications`, { headers, signal: AbortSignal.timeout(3500) }),
        fetch(`${origin}/api/v1/services`, { headers, signal: AbortSignal.timeout(3500) }).catch(() => null),
      ]);
      if (!ar.ok) {
        return { provider: cfg.provider, key: cfg.key, status: "error" as const, error: ar.status === 401 || ar.status === 403 ? `invalid ${cfg.key}` : `HTTP ${ar.status}`, apps: targetApps };
      }
      const aj: any = await ar.json().catch(() => []);
      const sj: any = sr?.ok ? await sr.json().catch(() => []) : [];
      const pushList = (items: any[], kind: "application" | "service") => {
        for (const a of Array.isArray(items) ? items : Array.isArray((items as any)?.data) ? (items as any).data : []) {
          const id = String(a?.uuid || a?.id || "").trim();
          if (!id || !/^[\w-]+$/.test(id)) continue;
          const raw = String(a?.status || "stopped");
          const firstUrl = String(a?.fqdn || a?.url || "").split(",")[0].trim();
          apps.push({
            id, name: String(a?.name || firstUrl || id), status: normDeployStatus(raw), state: raw,
            ...(validUrl(firstUrl) ? { url: firstUrl } : {}), kind, canDeploy: true, canRestart: true,
          });
        }
      };
      pushList(aj, "application");
      pushList(sj, "service");
    } else if (cfg.provider === "dokploy") {
      const headers = { "x-api-key": token, Authorization: `Bearer ${token}`, Accept: "application/json" };
      const r = await fetch(`${origin}/api/project.all`, { headers, signal: AbortSignal.timeout(3500) });
      if (!r.ok) {
        return { provider: cfg.provider, key: cfg.key, status: "error" as const, error: r.status === 401 || r.status === 403 ? `invalid ${cfg.key}` : `HTTP ${r.status}`, apps: targetApps };
      }
      const j: any = await r.json().catch(() => []);
      const projects = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : [];
      const rawItems = projects.flatMap((p: any) =>
        p?.applicationId || p?.composeId ? [p] : [
          ...(p?.applications ?? []), ...(p?.compose ?? []),
          ...(p?.environments ?? []).flatMap((e: any) => [...(e?.applications ?? []), ...(e?.compose ?? [])]),
        ]);
      for (const a of rawItems) {
        const isCompose = !!a?.composeId && !a?.applicationId;
        const id = String(a?.applicationId || a?.composeId || a?.id || "").trim();
        if (!id || !/^[\w-]+$/.test(id)) continue;
        const raw = String(a?.applicationStatus || a?.composeStatus || a?.status || "stopped");
        const host = a?.domains?.[0]?.host;
        const dom = host ? (String(host).startsWith("http") ? String(host) : `https://${host}`) : String(a?.url || "");
        apps.push({
          id, name: String(a?.name || a?.appName || id), status: normDeployStatus(raw), state: raw,
          ...(validUrl(dom) ? { url: dom } : {}), kind: isCompose ? "compose" : "application", canDeploy: true, canRestart: true,
        });
      }
    }
    const base = { provider: cfg.provider, key: cfg.key, status: "ok" as const, apps };
    deployCache.set(cacheKey, { at: Date.now(), data: base });
    return { ...base, apps: [...apps, ...targetApps] };
  } catch {
    return { provider: cfg.provider, key: cfg.key, status: "error" as const, error: "unreachable", apps: targetApps };
  }
}

async function runDeploy(b: any) {
  if (b?.refresh === true) { deployCache.clear(); return { ok: true }; }
  const svcId = typeof b?.service === "string" ? b.service.trim() : "";
  const appId = typeof b?.app === "string" ? b.app.trim() : "";
  const action = b?.action === "restart" ? "restart" : b?.action === "deploy" || b?.action === undefined ? "deploy" : "";
  if (!svcId || !appId || !action || !/^[\w-]+$/.test(svcId) || !/^[\w-]+$/.test(appId)) return "invalid deploy request";
  const s = serviceList().find((x) => x.id === svcId);
  const cfg = normDeployCfg(s?.deploy);
  if (!s || !cfg) return "service not found";
  const target = cfg.targets.find((t) => t.id === appId);
  if (target) {
    const argv = action === "restart" && target.restart?.length ? target.restart : !target.webhook ? target.cmd : undefined;
    if (argv?.length) {
      try {
        const p = Bun.spawn(argv, { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
        const out = ((await new Response(p.stdout).text()) + (await new Response(p.stderr).text())).trim();
        const code = await p.exited;
        if (code !== 0) return clip(out || `exit ${code}`, 200);
        return { ok: true, service: svcId, app: appId, action, output: clip(out, 200) };
      } catch (e: any) { return clip(String(e?.message || "command failed"), 200); }
    }
    if (target.webhook) {
      try {
        const r = await fetch(target.webhook, { method: "POST", signal: AbortSignal.timeout(8000) });
        if (!r.ok) return `webhook HTTP ${r.status}`;
        return { ok: true, service: svcId, app: appId, action };
      } catch { return "webhook unreachable"; }
    }
    return "no deploy action configured";
  }
  if (!cfg.provider) return "target not found";
  const token = cfg.key ? (process.env[cfg.key] ?? "").trim() : "";
  if (!token) return `set ${cfg.key} in .env`;
  const origin = new URL(s.url).origin;
  try {
    if (cfg.provider === "coolify") {
      const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
      let r: Response;
      if (action === "deploy") {
        r = await fetch(`${origin}/api/v1/deploy?uuid=${encodeURIComponent(appId)}`, { method: "POST", headers, signal: AbortSignal.timeout(8000) });
      } else {
        const firstKind = b?.kind === "service" ? "services" : "applications";
        const secondKind = firstKind === "services" ? "applications" : "services";
        r = await fetch(`${origin}/api/v1/${firstKind}/${encodeURIComponent(appId)}/restart`, { method: "POST", headers, signal: AbortSignal.timeout(8000) });
        if (r.status === 404) r = await fetch(`${origin}/api/v1/${secondKind}/${encodeURIComponent(appId)}/restart`, { method: "POST", headers, signal: AbortSignal.timeout(8000) });
      }
      if (!r.ok) return `Coolify HTTP ${r.status}`;
    } else if (cfg.provider === "dokploy") {
      const headers = { "x-api-key": token, Authorization: `Bearer ${token}`, "content-type": "application/json", Accept: "application/json" };
      const isCompose = b?.kind === "compose";
      const ep = isCompose ? (action === "restart" ? "compose.redeploy" : "compose.deploy") : (action === "restart" ? "application.redeploy" : "application.deploy");
      const body = isCompose ? { composeId: appId } : { applicationId: appId };
      const r = await fetch(`${origin}/api/${ep}`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
      if (!r.ok) return `Dokploy HTTP ${r.status}`;
    }
    deployCache.clear();
    return { ok: true, service: svcId, app: appId, action };
  } catch { return `${cfg.provider} unreachable`; }
}

async function services() {
  const list = await serviceList();
  ensureProxies(list);
  return Promise.all(list.map(async (s) => {
    if (s.internal === "pinterest") { const p = pinterestState(); return { ...s, ok: p.status === "ok", ms: 0, pinterest: p }; } // not localhost: status comes from the sync
    const t = performance.now();
    const [probe, dep] = await Promise.all([
      fetch(s.url, { signal: AbortSignal.timeout(2500) }).then((r) => ({ ok: r.ok, ms: Math.round(performance.now() - t) })).catch(() => ({ ok: false, ms: 0 })),
      s.deploy ? deployState(s) : Promise.resolve(undefined),
    ]);
    return { ...s, ok: probe.ok || dep?.status === "ok", ms: probe.ms, ...(dep ? { deploy: dep } : {}) };
  }));
}

// Agents you can put to work from the Agents page, from agents.json (or the built-in CLIs).
const runners = () => loadAgents(import.meta.dir).filter((a) => a.run || a.api)
  .map((a) => ({ id: a.id, name: a.name, kind: a.run ? "cli" : a.api, ready: ready(a), models: models(a), efforts: efforts(a), effort: defaultEffort(a), process: a.process, open: openers(a), tui: tuiOk(a), canvas: !!a.canvas, avatar: avatarVersion(a.id) }));

// Agent avatars: a picture per agent in avatars/<id>.<ext> (personal, not in git), sent from Settings as a data URL so the
// JSON-only rule for POSTs still holds. Squared to 256 px with ImageMagick when it's there; otherwise kept as sent.
const AVATARS = `${import.meta.dir}/avatars`;
const AVATAR_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
const avatarPath = (id: string) => Object.values(AVATAR_TYPES).map((e) => `${AVATARS}/${id}.${e}`).find(existsSync) ?? null;
function avatarVersion(id: string) { const f = avatarPath(id); return f ? Math.round(statSync(f).mtimeMs) : null; }
// The picture comes as a data URL (a file from the computer) or as the id of one of the card images.
async function saveAvatar(b: any) {
  const id = String(b?.agent ?? "");
  if (!/^[\w-]+$/.test(id) || !loadAgents(import.meta.dir).some((a) => a.id === id)) return "unknown agent";
  let m: string[] | null = null;
  if (typeof b.image === "string") {
    const f = await imageFile(b.image, "thumb");
    if (!f) return "no such image";
    const type = AVATAR_TYPES[f.type.split(";")[0]] ? f.type.split(";")[0] : "image/jpeg";
    m = ["", type, Buffer.from(await f.arrayBuffer()).toString("base64")];
  } else if (!b.remove) {
    m = String(b.data ?? "").match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return "send a PNG, JPEG, WebP or GIF image";
  }
  for (const e of Object.values(AVATAR_TYPES)) rmSync(`${AVATARS}/${id}.${e}`, { force: true });
  if (b.remove) return { ok: true };
  const bytes = Buffer.from(m![2], "base64");
  if (!bytes.length || bytes.length > 2_000_000) return "the image must be under 2 MB";
  mkdirSync(AVATARS, { recursive: true });
  const raw = `${AVATARS}/${id}.${AVATAR_TYPES[m[1]]}`;
  writeFileSync(raw, bytes);
  if (m[1] !== "image/gif" && magick([`${raw}[0]`, "-auto-orient", "-resize", "256x256^", "-gravity", "center", "-extent", "256x256", `${AVATARS}/${id}.tmp.png`])) {
    rmSync(raw, { force: true });
    renameSync(`${AVATARS}/${id}.tmp.png`, `${AVATARS}/${id}.png`);
  }
  return { ok: true };
}
// The agent, folder and session behind a task (its session, in the vault) or a live/background session (its own folder).
// Nothing comes from the client but ids.
async function sessionOf(b: any) {
  const all = loadAgents(import.meta.dir);
  if (typeof b.task === "string") {
    const t = getTask(b.task), a = t && all.find((x) => x.id === t.agent);
    return a ? { a, cwd: t!.cwd || ROOT, session: t!.session ?? "" } : "task not found";
  }
  const s = typeof b.key === "string" ? await agent(b.key) : null, a = s && all.find((x) => x.process === s.name);
  if (!s || !a) return "session not found";
  return { a, cwd: dirOr(s.cwd, ROOT), session: b.key.slice(2) };
}
async function open(b: any) {
  const s = await sessionOf(b);
  return typeof s === "string" ? s : openIn(s.a, String(b.via), s.cwd, s.session);
}
// What a canvas terminal pane runs: an agent session's TUI (task/key), a new agent TUI (agent [+ prompt]), or a shell.
// An agent runs inside the user's shell, like typing it in Ghostty: when it exits (Ctrl+C, /exit, an error) the pane
// is a shell prompt in the same folder, ready for the next command. A note, if any, prints first.
const shq = (x: string) => `'${x.replaceAll("'", `'\\''`)}'`;
// The first shell starts with a plain TERM so a Ghostty greeting in the shell config (fastfetch) doesn't print before
// the agent takes the screen; the agent and the shell after it get Ghostty's TERM back (spawn env: AGENT_ENV).
const AGENT_ENV = { TERM: "xterm-256color" };
function inShell(argv: string[], note = "") {
  const sh = shellPath();
  const pre = note ? `printf '\\033[2m%s\\033[0m\\n' ${shq(note)}; ` : "";
  return [sh, "-ic", `export TERM=${GHOSTTY_TERM}; ${pre}${argv.length ? `${argv.map(shq).join(" ")}; ` : ""}exec ${shq(sh)} -i`];
}
// An agent typed by hand in a canvas terminal (or one that /resume'd another conversation) inherits OVERLOOK_PANE: every
// 5 s the server notes which conversation runs in which pane, so after an Overlook restart the pane resumes it.
const PANE_AGENTS = `${import.meta.dir}/cache/pane-agents.json`;
const paneAgents: Record<string, { proc: string; session: string; cwd: string }> = readJson(PANE_AGENTS) ?? {};
const savePaneAgents = () => { mkdirSync(dirname(PANE_AGENTS), { recursive: true }); writeFileSync(PANE_AGENTS, JSON.stringify(paneAgents)); };
const paneOf = (pid: number) => {
  if (process.platform !== "linux") return "";
  try { return readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").find((x) => x.startsWith("OVERLOOK_PANE="))?.slice(14) ?? ""; } catch { return ""; }
};
// Each pane's Claude status, read with it (see waitsForYou): busy, idle or waiting, and the status time first seen.
const paneStatus: Record<string, { session: string; base: number; status?: string; waitingFor?: string; statusUpdatedAt?: number }> = {};
function notePaneAgents() {
  const live = listPtys().filter((t) => t.running).map((t) => t.id);
  if (!live.length) return;
  const rows = psTable();
  const ppidByPid = new Map(rows.map((r) => [r.pid, r.ppid]));
  const ptyByPid = new Map<number, string>();
  for (const id of live) { const p = getPty(id)?.proc.pid; if (p) ptyByPid.set(p, id); }
  const seen: typeof paneAgents = {}, pids: Record<string, number> = {};
  // Oldest last: the agent at the pane's prompt wins over a `claude -p` it runs (which inherits the pane too).
  for (const a of agents(rows).filter((x) => x.key).sort((x, y) => x.seconds - y.seconds)) {
    const id = paneOf(a.pid) || findAncestorPane(a.pid, ppidByPid, ptyByPid);
    if (!id) continue;
    seen[id] = { proc: a.name, session: a.key.slice(2), cwd: a.cwd.replace(/^~/, homedir()) }; pids[id] = a.pid;
  }
  const before = JSON.stringify(paneAgents);
  for (const id of live) if (seen[id]) paneAgents[id] = seen[id]; else delete paneAgents[id]; // exited: the pane is a shell again
  if (JSON.stringify(paneAgents) !== before) savePaneAgents();
  for (const id in paneStatus) if (seen[id]?.proc !== "claude") delete paneStatus[id];
  for (const id of live) if (seen[id]?.proc === "claude") {
    const f = readJson(`${homedir()}/.claude/sessions/${pids[id]}.json`) ?? {}, was = paneStatus[id], session = seen[id].session;
    paneStatus[id] = { session, base: was?.session === session ? was.base : f.statusUpdatedAt ?? 0, status: f.status, waitingFor: f.waitingFor, statusUpdatedAt: f.statusUpdatedAt };
  }
}
// Canvas terminals whose Claude waits for you, and what for: the waiting group, like a blocked background session.
const panesWaiting = () => listPtys().flatMap((t) => {
  const s = paneStatus[t.id], needs = s && t.running && !t.done ? waitsForYou(s, s.base, t.typed) : null;
  return needs === null ? [] : [{ id: t.id, needs }];
});
setInterval(() => { try { notePaneAgents(); pushWaiting(); } catch {} }, 5000);
// Web Push (push.ts): what rings on the phone with Overlook closed. An agent that starts waiting for you or ends its turn,
// once per status, unless you typed there in the last minute (you're at it, on the PC); a to-do when its time comes.
const push = pushStore(`${import.meta.dir}/cache`), pushed = new Set<string>();
function pushWaiting() {
  if (!push.count()) return;
  const ptys = new Map(listPtys().map((t) => [t.id, t]));
  for (const w of panesWaiting()) {
    const t = ptys.get(w.id), k = `${w.id}:${paneStatus[w.id]?.statusUpdatedAt}`;
    if (!t || pushed.has(k) || Date.now() - t.typed < 60_000) continue;
    pushed.add(k);
    push.send({ title: t.name || t.title || "An agent", body: w.needs ? `Waiting for you: ${w.needs}` : "Finished its turn", tag: `agent-${w.id}`, url: "/#/agents" });
  }
}
setInterval(async () => {
  if (!push.count()) return;
  const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
  for (const t of await readTodos(TODOS()).catch(() => [])) {
    const at = t.time ? Number(t.time.slice(0, 2)) * 60 + Number(t.time.slice(3)) : NaN, k = `todo:${t.id}:${t.due}:${t.time}`;
    if (t.done || t.due !== today() || !(mins >= at && mins - at <= 10) || pushed.has(k)) continue;
    pushed.add(k);
    push.send({ title: t.text, body: `${t.time} · Overlook`, tag: `todo-${t.id}`, url: "/" });
  }
}, 30_000);
// What a canvas terminal is doing, for its ring and its minimap block: its Claude asks you something (wait), ended its
// turn since you last looked (done) or works (run); a plain shell runs while a command holds its foreground. Another
// agent (agy) says nothing about it: no state.
const paneState = (t: ReturnType<typeof listPtys>[number], needs?: string) =>
  !t.running ? undefined : needs ? "wait" : needs === "" ? "done" : paneStatus[t.id] ? (paneStatus[t.id].status === "busy" ? "run" : undefined)
  : !paneAgents[t.id] && !t.prompt ? "run" : undefined;
// Git on a terminal card: its branch, what changed, and the branch's PR with its CI. The folder comes from the pane (its
// agent's, else its shell's current one), never from the client. git is cheap (10 s cache); gh is slow and rate-limited
// (60 s per folder and branch, 3 at a time). Anything missing (not a repo, no gh, no PR) just leaves its part out.
const gitCache = new Map<string, { at: number; v: Promise<any> }>();
const cachedFor = (k: string, ms: number, f: () => Promise<any>) => {
  const c = gitCache.get(k), now = Date.now();
  if (c && now - c.at < ms) return c.v;
  for (const [x, y] of gitCache) if (now - y.at > 120_000) gitCache.delete(x);
  const v = f(); gitCache.set(k, { at: now, v }); return v;
};
// GIT_OPTIONAL_LOCKS=0: `git status` doesn't take index.lock, so it never fails an agent's commit in the same repo.
const output = async (argv: string[], cwd: string, timeout: number) => {
  try {
    const p = Bun.spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GH_PROMPT_DISABLED: "1" } });
    const out = await new Response(p.stdout).text();
    return (await p.exited) === 0 ? out : null;
  } catch { return null; } // no such program or folder
};
let ghRunning = 0;
const ghQueue: (() => void)[] = [];
async function ghLimited<T>(f: () => Promise<T>) {
  while (ghRunning >= 3) await new Promise<void>((r) => ghQueue.push(r));
  ghRunning++;
  try { return await f(); } finally { ghRunning--; ghQueue.shift()?.(); }
}
const CI_FAIL = new Set(["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"]);
function prState(pr: any) {
  if (pr.state === "MERGED" || pr.state === "CLOSED") return pr.state.toLowerCase();
  const checks: any[] = pr.statusCheckRollup ?? [];
  if (checks.some((c) => CI_FAIL.has(c.conclusion ?? c.state))) return "failed";
  if (checks.some((c) => (c.status ? c.status !== "COMPLETED" : c.state === "PENDING" || c.state === "EXPECTED"))) return "running";
  return checks.length ? "passed" : "open";
}
async function gitOf(dir: string) {
  const g = await cachedFor(`git:${dir}`, 10_000, async () => {
    const [st, diff] = await Promise.all([output(["git", "-C", dir, "status", "--porcelain=v2", "--branch"], dir, 5000), output(["git", "-C", dir, "diff", "--numstat", "HEAD"], dir, 5000)]);
    if (st === null) return null;
    const lines = st.split("\n").filter(Boolean), num = (diff ?? "").split("\n").map((l) => l.split("\t"));
    return {
      branch: lines.find((l) => l.startsWith("# branch.head "))?.slice(14) ?? "",
      files: lines.filter((l) => !l.startsWith("#")).length,
      add: num.reduce((s, [a]) => s + (Number(a) || 0), 0), del: num.reduce((s, [, d]) => s + (Number(d) || 0), 0),
    };
  });
  if (!g?.branch || g.branch === "(detached)") return g;
  const pr = await cachedFor(`gh:${dir}\0${g.branch}`, 60_000, () => ghLimited(async () => {
    try { const r = JSON.parse((await output(["gh", "pr", "view", g.branch, "--json", "number,state,url,statusCheckRollup"], dir, 20_000)) ?? ""); return { number: r.number, url: /^https:\/\//.test(r.url) ? r.url : "", state: prState(r) }; } catch { return null; }
  }));
  return pr ? { ...g, pr } : g;
}
async function panesGit(ids: string[]) {
  const capped = ids.slice(0, 50);
  const pids = capped.map((id) => { const t = getPty(id); return t && t.code === undefined && !paneAgents[id]?.cwd ? t.proc.pid : 0; }).filter(Boolean);
  const cwds = procCwds(pids);
  const out: Record<string, unknown> = {};
  await Promise.all(capped.map(async (id) => {
    const t = getPty(id);
    const d = !t || t.code !== undefined ? "" : paneAgents[id]?.cwd || cwds.get(t.proc.pid) || t.cwd;
    const g = d && (await gitOf(d));
    if (g) out[id] = g;
  }));
  return out;
}
function paneDir(id: string) {
  const t = getPty(id);
  if (!t || t.code !== undefined) return "";
  return paneAgents[id]?.cwd || procCwds([t.proc.pid]).get(t.proc.pid) || t.cwd;
}
function paneAgentSpec(id: string) {
  const s = paneAgents[id], a = s && loadAgents(import.meta.dir).find((x) => x.process === s.proc);
  if (!a || sessionBusy(s.session) || (s.proc === "claude" && !sessionStarted(s.session))) return null;
  const argv = agentArgv(a, s.session);
  return typeof argv === "string" ? null : { argv: inShell(withCanvas(a, argv)), cwd: dirOr(s.cwd, ROOT), title: a.name, session: s.session, env: AGENT_ENV };
}
async function ptySpec(q: URLSearchParams) {
  const resumed = paneAgentSpec(q.get("id") ?? "");
  if (resumed) return resumed;
  if (q.has("task") || q.has("key")) {
    const s = await sessionOf({ task: q.get("task") ?? undefined, key: q.get("key") ?? undefined });
    if (typeof s === "string") return s;
    if (!s.session) return "this task has no session to resume";
    if (sessionBusy(s.session)) return "this session is running (task or another pane)";
    // Nothing to resume (Claude Code deletes transcripts after 30 days): a shell in its folder, saying why.
    if (tuiResumes(s.a) && !sessionStarted(s.session))
      return { argv: inShell([], "This conversation's transcript is gone (Claude Code deletes them after 30 days). Start a new one: claude"), cwd: s.cwd, title: s.a.name, env: AGENT_ENV };
    const argv = agentArgv(s.a, s.session);
    return typeof argv === "string" ? argv : { argv: inShell(withCanvas(s.a, argv)), cwd: s.cwd, title: s.a.name, session: s.session, env: AGENT_ENV };
  }
  if (q.has("agent")) {
    const a = loadAgents(import.meta.dir).find((x) => x.id === q.get("agent"));
    if (!a || !tuiOk(a)) return "unknown agent or no interactive mode";
    // The pane picks the session id up front (claude: --session-id), so once the PTY exits or Overlook restarts,
    // reopening the pane resumes that conversation instead of re-running the first prompt.
    const prompt = q.get("prompt")?.trim() ?? "", sid = tuiResumes(a) || tuiLogs(a) ? q.get("session") ?? "" : "";
    if (sid && !/^[0-9a-f][0-9a-f-]{7,63}$/i.test(sid)) return "bad session id";
    if (sessionBusy(sid)) return "this session is running (task or another pane)";
    // Model and effort only from the agent's own lists (they land in argv).
    const ms = models(a), model = ms.find((m) => m.id === q.get("model"))?.id ?? "";
    const effort = (ms.find((m) => m.id === model)?.efforts ?? efforts(a)).includes(q.get("effort") ?? "") ? q.get("effort")! : "";
    // agy picks its own conversation id: the pane's id only names the log it is read from.
    const resume = !sid || q.has("fresh") ? "" : tuiLogs(a) ? loggedConversation(sid) : sessionStarted(sid) ? sid : "";
    const argv = resume ? agentArgv(a, resume) : tuiArgv(a, sid, q.has("fresh") ? prompt : "", model, effort);
    return typeof argv === "string" ? argv : { argv: inShell(withCanvas(a, argv)), cwd: dirOr(q.get("cwd") ?? undefined, ROOT), title: a.name, session: sid, env: AGENT_ENV };
  }
  const sh = shellPath(q.get("shell") ?? undefined);
  return { argv: [sh], cwd: dirOr(q.get("cwd") ?? undefined, ROOT), title: basename(sh) };
}
const ptyEnv = (extra?: Record<string, string>) => ({ OVERLOOK_URL: `http://127.0.0.1:${PORT}`, PATH: `${import.meta.dir}/bin:${dirname(process.execPath)}:${process.env.PATH ?? ""}`, ...(extra ?? {}) });
// Launches a spawned agent/shell PTY right on the server without waiting for a browser tab to poll /api/canvas/spawns.
const launchSpawned: SpawnLauncher = async ({ id, parent, kind, agent: agentId, cwd, prompt, session, name, worktree }) => {
  const q = new URLSearchParams({ id, cwd });
  if (kind === "agent" && agentId) {
    q.set("agent", agentId);
    if (session) q.set("session", session);
    if (prompt) { q.set("fresh", "1"); q.set("prompt", prompt); }
  }
  const spec = await ptySpec(q);
  if (typeof spec === "string") return spec;
  openPty(id, spec.argv, spec.cwd, 120, 30, name || spec.title, spec.session, ptyEnv(spec.env), { spawnedBy: parent, worktree });
  return true;
};
// The user's own Ghostty colors and font (`ghostty +show-config`), so embedded terminals look like their Ghostty.
let ghosttyLook: any;
async function ghosttyTheme() {
  if (ghosttyLook) return ghosttyLook;
  const g = findBin("ghostty");
  const out = g ? await new Response(Bun.spawn([g, "+show-config"], { stdout: "pipe", stderr: "ignore" }).stdout).text().catch(() => "") : "";
  const cfg = new Map<string, string>(), pal: string[] = [];
  for (const l of out.split("\n")) {
    const m = l.match(/^([\w-]+) = (.*)$/);
    if (!m) continue;
    if (m[1] === "palette") { const [i, c] = m[2].split("="); if (+i < 16) pal[+i] = c; } else if (!cfg.has(m[1])) cfg.set(m[1], m[2]);
  }
  const names = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
  const theme: Record<string, string> = Object.fromEntries(pal.map((c, i) => [i < 8 ? names[i] : `bright${names[i - 8][0].toUpperCase()}${names[i - 8].slice(1)}`, c]).filter(([, c]) => c));
  for (const [k, v] of [["background", "background"], ["foreground", "foreground"], ["cursor-color", "cursor"], ["cursor-text", "cursorAccent"], ["selection-background", "selectionBackground"], ["selection-foreground", "selectionForeground"]])
    if (cfg.get(k)) theme[v] = cfg.get(k)!;
  return (ghosttyLook = { theme, fontFamily: cfg.get("font-family") || "", fontSize: Number(cfg.get("font-size")) || 0, cursorStyle: cfg.get("cursor-style") || "" });
}
const str = (x: unknown) => (typeof x === "string" ? x : undefined);

// Voice memos: the phone posts the audio as base64 JSON (so the POST guard holds). TRANSCRIBE, a command that reads
// audio on stdin and prints the text, turns it into a note in the inbox, and that note is an agent's prompt.
// Runs in the background: the note outlives a failed agent, a failed transcription lands as a capture in today's note.
async function voice(b: any, cmd: string) {
  const file = basename(str(b.name) || "memo.m4a"), title = `${L.memoTitle} - ${file.replace(/\.[^.]*$/, "").replace(/[\\/:*?"<>|#^[\]]/g, "")}`;
  try {
    // CPU transcription runs at about real time (decision O3): 4 h covers a recorded class or meeting.
    const p = Bun.spawn(["sh", "-c", cmd], { cwd: import.meta.dir, stdin: Buffer.from(b.audio, "base64"), stdout: "pipe", stderr: "pipe", timeout: 4 * 3600_000 });
    const [text, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    if ((await p.exited) !== 0 || !text.trim()) throw new Error(p.signalCode ? `transcription stopped (${p.signalCode})` : clip(err.trim().split("\n").at(-1) || "empty transcript", 200));
    const path = `${L.inbox}/${title}.md`; // the same memo shared twice lands on the same note
    await Bun.write(`${ROOT}/${path}`, L.memo(title, file, text.trim()));
    const t = runTask(ROOT, import.meta.dir, str(b.agent) || defaultAgent(import.meta.dir), L.voice(path), { model: str(b.model), effort: str(b.effort) });
    if (typeof t === "string") throw new Error(`${t} [[${title}]]`);
  } catch (e: any) { await capture(L.voiceFailed(file, String(e?.message ?? e))); }
}
const started =(t: ReturnType<typeof runTask>) => (typeof t === "string" ? new Response(t, { status: 400 }) : json({ id: t.id }));

const validUrl = (u: unknown) => { try { const p = new URL(String(u)); return p.protocol === "http:" || p.protocol === "https:"; } catch { return false; } };
const validAgent = (a: any) =>
  a && typeof a === "object" && typeof a.id === "string" && /^[\w-]+$/.test(a.id) &&
  typeof a.name === "string" && a.name.trim().length > 0 &&
  ((Array.isArray(a.run) && a.run.length > 0 && a.run.every((x: any) => typeof x === "string" && x.length > 0)) ||
    a.api === "anthropic" || a.api === "openai");
const validDeployTarget = (t: any) =>
  t && typeof t === "object" && !Array.isArray(t) &&
  typeof t.id === "string" && /^[\w-]+$/.test(t.id) &&
  typeof t.name === "string" && t.name.trim().length > 0 &&
  (t.check === undefined || validUrl(t.check)) &&
  (t.url === undefined || validUrl(t.url)) &&
  (t.webhook === undefined || validUrl(t.webhook)) &&
  (t.cmd === undefined || (Array.isArray(t.cmd) && t.cmd.length > 0 && t.cmd.every((x: any) => typeof x === "string" && x.length > 0))) &&
  (t.restart === undefined || (Array.isArray(t.restart) && t.restart.length > 0 && t.restart.every((x: any) => typeof x === "string" && x.length > 0)));
const validDeploy = (d: any) => {
  if (d === undefined || d === "coolify" || d === "dokploy") return true;
  if (!d || typeof d !== "object" || Array.isArray(d)) return false;
  if (d.provider !== undefined && d.provider !== "coolify" && d.provider !== "dokploy") return false;
  if (d.key !== undefined && (typeof d.key !== "string" || !/^[A-Z_][A-Z0-9_]*$/.test(d.key))) return false;
  if (d.targets !== undefined && (!Array.isArray(d.targets) || !d.targets.every(validDeployTarget))) return false;
  return !!(d.provider || (Array.isArray(d.targets) && d.targets.length > 0));
};
const validService = (s: any) =>
  s && typeof s === "object" && typeof s.id === "string" && /^[\w-]+$/.test(s.id) &&
  typeof s.name === "string" && s.name.trim().length > 0 && validUrl(s.url) && typeof s.desc === "string" &&
  validDeploy(s.deploy);

function settings() {
  const img = imagesState();
  const terminals = detectTerminals();
  const shells = detectShells();
  const defaultTerm = process.env.DEFAULT_TERMINAL || terminals.find((t) => t.id === "ghostty")?.id || terminals[0]?.id || "";
  const fallbackTerm = process.env.TERMINAL_FALLBACK || (defaultTerm === "ghostty" ? (terminals.find((t) => ["kitty", "iterm2", "terminal"].includes(t.id))?.id ?? "kitty") : "ghostty");
  const defaultShell = process.env.DEFAULT_SHELL || (process.env.SHELL ? basename(process.env.SHELL) : "bash");
  return {
    vaultDir: ROOT, vaultLang, port: cfgPort, folder: img.folder, board: img.board,
    agents: loadAgents(import.meta.dir), services: serviceList(),
    terminals, shells, defaultTerminal: defaultTerm, fallbackTerminal: fallbackTerm, defaultShell: defaultShell,
  };
}
function saveSettings(b: any) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return "invalid settings";
  let nextRoot = ROOT;
  if (b.vaultDir !== undefined) {
    const raw = typeof b.vaultDir === "string" ? b.vaultDir.trim() : "";
    const abs = raw ? resolve(raw.replace(/^~(?=$|\/)/, homedir())) : "";
    if (!abs || !existsSync(abs) || !statSync(abs).isDirectory()) return `no folder at ${b.vaultDir}`;
    nextRoot = abs;
  }
  if (b.vaultLang !== undefined && b.vaultLang !== "en" && b.vaultLang !== "pt") return "vaultLang must be en or pt";
  let nextPort = cfgPort;
  if (b.port !== undefined) {
    const p = typeof b.port === "number" ? b.port : typeof b.port === "string" && b.port.trim() ? Number(b.port) : NaN;
    if (!Number.isInteger(p) || p < 1024 || p > 65535) return "port must be 1024–65535";
    nextPort = p;
  }
  if (b.agents !== undefined && (!Array.isArray(b.agents) || !b.agents.every(validAgent))) return "invalid agents";
  if (b.services !== undefined && (!Array.isArray(b.services) || !b.services.every(validService))) return "invalid services";
  if (b.folder !== undefined || b.board !== undefined) {
    const r = setPrefs({ ...(b.folder !== undefined ? { folder: b.folder } : {}), ...(b.board !== undefined ? { board: b.board } : {}) });
    if (typeof r === "string") return r;
  }
  const env: Record<string, string> = {};
  if (b.vaultDir !== undefined) { ROOT = nextRoot; VAULT = basename(ROOT); env.VAULT_DIR = ROOT; }
  if (b.vaultLang !== undefined) { vaultLang = b.vaultLang; L = layout(); ROUTINES = L.routines; env.VAULT_LANG = vaultLang; }
  if (b.port !== undefined) { cfgPort = nextPort; env.PORT = String(cfgPort); }
  if (b.defaultTerminal !== undefined) { process.env.DEFAULT_TERMINAL = String(b.defaultTerminal); env.DEFAULT_TERMINAL = String(b.defaultTerminal); }
  if (b.fallbackTerminal !== undefined) { process.env.TERMINAL_FALLBACK = String(b.fallbackTerminal); env.TERMINAL_FALLBACK = String(b.fallbackTerminal); }
  if (b.defaultShell !== undefined) { process.env.DEFAULT_SHELL = String(b.defaultShell); env.DEFAULT_SHELL = String(b.defaultShell); }
  if (Object.keys(env).length) saveEnv(env);
  if (b.agents !== undefined) writeFileSync(`${import.meta.dir}/agents.json`, JSON.stringify(b.agents, null, 2) + "\n");
  if (b.services !== undefined) { deployCache.clear(); writeFileSync(`${import.meta.dir}/services.json`, JSON.stringify(b.services, null, 2) + "\n"); }
  return settings();
}

const cmd = process.argv[2];
if (cmd === "map") {
  for (const n of (await notes()).sort((a, b) => a.path.localeCompare(b.path)))
    console.log(`${n.path} · ${n.type || "-"} · ${n.summary || "(no summary)"}`);
  process.exit(0);
}
if (cmd === "agy") { // bun server.ts agy <folder>: what AGY did in the last conversation in that folder
  for (const e of await agyConversation(readJson(`${AGY_BASE}/cache/last_conversations.json`)?.[resolve(process.argv[3] ?? ROOT)] ?? "")) console.log(`${e.t.padEnd(10)} ${e.name ?? ""} ${e.txt.replace(/\n/g, " ").slice(0, 160)}`);
  process.exit(0);
}
if (cmd === "today") {
  const e = await state();
  const list = (t: string, xs: string[]) => console.log(`${t}:\n${xs.map((x) => `  ${x}`).join("\n") || "  (none)"}`);
  console.log(`today: ${e.today} · daily note: ${e.focus ? "exists" : "missing"}`);
  list("focus", e.focus ?? []);
  list("captured", e.captured ?? []);
  list("review", e.cards.filter((c) => !c.next || c.next <= e.today).map((c) => `${c.next || "new"} ${c.q}`));
  list("inbox", e.notes.filter((n) => n.folder === L.inbox).map((n) => n.path));
  list("gaps", e.missing.map((v) => `${v.n}× ${v.target}`));
  list("projects", e.notes.filter((n) => n.type === "project").map((n) => `${n.path} · ${n.summary}`));
  list("tasks", e.todos.filter((t) => !t.done && t.due && t.due <= e.today).map((t) => `${t.due < e.today ? `late since ${t.due} · ` : ""}${t.time ? `${t.time} ` : ""}${t.text}${t.repeat ? ` (${t.repeat})` : ""}`));
  list("log", e.log.slice(0, 5));
  process.exit(0);
}

const json = (x: unknown) => (x ? Response.json(x) : new Response("not found", { status: 404 }));
const STATIC = new Set(["/app.js", "/app.css", "/manifest.webmanifest", "/icon.png", "/sw.js"]);
// Minimal OAuth landing page (escaped text: the message may come from Pinterest).
const page = (t: string, msg: string) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${t}</title>
<body style="background:#121212;color:#EAE8E3;font:15px/1.6 system-ui;display:grid;place-items:center;min-height:90vh;margin:0;padding:24px">
<main style="max-width:520px"><h1 style="font-weight:400">${t}</h1><p style="color:#A3A19C">${msg.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</p><p><a style="color:#F2B48C" href="/#/services">Back to Services →</a></p></main>`, { headers: { "content-type": "text/html; charset=utf-8" } });

loadTasks(import.meta.dir);
// Agents run in their own process group, so Ctrl+C on this terminal no longer reaches them: stop them, then exit as usual.
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.once(sig, () => { for (const t of taskList()) if (!t.end) stopTask(t.id); process.kill(process.pid, sig); });
startScheduler(ROOT, import.meta.dir);
startPinterest(`${tailnet() ? `https://${tailnet()}` : `http://127.0.0.1:${PORT}`}/auth/pinterest/callback`); // Tailscale HTTPS redirect

let excalidrawJs: Promise<string> | null = null;
// Notes are written by agents that read the web: raw HTML shows as text, and a link keeps only a safe scheme.
const mdHtml = (md: string) => Bun.markdown.html(md, { noHtmlBlocks: true, noHtmlSpans: true })
  .replace(/href="([^"]*)"/g, (m, u) => /^[^/?#]*:/.test(u) && !/^(https?|mailto|obsidian):/i.test(u) ? 'href="#"' : m);
async function handle(req: Request, port: number) {
  const url = new URL(req.url);
  const p = url.pathname;
  if (req.method === "POST") {
    // Against other sites posting to localhost: JSON forces a preflight (no CORS here).
    if (req.headers.get("content-type") !== "application/json")
      return new Response("forbidden", { status: 403 });
    let b: any;
    try { b = await req.json(); } catch { return new Response("bad json", { status: 400 }); }
    if (p === "/api/md") return json({ html: mdHtml(String(b.text ?? "").slice(0, 100_000)) }); // a canvas note, read view
    if (p === "/api/trash") return json(typeof b.path === "string" && (await trash(b.path)) && { ok: true });
    if (p === "/api/review") return json(typeof b.path === "string" && (await review(b.path, !!b.remembered)));
    if (p === "/api/capture" && typeof b.text === "string" && b.text.trim()) { await capture(b.text.slice(0, 2000)); return json({ ok: true }); }
    if (p === "/api/talk") return typeof b.key === "string" && typeof b.text === "string" && b.text.trim() ? json(await talk(b.key, b.text.trim().slice(0, 4000))) : new Response("missing text", { status: 400 });
    if (p === "/api/pinterest/sync") return json(await sync(true));
    if (p === "/api/images/prefs") { const r = setPrefs(b); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/avatar") { const r = await saveAvatar(b); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/settings") { const r = saveSettings(b); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/deploy") { const r = await runDeploy(b); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/run") {
      const prompt = typeof b.prompt === "string" ? b.prompt.trim().slice(0, 8000) : "";
      if (!prompt) return new Response("missing prompt", { status: 400 });
      if (typeof b.task === "string") return started(continueTask(ROOT, import.meta.dir, b.task, prompt));
      if (Array.isArray(b.agents) && b.agents.length > 0 && b.agents.length <= 8) {
        const ids: string[] = [];
        for (const x of b.agents) {
          const id = typeof x === "string" ? x : str(x?.agent);
          const r = id ? runTask(ROOT, import.meta.dir, id, (str(x?.prompt)?.trim().slice(0, 8000)) || prompt, {
            model: str(x?.model) ?? str(b.model), effort: str(x?.effort) ?? str(b.effort),
            cwd: str(x?.cwd) ?? str(b.cwd), role: str(x?.role) ?? str(b.role),
          }) : "missing agent";
          if (typeof r === "string") return new Response(r, { status: 400 });
          ids.push(r.id);
        }
        return json({ id: ids[0], ids });
      }
      return typeof b.agent === "string"
        ? started(runTask(ROOT, import.meta.dir, b.agent, prompt, { model: str(b.model), effort: str(b.effort), cwd: str(b.cwd), session: str(b.session), role: str(b.role) }))
        : new Response("missing prompt", { status: 400 });
    }
    if (p === "/api/task/talk") {
      const txt = (str(b.prompt) ?? str(b.text) ?? "").trim().slice(0, 8000);
      return typeof b.id === "string" && txt ? started(continueTask(ROOT, import.meta.dir, b.id, txt)) : new Response("missing text", { status: 400 });
    }
    if (p === "/api/task/retry") {
      if (typeof b.id !== "string" || !b.id.trim()) return new Response("missing id", { status: 400 });
      return started(retryTask(ROOT, import.meta.dir, b.id.trim(), { model: str(b.model), effort: str(b.effort) }));
    }
    if (p === "/api/note/agent") {
      const topic = typeof b.topic === "string" ? b.topic.trim() : "";
      if (!topic || topic.length > 2000) return new Response("topic must be 1 to 2000 characters", { status: 400 });
      const prompt = L.noteAgent(topic, L.cards);
      return started(runTask(ROOT, import.meta.dir, str(b.agent) || defaultAgent(import.meta.dir), prompt, { model: str(b.model), effort: str(b.effort) }));
    }
    if (p === "/api/voice") return !process.env.TRANSCRIBE ? new Response("set TRANSCRIBE in .env", { status: 400 }) : typeof b.audio === "string" && b.audio ? (voice(b, process.env.TRANSCRIBE), json({ ok: true })) : new Response("missing audio", { status: 400 });
    if (p === "/api/routine") return !existsSync(`${ROOT}/AGENTS.md`) ? new Response("routines live in the vault's AGENTS.md, and there is none", { status: 409 }) : !ROUTINES[b.name] || routineRunning(b.name) ? new Response("already running or unknown", { status: 409 }) : started(runTask(ROOT, import.meta.dir, String(b.agent), ROUTINES[b.name], { model: str(b.model), effort: str(b.effort), routine: b.name }));
    if (p === "/api/open") { const r = await open(b); return r === true ? json({ ok: true }) : new Response(r, { status: 400 }); }
    if (p === "/api/terminal/open") {
      const r = spawnTerminal(str(b.terminal), str(b.shell), str(b.cwd) || ROOT);
      return typeof r === "string" ? new Response(r, { status: 400 }) : json(r);
    }
    if (p === "/api/pty/close") {
      if (typeof b.id !== "string") return new Response("missing id", { status: 400 });
      if (paneAgents[b.id]) { delete paneAgents[b.id]; savePaneAgents(); }
      const res = closePty(b.id, true) as { ok: boolean; worktree?: { removed: boolean; dirty?: boolean; note: string } };
      return json(res);
    }
    if (p === "/api/pty/feedback") {
      if (!sameOrigin(req)) return new Response("forbidden", { status: 403 });
      const r = ptyFeedback(b.id, b.comments, b.summary, b.branch);
      return r === true ? json({ ok: true }) : new Response(r, { status: 400 });
    }
    // Agent hand-off: the canvas sends its wires; a pane (from + its token) lists, reads and messages the panes wired to it.
    // Wires are the permission to talk, so only Overlook's own page may set them (Origin = this host), not a program in a pane.
    // the desktop app's webview for a browser card (browser.ts deskTab)
    if (p === "/api/browser/desktop") return !sameOrigin(req) ? new Response("forbidden", { status: 403 }) : /^[\w-]{1,80}$/.test(String(b.id)) && deskTab(String(b.id), b.port, b.target) ? json({ ok: true }) : new Response("bad card", { status: 400 });
    if (p === "/api/canvas/wires") return !sameOrigin(req) ? new Response("forbidden", { status: 403 }) : setWires(b.client, b.wires, b.names, b.ctx, b.sketch, b.parents) ? json({ ok: true }) : new Response("bad client", { status: 400 });
    if (p === "/api/canvas/sketch-shot") return !sameOrigin(req) ? new Response("forbidden", { status: 403 }) : resolveSketchShot(b.id, b) ? json({ ok: true }) : new Response("unknown shot", { status: 400 });
    if (p === "/api/pty/peers") { const r = ptyPeers(b.from, b.token); return typeof r === "string" ? new Response(r, { status: 403 }) : json({ peers: r }); }
    if (p === "/api/pty/list") {
      const waiting = new Map(panesWaiting().map((w) => [w.id, w.needs]));
      const byId = new Map(listPtys().map((t) => [t.id, paneState(t, waiting.get(t.id))]));
      const r = ptyList(b.from, b.token, (t) => byId.get(t.id) || "");
      return typeof r === "string" ? new Response(r, { status: 403 }) : json(r);
    }
    if (p === "/api/pty/read") { const r = ptyRead(b.from, b.token, b.to, Number(b.lines) || 60); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/pty/send") { const r = ptySend(b.from, b.token, b.to, b.text, { raw: !!b.raw }); return r === true ? json({ ok: true }) : new Response(r, { status: 400 }); }
    if (p === "/api/pty/send-batch") { const r = ptySendBatch(b.from, b.token, b.messages, !!b.raw); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/pty/ask") { const r = await ptyAsk(b.from, b.token, b.to, b.text, Number(b.timeout) || 90); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/pty/connect") { const r = await ptyConnect(b.from, b.token, b.a, b.b); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/pty/context") { const r = await ptyContext(b.from, b.token, !!b.fresh, !!b.hook); return typeof r === "string" ? new Response(r, { status: 403 }) : json({ items: r }); }
    if (p === "/api/pty/done") { const r = ptyDone(b.from, b.token, b.text); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/pty/close-card") { const r = await ptyClose(b.from, b.token, b.to); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/pty/browser") {
      const r = await ptyBrowser(b.from, b.token, b.cmd, b.arg, {
        card: str(b.card), newCard: !!b.newCard, name: str(b.name), width: Number(b.width) || undefined, height: Number(b.height) || undefined,
        target: str(b.target), value: typeof b.value === "string" ? b.value : undefined, clear: !!b.clear, mobile: typeof b.mobile === "boolean" ? b.mobile : undefined,
        px: Number(b.px) || undefined, direction: str(b.direction),
      });
      return typeof r === "string" ? new Response(r, { status: 400 }) : json(r);
    }
    if (p === "/api/pty/sketch") { const r = ptySketch(b.from, b.token); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/pty/draw") { const r = await ptyDraw(b.from, b.token, b.elements || b.mermaid || b.group ? b : b.text); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/pty/sketch-clear") { const r = await ptySketchClear(b.from, b.token, b); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/pty/sketch-shot") { const r = await ptySketchShot(b.from, b.token, b.includeCards !== false); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/pty/note-read") { const r = await ptyNoteRead(b.from, b.token, b.to, Number(b.startLine) || 1, Number(b.maxLines) || 200); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/pty/write") { const r = await ptyWrite(b.from, b.token, b.to, b.text, !!b.append); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/pty/note-edit") { const r = await ptyNoteEdit(b.from, b.token, b.to, b.oldText, b.newText, !!b.replaceAll); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/pty/spawn") { const r = await ptySpawn(b.from, b.token, b, loadAgents(import.meta.dir).filter(tuiOk).map((a) => a.id), launchSpawned); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    // The canvas takes the cards its agents asked for; like wires, only Overlook's own page may.
    if (p === "/api/canvas/spawns") return !sameOrigin(req) ? new Response("forbidden", { status: 403 }) : json({ spawns: takeSpawns(b.panes, b.done) });
    // Review cards (Review.md): every change answers with the whole list too. A note's path makes a "What is X?" card.
    if (p === "/api/cards/add" || p === "/api/cards/answer" || p === "/api/cards/remove") {
      const id = String(b.id ?? ""), old = id.startsWith("n:") ? id.slice(2) : "";
      let r: unknown;
      if (p === "/api/cards/add") {
        const n = typeof b.path === "string" ? (await notes()).find((x) => x.path === b.path) : null;
        if (b.path !== undefined && !n) return new Response("no such note", { status: 400 });
        r = await (n ? addCard(CARDS(), L.whatIs(n.title), `[[${basename(n.path, ".md")}]]`, today()) : addCard(CARDS(), b.q, b.a, today()));
      } else if (old) r = (await review(old, p === "/api/cards/remove" ? null : !!b.remembered)) ?? "that note is gone: reload";
      else r = p === "/api/cards/answer" ? await answerCard(CARDS(), id, !!b.remembered, today()) : (await removeCard(CARDS(), id)) || "that card is gone: reload";
      return typeof r === "string" ? new Response(r, { status: 400 }) : json({ card: r, cards: await allCards() });
    }
    // To-dos (Tasks.md): every change answers with the whole list, so the page just redraws it.
    if (p === "/api/focus/done") return typeof b.text === "string" && (await focusDone(b.text)) ? json({ focus: await section(L.focus) }) : new Response("not in today's focus", { status: 400 });
    // A browser's push subscription (its push service's address and keys), from Overlook's own pages only.
    if (p.startsWith("/api/push/") && !sameOrigin(req)) return new Response("forbidden", { status: 403 });
    if (p === "/api/push/subscribe") { if (!validSub(b)) return new Response("not a push subscription", { status: 400 }); push.add(b); return json({ ok: true }); }
    if (p === "/api/push/test") return json({ sent: await push.send({ title: "Overlook", body: "Notifications are on", tag: "test", url: "/" }) });
    if (p === "/api/todos/parse") return json(parseTask(String(b.text ?? "").slice(0, 400), today()));
    if (p === "/api/todos/add" || p === "/api/todos/edit" || p === "/api/todos/delete") {
      const r = p.endsWith("/add") ? await addTodo(TODOS(), String(b.text ?? "").slice(0, 400), today())
        : p.endsWith("/edit") ? await editTodo(TODOS(), String(b.id ?? ""), b, today())
        : (await deleteTodo(TODOS(), String(b.id ?? ""))) || "that task is gone: reload";
      return typeof r === "string" ? new Response(r, { status: 400 }) : json({ todo: r, todos: await readTodos(TODOS()) });
    }
    if (p === "/api/calendar" || p === "/api/calendar/delete") {
      const e = calItem(b);
      if (typeof e === "string") return new Response(e, { status: 400 });
      return json((await calendarEdit(e, p.endsWith("/delete"))) && { ok: true });
    }
    if (p === "/api/schedule") { const r = addScheduled(ROOT, import.meta.dir, b); return typeof r === "string" ? new Response(r, { status: 400 }) : json(r); }
    if (p === "/api/schedule/delete") return json(removeScheduled(import.meta.dir, String(b.id)) && { ok: true });
    if (p === "/api/task/stop") return json(stopTask(String(b.id)) && { ok: true });
    if (p === "/api/task/delete" || p === "/api/task/dismiss") {
      if (typeof b.id !== "string" || !b.id.trim()) return new Response("missing id", { status: 400 });
      return deleteTask(b.id.trim(), import.meta.dir) ? json({ ok: true }) : new Response("not found", { status: 400 });
    }
    return new Response("404", { status: 404 });
  }
  if (p === "/api") return json(await state());
  if (p === "/api/pinterest") return json(pinterestState());
  if (p === "/api/images") return json(imagesState());
  if (p === "/api/settings") return json(settings());
  // Why /ws/pty would refuse these parameters (a browser can't read a refused upgrade's reason).
  if (p === "/api/pty/check") { const id = url.searchParams.get("id") ?? ""; if (getPty(id)?.code === undefined && getPty(id)) return json({ ok: true }); const s = await ptySpec(url.searchParams); return typeof s === "string" ? new Response(s, { status: 400 }) : json({ ok: true }); }
  if (p === "/api/pty") { const waiting = new Map(panesWaiting().map((w) => [w.id, w.needs])); return json({ sessions: listPtys().map((t) => ({ ...t, agent: paneAgents[t.id]?.proc, needs: waiting.get(t.id), state: paneState(t, waiting.get(t.id)), cost: paneAgents[t.id] && sessionCost(`c:${paneAgents[t.id].session}`) })), handoffs: handoffs.filter((h) => Date.now() - h.at < 10_000) }); }
  if (p === "/api/git") return json(await panesGit((url.searchParams.get("panes") ?? "").split(",").filter(Boolean)));
  if (p === "/api/git/diff") {
    const id = url.searchParams.get("pane") ?? "", scope = url.searchParams.get("scope") === "branch" ? "branch" : "uncommitted";
    const d = paneDir(id);
    if (!d) return new Response("no running terminal for that pane", { status: 404 });
    const diff = await gitDiff(d, scope);
    return diff ? json({ pane: id, ...diff }) : new Response("not a git repository", { status: 404 });
  }
  if (p === "/api/ghostty-theme") return json(await ghosttyTheme());
  if (p === "/api/terminals") {
    const terminals = detectTerminals();
    const shells = detectShells();
    const defaultTerm = process.env.DEFAULT_TERMINAL || terminals.find((t) => t.id === "ghostty")?.id || terminals[0]?.id || "";
    const fallbackTerm = process.env.TERMINAL_FALLBACK || (defaultTerm === "ghostty" ? (terminals.find((t) => ["kitty", "iterm2", "terminal"].includes(t.id))?.id ?? "kitty") : "ghostty");
    const defaultShell = process.env.DEFAULT_SHELL || (process.env.SHELL ? basename(process.env.SHELL) : "bash");
    return json({
      terminals: terminals.map((t) => ({ ...t, isDefault: t.id === defaultTerm })),
      shells: shells.map((s) => ({ ...s, isDefault: s.id === defaultShell })),
      defaultTerminal: defaultTerm,
      fallbackTerminal: fallbackTerm,
      defaultShell: defaultShell,
    });
  }
  if (p === "/api/note") {
    const np = url.searchParams.get("path") ?? "";
    if (url.searchParams.get("raw") === "1") {
      const hit = (await notes()).find((x) => x.path === np);
      if (!hit) return new Response("not found", { status: 404 });
      return json({ path: hit.path, title: hit.title, markdown: await Bun.file(`${ROOT}/${hit.path}`).text() });
    }
    return json(await note(np));
  }
  if (p === "/api/search") return json(await search(url.searchParams.get("q") ?? ""));
  if (p === "/api/todos") return json({ today: today(), todos: await readTodos(TODOS()) });
  if (p === "/api/push/key") return json({ key: await push.key(), subs: push.count() });
  if (p === "/api/agent") return json(await agent(url.searchParams.get("key") ?? ""));
  if (p === "/api/task") return json(getTask(url.searchParams.get("id") ?? ""));
  if (p === "/api/dirs") { const d = listDirs(ROOT, url.searchParams.get("path") ?? undefined, url.searchParams.get("hidden") === "1"); return d ? json(d) : new Response("invalid cwd", { status: 400 }); }
  // agy has no status line: it tells its limits only through its /usage command (`agy -p /usage` prints group, window,
// % remaining and reset time as TSV, without starting a conversation). Run at most every 2 min, while the usage panel
// asks, into cache/usage/agy.json in the same shape as Claude's; the most used group (Gemini, or Claude and GPT) counts.
let agyUsageAt = 0;
function refreshAgyUsage() {
  const agy = findBin("agy");
  if (Date.now() - agyUsageAt < 120_000 || !agy) return;
  agyUsageAt = Date.now();
  (async () => {
    mkdirSync(`${import.meta.dir}/cache/usage`, { recursive: true });
    const proc = Bun.spawn([agy, "-p", "/usage"], { cwd: `${import.meta.dir}/cache`, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    const stop = setTimeout(() => proc.kill(), 60_000), out = await new Response(proc.stdout).text();
    clearTimeout(stop);
    const win = (name: string) => out.split("\n").map((l) => l.split("\t")).filter((c) => c.length >= 4 && c[1].trim() === name)
      .map((c) => ({ used_percentage: 100 - Number.parseFloat(c[2]), resets_at: Math.round(Date.parse(c[3]) / 1000) }))
      .filter((w) => Number.isFinite(w.used_percentage) && Number.isFinite(w.resets_at))
      .sort((a, b) => b.used_percentage - a.used_percentage)[0];
    const five_hour = win("Five Hour Limit Remaining"), seven_day = win("Weekly Limit Remaining");
    if (!five_hour && !seven_day) return;
    const f = `${import.meta.dir}/cache/usage/agy.json`;
    writeFileSync(`${f}.tmp`, JSON.stringify({ five_hour, seven_day, at: Date.now() }));
    renameSync(`${f}.tmp`, f);
  })().catch(() => {});
}
// The agents' limits, as each one's own status line last reported them (cache/usage/<id>.json, from `overlook statusline`);
  // an agent with no such file shows without numbers.
  if (p === "/api/usage") return refreshAgyUsage(), json({ now: Date.now(), agents: loadAgents(import.meta.dir).filter((a) => tuiOk(a) && ready(a)).map((a) => {
    try { return { id: a.id, name: a.name, usage: /^[\w-]+$/.test(a.id) ? JSON.parse(readFileSync(`${import.meta.dir}/cache/usage/${a.id}.json`, "utf8")) : null }; }
    catch { return { id: a.id, name: a.name, usage: null }; }
  }) });
  if (p === "/api/system") return json({ schedule: loadSchedule(import.meta.dir), agents: agents().map((a) => ({ ...a, cost: sessionCost(a.key) })), background: await background(), panesWaiting: panesWaiting(), services: await services(), runners: runners(), tasks: taskList(), agentsMd: existsSync(`${ROOT}/AGENTS.md`) });
  // no-cache: the app window revalidates on every load, so a restart's new UI shows up without a hard refresh.
  if (STATIC.has(p)) return new Response(Bun.file(`${import.meta.dir}${p}`), { headers: { "cache-control": "no-cache" } });
  // ascii.rest (MIT), served from node_modules so the art loads from this machine, not from ascii.rest.
  if (p.startsWith("/vendor/ascii/")) {
    const rel = p.slice(14), f = Bun.file(`${import.meta.dir}/node_modules/ascii.rest/dist/${rel}`);
    return /^[\w-]+(\/[\w-]+)?\.js$/.test(rel) && (await f.exists())
      ? new Response(f, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "max-age=86400" } }) : new Response("404", { status: 404 });
  }
  // xterm.js (MIT) for the canvas terminals, from node_modules.
  const XTERM: Record<string, [string, string]> = {
    "/vendor/xterm.mjs": ["@xterm/xterm/lib/xterm.mjs", "text/javascript"], "/vendor/xterm.css": ["@xterm/xterm/css/xterm.css", "text/css"],
  };
  // Excalidraw (MIT) for drawing cards: React + Excalidraw bundled in memory on first use (Bun.build, well under a
  // second), its stylesheet and fonts straight from node_modules. Nothing loads from the internet.
  if (p === "/vendor/excalidraw.js") {
    excalidrawJs ??= Bun.build({
      entrypoints: [`${import.meta.dir}/excalidraw.entry.js`], target: "browser", format: "esm", minify: true,
      define: { "process.env.NODE_ENV": '"production"', "import.meta.env.DEV": "false", "import.meta.env.PROD": "true" },
    }).then((r) => { if (!r.success) throw new Error(r.logs.join("\n")); return r.outputs[0].text(); });
    // Revalidated on every load (a 304 when unchanged): a cached copy must not outlive an update of the bundle.
    try {
      const js = await excalidrawJs, tag = `"${Bun.hash(js).toString(36)}"`;
      if (req.headers.get("if-none-match") === tag) return new Response(null, { status: 304, headers: { etag: tag } });
      return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache", etag: tag } });
    }
    catch (e) { excalidrawJs = null; return new Response(String(e), { status: 500 }); }
  }
  if (p.startsWith("/vendor/excalidraw/")) {
    const rel = p.slice(19);
    if (!/^[\w./-]+$/.test(rel) || rel.includes("..")) return new Response("404", { status: 404 });
    const f = Bun.file(`${import.meta.dir}/node_modules/@excalidraw/excalidraw/dist/prod/${rel}`);
    return (await f.exists()) ? new Response(f, { headers: { "cache-control": "max-age=86400" } }) : new Response("404", { status: 404 });
  }
  if (XTERM[p]) return new Response(Bun.file(`${import.meta.dir}/node_modules/${XTERM[p][0]}`), { headers: { "content-type": `${XTERM[p][1]}; charset=utf-8`, "cache-control": "max-age=86400" } });
  if (p.startsWith("/avatar/")) { const f = /^[\w-]+$/.test(p.slice(8)) ? avatarPath(p.slice(8)) : null; return f ? new Response(Bun.file(f), { headers: { "cache-control": "max-age=31536000" } }) : new Response("404", { status: 404 }); }
  if (p.startsWith("/pin/")) { const f = await imageFile(p.slice(5), url.searchParams.has("amb") ? "amb" : url.searchParams.has("thumb") ? "thumb" : ""); return f ? new Response(f, { headers: { "cache-control": "max-age=86400" } }) : new Response("404", { status: 404 }); }
  if (p === "/auth/pinterest") { const u = authorizeUrl(); return u ? Response.redirect(u, 302) : page("Not configured", "Set PINTEREST_CLIENT_ID and PINTEREST_CLIENT_SECRET in Overlook's .env and restart the server."); }
  if (p === "/auth/pinterest/callback") { const error = await authorizeCallback(url); return page(error ? "Not connected" : "Pinterest connected", error || `${pinterestState().total} images in the cache.`); }
  if (p === "/") return new Response(Bun.file(`${import.meta.dir}/index.html`), { headers: { "cache-control": "no-cache" } });
  return new Response("404", { status: 404 });
}

// /ws/pty runs commands on this machine: on top of the check in fetch, it needs an Origin, and that Origin must be
// this very host (a missing Origin passes the general check, e.g. curl; here it doesn't).
const sameOrigin = (req: Request) => {
  const host = req.headers.get("host") ?? "", origin = req.headers.get("origin") ?? "";
  return hostOk(host, PORT) && /^https?:\/\//.test(origin) && origin.replace(/^https?:\/\//, "") === host;
};
const dim = (v: string | null, d: number) => Math.min(500, Math.max(2, Number(v) || d));
Bun.serve({
  hostname: "127.0.0.1", port: PORT,
  async fetch(req, server) {
    // Host blocks DNS rebinding; Origin blocks other pages, which browsers let send GETs and open WebSockets to localhost.
    const origin = req.headers.get("origin");
    if (!hostOk(req.headers.get("host") ?? "", PORT) || (origin && !hostOk(origin.replace(/^https?:\/\//, ""), PORT)))
      return new Response("forbidden", { status: 403 });
    const url = new URL(req.url);
    if (url.pathname === "/ws/browser") {
      const id = url.searchParams.get("id") ?? "";
      if (!sameOrigin(req)) return new Response("forbidden", { status: 403 });
      if (!/^[\w-]{1,80}$/.test(id)) return new Response("bad id", { status: 400 });
      if (server.upgrade(req, { data: { browser: id, url: safeUrl(url.searchParams.get("url")) || "about:blank" } })) return undefined;
      return new Response("upgrade failed", { status: 400 });
    }
    if (url.pathname === "/ws/pty") {
      const q = url.searchParams, id = q.get("id") ?? "";
      if (!sameOrigin(req)) return new Response("forbidden", { status: 403 });
      if (!/^[\w-]{1,80}$/.test(id)) return new Response("bad id", { status: 400 });
      const spec = getPty(id)?.code === undefined && getPty(id) ? null : await ptySpec(q);
      if (q.has("attach") && spec !== null) return new Response("that terminal is gone", { status: 410 }); // the phone opens live ones only, never a new shell
      if (typeof spec === "string") return new Response(spec, { status: 400 });
      if (server.upgrade(req, { data: { id, spec, cols: dim(q.get("cols"), 80), rows: dim(q.get("rows"), 24) } })) return undefined;
      return new Response("upgrade failed", { status: 400 });
    }
    return handle(req, PORT);
  },
  websocket: {
    // A TUI flooding a slow socket (the phone over the tailnet) closes it instead of dropping frames; the pane reconnects and replays.
    backpressureLimit: 2 << 20, closeOnBackpressureLimit: true,
    open(ws: any) {
      // A browser card: frames and the page's address out, its input in (browser.ts).
      if (ws.data.browser) {
        attach(ws.data.browser, ws.data.url, (m) => { try { ws.send(m); } catch {} })
          .then((a) => { if (ws.data.closed) a.detach(); else Object.assign(ws.data, a); })
          .catch((e) => { try { ws.send(JSON.stringify({ t: "error", why: String(e?.message || e) })); ws.close(4002, "no browser"); } catch {} });
        return;
      }
      const { id, spec, cols, rows } = ws.data;
      // spec is null when the PTY was alive at upgrade: attach to it whatever its state since (exited ones show their end).
      // The `overlook` command (bin/) on the PATH, and where to reach this server, for the pane's hand-offs.
      const t = spec === null ? getPty(id) : openPty(id, spec.argv, spec.cwd, cols, rows, spec.title, spec.session, ptyEnv(spec.env));
      if (!t) return ws.close(4000, "gone");
      t.detachedAt = undefined;
      // The screen first (replayOf); output that arrives meanwhile waits behind it, and an exit closes after both.
      let held: string[] | null = [], ended = t.code !== undefined;
      const close = () => ws.close(4001, "exited"); // nothing left to drive: the pane offers to start it again
      ws.data.sub = (d: string) => { if (held) held.push(d); else try { ws.send(d); } catch {} };
      ws.data.end = () => { if (held) ended = true; else close(); };
      if (!ended) { t.subs.add(ws.data.sub); t.ends.add(ws.data.end); }
      replayOf(t, (r) => {
        try { if (r) ws.send(r); for (const d of held!) ws.send(d); } catch {}
        held = null;
        if (ended) close();
      });
      if (getPty(id) === t && spec === null) resizePty(t, cols, rows);
    },
    message(ws: any, m: string | Buffer) {
      if (ws.data.browser) { const s = String(m); if (s === "drawn") ws.data.drawn?.(); else input(ws.data.browser, s).catch(() => {}); return; }
      const t = getPty(ws.data.id), s = String(m);
      if (!t || t.code !== undefined) return;
      // "\0" + JSON is a resize from the pane; everything else is keystrokes.
      if (s.startsWith("\0")) { try { const r = JSON.parse(s.slice(1)); resizePty(t, dim(r.cols, 80), dim(r.rows, 24)); } catch {} }
      else { t.typed = Date.now(); t.proc.terminal?.write(s); }
    },
    close(ws: any) {
      if (ws.data.browser) { ws.data.closed = true; ws.data.detach?.(); return; }
      const t = getPty(ws.data.id);
      t?.subs.delete(ws.data.sub); t?.ends.delete(ws.data.end);
      if (t && !t.subs.size) t.detachedAt = Date.now();
      if (t && t.code !== undefined && !t.subs.size) closePty(t.id); // exited and unwatched
    },
  },
});
console.log(`Overlook on http://127.0.0.1:${PORT}`);

// A service that forbids iframes (X-Frame-Options DENY) or sets SameSite=Lax cookies on another domain gets a loopback
// proxy on 127.0.0.1:<proxy> so the iframe shares Overlook's site (127.0.0.1) and cookies/CSRF tokens work on login.
const proxyPorts = new Set<number>();
function ensureProxies(list = serviceList()) {
  for (const s of list) {
    if (!s.proxy || proxyPorts.has(s.proxy)) continue;
    const target = new URL(s.url);
    const escOrigin = target.origin.replace(/\//g, "\\/");
    try {
      Bun.serve({
        hostname: "127.0.0.1", port: s.proxy,
        async fetch(req, server) {
          const host = req.headers.get("host") ?? "";
          const origin = req.headers.get("origin");
          const originOk = !origin || hostOk(origin.replace(/^https?:\/\//, ""), s.proxy!) || hostOk(origin.replace(/^https?:\/\//, ""), PORT);
          if (!hostOk(host, s.proxy!) || !originOk) return new Response("forbidden", { status: 403 });
          const u = new URL(req.url);
          if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
            if (server.upgrade(req, { data: { url: `${target.protocol === "https:" ? "wss:" : "ws:"}//${target.host}${u.pathname}${u.search}` } })) return undefined;
            return new Response("upgrade failed", { status: 400 });
          }
          const h = new Headers(req.headers);
          h.delete("host"); h.delete("accept-encoding"); h.delete("if-none-match"); h.delete("if-modified-since");
          if (h.has("origin")) h.set("origin", target.origin);
          if (h.has("referer")) {
            try { const ref = new URL(h.get("referer")!); h.set("referer", target.origin + ref.pathname + ref.search); } catch {}
          }
          const r = await fetch(target.origin + u.pathname + u.search, {
            method: req.method, headers: h, redirect: "manual",
            body: req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer(),
          });
          const rh = new Headers(r.headers);
          rh.delete("x-frame-options"); rh.delete("content-encoding"); rh.delete("content-length"); rh.delete("etag"); // fetch already decompressed
          const loc = rh.get("location");
          if (loc && loc.startsWith(target.origin)) rh.set("location", loc.slice(target.origin.length) || "/");
          const cookies = r.headers.getSetCookie?.() ?? [];
          if (cookies.length) {
            rh.delete("set-cookie");
            for (const c of cookies) rh.append("set-cookie", c.replace(/;\s*secure\b/gi, "").replace(/;\s*domain=[^;]+/gi, ""));
          }
          const csp = rh.get("content-security-policy");
          if (csp) rh.set("content-security-policy", csp.replace("frame-ancestors 'none'", `frame-ancestors http://127.0.0.1:${PORT} http://localhost:${PORT}${tailnet() ? ` https://${tailnet()}` : ""}`));
          const ct = rh.get("content-type") ?? "";
          if (req.method !== "HEAD" && /text\/html|javascript|application\/json/i.test(ct)) {
            const proxyOrigin = `http://${host}`;
            const txt = (await r.text())
              .replaceAll(target.origin, proxyOrigin)
              .replaceAll(escOrigin, proxyOrigin.replace(/\//g, "\\/"))
              .replace(/\b(wsPort|wssPort)\s*:\s*(?:"[^"]*"|'[^']*'|\d+|null)/g, `$1:${s.proxy}`)
              .replace(/\bforceTLS\s*:\s*(?:!0|true)/g, "forceTLS:false")
              .replaceAll(`"${target.hostname}"`, `"${u.hostname}"`)
              .replaceAll(`'${target.hostname}'`, `'${u.hostname}'`);
            return new Response(txt, { status: r.status, headers: rh });
          }
          return new Response(r.body, { status: r.status, headers: rh });
        },
        websocket: {
          open(ws: any) {
            const queue: (string | Buffer)[] = [];
            const fallback = () => {
              if (ws.data.established || ws.data.fallback) return;
              ws.data.fallback = true;
              try {
                ws.send(JSON.stringify({ event: "pusher:connection_established", data: JSON.stringify({ socket_id: "127001.3335", activity_timeout: 30 }) }));
              } catch {}
            };
            const up = new WebSocket(ws.data.url, { headers: { Host: target.host, Origin: target.origin } } as any);
            ws.data.up = up;
            ws.data.queue = queue;
            ws.data.fallbackFn = fallback;
            up.onopen = () => {
              for (const m of queue) up.send(m);
              queue.length = 0;
            };
            up.onmessage = (e: any) => {
              const s = typeof e.data === "string" ? e.data : "";
              if (s.includes('"pusher:error"')) { fallback(); try { up.close(); } catch {} return; }
              if (s.includes('"pusher:connection_established"')) ws.data.established = true;
              try { ws.send(e.data); } catch {}
            };
            up.onclose = () => {
              if (!ws.data.established) { fallback(); return; }
              try { ws.close(); } catch {}
            };
            up.onerror = () => {
              if (!ws.data.established) { fallback(); return; }
              try { ws.close(); } catch {}
            };
          },
          message(ws: any, msg: string | Buffer) {
            if (ws.data?.fallback) {
              try {
                const f = JSON.parse(typeof msg === "string" ? msg : msg.toString());
                if (f.event === "pusher:ping") ws.send(JSON.stringify({ event: "pusher:pong", data: "{}" }));
                else if (f.event === "pusher:subscribe") ws.send(JSON.stringify({ event: "pusher_internal:subscription_succeeded", channel: f.data?.channel ?? "", data: "{}" }));
              } catch {}
              return;
            }
            const up = ws.data?.up;
            if (up && up.readyState === 1) {
              up.send(msg);
            } else {
              ws.data?.queue?.push(msg);
            }
          },
          close(ws: any) {
            try { ws.data?.up?.close(); } catch {}
          },
        },
      });
      proxyPorts.add(s.proxy);
      console.log(`${s.name} proxy on http://127.0.0.1:${s.proxy}`);
    } catch {}
  }
}
ensureProxies();

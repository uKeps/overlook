// Overlook. Hash routes, data from /api (vault) and /api/system (agents, services, tasks).
const $ = (s, el = document) => el.querySelector(s);
const main = $("#main");
// A phone (narrow and touch) gets its own layout (body.phone, app.css): a tab bar, the to-do first, no week strip, and
// on Agents a list of the PC's terminals instead of the canvas.
const phoneMq = matchMedia("(max-width: 700px) and (pointer: coarse)");
// Light or dark: "auto" follows the system. The page's first paint sets data-look (index.html); this keeps it in step.
const LIGHT_THEMES = new Set(["overlook", "aurora", "graphite", "sequoia", "sonoma"]);
const isLightTheme = () => document.documentElement.dataset.look === "light" && LIGHT_THEMES.has(document.documentElement.dataset.theme || "overlook");
const lookMq = matchMedia("(prefers-color-scheme: light)");
let lookMode = (() => { try { return localStorage.getItem("overlook.look") || "auto"; } catch { return "auto"; } })();
function syncSketchTheme() {
  const th = isLightTheme() ? "light" : "dark";
  if (typeof sketchApi !== "undefined" && sketchApi) sketchApi.updateScene({ appState: { theme: th }, captureUpdate: "NEVER" });
  if (typeof paintSketchSvg === "function" && $("#orch-sketch-svg")) paintSketchSvg();
}
const applyLook = () => {
  document.documentElement.dataset.look = lookMode === "auto" ? (lookMq.matches ? "light" : "dark") : lookMode;
  syncSketchTheme();
};
lookMq.addEventListener("change", applyLook);
document.body.classList.toggle("phone", phoneMq.matches);
phoneMq.addEventListener("change", () => { document.body.classList.toggle("phone", phoneMq.matches); topBar(); render(); });
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const LOCALE = "en-US";
const rel = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });
const hash = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
const addDays = (d, n) => new Date(new Date(d + "T12:00").getTime() + n * 864e5).toLocaleDateString("sv");

let D = null; // vault
let S = { agents: [], services: [], runners: [], tasks: [] }; // system

const I = {
  mask: '<path d="M2 11h20"/><path d="M5 11l2.5-6h9l2.5 6"/><circle cx="7" cy="16" r="3"/><circle cx="17" cy="16" r="3"/><path d="M10 16c1.3-1 2.7-1 4 0"/>',
  shield: '<path d="M12 3 5 6v5c0 4.6 3 8.3 7 10 4-1.7 7-5.4 7-10V6z"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  notes: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  review: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  graph: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="8" r="2.5"/><circle cx="10" cy="18" r="2.5"/><path d="M8.4 6.6l7.2 1M7 8.3l2.2 7.3M16.6 10.1l-5 6"/>',
  agents: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13v1.5M15 13v1.5"/>',
  services: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  spark: '<path d="M12 3l1.9 5.6 5.6 1.9-5.6 1.9L12 18l-1.9-5.6-5.6-1.9 5.6-1.9z"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>', phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  minus: '<path d="M5 12h14"/>',
  l: '<path d="m15 18-6-6 6-6"/>', r: '<path d="m9 18 6-6-6-6"/>', ext: '<path d="M7 17 17 7M9 7h8v8"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>',
  bolt: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5V21h16"/>',
  tv: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="m17 2-5 5-5-5"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4"/>',
  reload: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>', globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>', play: '<path d="m7 4 13 8-13 8z"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  gap: '<path d="M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 0 1 4 8M8 12h4"/><path d="m3 3 18 18"/>',
  pin: '<path d="M12 17v5M8 3h8l-1.5 7 3.5 3.5H6L9.5 10z"/>', fold: '<path d="m6 9 6 6 6-6"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10Z"/><path d="M2 21c0-3 1.9-5.4 5-6"/>',
  settings: '<path d="M4 6h3M11 6h9M4 12h9M17 12h3M4 18h3M11 18h9"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>',
  cols: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>',
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
  max: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  rect: '<rect x="4" y="5" width="16" height="14" rx="2"/>', restore: '<path d="M8 7V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-2"/><rect x="4" y="8" width="13" height="12" rx="1.5"/>', circle: '<circle cx="12" cy="12" r="8"/>',
  arrowR: '<path d="M5 19 19 5M10 5h9v9"/>', front: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V5a1 1 0 0 1 1-1h11"/>',
  back: '<rect x="4" y="4" width="12" height="12" rx="2"/><path d="M20 8v11a1 1 0 0 1-1 1H8"/>', eraser: '<path d="m7 21-4-4a2 2 0 0 1 0-3L14 3a2 2 0 0 1 3 0l4 4a2 2 0 0 1 0 3L11 21z"/><path d="M7 21h14M9 9l6 6"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  hand: '<path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v7M10 10.5V6a2 2 0 0 0-4 0v8a7 7 0 0 0 14 0v-4a2 2 0 0 0-4 0"/>',
  select: '<path d="M5 3a2 2 0 0 0-2 2M19 3a2 2 0 0 1 2 2M5 21a2 2 0 0 1-2-2M19 21a2 2 0 0 0 2-2M9 3h2M13 3h2M9 21h2M13 21h2M3 9v2M3 13v2M21 9v2M21 13v2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  terminal: '<polyline points="4 17 10 12 4 7"/><path d="M12 19h8"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>', check: '<path d="M20 6 9 17l-5-5"/>',
  bullets: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  numbers: '<path d="M10 6h10M10 12h10M10 18h10M4 4.5h1.5V9M4 9h3M4 14.5c.4-.6 1-1 1.7-1 .8 0 1.3.5 1.3 1.2 0 1.2-3 2-3 3.8h3"/>',
  checks: '<rect x="3" y="4" width="6" height="6" rx="1.5"/><path d="m3.8 16.5 1.7 1.7 3-3.2M13 7h8M13 17h8"/>',
  quote: '<path d="M4 6v12M9 8h11M9 12h11M9 16h7"/>', code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  paste: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>', type: '<path d="M4 7V4h16v3M9 20h6M12 4v16"/>',
  clear: '<path d="M4 6h16M7 12h10M10 18h4"/>', branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9c0 5-12 3-12 8"/>', map: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>',
  canvasBg: '<circle cx="6" cy="6" r="1.3"/><circle cx="12" cy="6" r="1.3"/><circle cx="18" cy="6" r="1.3"/><circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/><circle cx="6" cy="18" r="1.3"/><circle cx="12" cy="18" r="1.3"/><circle cx="18" cy="18" r="1.3"/>',
  palette: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none" opacity=".28"/><circle cx="8.5" cy="9.5" r="1.2"/><circle cx="8.5" cy="14.5" r="1.2"/>',
};
const icon = (n, s = 20) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n] || I.services}</svg>`;

async function api(p, body) {
  const r = await fetch(p, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}
function toast(msg) {
  const t = $("#toast");
  if (typeof msg === "string" && msg.includes("<")) t.innerHTML = msg;
  else t.textContent = msg;
  t.classList.add("on");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("on"), 3600);
}
// Opened over Tailscale (phone): embedded apps use the tailnet links, built from the current host (public URLs work directly).
const remote = location.hostname.endsWith(".ts.net");
const isLocalUrl = (u) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::|\/|$)/i.test(u || "");
const address = (s) => (remote ? (s.tailnet ? `https://${location.hostname}:${s.tailnet}` : isLocalUrl(s.url) ? "" : s.url) : s.proxy ? `http://127.0.0.1:${s.proxy}` : s.url);
// Card i gets image i: shifted by the date in random mode, the same every day when the user fixed their starred images.
// A Home card the user gave an image keeps it (keyed by what the card is about, so it follows the card around).
const cardKey = (s) => `${s.cat}|${s.title}`;
const pinFor = (s) => (typeof s === "number" && SG[s] && D?.pinCards?.[cardKey(SG[s])]) ||
  (D?.pins?.length ? D.pins[(typeof s === "number" ? (D.pinMode === "fixed" ? 0 : hash(D.today)) + s : hash(String(s))) % D.pins.length] : null);
const art = (s) => (pinFor(s) ? `/pin/${pinFor(s).id}` : "");
const obs = (p) => `obsidian://open?vault=${encodeURIComponent(D.vault)}&file=${encodeURIComponent(p.replace(/\.md$/, ""))}`;
const noteHref = (p) => `#/n/${encodeURIComponent(p)}`;
const unlink = (s) => s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a);
const emLinks = (s) => esc(s).replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => `<em>${b || a}</em>`);
const plain = (s) => unlink(s || "").replace(/[*`_]/g, "");
const nameOf = (p) => p.split("/").pop().replace(/\.md$/, "");
const resolveNote = (name) => D.notes.find((n) => nameOf(n.path) === name || n.title === name);
function ago(ms) {
  const s = (ms - Date.now()) / 1000;
  for (const [u, n] of [["day", 86400], ["hour", 3600], ["minute", 60]]) if (Math.abs(s) >= n) return rel.format(Math.round(s / n), u);
  return "now";
}
const duration = (s) => (s < 3600 ? `${Math.round(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.floor(s / 86400)} d`);
// Review cards (Review.md): due when they have no date yet or it has come. A card points at a note through the first
// [[link]] in its answer (or, for a note with the old review fields, its path) and shows that note's summary as it is now.
const due = () => (D.cards || []).filter((c) => !c.next || c.next <= D.today).sort((a, b) => (a.next || "").localeCompare(b.next || ""));
const cardNote = (c) => (c.path ? D.notes.find((n) => n.path === c.path) : resolveNote(c.a.match(/\[\[([^\]|#]+)/)?.[1]?.trim()));
let cyc = [{}]; // a key no D.cards equals, so the first call builds the set even when the server sends no cards
const inCycle = (n) => { if (cyc[0] !== D.cards) cyc = [D.cards, new Set((D.cards || []).map((c) => cardNote(c)?.path))]; return cyc[1].has(n.path); };
const inbox = () => D.notes.filter((n) => n.folder === D.inbox);
// Confidence (frontmatter confidence / confianca): how far to trust a note before deciding on it, and how old the check is.
const CONF = { medido: "ok", measured: "ok", confirmed: "ok", deducao: "warn", inferred: "warn", hypothesis: "warn" };
const confKind = (n) => CONF[fold(n.confidence || "")] ?? "";
function confChip(n) {
  if (!n.confidence) return "";
  const k = confKind(n), age = /^\d{4}-\d{2}-\d{2}$/.test(n.updated || "") ? daysBetween(n.updated, D.today) : null;
  const tip = k === "warn" ? "Not confirmed: check it before deciding on it" : k === "ok" ? "Checked against its source" : "General knowledge, not checked here";
  return `<span class="pill conf ${k}" title="${tip}${n.updated ? ` · updated ${esc(n.updated)}` : ""}">${esc(n.confidence)}${age === null ? "" : ` · ${age ? `${age} d` : "today"}`}</span>`;
}
const folderLabel = (f) => (f === "." ? "Root" : f.replace(/^\d+\s*-?\s*/, ""));
const dailyPath = () => `${D.daily}/${D.today}`;

// Ambient background: two layers crossfading with the art of what is in focus.
let ambCurrent = "", ambA = false;
function ambient(url) {
  if (!url || url === ambCurrent) return;
  ambCurrent = url; ambA = !ambA;
  const [on, off] = ambA ? [$("#amb1"), $("#amb2")] : [$("#amb2"), $("#amb1")];
  on.style.backgroundImage = `url(${url}?amb)`; on.classList.add("on"); off.classList.remove("on");
}

// ---------------------------------------------------------------- top bar, week, dock
function clock() {
  const d = new Date();
  $("#time").textContent = d.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
}
function needsYou() { return (D.focus?.length || 0) + due().length + inbox().length + (D.captured?.length || 0); }
function runningNow() { return (S.tasks || []).filter((t) => !t.end).length; }

function topBar() {
  if (!D) return;
  calRender();
  const run = runningNow();
  const { pg, arg } = route();
  // Floating dock: a pill with the current page and the sum of the badges; the dock rises over it on hover.
  const badges = due().length + run + S.services.filter((s) => !s.ok).length;
  const here = { "": ["home", "Home"], notes: ["notes", "Notes"], n: ["notes", "Notes"], w: ["notes", "Notes"], review: ["review", "Review"], graph: ["graph", "Graph"],
    agents: ["agents", "Agents"], a: ["agents", "Agents"], t: ["agents", "Agents"], services: ["services", "Services"], images: ["services", "Images"], s: ["services", "Service"], settings: ["settings", "Settings"] }[pg] || ["home", "Home"];
  // The phone: a tab bar of the few pages used there, labelled; the rest under More.
  if (phoneMq.matches) {
    const tab = (id, name, ic, on, badge = 0) => `<a href="#/${id}" class="${on ? "on" : ""}">${icon(ic, 22)}<span>${name}</span>${badge ? `<i class="badge">${badge}</i>` : ""}</a>`;
    $("#dockwrap").classList.remove("float"); document.body.classList.remove("dock-float");
    $("#dock").innerHTML = tab("", "Today", "home", !pg) + tab("agents", "Agents", "agents", ["agents", "a", "t"].includes(pg), S.panesWaiting?.length || 0)
      + tab("notes", "Notes", "notes", ["notes", "n", "w"].includes(pg)) + tab("review", "Review", "review", pg === "review", due().length)
      + `<button type="button" data-act="phone-more" class="${["services", "s", "images", "settings", "graph"].includes(pg) ? "on" : ""}">${icon("menu", 22)}<span>More</span></button>`;
    return;
  }
  $("#dockwrap").classList.toggle("float", dockMode === "float");
  document.body.classList.toggle("dock-float", dockMode === "float");
  const ub = $("#ui-btn");
  if (ub) ub.innerHTML = `${uiMode === "minimal" ? "Classic" : "Minimal"} <kbd>V</kbd>`;
  $("#dock-pill").innerHTML = `${icon(here[0], 16)}<span>${here[1]}</span>${badges ? `<span class="badge">${badges}</span>` : ""}`;
  const item = (id, name, ic, badge = 0) => `<a href="#/${id}" class="${pg === id || (id === "" && !pg) || (pg === "s" && id === `s/${arg}`) || (pg === "images" && id === "services") ? "on" : ""}" data-tip="${name}" aria-label="${name}">${icon(ic, 22)}${badge ? `<span class="badge">${badge}</span>` : ""}</a>`;
  $("#dock").innerHTML = item("", "Home", "home") + '<span class="sep"></span>' +
    item("notes", "Notes", "notes") + item("review", "Review", "review", due().length) + item("graph", "Graph", "graph") +
    item("agents", "Agents", "agents", run) + (S.services.length ? item("services", "Services", "services", S.services.filter((s) => !s.ok).length) : "") + item("settings", "Settings", "settings") +
    (S.services.some((s) => s.dock) ? '<span class="sep app"></span>' + S.services.filter((s) => s.dock).map((s) => item(`s/${s.id}`, s.name, s.icon || "services").replace("<a ", '<a data-app ')).join("") : "") +
    `<span class="sep"></span><button class="spark" data-act="capture" data-tip="Capture (C)" aria-label="Capture">${icon("spark", 22)}</button>` +
    `<button class="dock-fold" data-act="dock-mode" data-tip="${dockMode === "float" ? "Keep the dock open" : "Fold the dock away"}" aria-label="${dockMode === "float" ? "Keep the dock open" : "Fold the dock away"}">${icon(dockMode === "float" ? "pin" : "fold", 18)}</button>`;
  const onDock = $("#dock a.on");
  const dock = $("#dock");
  if (dock && onDock) {
    try {
      const targetLeft = onDock.offsetLeft - (dock.clientWidth - onDock.clientWidth) / 2;
      dock.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
    } catch {}
  }
  scheduleCanvasBottom();
}
// ←/→: the previous or next page in the dock's order (its apps included), wrapping; a note, task or agent page counts as its section.
function dockStep(d) {
  const links = [...document.querySelectorAll("#dock a[href]")], { pg } = route();
  if (!links.length) return;
  const section = { n: "notes", w: "notes", a: "agents", t: "agents", s: "services", images: "services" }[pg];
  let i = links.findIndex((a) => a.classList.contains("on"));
  if (i < 0) i = Math.max(0, links.findIndex((a) => a.getAttribute("href") === `#/${section}`));
  location.hash = links[(i + d + links.length) % links.length].getAttribute("href");
}

// ---------------------------------------------------------------- Calendar: the week strip at the top, or a floating pill
// Items come from Calendar.md (D.calendar) and schedule.json (S.schedule); reviews and daily notes add their own dots.
// Pinned sits under the top bar; floating shrinks to a pill that opens on hover. The choice is per browser.
const CAL_KEY = "overlook.calendar", DOCK_KEY = "overlook.dock", UI_KEY = "overlook.ui";
let uiMode = (() => { try { return localStorage.getItem(UI_KEY) === "classic" ? "classic" : "minimal"; } catch { return "minimal"; } })();
function setUi(v) {
  uiMode = v === "minimal" ? "minimal" : "classic";
  document.documentElement.dataset.ui = uiMode;
  try { localStorage.setItem(UI_KEY, uiMode); } catch {}
  render();
}
let dockMode = (() => { try { return localStorage.getItem(DOCK_KEY) === "float" ? "float" : "pinned"; } catch { return "pinned"; } })();
let calMode = (() => { try { return localStorage.getItem(CAL_KEY) === "float" ? "float" : "pinned"; } catch { return "pinned"; } })();
let calStart = "", calMonth = false, calDay = "", calFormDay = "", calKind = "event";
const REPEAT = { once: "once", daily: "every day", weekdays: "weekdays", weekly: "every week" };
const dayName = (d, o) => new Date(d + "T12:00").toLocaleDateString(LOCALE, o);
// Where a scheduled task lands: its next run, then every day / weekday / week after it.
function occursOn(e, d) {
  const first = e.at.slice(0, 10);
  if (!e.at || d < first) return false;
  if (e.repeat === "once") return d === first;
  const wd = new Date(d + "T12:00").getDay();
  return e.repeat === "daily" || (e.repeat === "weekdays" ? wd > 0 && wd < 6 : wd === new Date(first + "T12:00").getDay());
}
function dayItems(d) {
  return {
    events: (D.calendar || []).filter((e) => e.date === d),
    scheduled: (S.schedule || []).filter((e) => occursOn(e, d)).map((e) => ({ ...e, time: e.at.slice(11) })),
    reviews: (D.cards || []).filter((c) => c.next === d || (d === D.today && (!c.next || c.next < d))),
  };
}
function calDays() {
  const start = calStart || D.today;
  if (!calMonth) return [...Array(7)].map((_, i) => addDays(start, i));
  const first = start.slice(0, 8) + "01", lead = new Date(first + "T12:00").getDay(); // the grid starts on the Sunday before the 1st
  return [...Array(42)].map((_, i) => addDays(first, i - lead));
}
function calCell(d) {
  const it = dayItems(d), month = (calStart || D.today).slice(0, 7);
  const dots = [...it.events.map(() => "e"), ...it.scheduled.map(() => "s"), ...it.reviews.map(() => "r")].slice(0, 4)
    .map((c) => `<i class="${c}"></i>`).join("") + (D.dailies.includes(d) ? '<i class="d"></i>' : "");
  const title = [it.events.length && `${it.events.length} event(s)`, it.scheduled.length && `${it.scheduled.length} agent task(s)`, it.reviews.length && `${it.reviews.length} review(s)`].filter(Boolean).join(" · ");
  return `<button type="button" class="day ${d === D.today ? "today" : ""} ${d === calDay ? "sel" : ""} ${calMonth && d.slice(0, 7) !== month ? "out" : ""}" data-act="cal-day" data-d="${d}" title="${title || "Nothing yet"}">
    ${calMonth ? "" : `<span>${dayName(d, { weekday: "short" })}</span>`}<b>${Number(d.slice(8))}</b><span class="m">${dots}</span></button>`;
}
function calRender() {
  const el = $("#cal");
  if (!el || !D) return;
  if (!el.dataset.ready) {
    el.innerHTML = `<button type="button" class="cal-pill" data-act="cal-open" aria-label="Open the calendar"></button>
      <div class="cal-body">
        <div class="cal-strip">
          <button type="button" class="cal-nav" data-act="cal-prev" aria-label="Previous">${icon("l", 16)}</button>
          <div class="cal-grid" id="cal-grid"></div>
          <button type="button" class="cal-nav" data-act="cal-next" aria-label="Next">${icon("r", 16)}</button>
          <span class="wk-sep"></span><div class="cal-side" id="cal-side"></div>
        </div>
        <div class="cal-dayview" id="cal-dayview" hidden><div class="cd-head" id="cd-head"></div><div class="cd-cols"><div class="cd-list" id="cd-list"></div><form class="cd-add" id="cd-add"></form></div></div>
      </div>`;
    el.dataset.ready = "1";
  }
  el.classList.toggle("float", calMode === "float");
  el.classList.toggle("month", calMonth);
  el.classList.toggle("open", !!calDay);
  document.body.classList.toggle("cal-float", calMode === "float");
  const n = needsYou(), run = runningNow(), live = S.agents.length, todayCount = Object.values(dayItems(D.today)).flat().length;
  el.querySelector(".cal-pill").innerHTML = `${icon("target", 16)}<b>${dayName(D.today, { weekday: "short" })} ${Number(D.today.slice(8))}</b><span>${todayCount ? `${todayCount} today` : "calendar"}</span>`;
  $("#cal-grid").innerHTML = (calMonth ? ["S", "M", "T", "W", "T", "F", "S"].map((w) => `<span class="wd">${w}</span>`).join("") : "") + calDays().map(calCell).join("");
  $("#cal-side").innerHTML = `<button type="button" class="cal-title" data-act="cal-month" title="${calMonth ? "Week view" : "Month view"}">${dayName(calStart || D.today, { month: "long", year: "numeric" })}</button>
    <span class="cal-tools"><button type="button" data-act="cal-today" title="Back to today">Today</button>
      <button type="button" data-act="cal-pin" title="${calMode === "float" ? "Pin it under the top bar" : "Float it in a corner"}">${calMode === "float" ? "Pin" : "Float"}</button></span>
    <a class="chipbox" href="#/review">${icon("target", 18)}<span><b>Needs you</b>${n} ${n === 1 ? "item" : "items"}</span></a>
    <a class="chipbox" href="#/agents">${icon("bolt", 18)}<span><b>Agents</b>${live} active${run ? ` · ${run} ${run === 1 ? "task" : "tasks"}` : ""}</span></a>`;
  calDayRender();
}
function calDayRender() {
  const view = $("#cal-dayview");
  view.hidden = !calDay;
  if (!calDay) return;
  const d = calDay, it = dayItems(d), daily = `${D.daily}/${d}.md`;
  $("#cd-head").innerHTML = `<h3>${dayName(d, { weekday: "long", month: "long", day: "numeric" })}</h3>
    ${D.dailies.includes(d) ? `<a class="btn glass" href="${noteHref(daily)}">Daily note</a>` : ""}
    <button type="button" class="btn glass" data-act="cal-close" aria-label="Close">Close <kbd>Esc</kbd></button>`;
  const row = (ic, time, text, extra = "", del = "") => `<div class="row"><span class="ic">${icon(ic, 15)}</span><span class="x">${time || "all day"}</span><span class="txt">${text}</span>${extra}${del}</div>`;
  const x = (attrs) => `<button type="button" class="del" ${attrs} aria-label="Delete">×</button>`;
  $("#cd-list").innerHTML = [
    ...it.events.map((e) => row("target", e.time, esc(e.title), "", x(`data-act="cal-del" data-date="${e.date}" data-time="${e.time}" data-title="${esc(e.title)}"`))),
    ...it.scheduled.map((e) => row("bolt", e.time, `${esc(e.prompt)}<small>${esc([runnerName(e.agent), e.model, e.effort, REPEAT[e.repeat]].filter(Boolean).join(" · "))}${e.error ? ` · <em>${esc(e.error)}</em>` : ""}</small>`, "", x(`data-act="sched-del" data-id="${esc(e.id)}"`))),
    ...it.reviews.map((c) => row("review", "", `<a href="#/review">Review: ${esc(c.q)}</a>`)),
  ].join("") || `<p class="empty">Nothing on this day yet.</p>`;
  if (calFormDay !== d) { calFormDay = d; calFormRender(); }
}
// The add form is drawn when the day changes, never by the refresh, so what you type survives.
function calFormRender() {
  const f = $("#cd-add");
  f.innerHTML = `<div class="seg" role="radiogroup" aria-label="What to add">${[["event", "Event"], ["task", "Agent task"]].map(([k, l]) =>
      `<button type="button" role="radio" aria-checked="${calKind === k}" class="${calKind === k ? "on" : ""}" data-act="cal-kind" data-k="${k}">${l}</button>`).join("")}</div>
    ${calKind === "event"
      ? `<div class="cd-line"><input type="time" id="cd-time" aria-label="Time (optional)"><input id="cd-title" placeholder="What's happening?" aria-label="Event" maxlength="200" autocomplete="off"></div>`
      : `<div class="cd-line"><input type="time" id="cd-time" required aria-label="Time"><select class="pick" id="cd-repeat" aria-label="Repeat">${Object.entries(REPEAT).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></div>
        <div class="cd-line">${agentPicker("sch")}</div>
        <textarea id="cd-prompt" rows="2" placeholder="What should the agent do?" aria-label="Task for the agent"></textarea>`}
    <div class="cd-line"><small>${calKind === "event" ? "Saved to Calendar.md in your vault." : "Runs at that time while Overlook is on; a missed run happens when it starts."}</small>
      <button class="btn peach" type="submit">${calKind === "event" ? "Add" : "Schedule"}</button></div>`;
  if (calKind === "task") { $("#sch-agent").onchange = () => runOptions(false, "sch"); $("#sch-model").onchange = () => runOptions(true, "sch"); runOptions(false, "sch"); }
  f.onsubmit = async (e) => {
    e.preventDefault();
    const time = $("#cd-time").value;
    try {
      if (calKind === "event") {
        const title = $("#cd-title").value.trim();
        if (!title) return $("#cd-title").focus();
        await api("/api/calendar", { date: calDay, time, title });
        $("#cd-title").value = ""; $("#cd-time").value = ""; toast("Added to the calendar");
      } else {
        const prompt = $("#cd-prompt").value.trim();
        if (!time || !prompt) return (time ? $("#cd-prompt") : $("#cd-time")).focus();
        await api("/api/schedule", { at: `${calDay}T${time}`, repeat: $("#cd-repeat").value, prompt, ...runChoice("sch") });
        $("#cd-prompt").value = ""; toast("Scheduled");
      }
      [D, S] = await Promise.all([api("/api"), api("/api/system")]); calRender();
    } catch (err) { toast(err.message); }
  };
}
const calShift = (dir) => {
  const start = calStart || D.today;
  if (!calMonth) calStart = addDays(start, dir * 7);
  else { const d = new Date(start.slice(0, 8) + "01T12:00"); d.setMonth(d.getMonth() + dir); calStart = d.toLocaleDateString("sv"); }
  calRender();
};
const CAL_ACTIONS = {
  "cal-day": (el) => { calDay = calDay === el.dataset.d ? "" : el.dataset.d; calRender(); },
  "cal-close": () => { calDay = ""; calRender(); },
  "cal-prev": () => calShift(-1), "cal-next": () => calShift(1),
  "cal-today": () => { calStart = ""; calDay = D.today; calRender(); },
  "cal-month": () => { calMonth = !calMonth; calStart = calMonth ? (calStart || D.today).slice(0, 8) + "01" : ""; calRender(); },
  "dock-mode": () => { dockMode = dockMode === "float" ? "pinned" : "float"; try { localStorage.setItem(DOCK_KEY, dockMode); } catch {} document.activeElement?.blur(); topBar(); },
  "cal-pin": () => { calMode = calMode === "float" ? "pinned" : "float"; try { localStorage.setItem(CAL_KEY, calMode); } catch {} calRender(); },
  "cal-open": () => { calDay = calDay || D.today; calRender(); },
  "cal-kind": (el) => { calKind = el.dataset.k; calFormRender(); },
  "cal-del": async (el) => { await api("/api/calendar/delete", { date: el.dataset.date, time: el.dataset.time, title: el.dataset.title }).catch((e) => toast(e.message)); D = await api("/api"); calRender(); },
  "sched-del": async (el) => { await api("/api/schedule/delete", { id: el.dataset.id }).catch((e) => toast(e.message)); S = await api("/api/system"); calRender(); },
  "set-cal": (el) => { calMode = el.dataset.v; try { localStorage.setItem(CAL_KEY, calMode); } catch {} calRender(); el.parentElement.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b === el); b.setAttribute("aria-checked", b === el); }); },
  "set-look": (el) => { setLook(el.dataset.v); if (route().pg === "settings") settingsPage(); },
  "set-dock": (el) => { dockMode = el.dataset.v; try { localStorage.setItem(DOCK_KEY, dockMode); } catch {} topBar(); el.parentElement.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b === el); b.setAttribute("aria-checked", b === el); }); },
};

// ---------------------------------------------------------------- Home: suggestion carousel
function suggestions() {
  const s = [];
  const ln = (txt) => txt.match(/\[\[([^\]|]+)/)?.[1];
  // No focus picked for today: the first card runs the morning routine, the agent that picks it.
  if (!D.focus?.length && D.routines) {
    const run = (S?.tasks || []).find((t) => t.routine === "morning" && !t.end);
    s.push(run ? { cat: "Today", ic: "target", title: "The morning routine is picking today's focus", sub: "An agent is reading the vault and writing up to 3 things for today in the daily note.", meta: [["Started", ago(Date.parse(run.start))]], href: `#/t/${run.id}`, action: "See progress" }
      : { cat: "Today", ic: "target", title: "Pick today's focus", sub: "Runs the morning routine: an agent reads the vault and writes up to 3 things for today in the daily note.", meta: [["Takes", "about a minute"]], href: "#/", act: "start-day", action: "Start the day" });
  }
  for (const f of D.focus || []) { const a = ln(f); s.push({ cat: "Today's focus", ic: "target", title: unlink(f), raw: f, sub: "Picked for today in the daily note.", meta: [["Source", "Daily note"]], href: a ? `#/w/${encodeURIComponent(a)}` : obs(dailyPath()), action: "Open" }); }
  for (const c of due()) s.push({ cat: "Review", ic: "review", title: c.q, sub: "Do you remember the answer? Try before opening it.", meta: [["Due", !c.next || c.next === D.today ? "today" : `${daysBetween(c.next, D.today)} d ago`], ["Interval", `${c.interval || 1} d`]], href: "#/review", action: "Review" });
  for (const c of D.captured || []) s.push({ cat: "Captured today", ic: "spark", title: unlink(c), raw: c, sub: "Raw capture. It becomes a note once it fits in one sentence, or it dies.", meta: [["Status", "In the daily note"]], href: obs(dailyPath()), action: "Open in Obsidian" });
  for (const n of inbox()) s.push({ cat: "Inbox", ic: "inbox", title: n.title, sub: "Process: becomes a permanent note or leaves the vault.", meta: [["Arrived", ago(n.mtime)]], href: noteHref(n.path), action: "Open" });
  for (const v of D.missing.slice(0, 3)) s.push({ cat: "Gap", ic: "gap", title: v.target, sub: `Linked ${v.n}× and doesn't exist yet. Write it when you need it, not out of duty.`, meta: [["Linked", `${v.n}×`]], href: `#/w/${encodeURIComponent(v.target)}`, action: "See who links it" });
  for (const n of D.notes.filter((n) => n.type === "project").sort((a, b) => b.mtime - a.mtime).slice(0, 5)) s.push({ cat: "Project", ic: "bolt", title: n.title, sub: plain(n.summary), meta: [["Area", n.area || "-"], ["Touched", ago(n.mtime)]], href: noteHref(n.path), action: "Open" });
  const outside = D.notes.filter((n) => n.type === "concept" && !inCycle(n)).sort((a, b) => a.mtime - b.mtime).slice(0, 2);
  for (const n of outside) s.push({ cat: "Rediscover", ic: "leaf", title: n.title, sub: plain(n.summary), meta: [["Out of the cycle", "never reviewed"], ["Area", n.area || "-"]], href: noteHref(n.path), action: "Reread" });
  return s.length ? s : [CAUGHT_UP];
}
const CAUGHT_UP = { cat: "All caught up", ic: "leaf", piece: "bonsai", title: "Nothing needs attention right now", sub: "Capture an idea or open an old note.", meta: [], href: "#/notes", action: "See notes" };
// One colour per vault folder (the graph's area palette), so a note's home reads at a glance on every page.
const folderColor = (f) => `var(--p${(hash(f || ".") % 6) + 1})`;
// A note as a card: its folder, title, summary and age; on hover, hand it to an agent or put it on the canvas.
const noteCard = (n, i = 0) => `<div class="nc-wrap" style="--c: ${folderColor(n.folder)}">
    <a class="nc glass" href="${noteHref(n.path)}" style="animation-delay:${Math.min(i, 12) * 25}ms">
      <span class="nc-folder">${esc(folderLabel(n.folder))}</span>
      <h4>${esc(n.title)}</h4>
      <p>${esc(n.type === "daily" ? "Daily note" : plain(n.summary) || "No one-line summary.")}</p>
      <span class="f">${n.type ? `<span class="pill">${esc(n.type)}</span>` : ""}${confKind(n) === "warn" ? `<span class="pill conf warn">${esc(n.confidence)}</span>` : ""}${inCycle(n) ? '<span class="pill peach">in review</span>' : ""}<span>${esc(n.area)}</span><span style="margin-left:auto">${ago(n.mtime)}</span></span>
    </a>
    <div class="nc-acts">
      <button type="button" data-act="note-ask" data-p="${esc(n.path)}" title="Open an agent on the canvas that has read this note">${icon("spark", 13)} Ask an agent</button>
      <button type="button" data-act="note-canvas" data-p="${esc(n.path)}" title="Put this note on the canvas">${icon("grid", 13)} On canvas</button>
    </div>
  </div>`;
// From any page: go to the canvas and run `make` there once it's built (agents() calls it), so the card it adds lands
// in view on the real canvas.
let afterCanvas = null;
function toCanvas(make) {
  if (route().pg === "agents") return make();
  afterCanvas = make;
  location.hash = "#/agents";
}
// A new agent on the canvas, in the vault, that starts on `prompt` (a note to read, a task to do).
function agentOnCanvas(prompt) {
  const agent = defaultAgent();
  if (!agent) return toast("No agent with a terminal is set up yet: see Settings › Agents");
  toCanvas(() => {
    const p = { kind: "terminal", id: `term_${Date.now()}`, cwd: "", run: newTuiRun(agent, prompt) };
    if (addPane(p)) { saveCanvas(); focusPane(paneKey(p)); }
  });
}
// "Ask an agent": it starts by reading the note and waits for questions.
function askAgent(path) {
  const n = D.notes.find((x) => x.path === path);
  agentOnCanvas(`Read the note "${path}" in this vault${n ? ` ("${n.title}")` : ""}. In three short lines, tell me what it is about and what is still open in it, in the language the note is written in. Then wait for my questions.`);
}
const noteToCanvas = (path) => toCanvas(() => { if (addPane({ kind: "note", id: path })) { saveCanvas(); focusPane(`note:${path}`); } });

let idx = 0, SG = [];
// Themes (the colours live in app.css); the choice is per browser and applied before the first paint (index.html).
const THEMES = [
  ["overlook", "Overlook"], ["aurora", "Aurora"], ["graphite", "Graphite"], ["sequoia", "Sequoia"], ["sonoma", "Sonoma"],
  ["tokyo-night", "Tokyo Night"], ["dracula", "Dracula"], ["catppuccin-mocha", "Catppuccin Mocha"],
  ["rose-pine", "Rosé Pine"], ["gruvbox", "Gruvbox"], ["nord", "Nord"],
];
const LOOKS = [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]];
const curTheme = () => document.documentElement.dataset.theme || "overlook";
const themeLabel = (k = curTheme()) => (THEMES.find(([id]) => id === k) || THEMES[0])[1];
function setTheme(v, silent = false) {
  const id = THEMES.some(([k]) => k === v) ? v : "overlook";
  document.documentElement.dataset.theme = id;
  try { localStorage.setItem("overlook.theme", id); } catch {}
  syncSketchTheme();
  if (route().pg === "agents") paintHud($("#orch-hud"), orchMode === "free" && !orchMax);
  if (!silent) toast(`Theme: ${themeLabel(id)}`);
}
function setLook(v, silent = false) {
  lookMode = LOOKS.some(([k]) => k === v) ? v : "auto";
  try { localStorage.setItem("overlook.look", lookMode); } catch {}
  applyLook();
  if (route().pg === "agents") paintHud($("#orch-hud"), orchMode === "free" && !orchMax);
  if (!silent) toast(`Appearance: ${(LOOKS.find(([k]) => k === lookMode) || LOOKS[0])[1]}`);
}
// Card art: the user's images, or animated ascii scenes (ascii.rest) — "auto" uses images when there are any.
const ART_KEY = "overlook.cardArt";
let cardArt = (() => { try { return localStorage.getItem(ART_KEY) || "auto"; } catch { return "auto"; } })();
const SCENES = ["night-coast", "kyoto-dusk", "aurora-fjord", "lantern-lake", "misty-forest", "ocean-sunset", "desert-night", "tokyo-rain",
  "alpine-dawn", "deep-reef", "earthrise", "storm-plains", "marine-drive", "taj-dawn", "varanasi-ghats"];
const asciiCards = () => cardArt === "ascii" || (cardArt === "auto" && !D.pins?.length);
const scene = (s, i) => s.piece || SCENES[(hash(D.today) + i) % SCENES.length];
// A card's call to action: a link, or a button when the card runs something (data-act).
const cta = (s, cls, ic) => s.act ? `<button type="button" class="${cls}" data-act="${esc(s.act)}">${esc(s.action)} ${icon("r", ic)}</button>`
  : `<a class="${cls}" href="${esc(s.href)}">${esc(s.action)} ${icon("r", ic)}</a>`;

function home() {
  SG = suggestions();
  idx = Math.min(idx, SG.length - 1);
  if (uiMode === "minimal") return todoHome();
  const card = (s, i) => {
    const p = pinFor(i), ascii = asciiCards();
    return `<article class="card ${ascii ? "ascii" : ""}" data-i="${i}" ${ascii ? "" : `style="background-image:url('${art(i)}?amb')"`}>
      <div class="card-main">
        <div class="card-top"><span class="tag glass">${icon(s.ic, 16)} ${esc(s.cat)}</span><span class="card-idx">${i + 1} / ${SG.length}</span></div>
        <div class="body">
          <p class="sub">${esc(s.sub)}</p>
          ${s.meta.length ? `<div class="meta">${s.meta.map(([k, v]) => `<span>${esc(k)}<b>${esc(v)}</b></span>`).join("")}</div>` : ""}
          <h2 class="${s.title.length > 44 ? "long" : ""}">${emLinks(s.raw || s.title)}</h2>
        </div>
        <div class="card-foot">${cta(s, "btn peach go", 16)}</div>
      </div>
      ${ascii ? `<div class="card-pin card-ascii"><ascii-art piece="${scene(s, i)}"></ascii-art></div>` : `<div class="card-pin"><img src="${art(i)}" alt="">${p?.link ? `<a class="pin-link" href="${esc(p.link)}" target="_blank">pinterest ↗</a>` : ""}
        ${D.pins?.length ? `<button type="button" class="pin-pick" data-act="pick-open" data-i="${i}" aria-label="Choose this card's image">${icon("image", 15)} ${D.pinCards?.[cardKey(s)] ? "Chosen" : "Choose image"}</button>` : ""}</div>`}
    </article>`;
  };
  main.innerHTML = `<section class="car" id="car">${SG.map(card).join("")}
      <button class="navb glass l" data-act="prev" aria-label="Previous">${icon("l")}</button>
      <button class="navb glass r" data-act="next" aria-label="Next">${icon("r")}</button>
      <div class="dots">${SG.map((_, i) => `<i data-act="go" data-i="${i}"></i>`).join("")}</div>
    </section><section class="tiles" id="tiles"></section>`;
  place(); tiles();
}
function place() {
  if (uiMode === "minimal") {
    document.querySelectorAll(".min-row").forEach((r, i) => r.classList.toggle("on", i === idx));
    const st = $("#min-stage");
    if (st && SG[idx]) {
      const i = idx, s = SG[i], p = pinFor(i), ascii = cardArt === "ascii" || !D.pins?.length, showArt = cardArt === "ascii" || !!D.pins?.length;
      st.innerHTML = `${showArt ? `<div class="min-art ${ascii ? "card-ascii" : ""}">
          ${ascii ? `<ascii-art piece="${scene(s, i)}"></ascii-art>` : `<img src="${art(i)}" alt="">`}
          <div class="min-art-bar">
            ${!ascii && D.pins?.length ? `<button type="button" class="min-pick" data-act="pick-open" data-i="${i}">${icon("image", 13)} ${D.pinCards?.[cardKey(s)] ? "Chosen" : "Choose image"}</button>` : ""}
            <button type="button" class="min-pick" data-act="cycle-art" title="Switch card art (${cardArt})">${ascii ? "Use photo" : "Use ASCII"}</button>
            ${!ascii && p?.link ? `<a class="min-pinlink" href="${esc(p.link)}" target="_blank">pinterest ↗</a>` : ""}
          </div>
        </div>` : ""}
        <div class="min-focus">
          <div class="min-focus-top"><span class="tag">${icon(s.ic, 13)} ${esc(s.cat)}</span>
            <span class="min-pos">${i + 1} of ${SG.length}</span></div>
          <h2>${emLinks(s.raw || s.title)}</h2>
          <p>${esc(s.sub)}</p>
          ${s.meta.length ? `<dl class="min-meta-list">${s.meta.map(([k, v]) => `<div class="min-meta"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : ""}
          <div class="min-focus-foot">
            ${cta(s, "btn peach", 14)}
            <span class="min-nav"><button type="button" data-act="prev" aria-label="Previous">${icon("l", 14)}</button><button type="button" data-act="next" aria-label="Next">${icon("r", 14)}</button></span>
          </div>
        </div>`;
    }
    return;
  }
  document.querySelectorAll(".card").forEach((c) => {
    const n = SG.length, d = (Number(c.dataset.i) - idx + n) % n;
    const o = n > 2 && d > n / 2 ? d - n : d, a = Math.abs(o); // circular: neighbor on both sides
    c.style.transform = `translateX(${Math.sign(o) * Math.min(a, 1) * 92}%) scale(${o ? 0.84 : 1})`;
    c.style.opacity = a > 1 ? 0 : a ? 0.6 : 1;
    c.style.zIndex = 5 - a;
    c.classList.toggle("side", !!o);
    c.style.pointerEvents = a > 1 ? "none" : "";
  });
  document.querySelectorAll(".dots i").forEach((d, i) => d.classList.toggle("on", i === idx));
  if (SG[idx] && !asciiCards()) ambient(art(idx));
}
const move = (d) => { idx = (idx + d + SG.length) % SG.length; place(); };

// ---------------------------------------------------------------- Home (Minimal): the to-do list
// Tasks live in Tasks.md in the vault (todos.ts). The page shows today's focus (from the daily note) and today's tasks
// (late ones roll in), adds a task from one typed line ("pagar o servidor dia 15 todo mês"), and edits one in place when
// clicked. Upcoming, someday and done fold into one line. Beside it, "Today": the calendar, the agents, the vault.
let tdOpen = "", tdMore = phoneMq.matches, tdTimer = 0, tdGone = null;
const tdAll = () => D.todos || [];
const tdDay = (d) => {
  const n = daysBetween(D.today, d);
  return n === 0 ? "Today" : n === 1 ? "Tomorrow" : n === -1 ? "Yesterday" : n > 1 && n < 7 ? dayName(d, { weekday: "long" }) : dayName(d, { month: "short", day: "numeric" });
};
const tdSort = (a, b) => b.prio - a.prio || (a.due || "9").localeCompare(b.due || "9") || (a.time || "99").localeCompare(b.time || "99");
const REPEATS = [["", "Never"], ["every day", "Every day"], ["every weekday", "Weekdays"], ["every week", "Every week"], ["every month", "Every month"], ["every year", "Every year"]];
const tdRow = (t, upcoming = false) => {
  if (tdOpen === t.id) return tdEditor(t);
  const late = !t.done && t.due && t.due < D.today;
  return `<div class="td-task ${t.done ? "done" : ""} ${t.prio ? "prio" : ""}">
    <button type="button" class="td-check" data-act="td-done" data-id="${esc(t.id)}" aria-label="${t.done ? "Mark as not done" : "Done"}"></button>
    <button type="button" class="td-text" data-act="td-edit" data-id="${esc(t.id)}" title="Edit">${esc(t.text)}</button>
    <span class="td-meta">${late ? `<span class="late">since ${esc(tdDay(t.due).toLowerCase())}</span>` : ""}${t.time ? `<span>${esc(t.time)}</span>` : ""}${t.repeat ? `<span class="rep" title="${esc(t.repeat)}">↻</span>` : ""}${t.note ? `<span title="Has a note">${icon("notes", 12)}</span>` : ""}</span>
    ${t.done ? "" : `<span class="td-acts">
      ${upcoming ? `<button type="button" data-act="td-move" data-id="${esc(t.id)}" data-d="0" title="Do it today">Today</button>` : `<button type="button" data-act="td-move" data-id="${esc(t.id)}" data-d="1" title="Move it to tomorrow">Tomorrow</button>`}
      <button type="button" data-act="td-agent" data-id="${esc(t.id)}" title="Hand it to an agent on the canvas" aria-label="Hand it to an agent">${icon("spark", 13)}</button>
      <button type="button" data-act="td-del" data-id="${esc(t.id)}" title="Delete" aria-label="Delete">${icon("trash", 13)}</button></span>`}
  </div>`;
};
// A clicked task opens in place: its title, then date, repeat, time and importance as chips, a note, and the hand-offs.
const tdEditor = (t) => `<div class="td-edit" data-id="${esc(t.id)}">
    <div class="td-edit-top"><button type="button" class="td-check" data-act="td-done" data-id="${esc(t.id)}" aria-label="Done"></button>
      <input class="td-title" value="${esc(t.text)}" aria-label="Task" maxlength="300"></div>
    <div class="td-ctl">
      <span class="td-chip ${t.due ? "on" : ""}"><button type="button" data-act="td-pick">${icon("target", 13)} ${t.due ? esc(tdDay(t.due)) : "No date"}</button><input type="date" data-f="due" value="${esc(t.due)}" tabindex="-1" aria-label="Date">${t.due ? `<button type="button" class="td-x" data-act="td-set" data-f="due" data-v="" aria-label="No date">×</button>` : ""}</span>
      <label class="td-chip ${t.repeat ? "on" : ""}">↻ <select data-f="repeat" aria-label="Repeat">${[...REPEATS, ...(t.repeat && !REPEATS.some(([k]) => k === t.repeat) ? [[t.repeat, t.repeat]] : [])].map(([k, l]) => `<option value="${esc(k)}" ${k === t.repeat ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
      <span class="td-chip ${t.time ? "on" : ""}"><button type="button" data-act="td-pick">${icon("clock", 13)} ${t.time ? esc(t.time) : "No time"}</button><input type="time" data-f="time" value="${esc(t.time)}" tabindex="-1" aria-label="Time">${t.time ? `<button type="button" class="td-x" data-act="td-set" data-f="time" data-v="" aria-label="No time">×</button>` : ""}</span>
      <button type="button" class="td-chip ${t.prio ? "on" : ""}" data-act="td-set" data-f="prio" data-v="${t.prio ? "" : "1"}">! Important</button>
    </div>
    <textarea class="td-note" rows="1" placeholder="Add a note…" aria-label="Note">${esc(t.note)}</textarea>
    <div class="td-foot"><button type="button" data-act="td-agent" data-id="${esc(t.id)}">${icon("spark", 13)} Send to an agent</button><button type="button" class="del" data-act="td-del" data-id="${esc(t.id)}">Delete</button></div>
  </div>`;
function todoHome() {
  main.innerHTML = `<section class="td-home">
      <div class="td-main">
        <header class="td-hello"><h1>${esc(dayName(D.today, { weekday: "long", day: "numeric", month: "long" }))}</h1><p id="td-count"></p></header>
        <form class="td-add" id="td-add"><span class="td-plus">${icon("plus", 17)}</span>
          <input id="td-in" placeholder="Add a task… try &quot;amanhã 9h toda segunda&quot;" autocomplete="off" spellcheck="false" aria-label="Add a task"></form>
        <div class="td-chips" id="td-chips"></div>
        <div id="td-list"></div>
      </div>
      <aside class="td-side" id="td-side" aria-label="Today"></aside>
    </section>`;
  const inp = $("#td-in");
  // While typing, what the line will become: the date, time, repeat and importance read from it.
  inp.oninput = () => {
    clearTimeout(tdTimer);
    const text = inp.value.trim();
    if (!text) { $("#td-chips").innerHTML = ""; return; }
    tdTimer = setTimeout(async () => {
      const p = await api("/api/todos/parse", { text }).catch(() => null);
      if (!p || inp.value.trim() !== text) return;
      $("#td-chips").innerHTML = [p.due && `<span class="chip">${icon("target", 12)} ${esc(tdDay(p.due))}${p.time ? ` · ${esc(p.time)}` : ""}</span>`,
        !p.due && p.time && `<span class="chip">${esc(p.time)}</span>`, p.repeat && `<span class="chip b">↻ ${esc(p.repeat)}</span>`, p.prio && '<span class="chip">! important</span>'].filter(Boolean).join("");
    }, 140);
  };
  $("#td-add").onsubmit = async (e) => {
    e.preventDefault();
    const text = inp.value.trim();
    if (!text) return;
    inp.value = ""; $("#td-chips").innerHTML = "";
    try {
      const r = await api("/api/todos/add", { text });
      D.todos = r.todos; tdRender(true);
      if (r.todo.time && window.Notification?.permission === "default") Notification.requestPermission().catch(() => {});
      if (!r.todo.due || r.todo.due > D.today) toast(r.todo.due ? `Added for ${tdDay(r.todo.due).toLowerCase()}` : "Added to someday");
    } catch (err) { inp.value = text; toast(err.message); }
  };
  tdRender(true); tdSide();
  if (matchMedia("(pointer: fine)").matches) inp.focus();
}
// force: redraw even while a field in the list has the keyboard (after a save); the refreshes leave a typist alone.
function tdRender(force = false) {
  const box = $("#td-list");
  if (!box || (!force && box.contains(document.activeElement) && document.activeElement.matches("input, textarea, select"))) return;
  const open = tdAll().filter((t) => !t.done), now = open.filter((t) => t.due && t.due <= D.today).sort(tdSort);
  const later = open.filter((t) => t.due > D.today).sort(tdSort), someday = open.filter((t) => !t.due);
  const done = tdAll().filter((t) => t.done && t.doneOn === D.today), focus = D.focus || [];
  $("#td-count").textContent = [focus.length && `${focus.length} focus`, now.length ? `${now.length} for today` : open.length ? "nothing left for today" : "nothing to do yet"].filter(Boolean).join(" · ").replace(/^./, (c) => c.toUpperCase());
  // Today's focus, from the daily note: ticking one ticks it there. Without one, the morning routine can pick it.
  const morning = (S?.tasks || []).find((t) => t.routine === "morning" && !t.end);
  const top = focus.length ? `<h4 class="td-group td-focus-h">Focus <span>from today's note</span></h4>
      <div class="td-list">${focus.map((f) => `<div class="td-task focus"><button type="button" class="td-check" data-act="focus-done" data-t="${esc(f)}" aria-label="Done"></button><span class="td-text">${emLinks(f)}</span></div>`).join("")}</div>
      ${now.length ? '<h4 class="td-group">Tasks</h4>' : ""}`
    : morning ? `<a class="td-start" href="#/t/${esc(morning.id)}">${icon("target", 14)} The morning routine is picking today's focus…</a>`
    : D.routines ? `<button type="button" class="td-start" data-act="start-day">${icon("target", 14)} Start the day <small>an agent picks today's focus in the daily note</small></button>` : "";
  const days = [...new Set(later.map((t) => t.due))];
  const fold = [later.length && `${later.length} upcoming`, someday.length && `${someday.length} someday`, done.length && `${done.length} done today`].filter(Boolean).join(" · ");
  box.innerHTML = `${top}<div class="td-list">${now.map((t) => tdRow(t)).join("")}</div>
    ${fold ? `<button type="button" class="td-fold ${tdMore ? "on" : ""}" data-act="td-more">${fold} <span>${tdMore ? "▾" : "▸"}</span></button>` : ""}
    ${tdMore ? `${days.map((d) => `<h4 class="td-group">${esc(tdDay(d))}</h4><div class="td-list">${later.filter((t) => t.due === d).map((t) => tdRow(t, true)).join("")}</div>`).join("")}
      ${someday.length ? `<h4 class="td-group">Someday</h4><div class="td-list">${someday.map((t) => tdRow(t, true)).join("")}</div>` : ""}
      ${done.length ? `<h4 class="td-group">Done today</h4><div class="td-list">${done.map((t) => tdRow(t)).join("")}</div>` : ""}` : ""}`;
  const ed = box.querySelector(".td-edit");
  if (!ed) return;
  const id = ed.dataset.id, title = ed.querySelector(".td-title"), note = ed.querySelector(".td-note");
  const grow = () => { note.style.height = "auto"; note.style.height = `${note.scrollHeight}px`; };
  grow(); note.oninput = grow;
  // Enter keeps the title; Esc puts it back (then closes, below)
  title.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); title.blur(); } if (e.key === "Escape") title.value = tdAll().find((t) => t.id === id)?.text || title.value; };
  title.onchange = () => title.value.trim() && tdSave(id, { text: title.value.trim() });
  note.onchange = () => tdSave(id, { note: note.value });
  ed.onkeydown = (e) => { if (e.key === "Escape") { e.preventDefault(); tdClose(); } };
  ed.querySelectorAll("[data-f]").forEach((f) => { if (f.matches("input, select")) f.onchange = () => tdSave(id, { [f.dataset.f]: f.value }); });
}
// Closing saves what's still typed in the title or the note (their change event wouldn't fire once they're gone).
function tdClose() {
  const ed = $(".td-edit"), t = tdAll().find((x) => x.id === ed?.dataset.id);
  tdOpen = "";
  if (!ed || !t) return tdRender(true);
  ed.querySelectorAll("input, textarea, select").forEach((f) => { f.onchange = null; });
  const text = ed.querySelector(".td-title").value.trim(), note = ed.querySelector(".td-note").value;
  const patch = { ...(text && text !== t.text ? { text } : {}), ...(note !== t.note ? { note } : {}) };
  Object.keys(patch).length ? tdSave(t.id, patch) : tdRender(true);
}
// A click anywhere else closes it (capture: before that click's own action, which reads its element's data either way).
document.addEventListener("click", (e) => { if (tdOpen && !e.target.closest(".td-edit")) tdClose(); }, true);
async function tdSave(id, patch) {
  try {
    const r = await api("/api/todos/edit", { id, ...patch });
    D.todos = r.todos;
    if (patch.time && window.Notification?.permission === "default") Notification.requestPermission().catch(() => {});
  } catch (e) { toast(e.message); D = await api("/api").catch(() => D); }
  tdRender(true);
}
// "Today", beside the list: the calendar's items for today, the agents (who waits for you first), one review card, and the
// vault's living parts (the inbox, today's captures) above the notes you touched last. An empty block isn't drawn.
function tdSide() {
  const el = $("#td-side");
  if (!el) return;
  const it = dayItems(D.today);
  const cal = [...it.events.map((e) => ({ t: e.time, x: esc(e.title) })), ...it.scheduled.map((e) => ({ t: e.time, x: `<i>${icon("bolt", 11)}</i>${esc(e.prompt)}` }))]
    .sort((a, b) => (a.t || "").localeCompare(b.t || ""));
  const fleet = fleetItems().filter((x) => x.group !== "done" && (x.kind !== "terminal" || x.group === "waiting")), wait = fleet.filter((x) => x.group === "waiting");
  const shown = [...wait, ...fleet.filter((x) => x.group !== "waiting").slice(0, Math.max(1, 3 - wait.length))];
  const name = (x) => { const a = x.kind === "agent" && S.agents?.find((y) => y.key === x.id); return a ? a.cwd.split("/").filter(Boolean).pop() || "~" : x.title; };
  const daily = D.notes.find((n) => n.path === `${D.daily}/${D.today}.md`);
  const card = due()[0];
  const vault = [[inbox().length, "in the inbox", inbox()[0] && noteHref(inbox()[0].path), "Process"],
    [(D.captured || []).length, "captured today", daily && noteHref(daily.path), "Open"]].filter(([n, , href]) => n && href);
  const recent = D.notes.filter((n) => n.type !== "daily" && n.folder !== D.daily).sort((a, b) => b.mtime - a.mtime).slice(0, 3);
  el.innerHTML = [
    cal.length && `<section class="td-blk"><h4>Calendar</h4>${cal.map((c) => `<div class="td-ev"><b>${esc(c.t || "all day")}</b><span>${c.x}</span></div>`).join("")}</section>`,
    fleet.length && `<section class="td-blk"><h4>Agents <a href="#/agents">${fleet.length} working</a></h4>${shown.map((x) => `<button type="button" class="td-ag ${x.group === "waiting" ? "w" : ""}" data-act="home-agent" data-kind="${x.kind}" data-id="${esc(x.id)}" title="Open it on the canvas">
        <span class="d"></span><span class="nm">${esc(name(x))}${x.group === "waiting" ? "<small>waiting for you</small>" : ""}</span>${x.group === "waiting" ? `<b>Answer ${icon("r", 11)}</b>` : ""}</button>`).join("")}</section>`,
    card && `<section class="td-blk td-rv"><h4>Do you remember? <a href="#/review">${due().length} to review</a></h4>${cardFace(card)}</section>`,
    (vault.length || recent.length) && `<section class="td-blk"><h4>Vault <a href="#/notes">${D.notes.length} notes</a></h4>
      ${vault.map(([n, l, href, go]) => `<a class="td-v" href="${esc(href)}"><b>${n}</b>${esc(l)}<span>${go} ${icon("r", 11)}</span></a>`).join("")}
      ${vault.length && recent.length ? '<div class="td-sep"></div>' : ""}
      ${recent.map((n) => `<a class="td-nt" href="${noteHref(n.path)}" style="--c: ${folderColor(n.folder)}"><i></i>${esc(n.title)}</a>`).join("")}</section>`,
  ].filter(Boolean).join("");
}
// A task with a time pings you then: a toast here, and a notification when the browser allows (asked the first time
// you give a task a time). Only within ten minutes of it, so opening the page late doesn't ring the whole morning.
const tdPinged = new Set();
setInterval(() => {
  if (!D?.todos) return;
  const now = new Date(), today = now.toLocaleDateString("sv"), mins = now.getHours() * 60 + now.getMinutes();
  for (const t of D.todos) {
    if (t.done || t.due !== today || !t.time || tdPinged.has(t.id + t.due)) continue;
    const at = Number(t.time.slice(0, 2)) * 60 + Number(t.time.slice(3));
    if (at > mins || mins - at > 10) continue;
    tdPinged.add(t.id + t.due);
    toast(`${t.time} · ${t.text}`);
    if (window.Notification?.permission === "granted") try { new Notification(t.text, { body: `${t.time} · Overlook`, tag: `todo-${t.id}` }); } catch {}
  }
}, 30000);
// An agent that starts waiting for you rings while you look elsewhere (checked on each system refresh, every page); a click
// opens its card. The first refresh only takes note, so the ones already waiting when the page loads stay quiet.
let waitSeen = null;
function notifyWaiting() {
  const wait = fleetItems().filter((x) => x.group === "waiting"), seen = waitSeen;
  waitSeen = new Set(wait.map((x) => x.id));
  if (!seen || window.Notification?.permission !== "granted" || (!document.hidden && document.hasFocus())) return;
  for (const x of wait.filter((x) => !seen.has(x.id))) try {
    // one tag per agent: waiting again replaces its notification (and rings again) instead of stacking
    const n = new Notification(x.title, { body: ["Waiting for you", x.needs].filter(Boolean).join(": "), tag: `wait-${x.id}`, renotify: true });
    n.onclick = () => { window.focus(); n.close(); ACTIONS["home-agent"]({ dataset: { kind: x.kind, id: x.id } }); };
  } catch {}
}
// Asked from a click (the browser wants a gesture), the first time you open an agent that waits for you (from Home's
// "Answer" too: the canvas draws right away, within the click's activation).
const askWaitNotify = (id) => waitSeen?.has(id) && window.Notification?.permission === "default" && Notification.requestPermission().catch(() => {});
function tiles() {
  const el = $("#tiles");
  if (!el) return;
  const next = (D.cards || []).filter((c) => c.next > D.today).sort((a, b) => a.next.localeCompare(b.next))[0];
  const on = S.services.filter((s) => s.ok).length;
  const names = { claude: "Claude", agy: "AGY", codex: "Codex", gemini: "Gemini" };
  el.innerHTML = `
    <a class="tile glass" href="#/agents"><span class="k">${icon("agents", 16)} Active agents</span><span class="v">${S.agents.length}</span>
      <span class="s">${esc(S.agents.map((a) => `${names[a.name] || a.name} in ${a.cwd.split("/").pop() || "~"}`).join(" · ") || "none running")}</span></a>
    <a class="tile glass" href="#/services"><span class="k">${icon("services", 16)} Services</span><span class="v">${on}/${S.services.length}</span>
      <span class="s">${esc(S.services.map((s) => `${s.ok ? "●" : "○"} ${s.name}`).join("  ")) || "none configured"}</span></a>
    <a class="tile glass" href="#/review"><span class="k">${icon("review", 16)} Review</span><span class="v">${due().length}</span>
      <span class="s">${next ? `next: ${esc(next.q)} ${rel.format(daysBetween(D.today, next.next), "day")}` : "no cards yet"}</span></a>
    <a class="tile glass" href="#/notes"><span class="k">${icon("notes", 16)} Notes</span><span class="v">${D.notes.length}</span>
      <span class="s">${D.missing.length} ${D.missing.length === 1 ? "gap" : "gaps"} · ${D.notes.filter((n) => Date.now() - n.mtime < 7 * 864e5).length} touched this week</span></a>`;
}

// ---------------------------------------------------------------- Notes
let filter = "", query = "";
// Notes has two jobs before browsing: ask the vault (an agent answers from the notes, and looks it up when they don't have
// it) and save what you learned (a link or a few lines become a note, written by an agent). Below, what's alive in the
// vault: projects, notes linked but never written, one to rediscover, the collections. A collection opens the grid.
// filter: "" = that overview, "*" = every note, "@project" = the projects, "@check" = the deduced ones, else one folder.
const FILTERS = { "@project": ["Projects", (n) => n.type === "project"], "@check": ["To check", (n) => confKind(n) === "warn"] };
function notes() {
  const count = {};
  for (const n of D.notes) count[n.folder] = (count[n.folder] || 0) + 1;
  const chips = [["", "Overview", ""], ["*", "All", D.notes.length], ...(FILTERS[filter] ? [[filter, FILTERS[filter][0], D.notes.filter(FILTERS[filter][1]).length]] : []),
    ...Object.keys(count).sort().map((k) => [k, folderLabel(k), count[k]])];
  main.innerHTML = `<div class="nt-head"><h1>Notes</h1><p>${D.notes.length} notes in the vault</p></div>
    <div class="nt-ask">
      <textarea id="search" rows="1" placeholder="Ask the vault, or paste something you learned" autocomplete="off" spellcheck="false" aria-label="Ask the vault or search notes">${esc(query)}</textarea>
      <div class="nt-ask-acts" hidden>
        <button type="button" class="btn peach" data-act="vault-ask" title="An agent answers from your notes (and looks it up when they don't have it)">Ask the vault</button>
        <button type="button" class="btn glass" data-act="vault-save" title="An agent writes it into the vault as a note">Save as a note</button>
        <small>Enter asks · Shift+Enter for a new line</small>
      </div>
      <div class="nt-found" id="nt-found"></div>
    </div>
    ${filter ? `<div class="filters">${chips.map(([k, v, c]) => `<button class="fchip ${filter === k ? "on" : ""}" data-act="filter" data-k="${esc(k)}" ${k && !"*@".includes(k[0]) ? `style="--c: ${folderColor(k)}"` : ""}>${esc(v)}${c === "" ? "" : `<small>${c}</small>`}</button>`).join("")}</div>` : ""}
    <div id="nt-overview"></div><div class="grid" id="note-grid"></div><div id="text-hits"></div>`;
  const box = $("#search");
  box.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ACTIONS["vault-ask"](); } };
  grid();
  if (matchMedia("(pointer: fine)").matches) box.focus(); // the page is for asking: type right away
  ambient(art("notes"));
}
function notesOverview() {
  const projects = D.notes.filter((n) => n.type === "project").sort((a, b) => b.mtime - a.mtime);
  const gaps = (D.missing || []).slice(0, 4);
  // one old concept out of the review cycle, a different one each day
  const pool = D.notes.filter((n) => n.type === "concept" && !inCycle(n)).sort((a, b) => a.mtime - b.mtime).slice(0, 8);
  const old = pool.length ? pool[hash(D.today) % pool.length] : null;
  const by = {};
  for (const n of D.notes) by[n.folder] = (by[n.folder] || 0) + 1;
  // written by deduction and never confirmed, the ones other notes lean on most first
  const inLinks = {};
  for (const n of D.notes) for (const l of new Set(n.links)) inLinks[l] = (inLinks[l] || 0) + 1;
  const check = D.notes.filter(FILTERS["@check"][1]).sort((a, b) => (inLinks[nameOf(b.path)] || 0) - (inLinks[nameOf(a.path)] || 0));
  const side = (check.length ? `<section><h4>To check <a href="#/notes" data-act="filter" data-k="@check" title="Written by deduction, never confirmed">All ${check.length} ${icon("r", 11)}</a></h4>
      ${check.slice(0, 4).map((n) => `<div class="nt-gap"><a href="${noteHref(n.path)}" title="${esc(plain(n.summary))}"><b>${esc(n.title)}</b><span>${inLinks[nameOf(n.path)] ? `linked ${inLinks[nameOf(n.path)]}×` : esc(n.confidence)}</span></a>
        <button type="button" data-act="vault-check" data-p="${esc(n.path)}" title="An agent compares it with its source and fixes it">Check it</button></div>`).join("")}</section>` : "")
    + (gaps.length ? `<section><h4>Missing notes <span>linked, never written</span></h4>
      ${gaps.map((g) => `<div class="nt-gap"><a href="#/w/${encodeURIComponent(g.target)}" title="See who links it"><b>${esc(g.target)}</b><span>linked ${g.n}×</span></a>
        <button type="button" data-act="vault-write" data-t="${esc(g.target)}" data-n="${g.n}" title="An agent writes it from the notes that link it">Write it</button></div>`).join("")}</section>` : "")
    + (old ? `<section class="nt-redo" style="--c: ${folderColor(old.folder)}"><h4>Rediscover</h4><a href="${noteHref(old.path)}"><b>${esc(old.title)}</b></a>
      <p>${esc(plain(old.summary) || "Out of the review cycle, untouched for a while.")}</p>
      <div><a href="${noteHref(old.path)}">Reread ${icon("r", 12)}</a><button type="button" data-act="enroll" data-p="${esc(old.path)}">Add to review</button></div></section>` : "");
  return `<div class="nt-alive ${side ? "" : "solo"}">
      ${projects.length ? `<section><h4>Projects <a href="#/notes" data-act="filter" data-k="@project">All ${projects.length} ${icon("r", 11)}</a></h4>
        ${projects.slice(0, 5).map((n) => `<a class="nt-proj" href="${noteHref(n.path)}"><span><b>${esc(n.title)}</b><small>${esc(plain(n.summary) || "No summary yet.")}</small></span><time>${esc(ago(n.mtime))}</time></a>`).join("")}</section>` : ""}
      ${side ? `<div class="nt-side">${side}</div>` : ""}
    </div>
    <section class="nt-cols"><h4>Collections <a href="#/notes" data-act="filter" data-k="*">All ${D.notes.length} ${icon("r", 11)}</a></h4>
      <div class="nt-colrow">${Object.keys(by).sort((a, b) => by[b] - by[a]).map((f) => `<button type="button" class="nt-col" data-act="filter" data-k="${esc(f)}" style="--c: ${folderColor(f)}"><i></i>${esc(folderLabel(f))}<small>${by[f]}</small></button>`).join("")}</div></section>`;
}
// Words a question carries that say nothing about the note ("o que é um frete", "what is a waybill", "quando a gente cobra").
const STOP = new Set(["o", "a", "os", "as", "que", "e", "é", "de", "do", "da", "dos", "das", "um", "uma", "em", "no", "na", "para", "pra", "com", "por", "como", "quando", "qual", "quais", "onde", "porque", "gente", "what", "is", "the", "of", "an", "how", "when", "why", "which", "where", "do", "does", "we", "to", "in", "on", "for"]);
let textTimer = 0;
const hitRow = (n, line = "") => `<a class="nt-hit" href="${noteHref(n.path)}" style="--c: ${folderColor(n.folder)}"><i></i><b>${esc(n.title)}</b><small>${esc(folderLabel(n.folder))}${line ? ` · ${esc(line)}` : n.summary ? ` · ${esc(plain(n.summary))}` : ""}</small></a>`;
function grid() {
  const q = fold(query).trim(), terms = q.split(/\s+/).filter((t) => t && !STOP.has(t));
  const acts = $(".nt-ask-acts"), box = $("#search");
  if (acts) acts.hidden = !query.trim();
  if (box) { box.style.height = "auto"; box.style.height = `${box.scrollHeight}px`; }
  clearTimeout(textTimer);
  if (!filter) return askMatches(q, terms);
  $("#nt-found").innerHTML = "";
  const weight = (n) => (!q ? 0 : fold(n.title).startsWith(terms[0] || q) ? 0 : fold(n.title).includes(terms[0] || q) ? 1 : 2);
  const ns = D.notes.filter((n) => (filter === "*" || (FILTERS[filter] ? FILTERS[filter][1](n) : n.folder === filter)) && terms.every((t) => fold(n.title + " " + n.summary + " " + n.tags.join(" ")).includes(t)))
    .sort((a, b) => weight(a) - weight(b) || b.mtime - a.mtime);
  $("#note-grid").innerHTML = ns.map(noteCard).join("") || `<p class="empty">No title matches "${esc(query)}".</p>`;
  // Then the text of the notes, a beat after typing stops.
  const hitsBox = $("#text-hits");
  if (!hitsBox) return;
  hitsBox.innerHTML = "";
  if (terms.join("").length < 3) return;
  const shown = new Set(ns.map((n) => n.path)), inFolder = (p) => filter === "*" || !!FILTERS[filter] || (filter === "." ? !p.includes("/") : p.startsWith(`${filter}/`));
  textTimer = setTimeout(async () => {
    const hits = (await api(`/api/search?q=${encodeURIComponent(terms.join(" "))}`).catch(() => [])).filter((h) => !shown.has(h.path) && inFolder(h.path));
    if (fold(query).trim() !== q || !$("#text-hits")) return;
    $("#text-hits").innerHTML = hits.length
      ? `<h3>In the text</h3><div class="list glass">${hits.map((h) => `<a class="row" href="${noteHref(h.path)}"><span class="t">${esc(h.title)}<small>${esc(h.line)}</small></span></a>`).join("")}</div>` : "";
  }, 250);
}
// The overview while you type: the notes that already talk about it, inside the box (a question matches on any of its
// words, the most words first, titles ahead), then lines from the text; "See all" opens the grid.
function askMatches(q, terms) {
  $("#note-grid").innerHTML = ""; $("#text-hits").innerHTML = "";
  const ov = $("#nt-overview"), found = $("#nt-found");
  if (ov && (!q || !ov.innerHTML)) ov.innerHTML = notesOverview();
  if (!found) return;
  const words = terms.filter((t) => t.length > 2);
  if (!words.length) { found.innerHTML = ""; return; }
  const score = (n) => { const t = fold(n.title), rest = fold(`${n.summary} ${n.tags.join(" ")}`); return words.reduce((s, w) => s + (t.includes(w) ? 3 : rest.includes(w) ? 1 : 0), 0); };
  const top = D.notes.map((n) => [n, score(n)]).filter(([, sc]) => sc > 0).sort((a, b) => b[1] - a[1] || b[0].mtime - a[0].mtime).slice(0, 5).map(([n]) => n);
  const paint = (lines = []) => {
    found.innerHTML = top.length || lines.length ? `<h5>Already in the vault</h5>${top.map((n) => hitRow(n)).join("")}${lines.join("")}
      <button type="button" class="nt-all" data-act="filter" data-k="*">See every match ${icon("r", 11)}</button>` : "";
  };
  paint();
  const shown = new Set(top.map((n) => n.path));
  textTimer = setTimeout(async () => {
    const hits = (await api(`/api/search?q=${encodeURIComponent(words.join(" "))}`).catch(() => [])).filter((h) => !shown.has(h.path)).slice(0, 3);
    if (fold(query).trim() !== q || !$("#nt-found")) return;
    paint(hits.map((h) => hitRow(D.notes.find((n) => n.path === h.path) || { path: h.path, title: h.title, folder: "", summary: "" }, h.line)));
  }, 250);
}

// ---------------------------------------------------------------- Reader
async function reader(path) {
  const n = await api(`/api/note?path=${encodeURIComponent(path)}`).catch(() => null);
  if (!n) { main.innerHTML = `<div class="lost"><ascii-art piece="not-found" mono label="Not found"></ascii-art><p class="empty">Note not found.</p></div>`; return; }
  main.innerHTML = `<div class="reader">
    <article class="art glass">
      <div class="in"><h1>${esc(n.title)}</h1>
        <div class="chips">${confChip(n)}${[n.type, n.area, ...n.tags].filter(Boolean).map((t) => `<span class="pill">${esc(t)}</span>`).join("")}</div>
        <div class="prose" id="prose">${n.html}</div></div></article>
    <aside class="rail">
      <div class="box glass">
        <a class="btn peach" href="${obs(n.path)}">Open in Obsidian ${icon("ext", 16)}</a>
        <div class="rd-acts"><button class="btn glass" data-act="note-ask" data-p="${esc(n.path)}" title="Open an agent on the canvas that has read this note">${icon("spark", 15)} Ask an agent</button>
          <button class="btn glass" data-act="note-canvas" data-p="${esc(n.path)}" title="Put this note on the canvas">${icon("grid", 15)} On canvas</button>
          <a class="btn glass" href="#/graph/${encodeURIComponent(nameOf(n.path))}" title="This note and what it links to, on the map">${icon("graph", 15)} In the graph</a></div>
        ${((c) => c ? `<p class="empty" style="padding:10px 0 0">In review: ${!c.next || c.next <= D.today ? "due today" : `next ${rel.format(daysBetween(D.today, c.next), "day")}`}.</p>`
          : `<button class="btn glass" data-act="enroll" data-p="${esc(n.path)}">Add to review</button>`)((D.cards || []).find((x) => cardNote(x) === n))}</div>
      <div class="box glass"><h3>Linked from</h3>${n.backlinks.map((b) => `<a class="l" href="${noteHref(b.path)}">${esc(b.title)}</a>`).join("") || '<p class="empty" style="padding:0">Nothing links here yet.</p>'}</div>
      <div class="box glass"><h3>Links to</h3>${[...new Set(n.links)].map((l) => `<a class="l" href="#/w/${encodeURIComponent(l)}" style="${resolveNote(l) ? "" : "opacity:.5"}">${esc(l)}</a>`).join("") || '<p class="empty" style="padding:0">No links.</p>'}</div>
      <button class="quiet-danger" data-act="trash" data-p="${esc(n.path)}">${icon("trash", 14)} Move to trash</button>
    </aside></div>`;
  // Obsidian callout: a blockquote starting with [!type] Title.
  document.querySelectorAll("#prose blockquote").forEach((b) => {
    const p = b.querySelector("p");
    const m = p?.innerHTML.match(/^\[!(\w+)\]\s*([^\n<]*)(?:<br\s*\/?>|\n)?/);
    if (!m) return;
    b.classList.add("co", m[1]);
    p.innerHTML = `<span class="ct">${m[2] || m[1]}</span>` + p.innerHTML.slice(m[0].length);
  });
  // Diagrams: mermaid loads only for a note that has one; offline, the diagram stays as code.
  const mm = [...document.querySelectorAll("#prose code.language-mermaid")];
  if (mm.length) import("https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs").then(async ({ default: m }) => {
    m.initialize({ startOnLoad: false, theme: "dark", securityLevel: "strict" });
    const ds = mm.filter((c) => c.isConnected).map((c) => { const d = document.createElement("div"); d.className = "mermaid"; d.textContent = c.textContent; c.parentElement.replaceWith(d); return d; });
    if (ds.length) await m.run({ nodes: ds });
  }).catch(() => {});
  ambient(art(n.title));
  scrollTo({ top: 0 });
}
function wiki(name) {
  const n = resolveNote(name);
  if (n) return location.replace(noteHref(n.path));
  const who = D.notes.filter((x) => x.links.includes(name));
  main.innerHTML = `<div class="ph"><h1>${esc(name)}</h1><p>Gap: doesn't exist yet. A missing link is an honest backlog, not an error.</p></div>
    <h3>Linked from</h3><div class="list glass">${who.map((x) => `<a class="row" href="${noteHref(x.path)}"><span class="t">${esc(x.title)}<small>${esc(x.summary)}</small></span></a>`).join("") || '<p class="empty">Nobody.</p>'}</div>
    <p class="empty" style="padding:18px 0">To write it: ask your agent "write the note ${esc(name)}" or create it in Obsidian. Don't click the missing link just to create an empty file.</p>`;
  ambient(art(name));
}

// ---------------------------------------------------------------- Review
// Cards come back in 1, 2, 4… days until you know them. This page and the Home's "Do you remember?" share the open answer.
let rvShown = "", rvDone = 0;
// The answer as written (its trailing [[note]] becomes a link below); a card that is only a link shows the note's
// summary as it is today, so it doesn't go stale.
const cardText = (c) => unlink(c.a.replace(/\s*\[\[[^\]]*\]\]\s*$/, "")).trim() || plain(cardNote(c)?.summary || "");
function cardAnswer(c) {
  const n = cardNote(c);
  return `<p>${esc(cardText(c) || "No answer written yet. Ask again to get one.")}</p>
    <div class="rv-src">${n ? `<a href="${noteHref(n.path)}">${esc(n.title)} ${icon("r", 11)}</a>` : ""}${c.added ? `<span>asked ${esc(rel.format(-daysBetween(c.added, D.today), "day"))}</span>` : ""}</div>`;
}
function cardFace(c, big) {
  const k = (x) => (big ? ` <kbd>${x}</kbd>` : ""), id = esc(c.id);
  return `<p class="rv-q">${esc(c.q)}</p>${rvShown === c.id ? `<div class="rv-a">${cardAnswer(c)}</div>
    <div class="rv-acts"><button type="button" class="btn glass" data-act="card-no" data-id="${id}">Forgot${k(1)}</button><button type="button" class="btn peach" data-act="card-yes" data-id="${id}">Remembered${k(2)}</button>
      <button type="button" class="rv-rm" data-act="card-rm" data-id="${id}" title="Useless or out of date: take it out">Remove</button></div>`
    : `<div class="rv-acts"><button type="button" class="btn ${big ? "peach" : "glass"}" data-act="card-show" data-id="${id}">Show answer${k("space")}</button>${big ? "<small>Answer it in your head first.</small>" : ""}</div>`}`;
}
function review() {
  const cards = D.cards || [], now = due(), c = now[0];
  const later = cards.filter((x) => x.next > D.today).sort((a, b) => a.next.localeCompare(b.next));
  const when = (x) => (!x.next || x.next <= D.today ? "today" : rel.format(daysBetween(D.today, x.next), "day"));
  // to start with (while there are few cards): the concepts the other notes link most, not in review yet
  const inLinks = {};
  for (const x of D.notes) for (const l of new Set(x.links)) inLinks[l] = (inLinks[l] || 0) + 1;
  const start = cards.length >= 10 ? [] : D.notes.filter((x) => x.type === "concept" && x.summary && !inCycle(x))
    .sort((a, b) => (inLinks[nameOf(b.path)] || 0) - (inLinks[nameOf(a.path)] || 0) || a.title.localeCompare(b.title)).slice(0, 5);
  main.innerHTML = `<div class="nt-head"><h1>Review</h1><p>${cards.length ? `${cards.length} ${cards.length === 1 ? "card" : "cards"} · ` : ""}what you ask the vault comes back in 1, 2, 4… days until you know it</p></div>
    ${c ? `<section class="rv-card"><span class="rv-n">${now.length} to review today</span>${cardFace(c, true)}</section>`
      : `<section class="rv-card rv-done"><p class="rv-q">${rvDone ? `${rvDone} reviewed. That's all for today.` : cards.length ? "Nothing to review today." : "No cards yet."}</p>
        <p>${cards.length ? (later[0] ? `Next: “${esc(later[0].q)}” ${esc(when(later[0]))}.` : "") : 'Ask the vault something on <a href="#/notes">Notes</a>: the question comes back here tomorrow, with the answer the agent gave.'}</p></section>`}
    ${cards.length || start.length ? `<div class="nt-alive ${cards.length && start.length ? "" : "solo"}">
      ${cards.length ? `<section><h4>All cards <span>${cards.length}</span></h4>${[...now, ...later].map((x) => `<div class="rv-row">
        <span><b>${esc(x.q)}</b><small>${esc(cardText(x))}</small></span><time>${esc(when(x))}</time>
        <span class="rv-row-acts"><button type="button" data-act="vault-ask" data-q="${esc(x.q)}" title="An agent answers it again on the canvas">Ask again</button><button type="button" data-act="card-rm" data-id="${esc(x.id)}" title="Take it out">Remove</button></span></div>`).join("")}</section>` : ""}
      ${start.length ? `<section><h4>Start with what the vault leans on</h4>${start.map((x) => `<div class="nt-gap"><a href="${noteHref(x.path)}"><b>${esc(x.title)}</b><span>linked ${inLinks[nameOf(x.path)] || 0}×</span></a>
        <button type="button" data-act="enroll" data-p="${esc(x.path)}" title="Adds the card “${esc(D.cardsFile === "Revisão.md" ? "O que é" : "What is")} ${esc(x.title)}?”">Add</button></div>`).join("")}</section>` : ""}
    </div>` : ""}`;
  ambient(art(c ? c.q : "review"));
}
// Answer or remove a card, then redraw whichever page shows it (this one, or the Home's column).
async function cardDo(what, id, remembered) {
  try {
    const r = await api(`/api/cards/${what}`, { id, remembered });
    D.cards = r.cards; rvShown = "";
    if (what === "answer") rvDone++;
    toast(what === "remove" ? "Card removed" : r.card.retired ? "You know this one: it left the review" : `Back ${rel.format(r.card.interval, "day")}`);
  } catch (e) { toast(e.message); }
  rvRedraw();
}
function rvRedraw() { topBar(); if (route().pg === "review") review(); else if (!route().pg) tdSide(); }

// ---------------------------------------------------------------- Graph
// The canvas can't read CSS variables, so the graph takes the theme's colours when it draws.
const tok = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const alpha = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`; };
let PALETTE = [], AREAS = [];
// One colour per area while the palette lasts, then the same colours fainter (hashing put 9 areas on 6 colours).
const areaColor = (a) => { const i = Math.max(0, AREAS.indexOf(a)), c = PALETTE[i % PALETTE.length]; return i < PALETTE.length ? c : alpha(c, .5); };
let graphStop = null;
// The map: the notes in columns by what they are, data on the left and people on the right (database → table → worker →
// platform → system → process → team → project), so a note sits in the same place every time. Click one to focus it and
// what it links to; "What depends on it" follows the links rightwards, a guess, since links have no direction. A vault
// without these types (fewer than 3 columns) gets the force graph ("Network"), which focuses the same way.
const LANES = [
  ["Databases", ["banco", "database", "db"]],
  ["Tables", ["tabela", "table"]],
  ["Workers", ["worker", "service", "job"]],
  ["Platforms", ["plataforma", "platform", "modulo", "module"]],
  ["Systems", ["sistema", "system", "app"]],
  ["Processes", ["processo", "process"]],
  ["Teams", ["setor", "team", "department", "empresa", "company"]],
  ["Other", []],
  ["Projects", ["project"]],
  ["Concepts", ["concept", "mapa", "map", ""]],
];
const OTHER = 7, PROJECTS = 8, CONCEPTS = 9;
const DOWN = (x, y) => y.lane > x.lane && y.lane < CONCEPTS;
let gMode = "map", gDepth = 1, gImpact = false, gLast = "", gShow = new Set(); // gShow: the optional columns shown (projects, concepts)
// "orders (table)" sits in Tables already: the type in brackets goes
const gmTitle = (x) => x.n.title.replace(/\s*\(([^)]*)\)\s*$/, (m, w) => (w.toLowerCase() === (x.n.type || "").toLowerCase() ? "" : m)) || x.n.title;
function gmModel() {
  const nodes = D.notes.filter((n) => n.type !== "daily").map((n) => {
    const t = (n.type || "").toLowerCase(), i = LANES.findIndex(([, ts]) => ts.includes(t));
    return { id: nameOf(n.path), n, lane: i >= 0 ? i : OTHER, nb: new Set() };
  });
  const byId = new Map(nodes.map((x) => [x.id, x]));
  for (const x of nodes) for (const l of x.n.links) { const y = byId.get(l); if (y && y !== x) { x.nb.add(y); y.nb.add(x); } }
  return { nodes, byId };
}
// Steps from a note along its links (only the ones ok() allows), up to depth: note → steps away.
function gmReach(start, depth, ok = () => true) {
  const d = new Map([[start, 0]]), q = [start];
  while (q.length) { const x = q.shift(); if (d.get(x) >= depth) continue; for (const y of x.nb) if (!d.has(y) && ok(x, y)) { d.set(y, d.get(x) + 1); q.push(y); } }
  return d;
}
// The cheapest chain of links from a to b; going through a note costs more the more it links (a hub like the glossary
// joins everything, so a path through it says little).
function gmPath(a, b) {
  const cost = new Map([[a, 0]]), prev = new Map(), open = new Set([a]);
  while (open.size) {
    let x = null;
    for (const y of open) if (!x || cost.get(y) < cost.get(x)) x = y;
    open.delete(x);
    if (x === b) break;
    for (const y of x.nb) { const c = cost.get(x) + 1 + (y === b ? 0 : y.nb.size / 30); if (c < (cost.get(y) ?? Infinity)) { cost.set(y, c); prev.set(y, x); open.add(y); } }
  }
  if (!cost.has(b)) return null;
  const p = [b];
  while (p[0] !== a) p.unshift(prev.get(p[0]));
  return p;
}
// Notes it doesn't link but shares links with (two or more), shared hubs counting less (Adamic-Adar).
function gmSuggest(me) {
  const s = new Map();
  for (const z of me.nb) for (const y of z.nb) if (y !== me && !me.nb.has(y)) { const o = s.get(y) || { k: 0, w: 0 }; o.k++; o.w += 1 / Math.log(2 + z.nb.size); s.set(y, o); }
  return [...s].filter(([, o]) => o.k >= 2).sort((a, b) => b[1].w - a[1].w).slice(0, 4);
}
const laneColor = (i) => `var(--p${(i % 6) + 1})`;
function graph(arg = "") {
  graphStop?.(); graphStop = null; // redrawn in place (depth, layout) as well as from the route
  if (arg !== gLast) { gImpact = false; gLast = arg; }
  const [fid = "", tid = ""] = arg.split("/"), m = gmModel(), me = m.byId.get(fid), to = me && m.byId.get(tid), path = to ? gmPath(me, to) : null;
  const canMap = new Set(m.nodes.map((x) => x.lane).filter((l) => l !== CONCEPTS && l !== OTHER)).size >= 3, mode = canMap ? gMode : "net";
  const down = me ? gmReach(me, 2, DOWN) : null;
  if (down?.size === 1) gImpact = false;
  const reach = me ? (path ? new Map(path.map((x, i) => [x, i])) : gImpact ? down : gmReach(me, gDepth)) : null;
  const vis = new Set(reach ? reach.keys() : m.nodes.filter((x) => mode === "net" || (x.lane !== CONCEPTS && x.lane !== PROJECTS) || gShow.has(x.lane)));
  const opt = [[PROJECTS, "Projects"], [CONCEPTS, "Concepts"]].map(([l, t]) => [l, t, m.nodes.filter((x) => x.lane === l).length]).filter(([, , n]) => n);
  main.innerHTML = `<div class="nt-head"><h1>Graph</h1><p>${path ? `From ${esc(me.n.title)} to ${esc(to.n.title)}` : me ? (gImpact ? `What may depend on ${esc(me.n.title)}` : `${esc(me.n.title)} and what it links to`)
      : mode === "map" ? "Your notes by what they are: data on the left, people on the right. Click one to see what it touches." : "Every note and its links. Click one to see what it touches; drag to move, scroll to zoom."}</p></div>
    <div class="gm-bar">
      <input id="gm-find" list="gm-names" placeholder="Focus on a note…" autocomplete="off" spellcheck="false" aria-label="Focus on a note"><datalist id="gm-names">${m.nodes.map((x) => `<option value="${esc(x.n.title)}">`).join("")}</datalist>
      ${me && !path ? `<div class="gm-seg" role="group" aria-label="How far from it">${[1, 2, 3].map((d) => `<button type="button" class="${!gImpact && gDepth === d ? "on" : ""}" data-act="gm-depth" data-d="${d}">${d === 1 ? "Its links" : `${d} steps`} <kbd>${d}</kbd></button>`).join("")}</div>
        <a class="gm-clear" href="#/graph">Whole vault <kbd>Esc</kbd></a>`
      : !me && mode === "map" ? opt.map(([l, t, n]) => `<button type="button" class="gm-chip ${gShow.has(l) ? "on" : ""}" data-act="gm-lane" data-l="${l}" title="Show the ${t.toLowerCase()} column too">${t} <small>${n}</small></button>`).join("") : ""}
      ${canMap ? `<div class="gm-seg gm-mode" role="group" aria-label="Layout">${[["map", "Map"], ["net", "Network"]].map(([k, l]) => `<button type="button" class="${mode === k ? "on" : ""}" data-act="gm-mode" data-m="${k}">${l}</button>`).join("")}</div>` : ""}
    </div>
    ${path ? gmPathCard(path) : me ? gmCard(me, down, to) : ""}<div class="gm-wrap"><div id="gm-view"></div></div>`;
  const find = $("#gm-find");
  const pick = (input, go) => { input.onchange = () => { const x = m.nodes.find((y) => y.n.title === input.value.trim()); if (x) location.hash = go(x); }; };
  pick(find, (x) => `#/graph/${encodeURIComponent(x.id)}`);
  if ($("#gm-to")) pick($("#gm-to"), (x) => `#/graph/${encodeURIComponent(me.id)}/${encodeURIComponent(x.id)}`);
  if (mode === "map") gmDraw($("#gm-view"), m, vis, me, reach);
  else graphNet($("#gm-view"), reach ? new Set([...vis].map((x) => x.id)) : null, arg);
  ambient(art("graph"));
}
// The note in focus, above the map (the map lists what it links to, so the full width goes to the map).
function gmCard(me, down, to) {
  const n = me.n, ring = (h) => [...down.values()].filter((d) => d === h).length, sugg = gImpact ? [] : gmSuggest(me);
  return `<section class="gm-card" style="--c: ${laneColor(me.lane)}">
    <div><span class="gm-type"><i></i>${esc(n.type || "note")}</span><h3>${esc(n.title)}</h3>${n.summary ? `<p>${esc(plain(n.summary))}</p>` : ""}
      ${gImpact ? `<p class="gm-note">${ring(1)} link to it directly and ${ring(2)} through those. Read from the links between notes, which have no direction: some may not really depend on it.</p>` : ""}</div>
    <div class="gm-acts"><a class="btn peach" href="${noteHref(n.path)}">Open the note</a>
      ${down.size > 1 ? `<button type="button" class="btn glass" data-act="gm-impact">${gImpact ? "Back to its links" : `What depends on it <small>${down.size - 1}</small>`}</button>` : ""}
      ${gImpact ? '<button type="button" class="btn glass" data-act="gm-ask" title="An agent reads these notes and says what would break">Ask an agent what breaks</button>' : ""}</div>
    ${gImpact ? "" : `<div class="gm-foot">
      <input id="gm-to" list="gm-names" placeholder="Path to another note…" autocomplete="off" spellcheck="false" aria-label="Path to another note">
      ${to ? `<span class="gm-note">No chain of links reaches ${esc(to.n.title)}.</span>` : ""}
      ${sugg.length ? `<div class="gm-sugg"><span>Might relate, not linked:</span>${sugg.map(([x, o]) => `<span class="gm-s" style="--c: ${laneColor(x.lane)}"><a href="#/graph/${encodeURIComponent(x.id)}" title="${o.k} links in common"><i></i>${esc(gmTitle(x))}</a><button type="button" data-act="gm-link" data-id="${esc(x.id)}" title="An agent reads both and links them if they really relate">Link</button></span>`).join("")}</div>` : ""}
    </div>`}
  </section>`;
}
function gmPathCard(path) {
  const a = path[0], b = path.at(-1);
  return `<section class="gm-card" style="--c: ${laneColor(a.lane)}">
    <div><span class="gm-type"><i></i>Path · ${path.length - 1} ${path.length === 2 ? "step" : "steps"}</span><h3>${esc(a.n.title)} → ${esc(b.n.title)}</h3>
      <div class="gm-chain">${path.map((x) => `<a href="#/graph/${encodeURIComponent(x.id)}" style="--c: ${laneColor(x.lane)}"><i></i>${esc(gmTitle(x))}</a>`).join('<span aria-hidden="true">→</span>')}</div></div>
    <div class="gm-acts"><a class="btn glass" href="#/graph/${encodeURIComponent(a.id)}">Back to ${esc(gmTitle(a))}</a>
      <button type="button" class="btn glass" data-act="gm-explain" title="An agent reads the chain and explains how one leads to the other">Ask an agent to explain it</button></div>
  </section>`;
}
function gmDraw(el, m, vis, me, reach) {
  const cols = LANES.map(() => []);
  for (const x of m.nodes) if (vis.has(x)) cols[x.lane].push(x);
  for (const c of cols) c.sort((a, b) => a.n.title.localeCompare(b.n.title));
  // A few sweeps moving each note toward the rows of what it links in the columns beside it, so lines run flatter.
  const pos = new Map(), at = () => cols.forEach((c) => c.forEach((x, i) => pos.set(x, (i + 0.5) / c.length)));
  at();
  for (let s = 0; s < 4; s++) for (const [i, c] of s % 2 ? [...cols.entries()].reverse() : [...cols.entries()]) {
    const bc = new Map(c.map((x) => { const ys = [...x.nb].filter((y) => vis.has(y) && (s % 2 ? y.lane > i : y.lane < i)); return [x, ys.length ? ys.reduce((t, y) => t + pos.get(y), 0) / ys.length : pos.get(x)]; }));
    c.sort((a, b) => bc.get(a) - bc.get(b)); at();
  }
  el.className = `gm${me ? " focus" : ""}`;
  el.innerHTML = `<svg aria-hidden="true"></svg>${cols.map((c, i) => c.length ? `<div class="gm-lane" style="--c: ${laneColor(i)}"><h4>${LANES[i][0]} <small>${c.length}</small></h4>
    ${c.map((x) => `<button type="button" class="gm-n ${x === me ? "me" : reach ? `h${reach.get(x)}` : ""}" data-act="gm-focus" data-id="${esc(x.id)}" title="${esc(x.n.title)}${x.n.summary ? ` · ${esc(plain(x.n.summary))}` : ""}"><i></i><span>${esc(gmTitle(x))}</span></button>`).join("")}</div>` : "").join("")}`;
  const btn = new Map([...el.querySelectorAll(".gm-n")].map((b) => [m.byId.get(b.dataset.id), b]));
  const pairs = [];
  // focused, only the lines from one ring to the next (the whole tangle between them says nothing); the ones to it stand out
  for (const x of btn.keys()) for (const y of x.nb) if (btn.has(y) && x.lane < y.lane && (!me || Math.abs(reach.get(x) - reach.get(y)) === 1)) pairs.push([x, y]);
  const lit = (a, b) => !!me && (gImpact || a === me || b === me);
  const svg = el.querySelector("svg");
  const paint = () => {
    const o = el.getBoundingClientRect();
    svg.innerHTML = pairs.map(([a, b]) => {
      const r = btn.get(a).getBoundingClientRect(), s = btn.get(b).getBoundingClientRect();
      const x1 = r.right - o.left + 2, y1 = r.top + r.height / 2 - o.top, x2 = s.left - o.left - 2, y2 = s.top + s.height / 2 - o.top, k = Math.max(20, (x2 - x1) / 2);
      return `<path class="${lit(a, b) ? "on" : ""}" data-a="${esc(a.id)}" data-b="${esc(b.id)}" d="M${x1.toFixed(1)} ${y1.toFixed(1)}C${(x1 + k).toFixed(1)} ${y1.toFixed(1)} ${(x2 - k).toFixed(1)} ${y2.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}"/>`;
    }).join("");
  };
  const ro = new ResizeObserver(paint);
  ro.observe(el);
  graphStop = () => ro.disconnect();
  // hovering a note lights it, its links and the lines between them
  let hot = null;
  const hl = (x) => {
    if (x === hot) return;
    hot = x; el.classList.toggle("hl", !!x);
    for (const [y, b] of btn) b.classList.toggle("on", !!x && (y === x || x.nb.has(y)));
    for (const p of svg.children) p.classList.toggle("hot", !!x && (p.dataset.a === x.id || p.dataset.b === x.id));
  };
  el.onpointerover = (e) => { const b = e.target.closest(".gm-n"); hl(b ? m.byId.get(b.dataset.id) : null); };
  el.onpointerleave = () => hl(null);
}
// Network: every note and link as a force graph. keep (ids) narrows it to a focused note's neighbourhood.
function graphNet(el, keep, focus) {
  el.className = "";
  el.innerHTML = '<section class="graph glass"><canvas id="cv"></canvas></section>';
  const cv = $("#cv"), ctx = cv.getContext("2d"), dpr = devicePixelRatio || 1;
  AREAS = [...new Set(D.notes.map((n) => n.area).filter(Boolean))].sort();
  PALETTE = ["--p1", "--p2", "--p3", "--p4", "--p5", "--p6"].map(tok);
  const ink = tok("--ink"), accent = tok("--accent"), bg = tok("--bg");
  const nodes = D.notes.filter((n) => n.type !== "daily" && (!keep || keep.has(nameOf(n.path)))).map((n) => ({ id: nameOf(n.path), t: n.title, p: n.path, a: n.area, c: n.area ? areaColor(n.area) : alpha(ink, .8) }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  if (!keep) for (const v of D.missing) if (!byId.has(v.target)) { const g = { id: v.target, t: v.target, c: alpha(ink, .25), ghost: true }; nodes.push(g); byId.set(v.target, g); }
  const edges = [];
  for (const n of D.notes) for (const l of new Set(n.links)) { const a = byId.get(nameOf(n.path)), b = byId.get(l); if (a && b && a !== b) edges.push([a, b]); }
  const deg = new Map();
  for (const [a, b] of edges) { deg.set(a, (deg.get(a) || 0) + 1); deg.set(b, (deg.get(b) || 0) + 1); }
  const byDeg = [...nodes].sort((a, b) => (deg.get(b) || 0) - (deg.get(a) || 0));
  let W, H, panX = 0, panY = 0, zoom = 1;
  const size = () => { W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr; };
  size();
  nodes.forEach((n, i) => { const a = i * 2.4; n.x = W / 2 + Math.cos(a) * (60 + i * 6); n.y = H / 2 + Math.sin(a) * (60 + i * 6); n.vx = n.vy = 0; n.r = 2.5 + Math.sqrt(deg.get(n) || 0) * 0.9; n.m = alpha(ink, .3 + .45 * Math.min(1, (deg.get(n) || 0) / 25)); });
  let hov = null, drag = null, pan = null, down = null, heat = 1;
  // ponytail: O(n²) repulsion; fine up to ~500 notes, quadtree if the vault grows.
  function step() {
    for (const a of nodes) for (const b of nodes) {
      if (a === b) continue;
      const dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy + 0.01, f = 2400 / d2;
      a.vx += dx * f * 0.05; a.vy += dy * f * 0.05;
    }
    for (const [a, b] of edges) {
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, f = (d - 120) * 0.004;
      a.vx += dx / d * f * d * 0.1; a.vy += dy / d * f * d * 0.1; b.vx -= dx / d * f * d * 0.1; b.vy -= dy / d * f * d * 0.1;
    }
    for (const n of nodes) {
      n.vx += (W / 2 - n.x) * 0.002; n.vy += (H / 2 - n.y) * 0.002;
      // Springs grow with distance², so a note with dozens of links overshoots and the layout blows up to NaN: cap the step.
      const sp = Math.hypot(n.vx, n.vy); if (sp > 40) { n.vx *= 40 / sp; n.vy *= 40 / sp; }
      if (n !== drag) { n.x += n.vx * heat; n.y += n.vy * heat; }
      n.vx *= 0.6; n.vy *= 0.6;
    }
    heat = Math.max(0.05, heat * 0.99);
  }
  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * panX, dpr * panY);
    const hover = hov || byId.get(focus) || null; // a focused note stays lit while the mouse is elsewhere
    const near = hover ? new Set(edges.filter(([a, b]) => a === hover || b === hover).flat()) : null;
    // two strokes (faint, lit) instead of one per edge: ~2500 edges in a vault of 200 notes
    ctx.lineWidth = 1 / zoom;
    for (const on of [false, true]) {
      ctx.beginPath();
      for (const [a, b] of edges) if ((a === hover || b === hover) === on) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
      ctx.strokeStyle = on ? alpha(accent, .55) : alpha(ink, .06); ctx.stroke();
    }
    for (const n of nodes) {
      // Grey at rest; hovering a note gives it and its neighbours their area's colour. A missing note is just a ring.
      const lit = n === hover || near?.has(n);
      ctx.globalAlpha = near && !lit ? 0.2 : 1;
      ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, 7);
      if (n.ghost) { ctx.strokeStyle = alpha(ink, .35); ctx.lineWidth = 1 / zoom; ctx.stroke(); }
      else { ctx.fillStyle = lit ? n.c : n.m; ctx.fill(); }
    }
    ctx.globalAlpha = 1;
    // Labels after the dots, the most linked first (all of them when zoomed in); one that would overlap is skipped.
    const want = hover ? [hover, ...byDeg.filter((n) => n !== hover && near.has(n))] : zoom > 1.8 ? byDeg : byDeg.slice(0, 25);
    const placed = [], k = 1 / Math.min(zoom, 1); // zoomed out, labels keep 12px on screen instead of shrinking with the dots
    ctx.font = `500 ${12 * k}px -apple-system, "Inter", system-ui, sans-serif`; ctx.lineJoin = "round"; ctx.lineWidth = 3 * k; ctx.strokeStyle = bg;
    for (const n of want) {
      const t = n.t.length > 34 ? n.t.slice(0, 32) + "…" : n.t, label = n === hover && n.a ? `${t} · ${n.a}` : t, x = n.x + n.r + 5 * k, y = n.y + 4 * k, w = ctx.measureText(label).width;
      if (placed.some(([px, py, pw]) => x < px + pw + 4 * k && x + w + 4 * k > px && Math.abs(y - py) < 14 * k)) continue;
      placed.push([x, y, w]);
      ctx.strokeText(label, x, y);
      ctx.fillStyle = alpha(ink, n.ghost ? .45 : .9); ctx.fillText(label, x, y);
    }
  }
  // Settle most of the layout before the first frame (300 ms at most), then frame it: no flying start, nothing off the canvas.
  const t0 = performance.now();
  while (heat > 0.12 && performance.now() - t0 < 300) step();
  const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y);
  const x0 = Math.min(...xs) - 30, x1 = Math.max(...xs) + 150, y0 = Math.min(...ys) - 30, y1 = Math.max(...ys) + 30; // labels sit to the right
  const top = 16, base = 90, h = H - top - base; // the dock floats over the bottom
  if (nodes.length) { zoom = Math.min(1.5, W / (x1 - x0), h / (y1 - y0)); panX = (W - (x0 + x1) * zoom) / 2; panY = top + (h - (y0 + y1) * zoom) / 2; }
  let alive = true;
  // Stops once it settles: only animates again while a note is dragged (saves CPU while the tab sits idle).
  let idle = false;
  const loop = () => { if (!alive) return; step(); draw(); if (heat > 0.06 || drag) requestAnimationFrame(loop); else idle = true; };
  const wake = () => { if (idle) { idle = false; requestAnimationFrame(loop); } };
  loop();
  graphStop = () => { alive = false; };
  const world = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left - panX) / zoom, (e.clientY - r.top - panY) / zoom]; };
  const find = (e) => { const [x, y] = world(e); return nodes.find((n) => Math.hypot(n.x - x, n.y - y) < n.r + 6 / zoom); };
  let moved = false;
  cv.onpointermove = (e) => {
    if (drag) { [drag.x, drag.y] = world(e); if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 3) moved = true; heat = Math.max(heat, 0.3); wake(); }
    else if (pan) { panX = e.clientX - pan[0]; panY = e.clientY - pan[1]; draw(); }
    else { const h = find(e); if (h !== hov) { hov = h; draw(); } cv.style.cursor = hov ? "pointer" : "grab"; } // redraw only when the note under the mouse changes
  };
  cv.onpointerdown = (e) => {
    cv.setPointerCapture(e.pointerId);
    down = [e.clientX, e.clientY]; drag = find(e); moved = false;
    if (!drag) { pan = [e.clientX - panX, e.clientY - panY]; cv.style.cursor = "grabbing"; }
  };
  cv.onpointerup = cv.onpointercancel = () => {
    if (drag && !moved) location.hash = drag.ghost ? `#/w/${encodeURIComponent(drag.id)}` : drag.id === focus ? noteHref(drag.p) : `#/graph/${encodeURIComponent(drag.id)}`;
    drag = pan = null; cv.style.cursor = hov ? "pointer" : "grab";
  };
  cv.onwheel = (e) => {
    e.preventDefault();
    const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const k = Math.min(4, Math.max(0.25, zoom * Math.exp(-e.deltaY * 0.0015)));
    panX = sx - (sx - panX) * (k / zoom); panY = sy - (sy - panY) * (k / zoom); zoom = k;
    draw();
  };
}


// ---------------------------------------------------------------- Agents (Maestro Orchestrator)
const ROUTINES = {
  morning: ["Morning", "Builds today's focus in the daily note: reviews, inbox, gaps."],
  inbox: ["Inbox", "Processes the inbox folder: each item becomes a proper note or stays, with the reason."],
};
const ORCH_ROLES = [
  ["", "General", "What should the agent(s) do?"],
  ["Vault curator: organize, link, and write Markdown notes following the vault's conventions.", "Vault note", "Describe the note, topic, or inbox item to curate in the vault…"],
  ["Deep researcher: investigate thoroughly, verify facts, and synthesize clear findings.", "Research", "What topic, question, or codebase area should be researched?"],
  ["Senior engineer: inspect the workspace, diagnose the root cause, implement the minimal fix, and verify.", "Code / Fix", "Describe the bug, feature, or system issue to diagnose and fix…"],
  ["Principal auditor: review architecture, edge cases, and security without unnecessary changes.", "Audit", "What should be audited or stress-tested?"],
];
const AGENT_NAME = { claude: ["Claude Code", "agents"], agy: ["Antigravity", "bolt"], codex: ["Codex", "agents"], gemini: ["Gemini", "spark"] };
const runnerName = (id) => S.runners?.find((r) => r.id === id)?.name || id;
// An agent's picture when the user set one in Settings, else its icon. Takes a runner id or a process name.
const avatar = (key, ic = "agents", size = 20) => {
  const r = S.runners?.find((x) => x.id === key || x.process === key);
  return r?.avatar ? `<img class="av" src="/avatar/${esc(r.id)}?v=${r.avatar}" alt="" width="${size}" height="${size}">` : icon(ic, size);
};
const taskStatus = (t) => (!t.end ? "running" : t.ok ? "finished" : "failed");
const liveClass = (t) => (!t.end ? "run" : t.ok ? "" : "off");
const shortCwd = (c) => String(c || "").replace(/^\/home\/[^/]+/, "~");
const paneKey = (p) => (p ? `${p.kind}:${p.id}` : "");
const rekey = (from, to) => { for (const l of orchLinks) { if (l.a === from) l.a = to; if (l.b === from) l.b = to; } };
const cwdLabel = (c) => (c ? shortCwd(c) : `Vault (${D?.vault || "vault"})`);

const CANVAS_TOP = 60; // the strip at the top of the canvas where the ☰ button, the Fleet pill and the tools float
const CANVAS_BGS = [
  ["dots", "Dots", "Classic dot matrix", 22],
  ["sparse", "Calm", "Wide soft dots", 44],
  ["grid", "Grid", "Fine hairline grid", 32],
  ["plain", "Solid", "Clean matte surface", 0],
  ["ambient", "Ambient", "Translucent glass", 0],
];
const VALID_BGS = new Set(CANVAS_BGS.map(([k]) => k));
const bgEntry = (k) => CANVAS_BGS.find(([id]) => id === k) || CANVAS_BGS[0];
let orchRole = "", orchCwd = "", orchMode = "free", orchDir = "cols", orchRatio = 50, orchBg = "dots",
  orchPanX = 24, orchPanY = CANVAS_TOP, orchZoom = 1, orchPanes = [], orchSelected = new Set(), orchSketchSelected = new Set(), orchActive = "", orchMax = "", orchTool = "select",
  orchDeckOpen = false, orchMapOpen = true, orchExtra = new Set(), orchTimer = null, orchSigs = new Map(), orchSeq = 1;
let drawing = null; // a card being drawn: { kind, layer, sheet } (drawCard)
let cwdOpen = false, cwdBrowse = "~/dev", cwdQuery = "", cwdData = null, cwdPaneKey = "", cwdItems = [], cwdIdx = 0, cwdStart = "", cwdNotice = "", cwdLoading = false, cwdLoadSeq = 0, cwdHideTimer = 0;
const cwdStale = new Set();
// Folders picked in the folder popover, latest first: they head its Recent list.
const RECENT_CWDS = "overlook.recent-cwds";
const recentCwds = () => { try { return JSON.parse(localStorage.getItem(RECENT_CWDS) || "[]"); } catch { return []; } };
orchCwd = recentCwds()[0] || ""; // Ctrl+Alt+N and the task bar start in the last folder you picked
// Canvas links: { a, b } means card a's content goes along as context when you message card b.
let orchLinks = [];
const CANVAS_KEY = "overlook.canvas", CANVAS_BG_KEY = "overlook.canvas-bg";
// Named canvases (one per project, say). The one showing lives in orchPanes, orchLinks, the view and sketchEls; each other
// one keeps its own in its entry here until it's shown (switchCanvas). Its terminals run on meanwhile.
let canvases = [{ id: "main", name: "Main" }], canvasId = "main";
const allPanes = () => [orchPanes, ...canvases.map((c) => c.panes || [])].flat();
const allLinks = () => [orchLinks, ...canvases.map((c) => c.links || [])].flat();
const hiddenOn = (p) => canvases.find((c) => c.panes?.includes(p)); // the canvas a card is on, when it isn't the one showing
// A terminal card that ended or was closed leaves whichever canvas it's on.
const dropTerm = (id) => { const keep = (p) => !(p.kind === "terminal" && p.id === id); orchPanes = orchPanes.filter(keep); for (const c of canvases) if (c.panes) c.panes = c.panes.filter(keep); };
const DISMISSED_KEY = "overlook:dismissed-sessions";
let dismissedSessions = (() => {
  try { return new Set(JSON.parse(localStorage.getItem(DISMISSED_KEY) || "[]")); } catch { return new Set(); }
})();
try {
  const savedBg = localStorage.getItem(CANVAS_BG_KEY);
  if (savedBg && VALID_BGS.has(savedBg)) orchBg = savedBg;
  const c = JSON.parse(localStorage.getItem(CANVAS_KEY) || "null");
  if (c) {
    orchPanes = c.panes || [];
    orchLinks = c.links || [];
    // Saved before there were several: that one canvas is "Main", as it was.
    if (Array.isArray(c.canvases) && c.canvases.some((x) => x.id === c.canvas)) { canvases = c.canvases; canvasId = c.canvas; }
    // The canvas is the default layout; a split is kept only when it was chosen after that change (layout: 2).
    orchMode = c.mode === "tile" && c.layout === 2 ? "tile" : "free";
    orchPanX = c.panX ?? 24;
    orchPanY = c.panY ?? CANVAS_TOP;
    orchZoom = c.zoom || 1;
    orchSeq = c.seq || 1;
    if (c.bg && VALID_BGS.has(c.bg)) orchBg = c.bg;
    orchMapOpen = c.map ?? true;
    // Where you were: the focused and maximized card, the split direction and divider.
    orchActive = c.active || ""; orchMax = c.max || "";
    if (c.dir) orchDir = c.dir;
    if (c.ratio) orchRatio = c.ratio;
  }
} catch {}
// The server only lets terminals talk across wires it knows (agent hand-off): send the terminal↔terminal wires and
// the cards' names whenever they change.
let wiresSent = "", wiresAt = 0;
// One id per browser, so the server keeps each open canvas's wires apart (see setWires).
const CANVAS_CLIENT = (() => { try { let id = localStorage.getItem("overlook.client"); if (!id) localStorage.setItem("overlook.client", (id = crypto.randomUUID())); return id; } catch { return crypto.randomUUID(); } })();
function syncWires(force) {
  const term = (k) => (k.startsWith("terminal:") ? k.slice(9) : "");
  // Every canvas's: the agents on the ones not showing keep talking.
  const links = allLinks(), panes = allPanes();
  const wires = links.map((l) => [term(l.a), term(l.b)]).filter(([a, b]) => a && b);
  const names = Object.fromEntries(panes.filter((p) => p.kind === "terminal").map((p) => [p.id, termName(p)]));
  // who opened whom (overlook spawn): the server forgets it on a restart, and overlook done / close need it
  const parents = Object.fromEntries(panes.filter((p) => p.kind === "terminal" && p.spawnedBy).map((p) => [p.id, p.spawnedBy]));
  // Whatever is wired to a terminal (either way round: notes, vault notes, other terminals) is context for the agent in
  // it; the server hands it over (deliverWired in tasks.ts).
  const ctx = {};
  for (const l of links) for (const [t, o] of [[l.a, l.b], [l.b, l.a]]) {
    const p = term(t) && panes.find((x) => paneKey(x) === o), add = (item) => (ctx[term(t)] ||= []).push({ key: o, name: paneLabel(p), ...item });
    if (p?.kind === "sticky") add({ text: p.text || "", ...(p.tone ? { tone: p.tone } : {}) });
    if (p?.kind === "note") add({ path: p.id });
    if (p?.kind === "terminal") add({ term: p.id });
    if (p?.kind === "browser") add({ browser: p.id, url: p.url || "" });
  }
  // Each canvas's drawing with the terminals on it: `overlook sketch` answers with the caller's own canvas.
  const sketch = canvases.map((c) => (c.id === canvasId ? [orchPanes, sketchEls] : [c.panes || [], c.sketch || []]))
    .map(([ps, els]) => {
      const live = (els || []).filter((e) => !e.isDeleted);
      return { text: sketchText(live, ps), count: live.length, freehand: live.filter((e) => e.type === "freedraw").length, terms: ps.filter((p) => p.kind === "terminal").map((p) => p.id) };
    }).filter((k) => k.text || k.count > 0);
  const body = JSON.stringify({ wires, names, ctx, sketch, parents });
  if (body === wiresSent && !force) return;
  wiresSent = body; wiresAt = Date.now();
  api("/api/canvas/wires", { client: CANVAS_CLIENT, wires, names, ctx, sketch, parents }).catch(() => { wiresSent = ""; });
}
// A TUI's window title leads with a spinner or status glyph ("✳ Fix the build"): the name is what follows it.
const termName = (p) => p.name || (terms.get(p.id)?.title || "").replace(/^[^\p{L}\p{N}]+/u, "") || (p.run ? runnerName(p.run.agent) : `Terminal ${p.shell || ""}`.trim());
// The wheel fires 60+ times a second: save once it stops, not on every step.
let saveT = 0;
const saveCanvasSoon = () => { clearTimeout(saveT); saveT = setTimeout(saveCanvas, 250); };
// Cards that pass `test` (an agent's browser cards and notes) go, from every canvas, with their wires (sweepBrowsers
// then closes the browsers' tabs).
function dropCards(test) {
  const gone = new Set(allPanes().filter(test).map(paneKey));
  if (!gone.size) return;
  const keep = (ps) => ps.filter((p) => !gone.has(paneKey(p))), keepL = (ls) => ls.filter((l) => !gone.has(l.a) && !gone.has(l.b));
  orchPanes = keep(orchPanes); orchLinks = keepL(orchLinks);
  for (const c of canvases) { if (c.panes) c.panes = keep(c.panes); if (c.links) c.links = keepL(c.links); }
}
// A browser card or note an agent opened (overlook browser open / note) goes with that agent's card, however that
// closed; a note still wired to another terminal stays: it's context there.
function leftBehind(all, links) {
  const terms = new Set(all.filter((q) => q.kind === "terminal").map(paneKey));
  const inUse = (p) => p.kind === "sticky" && links.some((l) => (l.a === paneKey(p) && terms.has(l.b)) || (l.b === paneKey(p) && terms.has(l.a)));
  return (p) => (p.kind === "browser" || p.kind === "sticky" || p.kind === "diff") && !!p.openedBy && !terms.has(`terminal:${p.openedBy}`) && !inUse(p);
}
// A card's private tabs are never written down (or restored): the saved card has its other tabs, showing one of those.
function savedPane({ ctx, ...p }) {
  if (!p.tabs?.some((t) => t.private)) return p;
  const tabs = p.tabs.filter((t) => !t.private), shown = p.tabs[p.tab]?.private ? 0 : tabs.indexOf(p.tabs[p.tab]);
  if (!tabs.length) return { ...p, tabs: [{ url: "about:blank", title: "", icon: "" }], tab: 0, url: "about:blank", title: "", icon: undefined };
  const t = tabs[Math.max(0, shown)];
  return { ...p, tabs, tab: Math.max(0, shown), url: t.url, title: t.title, icon: t.icon || undefined };
}
function saveCanvas() {
  dropCards(leftBehind(allPanes(), allLinks()));
  syncWires(); sweepBrowsers(); privateGone();
  try {
    localStorage.setItem(CANVAS_BG_KEY, orchBg);
    localStorage.setItem(CANVAS_KEY, JSON.stringify({ panes: orchPanes.map(savedPane), links: orchLinks, mode: orchMode, layout: 2, panX: orchPanX, panY: orchPanY, zoom: orchZoom, seq: orchSeq, bg: orchBg, map: orchMapOpen, active: orchActive, max: orchMax, dir: orchDir, ratio: orchRatio,
      canvas: canvasId, canvases: canvases.map((c) => (c.panes ? { ...c, panes: c.panes.map(savedPane) } : c)) }));
  } catch {}
  histNote();
}
// Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y) on the canvas: one history for the cards, their wires and the drawing, so a stroke, a
// moved card and a closed note undo in the order they happened. A snapshot per change (saveCanvas, the drawing's save);
// changes 300 ms apart or less are one step. Switching canvases starts a fresh one.
// ponytail: whole snapshots (the drawing's points included), 100 deep; diffs if a big drawing makes that heavy.
const HIST_VOL = ["ctx", "doneAt", "keep", "url", "title", "icon", "draft", "tabs", "tab", "scroll"]; // runtime state, not something you did
let histCur = null, histAt = 0, histPast = [], histNext = [];
const histNow = () => JSON.stringify({ panes: orchPanes.map((p) => Object.fromEntries(Object.entries(p).filter(([k]) => !HIST_VOL.includes(k)))), links: orchLinks, sketch: sketchEls });
// reset: this canvas's state is where its history starts
function histNote(reset) {
  if (histCur === null && !reset) return;
  const s = histNow();
  if (reset) { histPast = []; histNext = []; }
  else if (s !== histCur) {
    if (Date.now() - histAt > 300) { histPast.push(histCur); histPast.splice(0, histPast.length - 100); }
    histNext = []; histAt = Date.now();
  }
  histCur = s;
}
async function histStep(back) {
  const from = back ? histPast : histNext, to = back ? histNext : histPast;
  if (!from.length) return toast(back ? "Nothing to undo" : "Nothing to redo");
  const s = JSON.parse(from.at(-1)), keys = new Set(s.panes.map(paneKey)), gone = orchPanes.filter((p) => !keys.has(paneKey(p)));
  if (!(await closeLiveOk(gone.map(paneKey))) || from !== (back ? histPast : histNext)) return; // a canvas switch meanwhile
  from.pop(); to.push(histCur);
  for (const p of gone) if (p.kind === "terminal") termClose(p.id);
  // a card still here keeps its object (and its runtime state); one that comes back is added as it was
  const live = new Map(orchPanes.map((p) => [paneKey(p), p]));
  orchPanes = s.panes.map((p) => { const v = live.get(paneKey(p)); if (!v) return p; for (const k of Object.keys(v)) if (!HIST_VOL.includes(k)) delete v[k]; return Object.assign(v, p); });
  orchLinks = s.links;
  if (!keys.has(orchActive)) orchActive = "";
  if (!keys.has(orchMax)) orchMax = "";
  orchSelected.clear(); orchSketchSelected.clear(); updateSelectionUI();
  if (JSON.stringify(s.sketch) !== JSON.stringify(sketchEls)) {
    sketchEls = s.sketch;
    try { localStorage.setItem(SKETCH_KEY, JSON.stringify(sketchEls)); } catch {}
    if (sketchApi) sketchApi.updateScene({ elements: sketchEls, appState: { selectedElementIds: {} }, captureUpdate: "NEVER" });
    else if (sketchEls.length) mountSketch();
    paintSketchSvg();
  }
  histCur = histNow();
  saveCanvas(); orchSigs.clear(); agentsBody(); orchPaint(true); drawMap();
}
function setCanvasBg(v, silent = false) {
  orchBg = VALID_BGS.has(v) ? v : "dots";
  saveCanvas();
  applyCanvasTransform();
  paintHud($("#orch-hud"), orchMode === "free" && !orchMax);
  if (!silent) toast(`Canvas background: ${bgEntry(orchBg)[1]}`);
}
function cycleCanvasBg() {
  const idx = CANVAS_BGS.findIndex(([k]) => k === orchBg);
  const next = CANVAS_BGS[(idx + 1) % CANVAS_BGS.length][0];
  setCanvasBg(next);
}
// Canvas terminal panes: xterm.js (the terminal of VS Code) on a real PTY (/ws/pty), in the user's Ghostty colors and font.
// p.run picks what the PTY runs: { task } / { key } resumes an agent session's TUI, { agent, prompt } starts one, none = a shell.
// (ghostty-web was dropped: its WASM core corrupted rows on a column resize of a colourful screen — a prompt line per
// resize — and could fault. xterm.js reflows like a native terminal, and its DOM text stays crisp at any canvas zoom.)
let termLib, termBg = ""; // termBg: the Ghostty theme background, also the terminal window's color
const termLoad = () => (termLib ??= Promise.all([
  import("/vendor/xterm.mjs"),
  api("/api/ghostty-theme").catch(() => ({})),
  document.fonts?.load?.("16px 'JetBrainsMono Nerd Font Mono'").catch(() => {}),
]).then((r) => {
  if (!$("#xterm-css")) document.head.insertAdjacentHTML("beforeend", '<link id="xterm-css" rel="stylesheet" href="/vendor/xterm.css">');
  return r;
}).catch((e) => { termLib = null; throw e; }));
const terms = new Map(); // pane id -> { el, term, fit, ws, title, dead, dormant }
// Restored terminal cards whose PTY is not running yet (e.g. after reboot or service restart) stay dormant
// until clicked, focused, or messaged, avoiding a cold-start burst of concurrent `claude --resume` processes.
const eagerTerms = new Set();
let livePtyProbe;
const livePtyIds = () => (livePtyProbe ??= api("/api/pty")
  .then((r) => new Set((r?.sessions || []).filter((t) => t.running).map((t) => t.id)))
  .catch(() => null));
function shouldAutoConnectTerm(p, liveIds, eager) {
  if (!p) return false;
  if (eager?.has?.(p.id) || p.run?.fresh) return true;
  if (!liveIds) return true; // server probe failed: preserve eager fallback
  return liveIds.has(p.id);
}
function wakeTerm(st, p) {
  if (!st?.dormant || !p) return false;
  st.dormant = false;
  eagerTerms.add(p.id);
  st.el?.closest?.(".orch-pane")?.classList.remove("dormant");
  st.term?.reset();
  termConnect(st, p);
  return true;
}
// `at`: canvas coordinates (a right-click), or a drawn rect {x, y, w, h}: the card opens there and the view stays put.
// `extra`: more fields for the card (a name).
function newTermPane(cwd, at, extra) {
  const p = { kind: "terminal", id: `term_${Date.now()}`, shell: prefShell || "", cwd: cwd || $("#run-cwd")?.value || orchCwd || "", ...extra };
  eagerTerms.add(p.id);
  if (addAt(p, at)) { saveCanvas(); if (orchMode === "free") focusPane(paneKey(p), !!at); }
}
// Turns a pane into a terminal running the agent's own TUI, in place (same spot, size and links); a pane for a session
// that already has its terminal on the canvas just goes.
function tuiInPlace(p, run) {
  const old = paneKey(p), twin = orchPanes.find((x) => x !== p && x.kind === "terminal" && x.run && ((run.task && x.run.task === run.task) || (run.key && x.run.key === run.key)));
  if (twin) { orchPanes = orchPanes.filter((x) => x !== p); rekey(old, paneKey(twin)); if (orchActive === old) orchActive = paneKey(twin); return; }
  Object.assign(p, { kind: "terminal", id: `term_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, run });
  eagerTerms.add(p.id);
  rekey(old, paneKey(p));
  if (orchActive === old) orchActive = paneKey(p);
  if (orchMax === old) orchMax = paneKey(p);
}
function paneToTui(p, run) { tuiInPlace(p, run); saveCanvas(); orchSigs.clear(); agentsBody(); }
// A new agent is a terminal running it (in the bar's folder); one without a TUI opens a shell.
function newAgentTerm(agent, at, extra) {
  if (!S.runners?.find((r) => r.id === agent)?.tui) return newTermPane(undefined, at, extra);
  const p = { kind: "terminal", id: `term_${Date.now()}`, cwd: $("#run-cwd")?.value || orchCwd || "", run: newTuiRun(agent), ...extra };
  eagerTerms.add(p.id);
  if (addAt(p, at)) { saveCanvas(); if (orchMode === "free") focusPane(paneKey(p), !!at); }
}
const defaultAgent = () => [$("#run-agent")?.value, "claude", ...(S.runners || []).map((r) => r.id)].find((id) => S.runners?.find((r) => r.id === id)?.tui);
// A new agent TUI: claude gets --session-id up front so the pane can resume it later.
const newTuiRun = (agent, prompt, model, effort) => ({ agent, session: crypto.randomUUID(), fresh: "1", ...(prompt ? { prompt } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
function ptySocket(p, cols, rows) {
  const q = new URLSearchParams({ id: p.id, cols, rows });
  for (const [k, v] of Object.entries(p.run || { shell: p.shell })) if (v) q.set(k, v);
  if (p.cwd) q.set("cwd", p.cwd);
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ws/pty?${q}`);
  // The first prompt runs once: from now on the pane resumes its session (see ptySpec).
  ws.onopen = () => { if (p.run?.fresh) { delete p.run.fresh; delete p.run.prompt; delete p.run.model; delete p.run.effort; saveCanvas(); } };
  return [ws, q];
}
// A card opened on a canvas that isn't showing starts now all the same: the PTY outlives this socket, and the card
// attaches to it (the screen replayed) once its canvas is shown.
const termStart = (p) => { eagerTerms.add(p.id); const [ws] = ptySocket(p, 100, 30); ws.addEventListener("open", () => ws.close()); };
function termConnect(st, p) {
  const [ws, q] = ptySocket(p, st.term.cols, st.term.rows);
  ws.onmessage = (e) => st.term.write(e.data);
  const note = (m) => st.term.write(`\r\n\x1b[2m[${m}]\x1b[0m\r\n`);
  ws.onclose = async (e) => {
    if (st.ws !== ws || terms.get(p.id) !== st) return; // a restarted card has a new one under the same id
    st.ws = null;
    // The shell ended (`exit`, Ctrl+D): the card closes, like a terminal window does.
    if (e.code === 4001) {
      dropTerm(p.id);
      termClose(p.id); saveCanvas(); orchSigs.clear(); agentsBody();
      return;
    }
    // A drop after it worked (Overlook restarting, the network): reconnect quietly, like a terminal that just keeps
    // going; the server replays the screen (or resumes the session), onto a clean screen.
    if (st.opened && (st.retry ?? 0) < 6) {
      setTimeout(() => { if (terms.get(p.id) === st && !st.ws) { st.term.reset(); termConnect(st, p); } }, Math.min(8000, 400 * 2 ** ++st.retry));
      return;
    }
    // Refused (session expired or busy, agent gone): the browser can't read why, so ask.
    st.dead = true;
    const why = await fetch(`/api/pty/check?${q}`).then((r) => (r.ok ? "" : r.text())).catch(() => "");
    note(`${why || "can't reach Overlook"} · press Enter to retry`);
  };
  ws.addEventListener("open", () => { st.opened = true; st.dead = false; st.retry = 0; gitAt = 0; pollGit(); });
  st.ws = ws;
}
const termSend = (st, d) => {
  if (st.ws?.readyState === 1) st.ws.send(d);
  else if (st.dormant) { wakeTerm(st, orchPanes.find((x) => x.kind === "terminal" && terms.get(x.id) === st)); }
  // The server replays the PTY's history on connect: start from a clean screen, or everything shows twice.
  else if (st.dead && d === "\r") { st.dead = false; st.retry = 0; st.term.reset(); termConnect(st, orchPanes.find((x) => x.kind === "terminal" && terms.get(x.id) === st)); }
};

function termClose(id) {
  eagerTerms.delete(id);
  const st = terms.get(id);
  // no st: a card on a canvas not shown since the page loaded; its PTY runs all the same
  if (st) { terms.delete(id); st.ws?.close(); st.ro?.disconnect(); st.term?.dispose(); }
  diffStates.delete(id);
  return api("/api/pty/close", { id }).then((r) => {
    if (r?.worktree?.dirty) toast(r.worktree.note);
    return r;
  }).catch(() => {});
}
// What a terminal pane shows (its rendered screen plus recent scrollback), as plain text for linked context.
function termText(id, max = 80) {
  const b = terms.get(id)?.term?.buffer?.active;
  if (!b) return "";
  const out = [];
  for (let i = Math.max(0, b.length - 400); i < b.length; i++) out.push(b.getLine(i)?.translateToString(true) ?? "");
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim().split("\n").slice(-max).join("\n");
}
// The composer under an agent terminal: pasted (bracketed, so a multi-line prompt stays one message), then Enter.
function termPrompt(id, text) {
  const st = terms.get(id);
  if (!st?.ws || st.ws.readyState !== 1) return false;
  st.term.paste(text);
  setTimeout(() => termSend(st, "\r"), 60);
  return true;
}
// An idle agent session opens as the agent's own TUI (a terminal card), like in Maestri; one that is running
// somewhere else keeps the read-only transcript card. Returns false when it isn't a TUI case.
function openTui(item) {
  const run = fleetItems().find((x) => x.kind === item.kind && x.id === item.id)?.tui;
  if (!run) return false;
  const mine = (p) => p.kind === "terminal" && p.run && ((run.task && p.run.task === run.task) || (run.key && p.run.key === run.key));
  showCanvasOf(mine);
  const have = orchPanes.find(mine);
  if (have) { focusPane(paneKey(have)); return true; }
  if (!makeRoom()) return true;
  const id = `term_${Date.now()}`;
  eagerTerms.add(id);
  addPane({ kind: "terminal", id, run });
  saveCanvas();
  return true;
}
// Brings a card into view (centered on the free canvas, at the current zoom), focuses it and flashes it.
// stay: the card is already where you look (opened at a right-click): focus it without moving the view.
// Maximize a card, or put it back. On the free canvas it grows from its spot to the whole canvas and shrinks back there:
// one layout change at each end, a transform and a clip in between (FLIP). The card is laid out at the full size from
// the start, scaled and clipped down to its spot, so nothing inside it stretches; its terminal or page keeps its size
// while it moves (.max-anim holds their fit) and resizes once, when it lands.
// The motion scale of app.css (--ease, --t3, --t4), for the animations made here (Web Animations take no CSS var)
const EASE = "cubic-bezier(.32, .72, 0, 1)", T3 = 300, T4 = 500;
let maxHeldT = 0;
function toggleMax(k) {
  const plane = $("#orch-plane"), canvas = $("#orch-canvas"), p = orchPanes.find((x) => paneKey(x) === k);
  const card = plane?.querySelector(`.orch-pane[data-key="${CSS.escape(k)}"]`), going = orchMax !== k;
  const set = () => { orchMax = going ? k : ""; orchActive = k; orchSigs.clear(); agentsBody(); };
  if (!card || !p || !canvas || orchMode !== "free" || calm.matches || p.collapsed || (going && orchMax) || card.classList.contains("max-anim")) return set();
  const z = orchZoom, rad = getComputedStyle(card).borderTopLeftRadius;
  let M, w = card.offsetWidth, h = card.offsetHeight;
  if (going) {
    // the full size: the canvas inside the padding a maximized card gets
    const r = canvas.getBoundingClientRect(), W = canvas.clientWidth, H = canvas.clientHeight;
    canvas.classList.add("tiled");
    const cs = getComputedStyle(canvas), pad = (s) => parseFloat(cs[`padding${s}`]) || 0;
    M = { left: r.left + canvas.clientLeft + pad("Left"), top: r.top + canvas.clientTop + pad("Top"), width: W - pad("Left") - pad("Right"), height: H - pad("Top") - pad("Bottom") };
    canvas.classList.remove("tiled");
  } else M = card.getBoundingClientRect();
  // a page keeps its picture at the size it has until a frame comes at the new one (draw() lets go)
  clearTimeout(maxHeldT);
  card.querySelectorAll(".orch-br-view canvas").forEach((c) => { c.style.setProperty("--hw", `${c.offsetWidth}px`); c.style.setProperty("--hh", `${c.offsetHeight}px`); c.classList.add("held"); });
  card.classList.add("max-anim");
  if (!going) { set(); w = p.w; h = p.h; } // back on the canvas, the others with it (they fade in below)
  orchActive = k;
  plane.querySelectorAll(".orch-pane").forEach((n) => n.classList.toggle("active", n === card));
  const O = plane.getBoundingClientRect(), L = (M.left - O.left) / z, T = (M.top - O.top) / z;
  Object.assign(card.style, { left: `${L}px`, top: `${T}px`, width: `${M.width}px`, height: `${M.height}px` });
  const atSpot = { transformOrigin: "0 0", transform: `translate(${p.x - L}px, ${p.y - T}px)`, clipPath: `inset(0 ${M.width - w}px ${M.height - h}px 0 round ${rad})` };
  const atMax = { transformOrigin: "0 0", transform: `scale(${1 / z})`, clipPath: `inset(0 round ${rad})` };
  const opt = { duration: T3, easing: EASE };
  const rest = [...plane.children].filter((n) => n !== card);
  rest.forEach((n) => n.animate([{ opacity: 1 }, { opacity: 0 }], { ...opt, direction: going ? "normal" : "reverse", fill: going ? "forwards" : "none" }));
  const a = card.animate(going ? [atSpot, atMax] : [atMax, atSpot], { ...opt, fill: "forwards" });
  a.onfinish = () => {
    card.classList.remove("max-anim");
    if (going) set(); // the card takes the whole canvas; the others go
    else Object.assign(card.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px` });
    a.cancel(); // same task as the layout change: no frame shows between them
    if (p.kind === "terminal") terms.get(p.id)?.fit?.fit();
    brs.get(p.id)?.fit?.();
    maxHeldT = setTimeout(() => card.querySelectorAll("canvas.held").forEach((c) => c.classList.remove("held")), 1000); // no new frame came
  };
}
// Arrange and the spawn tree move cards (slidePanes): each slides from its old box to its new one (FLIP), laid out once
// at the larger of the two sizes and clipped from the old size to the new, so nothing inside stretches or refits on the
// way (.max-anim holds a terminal's or page's fit, and orchPaint leaves its box alone); the real box is set as it lands.
// A browser card takes its new size at once and slides: its page resizes once, not at a passing size and again on landing.
function slideCard(card, [x, y, w, h], p) {
  if (p.kind === "browser") [w, h] = [p.w, p.h];
  const W = Math.max(w, p.w), H = Math.max(h, p.h), rad = getComputedStyle(card).borderTopLeftRadius;
  const clip = (cw, ch) => (card.classList.contains("collapsed") ? "none" : `inset(0 ${W - cw}px ${H - ch}px 0 round ${rad})`);
  card.classList.add("max-anim");
  Object.assign(card.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${W}px`, height: `${H}px` });
  const a = card.animate([{ transform: `translate(${x - p.x}px, ${y - p.y}px)`, clipPath: clip(w, h) }, { transform: "none", clipPath: clip(p.w, p.h) }], { duration: T4, easing: EASE, fill: "forwards" });
  a.onfinish = () => {
    card.classList.remove("max-anim");
    Object.assign(card.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px` });
    a.cancel(); // same task as the layout change: no frame shows between them
    if (p.kind === "terminal") terms.get(p.id)?.fit?.fit();
    brs.get(p.id)?.fit?.();
  };
}
// Minimize rolls a card up into its title bar and Expand rolls it back down: a clip on the card as laid out expanded.
function foldPane(p, apply) {
  const card = $("#orch-plane")?.querySelector(`.orch-pane[data-key="${CSS.escape(paneKey(p))}"]`);
  if (!card || calm.matches || card.classList.contains("max-anim")) return apply();
  const rad = getComputedStyle(card).borderTopLeftRadius, folding = !p.collapsed;
  if (folding) {
    if (card.dataset.folding) return; // already rolling up
    card.dataset.folding = "";
    const full = card.offsetHeight;
    card.classList.add("collapsed"); const bar = card.offsetHeight; card.classList.remove("collapsed");
    const a = card.animate([{ clipPath: `inset(0 round ${rad})` }, { clipPath: `inset(0 0 ${full - bar}px 0 round ${rad})` }], { duration: T3, easing: EASE, fill: "forwards" });
    a.onfinish = () => { delete card.dataset.folding; apply(); a.cancel(); };
  } else {
    const bar = card.offsetHeight;
    apply();
    const full = card.offsetHeight;
    card.animate([{ clipPath: `inset(0 0 ${full - bar}px 0 round ${rad})` }, { clipPath: `inset(0 round ${rad})` }], { duration: T3, easing: EASE });
  }
}
function focusPane(k, stay = false) {
  const p = orchPanes.find((x) => paneKey(x) === k);
  if (!p) return;
  orchActive = k;
  if (orchMax) orchMax = k;
  const r = $("#orch-canvas")?.getBoundingClientRect();
  if (!stay && orchMode === "free" && !orchMax && r && typeof p.x === "number") {
    const { z } = viewGoal();
    glideView(r.width / 2 - (p.x + p.w / 2) * z, CANVAS_TOP + (r.height - CANVAS_TOP) / 2 - (p.y + p.h / 2) * z, z);
  }
  saveCanvas(); orchSigs.clear(); orchPaint(true);
  setTimeout(() => {
    const card = flashCard(k);
    const st = p.kind === "terminal" && terms.get(p.id);
    if (st?.term) st.term.focus(); else card?.querySelector(".orch-msg:not([disabled])")?.focus();
  }, 60);
}
// Every path that drops a terminal pane (replace, split, cap, routine…) ends here: its PTY must not live on unseen.
function reapTerms() {
  const all = allPanes();
  for (const id of [...terms.keys()]) if (!all.some((p) => p.kind === "terminal" && p.id === id)) termClose(id);
}

function bindTerminalKeys(st, p) {
  // Ctrl+Shift+C always copies; Ctrl+C copies when text is selected, otherwise stays the shell's interrupt (\x03).
  // Ctrl+V and Ctrl+Shift+V paste.
  // Returning false from attachCustomKeyEventHandler skips xterm's ^V without calling preventDefault(), so the
  // browser fires its own paste event once (no double paste alongside readText, no permission prompt, works over
  // HTTP too). If no paste event fires (e.g. Ctrl+Shift+V in Firefox/macOS), setTimeout(0) falls back to readText().
  // On Ctrl+V with no text (e.g. an image for Claude Code), forward ^V (\x16) to the PTY.
  const copySel = (sel) => {
    if (navigator.clipboard?.writeText) { navigator.clipboard.writeText(sel).catch(() => {}); return; }
    // Plain HTTP contexts (e.g. Tailnet) lack navigator.clipboard; execCommand works synchronously in keydown.
    const ta = document.createElement("textarea");
    ta.value = sel;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand?.("copy"); } catch {}
    ta.remove();
    st.term.focus?.();
  };
  // OSC 52: a program in the terminal (Claude Code copying a selection, tmux, vim) sets the clipboard through it.
  // Writes only: a "?" query, a program asking to read your clipboard, gets no answer.
  st.term.parser.registerOscHandler(52, (data) => {
    const b64 = data.slice(data.indexOf(";") + 1);
    if (b64 && b64 !== "?") try { copySel(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))); } catch {}
    return true;
  });
  let pasteSeq = 0, ctrlVPending = false;
  st.el.addEventListener("paste", (e) => {
    pasteSeq++;
    const text = e.clipboardData?.getData("text/plain") || "";
    const sendRaw = !text && ctrlVPending;
    ctrlVPending = false;
    if (!text) {
      e.preventDefault();
      e.stopPropagation();
      if (sendRaw) termSend(st, "\x16");
    }
  }, true);
  st.term.attachCustomKeyEventHandler((e) => {
    // Delete closes the card on the free canvas (after the confirm), even while typing in it: the shell loses forward-delete.
    if (e.type === "keydown" && e.key === "Delete" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && orchMode === "free" && !orchMax) {
      const k = paneKey(p);
      if (!orchSelected.has(k)) { orchSelected.clear(); orchSelected.add(k); updateSelectionUI(); }
      deleteSelectedPanes();
      return false;
    }
    const isMac = /Mac|iPhone|iPad/i.test(navigator?.platform || navigator?.userAgent || "");
    const macCmd = isMac && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
    if (e.type !== "keydown") return true;
    if (!macCmd && (!e.ctrlKey || e.altKey || e.metaKey)) return true;
    if (e.code === "KeyC") {
      const sel = st.term.getSelection();
      if (!macCmd && !e.shiftKey && !sel) return true;
      e.preventDefault();
      e.stopPropagation();
      if (sel) {
        copySel(sel);
        if (macCmd || !e.shiftKey) st.term.clearSelection?.();
      }
      return false;
    }
    if (e.code === "KeyV") {
      const seq = pasteSeq, raw = !macCmd && !e.shiftKey;
      ctrlVPending = raw;
      setTimeout(() => {
        if (pasteSeq !== seq || terms.get(p.id) !== st || !st.term) return;
        ctrlVPending = false;
        if (navigator.clipboard?.readText) {
          navigator.clipboard.readText()
            .then((t) => {
              if (terms.get(p.id) !== st || !st.term) return;
              if (t) st.term.paste(t);
              else if (raw) termSend(st, "\x16");
            })
            .catch(() => { if (raw) termSend(st, "\x16"); else toast("The browser didn't allow reading the clipboard"); });
        } else if (raw) termSend(st, "\x16");
      }, 0);
      return false;
    }
    return true;
  });
}

async function mountTerminalPane(card, p) {
  const feed = card.querySelector(".orch-feed");
  if (!feed) return;
  let st = terms.get(p.id);
  if (!st) {
    st = { el: document.createElement("div") };
    st.el.className = "orch-term-view";
    terms.set(p.id, st);
    st.ready = termLoad().then(([x, look]) => {
      if (terms.get(p.id) !== st) return; // closed while loading
      const theme = look.theme || {};
      termBg = theme.background || termBg;
      if (termBg) st.el.closest(".orch-pane")?.style.setProperty("--win-bg", termBg);
      st.font0 = Math.round((look.fontSize || 12) * 4 / 3); // Ghostty sizes are points; its default is 12
      st.term = new x.Terminal({
        // Ghostty ships JetBrains Mono plus Nerd Font symbols built in; a browser needs them installed (prompt icons).
        fontFamily: `${look.fontFamily ? `"${look.fontFamily}", ` : ""}"JetBrainsMono Nerd Font Mono", "JetBrains Mono", "Symbols Nerd Font Mono", monospace`,
        fontSize: p.fontSize || st.font0, // p.fontSize: this card's own size, from its right-click menu
        cursorStyle: ["block", "underline"].includes(look.cursorStyle) ? look.cursorStyle : "bar", // Ghostty shows a bar at a prompt
        cursorBlink: false, scrollback: 10000, allowProposedApi: true,
        // The card paints the window (95% over a blur, like Ghostty under Hyprland): the terminal itself is see-through.
        allowTransparency: true, theme: { ...theme, background: "#00000000" },
      });
      // Fit: as many whole cells as the box holds inside xterm's padding. (FitAddon also kept 14px for a scrollbar, but
      // xterm 6's scrollbar floats over the text: that left a wide empty band on the right.)
      // The space left over by whole cells is shared out evenly around them, like Ghostty's balanced padding.
      const PX = 12, PY = 10;
      st.fit = { fit: () => {
        const cell = st.term?._core?._renderService?.dimensions?.css?.cell;
        // a hidden box (minimized card, maximized neighbour) measures 0: keep the size, or the PTY shrinks to 2x1 and
        // the scrollback rewraps to 2 columns for good
        if (!cell?.width || !cell?.height || !st.term.element || !st.el.clientWidth || !st.el.clientHeight || st.el.closest(".max-anim")) return;
        const w = st.el.clientWidth - 2 * PX, h = st.el.clientHeight - 2 * PY;
        const cols = Math.max(2, Math.floor(w / cell.width)), rows = Math.max(1, Math.floor(h / cell.height));
        const rx = Math.max(0, w - cols * cell.width) / 2, ry = Math.max(0, h - rows * cell.height) / 2;
        st.term.element.style.padding = `${PY + Math.floor(ry)}px ${PX + Math.ceil(rx)}px ${PY + Math.ceil(ry)}px ${PX + Math.floor(rx)}px`;
        if (cols !== st.term.cols || rows !== st.term.rows) st.term.resize(cols, rows);
      } };
      st.term.open(st.el);
      // The canvas zooms with a CSS scale: xterm turns a click into a cell from the scaled box but unscaled cells, so at
      // 60% a click landed rows below the pointer. Its mouse service (selection, links, mouse reporting) gets the point
      // mapped back into the terminal's own units first.
      // ponytail: xterm's private _mouseService; if an update renames it, clicks are off at zoom again, nothing breaks.
      const ms = st.term._core?._mouseService;
      if (ms) {
        const unscaled = (e, el) => {
          const r = el.getBoundingClientRect(), k = el.offsetWidth ? r.width / el.offsetWidth : 1;
          return Math.abs(k - 1) < 1e-3 ? e : { clientX: r.left + (e.clientX - r.left) / k, clientY: r.top + (e.clientY - r.top) / k };
        };
        const coords = ms.getCoords.bind(ms), report = ms.getMouseReportCoords.bind(ms);
        ms.getCoords = (e, el, ...rest) => coords(unscaled(e, el), el, ...rest);
        ms.getMouseReportCoords = (e, el) => report(unscaled(e, el), el);
      }
      st.fit.fit();
      // Resize once the size settles (end of a drag), not every frame: each resize is a SIGWINCH and a prompt redraw.
      st.ro = new ResizeObserver(() => { clearTimeout(st.rt); st.rt = setTimeout(() => st.fit?.fit(), 70); });
      st.ro.observe(st.el);
      document.fonts?.ready.then(() => st.fit?.fit()); // cell size changes when the real font arrives
      st.term.onData((d) => termSend(st, d));
      st.term.onResize(({ cols, rows }) => termSend(st, "\0" + JSON.stringify({ cols, rows })));
      st.term.onTitleChange((t) => { if (!t) return; st.title = t; syncWires(); });
      bindTerminalKeys(st, p);
      st.term.attachCustomWheelEventHandler((e) => !(e.ctrlKey || e.altKey));
      // Which card has the keyboard: a ring and a blinking cursor on that one only.
      st.el.addEventListener("pointerdown", () => {
        if (st.dormant) wakeTerm(st, allPanes().find((x) => x.kind === "terminal" && x.id === p.id) || p);
      });
      st.el.addEventListener("focusin", () => {
        const pane = st.el.closest(".orch-pane");
        if (pane) {
          pane.classList.add("typing", "active");
          orchActive = pane.dataset.key || paneKey(p);
          $("#orch-plane")?.querySelectorAll(".orch-pane").forEach((n) => { if (n !== pane) n.classList.remove("active"); });
        }
        st.term.options.cursorBlink = true;
        if (!st.dormant) termSend(st, "\0" + JSON.stringify({ cols: st.term.cols, rows: st.term.rows })); // the phone may have resized the PTY meanwhile
      });
      st.el.addEventListener("focusout", () => { st.el.closest(".orch-pane")?.classList.remove("typing"); st.term.options.cursorBlink = false; });
    });
  }
  if (st.el.parentNode !== feed) { feed.innerHTML = ""; feed.appendChild(st.el); }
  try { await st.ready; } catch { if (terms.get(p.id) === st) terms.delete(p.id); return; } // load failed: the next paint retries
  if (terms.get(p.id) !== st || !st.term) return; // closed while loading
  st.fit.fit();
  if (!st.ws && !st.dormant) {
    const live = eagerTerms.has(p.id) || p.run?.fresh ? null : await livePtyIds();
    if (terms.get(p.id) !== st || !st.term || st.ws) return;
    if (shouldAutoConnectTerm(p, live, eagerTerms)) {
      termConnect(st, p);
    } else {
      st.dormant = true;
      st.el.closest(".orch-pane")?.classList.add("dormant");
      const who = p.run ? runnerName(p.run.agent || p.agent) || "agent" : "shell";
      st.term.write(`\x1b[2m[sleeping to save RAM · click or press Enter to resume ${who}]\x1b[0m\r\n`);
    }
  }
  if (!st.mounted) {
    st.mounted = true;
    if (orchActive === paneKey(p) && !document.activeElement?.closest?.(".orch-talk, input, textarea:not(.xterm-helper-textarea)")) st.term.focus();
  }
}

let termList = [], shellList = [], prefTerm = "", prefShell = "";
try { prefTerm = localStorage.getItem("overlook.terminal") || ""; } catch {}
try { prefShell = localStorage.getItem("overlook.shell") || ""; } catch {}

async function loadTerminals() {
  try {
    const data = await api("/api/terminals");
    termList = data.terminals || [];
    shellList = data.shells || [];
    if (!prefTerm) prefTerm = data.defaultTerminal || (termList[0]?.id || "ghostty");
    if (!prefShell) prefShell = data.defaultShell || "";
  } catch {}
}

function updateSelectionUI() {
  const plane = $("#orch-plane");
  if (plane) {
    plane.querySelectorAll(".orch-pane").forEach((n) => {
      n.classList.toggle("selected", orchSelected.has(n.dataset.key));
    });
  }
  const liveSk = liveSketchEls(), liveIds = new Set(liveSk.map((x) => x.id));
  for (const id of [...orchSketchSelected]) if (!liveIds.has(id)) orchSketchSelected.delete(id);
  const selBox = $("#orch-sketch-sel");
  if (selBox) {
    const showBox = !sketchOn && orchMode === "free" && !orchMax && orchSketchSelected.size > 0;
    const b = showBox ? sketchBoundsOf(orchSketchSelected, liveSk) : null;
    if (b) {
      const pad = 10;
      selBox.hidden = false;
      selBox.style.left = `${b.x - pad}px`;
      selBox.style.top = `${b.y - pad}px`;
      selBox.style.width = `${Math.max(16, b.w + pad * 2)}px`;
      selBox.style.height = `${Math.max(16, b.h + pad * 2)}px`;
      selBox.style.transform = "";
    } else {
      selBox.hidden = true;
      selBox.style.transform = "";
    }
  }
  const total = orchSelected.size + orchSketchSelected.size;
  const showSel = total > 1 || orchSketchSelected.size > 0;
  const badge = $("#orch-sel-cnt"), delBtn = $("#orch-del-sel");
  if (badge) {
    badge.hidden = !showSel;
    badge.textContent = `${total} selected`;
  }
  if (delBtn) delBtn.hidden = !showSel;
}
// Closing a terminal pane stops what runs in it (a shell, a claude session mid-turn): ask first.
async function closeLiveOk(keys) {
  const n = keys.map((k) => orchPanes.find((p) => paneKey(p) === k)).filter((p) => p?.kind === "terminal").length; // its PTY may run with the socket down
  return !n || askOk(n === 1 ? "Close this terminal?" : `Close ${n} terminals?`, `What runs in ${n === 1 ? "it" : "them"} will be stopped.`, n === 1 ? "Close terminal" : `Close ${n} terminals`);
}
// The app's own confirm: the browser's confirm() is unstyled and drops full screen. Enter confirms, Esc cancels.
function askOk(msg, sub, ok) {
  const d = $("#ask");
  $("#ask-msg").textContent = msg; $("#ask-sub").textContent = sub; $("#ask-ok").textContent = ok;
  d.returnValue = ""; d.showModal(); $("#ask-ok").focus();
  return new Promise((res) => d.addEventListener("close", () => res(d.returnValue === "ok"), { once: true }));
}
async function deleteSelectedPanes() {
  if (!orchSelected.size && !orchSketchSelected.size) return;
  if (orchSelected.size && !(await closeLiveOk([...orchSelected]))) return;
  const paneCount = orchSelected.size;
  const skCount = orchSketchSelected.size;
  if (skCount) {
    const live = liveSketchEls(), drop = sketchExpandIds(orchSketchSelected, live);
    const next = live.filter((el) => !drop.has(el.id));
    orchSketchSelected.clear();
    commitSketchEls(next, { syncApi: true, noteHist: !paneCount });
  }
  if (paneCount) {
    for (const k of orchSelected) {
      const pane = orchPanes.find((p) => paneKey(p) === k);
      if (pane && pane.kind === "terminal") termClose(pane.id);
    }
    orchPanes = orchPanes.filter((p) => !orchSelected.has(paneKey(p)));
    orchLinks = orchLinks.filter((l) => !orchSelected.has(l.a) && !orchSelected.has(l.b));
    if (orchSelected.has(orchActive)) orchActive = orchPanes[0] ? paneKey(orchPanes[0]) : "";
    orchSelected.clear();
    updateSelectionUI();
    toast(skCount
      ? `Removed ${paneCount} card${paneCount > 1 ? "s" : ""} and ${skCount} drawing element${skCount > 1 ? "s" : ""}`
      : `Closed ${paneCount} selected pane${paneCount > 1 ? "s" : ""}`);
    saveCanvas();
    orchSigs.clear();
    agentsBody();
    orchPaint(true);
  } else {
    updateSelectionUI();
    toast(`Deleted ${skCount} drawing element${skCount > 1 ? "s" : ""}`);
  }
}


// Lazily mount #cwd-pop on document.body so re-rendering the agents shell (including desktop mode) never destroys it.
function ensureCwdPop() {
  let pop = $("#cwd-pop");
  if (!pop) {
    pop = document.createElement("div");
    pop.className = "cwd-pop";
    pop.id = "cwd-pop";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "Choose a folder");
    pop.hidden = true;
    document.body.appendChild(pop);
  } else if (pop.parentElement !== document.body) {
    document.body.appendChild(pop);
  }
  return pop;
}
function closeCwdPop(restoreFocus = true) {
  const wasOpen = cwdOpen;
  cwdOpen = false;
  cwdPaneKey = "";
  cwdNotice = "";
  cwdLoading = false;
  document.querySelectorAll('[data-act="cwd-open"][aria-expanded]').forEach((b) => b.removeAttribute("aria-expanded"));
  const pop = $("#cwd-pop");
  if (pop && !pop.hidden) {
    pop.classList.add("out");
    clearTimeout(cwdHideTimer);
    cwdHideTimer = setTimeout(() => {
      if (!cwdOpen) { pop.hidden = true; pop.classList.remove("out"); }
    }, 150);
  }
  if (wasOpen && restoreFocus) sheetCwd();
}
// Candidate ancestor paths to try if a saved/stale folder no longer exists on disk.
function cwdFallbacks(raw) {
  const out = [];
  const add = (p) => { if (p != null && !out.includes(p)) out.push(p); };
  let cur = String(raw || "").trim();
  if (cur.length > 1 && cur !== "~/") cur = cur.replace(/\/+$/, "");
  if (cur === "~/") cur = "~";
  while (cur) {
    add(cur);
    const i = cur.lastIndexOf("/");
    if (i < 0) break;
    cur = i === 0 ? (cur === "/" ? "" : "/") : cur.slice(0, i);
  }
  add("~/dev");
  add("~");
  add("");
  return out;
}
// Split a short path (~/dev/app or /mnt/data) into clickable breadcrumb segments.
function cwdCrumbs(shortPath) {
  const s = String(shortPath || "").trim();
  if (!s) return [];
  if (s === "~") return [{ label: "~", path: "~", home: true }];
  if (s === "/") return [{ label: "/", path: "/" }];
  if (s.startsWith("~/")) {
    const parts = s.slice(2).split("/").filter(Boolean);
    const list = [{ label: "~", path: "~", home: true }];
    let acc = "~";
    for (const seg of parts) { acc += `/${seg}`; list.push({ label: seg, path: acc }); }
    return list;
  }
  const parts = s.split("/").filter(Boolean);
  const list = s.startsWith("/") ? [{ label: "/", path: "/" }] : [];
  let acc = s.startsWith("/") ? "" : "";
  for (const seg of parts) { acc = s.startsWith("/") ? `${acc}/${seg}` : (acc ? `${acc}/${seg}` : seg); list.push({ label: seg, path: acc }); }
  return list;
}
// `start`: the popover is opening here (an empty field, Recent shown while you stay in this folder).
async function loadCwdBrowser(path = cwdBrowse, start = false) {
  const seq = ++cwdLoadSeq;
  const req = path || "~/dev";
  cwdLoading = true;
  if (start) {
    cwdPath.key = null; cwdQuery = ""; cwdIdx = 0; cwdNotice = "";
    const inp = $("#cwd-q"); if (inp) inp.value = "";
  }
  if (cwdOpen) paintCwdPop();
  let d = await api(`/api/dirs?path=${encodeURIComponent(req)}`).catch(() => null);
  let fellBack = false;
  if (!d) {
    cwdStale.add(shortCwd(req));
    if (start || !cwdData) {
      for (const cand of cwdFallbacks(req)) {
        if (cand === req) continue;
        const next = await api(cand ? `/api/dirs?path=${encodeURIComponent(cand)}` : "/api/dirs").catch(() => null);
        if (next) { d = next; fellBack = true; break; }
      }
    }
  }
  if (seq !== cwdLoadSeq) return;
  cwdLoading = false;
  if (d) {
    cwdBrowse = d.short || d.path || "~/dev";
    cwdData = d;
    cwdNotice = fellBack ? `${shortCwd(req)} not found — showing ${d.short}` : "";
  } else if (cwdData) {
    cwdNotice = `${shortCwd(req)} was not found`;
  } else {
    cwdNotice = "Could not load folders";
  }
  if (start) cwdStart = cwdData?.short ?? "";
  paintCwdPop();
}
// A typed path completes like a shell: "~/dev/pla" lists ~/dev (fetched live) filtered by "pla".
// cwdSplit: [the folder to list, what Tab keeps before the name, the partial name].
const cwdSplit = (v) => { const i = v.lastIndexOf("/"); return i < 0 ? [v, `${v}/`, ""] : [v.slice(0, i) || "/", v.slice(0, i + 1), v.slice(i + 1)]; };
const isCwdPath = (v) => /^[~/]/.test(v);
let cwdPath = { key: null, data: null }, cwdPathT = 0;
function cwdPathLoad() {
  const v = cwdQuery.trim();
  if (!isCwdPath(v)) return;
  const [d] = cwdSplit(v);
  clearTimeout(cwdPathT);
  if (d === cwdPath.key) return;
  cwdPathT = setTimeout(async () => {
    const data = await api(`/api/dirs?path=${encodeURIComponent(d)}`).catch(() => null);
    if (cwdSplit(cwdQuery.trim())[0] !== d) return; // typed on meanwhile
    cwdPath = { key: d, data }; cwdIdx = 0; paintCwdPop();
  }, 120);
}
let lastCwdBtn = null;
// The popover opens under the button that asked for it (or above it when near the bottom), clamped to viewport space.
function placeCwdPop(btn = lastCwdBtn) {
  const pop = ensureCwdPop();
  if (!pop || pop.hidden) return;
  const target = btn && btn.isConnected ? btn : $("#run-cwd-btn");
  if (!target) return;
  const br = target.getBoundingClientRect?.() ?? { left: target.x, right: target.x, top: target.y, bottom: target.y, width: 0 };
  const w = Math.min(440, window.innerWidth - 24);
  pop.style.width = `${w}px`;
  const spaceBelow = window.innerHeight - br.bottom - 18;
  const spaceAbove = br.top - 18;
  const placeBelow = spaceBelow >= 280 || spaceBelow >= spaceAbove;
  const avail = Math.max(200, Math.min(460, Math.floor(placeBelow ? spaceBelow : spaceAbove)));
  pop.style.maxHeight = `${avail}px`;
  pop.dataset.side = placeBelow ? "bottom" : "top";
  const h = Math.min(pop.offsetHeight || 340, avail);
  let left = br.left + (br.width / 2) - (w / 2);
  left = Math.max(12, Math.min(left, window.innerWidth - w - 12));
  const top = placeBelow ? Math.min(br.bottom + 6, window.innerHeight - h - 12) : Math.max(12, br.top - h - 6);
  pop.style.position = "fixed";
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
  pop.style.right = "auto";
  pop.style.bottom = "auto";
  pop.style.zIndex = "1005";
}
function syncCwdActive() {
  const list = $("#cwd-list");
  if (!list) return;
  const rows = list.querySelectorAll(".cwd-row");
  rows.forEach((row, i) => {
    const on = i === cwdIdx;
    row.classList.toggle("on", on);
    row.setAttribute("aria-selected", String(on));
  });
  list.querySelector(".cwd-row.on")?.scrollIntoView({ block: "nearest" });
}
const cwdVaultRoot = () => cwdData?.roots?.find((r) => r.label === "Vault") || null;
const cwdIsVault = () => { const vr = cwdVaultRoot(); return !!(vr && cwdData?.path === vr.path); };
const cwdCurrentPick = () => (cwdIsVault() ? "" : (cwdData?.short || ""));
// Spotlight/Finder-inspired folder picker: search/path input, interactive breadcrumbs + "Use", quick places, grouped list.
function paintCwdPop() {
  const pop = ensureCwdPop();
  if (!cwdOpen) {
    if (!pop.hidden) { pop.hidden = true; pop.classList.remove("out"); }
    sheetCwd();
    return;
  }
  clearTimeout(cwdHideTimer);
  pop.classList.remove("out");
  pop.hidden = false;
  if (!pop.querySelector("#cwd-q")) {
    pop.innerHTML = `<div class="cwd-head">
        <span class="cwd-search-ic">${icon("search", 14)}</span>
        <input id="cwd-q" class="cwd-q" type="text" autocomplete="off" spellcheck="false" placeholder="Filter folders or type ~/path…" aria-label="Filter folders or type a path">
        <button type="button" class="cwd-clear" id="cwd-clear" data-act="cwd-clear" title="Clear filter" aria-label="Clear filter" hidden>${icon("x", 12)}</button>
      </div>
      <div class="cwd-bar" id="cwd-bar"></div>
      <div class="cwd-places" id="cwd-places"></div>
      <div class="cwd-notice" id="cwd-notice" hidden></div>
      <div class="cwd-list" id="cwd-list" role="listbox"></div>
      <div class="cwd-foot" id="cwd-foot"></div>`;
    pop.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); closeCwdPop(); }
    };
    const inp = pop.querySelector("#cwd-q");
    inp.oninput = () => { cwdQuery = inp.value; cwdIdx = 0; cwdNotice = ""; cwdPathLoad(); paintCwdPop(); };
    inp.onkeydown = (e) => {
      const it = cwdItems[cwdIdx], v = inp.value.trim();
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeCwdPop(); }
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); e.stopPropagation();
        if (!cwdItems.length) return;
        cwdIdx = (cwdIdx + (e.key === "ArrowDown" ? 1 : -1) + cwdItems.length) % cwdItems.length;
        syncCwdActive();
      } else if (e.key === "Enter") {
        e.preventDefault(); e.stopPropagation();
        if (it) pickCwd(it.path);
        else if (isCwdPath(v)) cwdGo(v);
        else if (!v && cwdData) pickCwd(cwdCurrentPick());
      } else if (e.key === "Tab" && it?.fill) { e.preventDefault(); e.stopPropagation(); inp.value = it.fill; inp.oninput(); }
      else if (e.key === "Tab" && it?.nav && !isCwdPath(v)) { e.preventDefault(); e.stopPropagation(); cwdGo(it.nav); }
      else if (e.key === "Tab") { e.preventDefault(); e.stopPropagation(); }
      else if (e.key === "ArrowRight" && inp.selectionStart === inp.value.length && inp.selectionEnd === inp.value.length) {
        if (it?.fill) { e.preventDefault(); e.stopPropagation(); inp.value = it.fill; inp.oninput(); }
        else if (it?.nav && !isCwdPath(v)) { e.preventDefault(); e.stopPropagation(); cwdGo(it.nav); }
      } else if ((e.key === "Backspace" || e.key === "ArrowLeft") && !inp.value && cwdData?.parent) {
        e.preventDefault(); e.stopPropagation(); cwdGo(cwdData.parent);
      }
    };
  }
  const clearBtn = $("#cwd-clear");
  if (clearBtn) clearBtn.hidden = !cwdQuery;
  const noticeEl = $("#cwd-notice");
  if (noticeEl) {
    noticeEl.hidden = !cwdNotice;
    if (cwdNotice) noticeEl.textContent = cwdNotice;
  }

  const vaultRoot = cwdVaultRoot();
  const isVaultCur = cwdIsVault();

  // Interactive breadcrumb bar + Up + "Use" button
  const pv = isCwdPath(cwdQuery.trim()) && cwdSplit(cwdQuery.trim());
  const pd = pv && cwdPath.key === pv[0] ? cwdPath.data : undefined;
  const bar = $("#cwd-bar");
  const activeShort = pv ? (pd?.short ?? pv[0]) : (cwdData?.short ?? cwdBrowse);
  const crumbs = cwdCrumbs(activeShort);
  const useTarget = pv && pd && !pv[2] ? pd.short : cwdCurrentPick();
  if (bar) {
    bar.innerHTML = `<button type="button" class="cwd-up" data-act="cwd-nav" data-path="${esc(cwdData?.parent || "")}" ${cwdData?.parent ? "" : "disabled"} title="Parent folder (← or Backspace)" aria-label="Parent folder">${icon("l", 13)}</button>
      <nav class="cwd-crumbs" aria-label="Current path">${crumbs.map((c, i) => i < crumbs.length - 1
        ? `<button type="button" class="cwd-crumb" data-act="cwd-nav" data-path="${esc(c.path)}" title="Jump to ${esc(c.path)}">${c.home ? icon("home", 12) : esc(c.label)}</button><span class="cwd-crumb-sep" aria-hidden="true">›</span>`
        : `<span class="cwd-crumb-cur" title="${esc(c.path)}">${esc(c.label)}</span>`).join("")}</nav>
      ${cwdData ? `<button type="button" class="cwd-use" data-act="cwd-pick" data-path="${esc(useTarget)}" title="Select ${esc(activeShort)}">${icon("check", 12)}<span>Use</span></button>` : ""}`;
    const crumbEl = bar.querySelector(".cwd-crumbs");
    if (crumbEl) crumbEl.scrollLeft = crumbEl.scrollWidth;
  }

  // Quick places chips from server roots
  const placesEl = $("#cwd-places");
  if (placesEl) {
    const placeName = (r) => (r.label === "~" ? "Home" : r.label.replace(/^~\//, ""));
    const placeIc = (r) => (r.label === "Vault" ? "book" : r.label === "~" ? "home" : "folder");
    const roots = !pv && cwdData?.roots?.length
      ? cwdData.roots.filter((r) => r.label !== "/").slice(0, 5)
      : [];
    placesEl.hidden = !roots.length;
    placesEl.innerHTML = roots.map((r) => {
      const on = cwdData?.path === r.path;
      return `<button type="button" class="cwd-place ${on ? "on" : ""}" data-act="cwd-nav" data-path="${esc(r.path)}" title="Open ${esc(r.short)}">${icon(placeIc(r), 12)}<span>${esc(placeName(r))}</span></button>`;
    }).join("");
  }

  // Build grouped item list
  const norm = (x) => fold(x).replace(/[^\p{L}\p{N}]/gu, "");
  const q = norm(cwdQuery.trim());
  const hit = (...t) => !q || t.some((x) => norm(x).includes(q));
  const base = (c) => c.split("/").filter(Boolean).pop() || c;
  const dir = (c) => c.replace(/\/[^/]+\/?$/, "");
  const sections = [];

  if (!cwdData) {
    cwdItems = hit("vault", D?.vault || "") ? [{ ic: "book", name: "Vault", sub: D?.vault || "", path: "" }] : [];
    if (cwdItems.length) sections.push({ title: "Vault", items: cwdItems });
  } else if (pv) {
    const [, pre, part] = pv, pq = norm(part), rank = (n) => (n === part) * 2 + n.startsWith(part);
    const items = !pd ? [] : [
      ...(!part ? [{ ic: "check", name: `Use ${pd.short}`, sub: "", path: pd.short }] : []),
      ...pd.dirs.filter((d) => !pq || norm(d.name).includes(pq)).sort((a, b) => rank(b.name) - rank(a.name))
        .map((d) => ({ ic: "folder", name: d.name, path: d.short, nav: d.path, git: d.git, fill: `${pre}${d.name}/` })),
    ];
    if (items.length) sections.push({ title: pd ? `In ${pd.short}` : "Path", items });
    cwdItems = items;
  } else {
    const atStart = cwdData.short === cwdStart;
    const recent = (atStart || q)
      ? [...new Set([...recentCwds(), ...[...(S.agents || []), ...(S.background || []), ...(S.tasks || [])].map((x) => shortCwd(x.cwd))])]
        .filter((c) => c && c !== "~" && c !== cwdData.short && !cwdStale.has(c) && hit(base(c), c))
        .slice(0, 5)
      : [];
    const recentItems = recent.map((c) => ({ ic: "clock", name: base(c), sub: dir(c), path: c, nav: c }));
    const dirItems = (cwdData.dirs || [])
      .filter((d) => !recent.includes(d.short) && hit(d.name))
      .map((d) => ({ ic: "folder", name: d.name, path: d.short, nav: d.path, git: d.git }));
    const deepItems = q
      ? (cwdData.deep || [])
        .filter((d) => !recent.includes(d.short) && !dirItems.some((x) => x.path === d.short) && (cwdQuery.includes("/") ? hit(d.short) : hit(d.name)))
        .slice(0, 25)
        .map((d) => ({ ic: "folder", name: d.name, sub: dir(d.short), path: d.short, nav: d.path }))
      : [];
    const vaultItems = !isVaultCur && hit("vault", D?.vault || "")
      ? [{ ic: "book", name: "Vault", sub: D?.vault || "", path: "", nav: vaultRoot?.path || "" }]
      : [];

    if (recentItems.length) sections.push({ title: "Recent", items: recentItems });
    if (dirItems.length) sections.push({ title: `Folders in ${base(cwdData.short)}`, items: dirItems });
    if (deepItems.length) sections.push({ title: "Subfolders", items: deepItems });
    if (vaultItems.length) sections.push({ title: "Workspace", items: vaultItems });
    cwdItems = sections.flatMap((s) => s.items);
  }

  cwdIdx = Math.min(cwdIdx, Math.max(0, cwdItems.length - 1));
  let itemIdx = 0;
  const listHtml = sections.map((sec) => {
    const head = sections.length > 1 || sec.title === "Recent" ? `<div class="cwd-sec">${esc(sec.title)}</div>` : "";
    const rows = sec.items.map((it) => {
      const i = itemIdx++;
      return `<div class="cwd-row ${i === cwdIdx ? "on" : ""}" role="option" aria-selected="${i === cwdIdx}">
        <button type="button" class="cwd-open" data-act="cwd-pick" data-path="${esc(it.path)}" title="Select ${esc(it.path || D?.vault || "Vault")}">${icon(it.ic, 15)}<b>${esc(it.name)}</b>${it.git ? '<span class="cwd-git">git</span>' : ""}${it.sub ? `<small>${esc(it.sub)}</small>` : ""}</button>
        ${it.nav ? `<button type="button" class="cwd-in" data-act="cwd-nav" data-path="${esc(it.nav)}" title="Open folder (→ or Tab)" aria-label="Open ${esc(it.name)}">${icon("r", 14)}</button>` : ""}
      </div>`;
    }).join("");
    return head + rows;
  }).join("");

  const emptyMsg = cwdLoading && !cwdData
    ? "Loading folders…"
    : !pv
      ? (cwdQuery ? `Nothing matches "${esc(cwdQuery)}". Type a path like ~/dev.` : "No subfolders here — click Use to select this folder.")
      : pd === undefined
        ? "Loading…"
        : pd === null
          ? `${esc(pv[0])} doesn't exist`
          : `Nothing in ${esc(pd.short)} matches "${esc(pv[2])}"`;
  $("#cwd-list").innerHTML = listHtml || `<p class="cwd-empty">${emptyMsg}</p>`;

  const dirCount = pv ? (pd?.dirs?.length ?? 0) : (cwdData?.dirs?.length ?? 0);
  const stat = cwdLoading
    ? "Loading…"
    : q || pv
      ? `${cwdItems.length} ${cwdItems.length === 1 ? "match" : "matches"}`
      : `${dirCount} ${dirCount === 1 ? "folder" : "folders"}`;
  $("#cwd-foot").innerHTML = `<span class="cwd-stat">${esc(stat)}</span><span class="cwd-keys"><span><kbd>↵</kbd> select</span><span><kbd>${pv ? "Tab" : "→"}</kbd> ${pv ? "complete" : "open"}</span>${!pv ? "<span><kbd>←</kbd> up</span>" : ""}<span><kbd>Esc</kbd></span></span>`;

  requestAnimationFrame(() => placeCwdPop(lastCwdBtn));
}
function cwdGo(path) {
  if (!path) return;
  cwdQuery = ""; cwdIdx = 0; cwdNotice = "";
  const inp = $("#cwd-q"); if (inp) { inp.value = ""; inp.focus(); }
  loadCwdBrowser(path);
}
function pickCwd(val) {
  if (val) {
    cwdStale.delete(val);
    try { localStorage.setItem(RECENT_CWDS, JSON.stringify([val, ...recentCwds().filter((c) => c !== val)].slice(0, 8))); } catch {}
  }
  if (cwdPaneKey) {
    const p = orchPanes.find((x) => paneKey(x) === cwdPaneKey);
    if (p) { p.cwd = val; orchSigs.delete(cwdPaneKey); }
  } else {
    orchCwd = val;
    const inp = $("#run-cwd"), lbl = $("#run-cwd-lbl");
    if (inp) inp.value = val;
    if (lbl) lbl.textContent = cwdLabel(val);
  }
  closeCwdPop(true);
  orchPaint(true);
}

// A canvas note is markdown (agents read and write it) edited in place: what you see is the editor, and each edit is
// written back as markdown (stickyMd). One surface, not a view swapped for a textarea, so the scroll and the caret stay
// where they were when you click away or zoom.
const mdCache = new Map();
async function stickyRender(ed, text = "") {
  if (ed.md === text) return;
  ed.want = text;
  let html = mdCache.get(text);
  const plain = () => esc(text).split(/\n{2,}/).map((s) => `<p>${s}</p>`).join("");
  if (html == null && text.length > 100_000) html = plain(); // past what /api/md renders: a cut render would be saved back cut
  if (html == null && text.trim()) {
    html = (await api("/api/md", { text }).catch(() => null))?.html;
    if (html == null) html = plain(); // server down: the plain text
    else { if (mdCache.size > 200) mdCache.clear(); mdCache.set(text, html); }
  }
  if (ed.want !== text || document.activeElement === ed || !ed.isConnected) return; // while typing, the screen is the truth
  const top = ed.scrollTop;
  ed.innerHTML = (html || "").trim().replace(/>\n+</g, "><");
  for (const b of ed.querySelectorAll("input[type=checkbox]")) noteBox(b);
  ed.md = text; ed.classList.toggle("empty", !text.trim());
  ed.scrollTop = top || ed.p?.scroll || 0;
}
// A new item's box goes first, the caret after it (before it, typing would go in front and Enter carry it along).
function noteBoxIn(li) {
  const box = noteBox();
  li.prepend(box);
  if (!li.lastChild || li.lastChild === box) li.append(document.createElement("br"));
  const r = document.createRange(), s = getSelection();
  r.setStartAfter(box); r.collapse(true); s.removeAllRanges(); s.addRange(r);
}
const noteBox = (b = document.createElement("input")) => Object.assign(b, { type: "checkbox", disabled: false, tabIndex: -1, contentEditable: "false", className: "task-list-item-checkbox" });

// The editor's HTML back to markdown: what the renderer makes, and what editing adds (b, i, strike, div, br), map to the
// same markdown, so the parts of a note you didn't touch come back as they were.
const MD_BLOCK = /^(P|DIV|H[1-6]|UL|OL|BLOCKQUOTE|PRE|HR|TABLE)$/;
const mdKids = (n) => [...n.childNodes].map(mdInline).join("");
function mdInline(n) {
  if (n.nodeType === 3) return n.nodeValue.replace(/ /g, " ");
  if (n.nodeType !== 1) return "";
  const t = n.tagName;
  const wrap = (m) => { const [, a, s, b] = mdKids(n).match(/^(\s*)([\s\S]*?)(\s*)$/); return s ? a + m + s + m + b : a + b; }; // `** x**` isn't bold
  const inSame = (sel) => n.parentElement?.closest(sel); // bold typed inside bold is just bold
  if (t === "STRONG" || t === "B") return inSame("b, strong") ? mdKids(n) : wrap("**");
  if (t === "EM" || t === "I") return inSame("i, em") ? mdKids(n) : wrap("*");
  if (t === "DEL" || t === "S" || t === "STRIKE") return inSame("s, del, strike") ? mdKids(n) : wrap("~~");
  if (t === "CODE") { const c = n.textContent; return !c ? "" : c.includes("`") ? `\`\` ${c} \`\`` : `\`${c}\``; }
  if (t === "A") return `[${mdKids(n)}](${n.getAttribute("href") || ""})`;
  if (t === "IMG") return `![${n.getAttribute("alt") || ""}](${n.getAttribute("src") || ""})`;
  if (t === "BR") return "\n";
  if (t === "INPUT") return "";
  return mdKids(n);
}
function mdBlocks(el) {
  const out = [];
  let run = "";
  const flush = () => { if (run.trim()) out.push(run.trim()); run = ""; };
  for (const n of el.childNodes) {
    if (n.nodeType !== 1 || !MD_BLOCK.test(n.tagName)) { run += mdInline(n); continue; }
    flush();
    const s = mdBlock(n);
    if (s.trim()) out.push(s);
  }
  flush();
  return out.join("\n\n");
}
function mdBlock(n) {
  const t = n.tagName;
  if (t === "P" || t === "DIV") return mdBlocks(n);
  if (/^H\d$/.test(t)) return `${"#".repeat(+t[1])} ${mdKids(n).replace(/\s+/g, " ").trim()}`;
  if (t === "BLOCKQUOTE") return mdBlocks(n).split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n");
  if (t === "PRE") return `\`\`\`${n.querySelector("code")?.className.match(/language-(\S+)/)?.[1] || ""}\n${n.textContent.replace(/\n$/, "")}\n\`\`\``;
  if (t === "HR") return "---";
  if (t === "UL" || t === "OL") return mdList(n);
  if (t === "TABLE") {
    const rows = [...n.rows].map((tr) => [...tr.cells].map((c) => mdKids(c).replace(/\|/g, "\\|").replace(/\s+/g, " ").trim()));
    if (!rows.length) return "";
    const al = [...n.rows[0].cells].map((c) => ({ left: ":--", center: ":-:", right: "--:" })[c.getAttribute("align")] || "---");
    return [rows[0], al, ...rows.slice(1)].map((r) => `| ${r.join(" | ")} |`).join("\n");
  }
  return "";
}
// A list item's text, then its sublists indented under it (editing nests a list straight in the list, not in an item).
function mdList(n) {
  const items = [];
  let i = +(n.getAttribute("start") || 1);
  for (const c of n.children) {
    if (/^(UL|OL)$/.test(c.tagName)) { if (items.length) items[items.length - 1].subs.push(mdList(c)); else items.push({ mark: "- ", text: "", subs: [mdList(c)] }); continue; }
    if (c.tagName !== "LI") continue;
    const box = c.querySelector(":scope > input[type=checkbox]"), subs = [];
    let text = "";
    for (const k of c.childNodes) {
      if (k.nodeType === 1 && /^(UL|OL)$/.test(k.tagName)) subs.push(mdList(k));
      else if (k.nodeType === 1 && MD_BLOCK.test(k.tagName)) text += (text.trim() ? "\n" : "") + mdBlock(k);
      else text += mdInline(k);
    }
    items.push({ mark: n.tagName === "OL" ? `${i++}. ` : "- ", text: `${box ? `[${box.checked ? "x" : " "}] ` : ""}${text.trim()}`, subs });
  }
  return items.map(({ mark, text, subs }) => mark + [text, ...subs].join("\n").split("\n").join(`\n${" ".repeat(mark.length)}`)).join("\n");
}
const stickyMd = (ed) => mdBlocks(ed).trim();

// Formatting, on the selection in a note's editor: the bar under it, its shortcuts and the markdown you type
// ("# ", "- ", "1. ", "[] ", "> " at the start of a line).
const NOTE_BLOCKS = [["p", "Text"], ["h1", "Title"], ["h2", "Heading"], ["h3", "Subheading"]];
const selEl = () => { const n = getSelection().anchorNode; return n?.nodeType === 3 ? n.parentElement : n; };
function noteFormat(ed, f) {
  if (document.activeElement !== ed) ed.focus({ preventScroll: true });
  const at = selEl(), li = at?.closest("li");
  if (f === "bold" || f === "italic" || f === "strikeThrough") document.execCommand(f);
  else if (/^(p|h[1-3])$/.test(f)) document.execCommand("formatBlock", false, f);
  else if (f === "quote") document.execCommand("formatBlock", false, at?.closest("blockquote") ? "p" : "blockquote");
  else if (f === "ul" || f === "ol") {
    const list = li?.parentElement, task = list?.querySelector(":scope > li > input[type=checkbox]");
    // a checklist made a bullet list again: the boxes go, the list stays
    if (f === "ul" && list?.tagName === "UL" && task) { for (const b of list.querySelectorAll(":scope > li > input[type=checkbox]")) { b.parentElement.classList.remove("task-list-item"); b.remove(); } ed.dispatchEvent(new Event("input")); }
    else document.execCommand(f === "ul" ? "insertUnorderedList" : "insertOrderedList");
  } else if (f === "task") {
    if (!li || li.parentElement.tagName !== "UL") document.execCommand("insertUnorderedList");
    const item = selEl()?.closest("li");
    if (item) {
      const box = item.querySelector(":scope > input[type=checkbox]");
      if (box) box.remove(); else noteBoxIn(item);
      item.classList.toggle("task-list-item", !box);
      ed.dispatchEvent(new Event("input"));
    }
  } else if (f === "code") {
    const c = at?.closest("code"), s = getSelection();
    if (c && ed.contains(c)) { c.replaceWith(document.createTextNode(c.textContent)); ed.dispatchEvent(new Event("input")); }
    else if (!s.isCollapsed) document.execCommand("insertHTML", false, `<code>${esc(s.toString())}</code>`);
  }
  noteBarState(ed);
}
const NOTE_RULES = [[/^#$/, "h1"], [/^##$/, "h2"], [/^###$/, "h3"], [/^[-*+]$/, "ul"], [/^1[.)]$/, "ol"], [/^\[ ?\]$/, "task"], [/^>$/, "quote"]];
function noteRule(ed) {
  const s = getSelection();
  if (!s.isCollapsed || !s.rangeCount) return false;
  const r = s.getRangeAt(0), at = selEl();
  if (!ed.contains(at) || at.closest("li, pre, code, h1, h2, h3, h4, blockquote")) return false;
  const pre = document.createRange();
  const line = at.closest("p, div");
  pre.selectNodeContents(line && line !== ed && ed.contains(line) ? line : ed); pre.setEnd(r.startContainer, r.startOffset);
  const f = NOTE_RULES.find(([re]) => re.test(pre.toString()))?.[1];
  if (!f) return false;
  s.removeAllRanges(); s.addRange(pre);
  document.execCommand("delete");
  noteFormat(ed, f);
  return true;
}
function noteBarState(ed) {
  const bar = ed.parentElement?.querySelector(".note-fmt");
  if (!bar) return;
  const at = ed.contains(selEl()) ? selEl() : null, li = at?.closest("li"), list = li?.parentElement?.tagName;
  const task = !!li?.querySelector(":scope > input[type=checkbox]");
  const on = { bold: at?.closest("h1, h2, h3, h4") ? !!at.closest("b, strong") : document.queryCommandState("bold"), italic: document.queryCommandState("italic"), strikeThrough: document.queryCommandState("strikeThrough"),
    ul: list === "UL" && !task, ol: list === "OL", task, quote: !!at?.closest("blockquote"), code: !!at?.closest("code"), link: !!at?.closest("a") };
  for (const b of bar.querySelectorAll("[data-fmt]")) b.classList.toggle("on", !!on[b.dataset.fmt]);
  const h = at?.closest("h1, h2, h3")?.tagName.toLowerCase();
  bar.querySelector(".note-fmt-blk b").textContent = h ? h.toUpperCase() : "T";
}
document.addEventListener("selectionchange", () => { const ed = document.activeElement; if (ed?.classList?.contains("orch-sticky-ed")) noteBarState(ed); });
const noteBar = () => `<div class="note-fmt" role="toolbar" aria-label="Format">
    <button type="button" class="note-fmt-blk" data-fmtm="block" title="Paragraph style" aria-label="Paragraph style"><b>T</b>${icon("fold", 11)}</button><i></i>
    <button type="button" data-fmt="bold" title="Bold (Ctrl+B)" aria-label="Bold"><b>B</b></button>
    <button type="button" data-fmt="italic" title="Italic (Ctrl+I)" aria-label="Italic"><em>I</em></button>
    <button type="button" data-fmt="strikeThrough" title="Strikethrough (Ctrl+Shift+X)" aria-label="Strikethrough"><s>S</s></button><i></i>
    <button type="button" data-fmt="ul" title="Bullet list (- space)" aria-label="Bullet list">${icon("bullets", 15)}</button>
    <button type="button" data-fmt="ol" title="Numbered list (1. space)" aria-label="Numbered list">${icon("numbers", 15)}</button>
    <button type="button" data-fmt="task" title="Checklist ([] space)" aria-label="Checklist">${icon("checks", 15)}</button><i class="opt"></i>
    <button type="button" class="opt" data-fmt="quote" title="Quote (> space)" aria-label="Quote">${icon("quote", 15)}</button>
    <button type="button" class="opt" data-fmt="code" title="Code (Ctrl+E)" aria-label="Code">${icon("code", 15)}</button>
    <button type="button" data-fmt="link" title="Link (Ctrl+K)" aria-label="Link">${icon("link", 14)}</button>
    <input class="note-url" type="text" spellcheck="false" autocomplete="off" placeholder="Paste a link, then Enter" aria-label="Link address">
  </div>`;
// The link field takes the bar's place; Enter links the selection (or adds the address as its own text), empty unlinks.
function noteLink(ed, bar, settle) {
  const s = getSelection(), range = s.rangeCount && ed.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null, a = selEl()?.closest("a");
  const inp = bar.querySelector(".note-url");
  bar.classList.add("url"); inp.value = a?.getAttribute("href") || ""; inp.focus(); inp.select();
  const back = () => { bar.classList.remove("url"); inp.onkeydown = inp.onblur = null; };
  inp.onkeydown = (e) => {
    if (e.key !== "Enter" && e.key !== "Escape") return;
    e.preventDefault(); e.stopPropagation();
    const url = inp.value.trim(), href = /^([a-z][\w+.-]*:|\/|#)/i.test(url) ? url : `https://${url}`;
    back();
    if (range) { s.removeAllRanges(); s.addRange(range); }
    ed.focus({ preventScroll: true });
    if (e.key === "Escape") return;
    if (!url) { if (a) { s.selectAllChildren(a); document.execCommand("unlink"); } }
    else if (a && s.isCollapsed) { a.setAttribute("href", href); ed.dispatchEvent(new Event("input")); }
    else if (s.isCollapsed) document.execCommand("insertHTML", false, `<a href="${esc(href)}">${esc(url)}</a>`);
    else document.execCommand("createLink", false, href);
  };
  inp.onblur = (e) => { if (e.relatedTarget !== ed) { back(); settle(); } };
}
// The i-th "[ ]" / "[x]" of a checklist, flipped in the markdown (not in a code block); null when the boxes on screen
// don't match the text's (a checklist in a quote, say): then the note is written back from the editor.
function tickMd(text, i, on, count) {
  let n = -1, fence = false;
  const out = text.split("\n").map((l) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (fence || !/^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]/.test(l)) return l;
    return ++n === i ? l.replace(/\[[ xX]\]/, on ? "[x]" : "[ ]") : l;
  });
  return n + 1 === count && i >= 0 && i < count ? out.join("\n") : null;
}
// Edit as markdown: the source itself, over the note, for what the editor doesn't do (a table's rows, a code block,
// escapes). Leaving it shows the note rendered again, at the same place.
function stickyRaw(key) {
  const p = orchPanes.find((x) => paneKey(x) === key), ed = $(`.orch-pane[data-key="${CSS.escape(key)}"] .orch-sticky-ed`);
  if (!p || !ed) return;
  const wrap = ed.parentElement;
  let ta = wrap.querySelector(".orch-sticky-src");
  if (!ta) {
    wrap.insertAdjacentHTML("afterbegin", '<textarea class="orch-sticky-src" spellcheck="false" aria-label="Note as markdown"></textarea>');
    ta = wrap.querySelector(".orch-sticky-src");
    ta.oninput = () => { p.text = ta.value; delete p.openedBy; saveCanvasSoon(); };
    ta.onkeydown = (e) => { if (e.key === "Escape") { e.stopPropagation(); ta.blur(); } };
    ta.onblur = () => { wrap.classList.remove("raw"); stickyRender(ed, p.text || ""); };
  }
  const k = ed.scrollTop / Math.max(1, ed.scrollHeight - ed.clientHeight);
  ta.value = p.text || ""; wrap.classList.add("raw");
  const at = Math.round(k * ta.value.length);
  ta.focus({ preventScroll: true }); ta.setSelectionRange(at, at);
  ta.scrollTop = k * (ta.scrollHeight - ta.clientHeight);
}
function bindSticky(ed, p) {
  document.execCommand("defaultParagraphSeparator", false, "p");
  const bar = ed.parentElement.querySelector(".note-fmt");
  // Leaving the note shows it as markdown renders it (what you typed as **this** turns bold); the scroll stays.
  const settle = () => { ed.md = null; stickyRender(ed, p.text || ""); };
  ed.p = p;
  ed.onscroll = () => { const t = Math.round(ed.scrollTop); if (t) p.scroll = t; else delete p.scroll; saveCanvasSoon(); };
  ed.onfocus = () => { ed.typed = false; };
  ed.oninput = (e) => {
    if (e?.target?.type === "checkbox") return; // a tick is the change handler's (below)
    const li = e?.inputType === "insertParagraph" && selEl()?.closest("li.task-list-item"); // Enter in a checklist: the next item is a task too
    if (li && !li.querySelector(":scope > input[type=checkbox]")) noteBoxIn(li);
    // a box only leads its item: one merged into another's text goes, an item whose box was deleted is a bullet again
    for (const b of ed.querySelectorAll("li > input[type=checkbox]")) if ([...b.parentElement.childNodes].find((n) => n.nodeType !== 3 || n.nodeValue.trim()) !== b) b.remove();
    for (const it of ed.querySelectorAll("li.task-list-item")) if (!it.querySelector(":scope > input[type=checkbox]")) it.classList.remove("task-list-item");
    ed.typed = true; ed.want = null; // a render still on its way (from leaving) would undo this
    p.text = stickyMd(ed); ed.md = p.text; ed.classList.toggle("empty", !p.text); delete p.openedBy; saveCanvasSoon(); }; // typed in by the user: theirs now, it stays when its agent goes
  ed.onblur = (e) => { if (!bar.contains(e.relatedTarget)) settle(); };
  // Copied as markdown, so bold, links and boxes come along when pasted back (here, in another note, to an agent).
  ed.oncopy = ed.oncut = (e) => {
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return;
    const r = sel.getRangeAt(0), box = document.createElement("div"), list = r.commonAncestorContainer.nodeType === 1 && r.commonAncestorContainer.closest("ul, ol");
    box.append(r.cloneContents());
    if (list && box.querySelector(":scope > li")) { const l = document.createElement(list.tagName); l.append(...box.childNodes); box.append(l); } // items, in their list
    e.preventDefault();
    e.clipboardData.setData("text/plain", mdBlocks(box).trim()); e.clipboardData.setData("text/html", box.innerHTML);
    if (e.type === "cut") document.execCommand("delete");
  };
  ed.onpaste = (e) => { const t = e.clipboardData?.getData("text/plain"); if (t == null) return; e.preventDefault(); document.execCommand("insertText", false, t); }; // as text: markdown in it renders on leaving
  // A link opens on a click, unless you're writing in the note: then a click puts the caret in it, and Ctrl+click opens.
  ed.onclick = (e) => {
    const a = e.target.closest("a[href]");
    if (a && (e.ctrlKey || e.metaKey || ed.reading) && /^(https?:|mailto:)/i.test(a.getAttribute("href"))) { e.preventDefault(); window.open(a.href, "_blank", "noopener"); }
  };
  ed.addEventListener("mousedown", (e) => {
    ed.reading = document.activeElement !== ed;
    if (e.target.type === "checkbox" || (ed.reading && e.button === 0 && e.target.closest("a[href]"))) e.preventDefault(); // ticking, or following a link, doesn't start writing
  });
  // A box ticked while you're not writing flips its "[ ]" in the text: the rest of the note stays as it was written.
  ed.addEventListener("change", (e) => {
    if (e.target.type !== "checkbox") return;
    const boxes = [...ed.querySelectorAll("li > input[type=checkbox]")], t = document.activeElement === ed ? null : tickMd(p.text || "", boxes.indexOf(e.target), e.target.checked, boxes.length);
    if (t == null) return ed.oninput();
    p.text = t; ed.md = t; ed.want = null; delete p.openedBy; saveCanvasSoon();
  });
  ed.onkeydown = (e) => {
    if (e.isComposing) return; // typing through an IME: its Enter and Esc are its own
    if (e.key === "Escape") { e.stopPropagation(); ed.blur(); return; }
    // Undo before typing anything here is the canvas's (the browser's own history of this text is gone once you left it)
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.code === "KeyZ" || e.code === "KeyY") && !ed.typed) { e.preventDefault(); e.stopPropagation(); ed.blur(); histStep(e.code === "KeyZ" && !e.shiftKey); return; }
    const own = (e.ctrlKey || e.metaKey) && e.key === "Enter" && selEl()?.closest("li")?.querySelector(":scope > input[type=checkbox]"); // Ctrl+Enter ticks the item
    if (own) { e.preventDefault(); own.checked = !own.checked; ed.oninput(); return; }
    if (e.key === " " && !e.ctrlKey && !e.metaKey && noteRule(ed)) { e.preventDefault(); return; }
    const quote = e.key === "Enter" && !e.shiftKey && !selEl()?.closest("li") && selEl()?.closest("blockquote");
    const qline = quote && ([selEl().closest("p, div, h1, h2, h3")].find((x) => x && quote.contains(x)) || quote);
    if (quote && !qline.textContent.trim()) { // Enter on an empty quote line ends the quote: the line moves out, under it
      e.preventDefault();
      const line = document.createElement("p"), rest = document.createElement("blockquote");
      line.append(document.createElement("br"));
      if (qline === quote) quote.replaceWith(line);
      else { while (qline.nextSibling) rest.append(qline.nextSibling); qline.remove(); quote.after(line, ...(rest.firstChild ? [rest] : [])); }
      const r = document.createRange(); r.setStart(line, 0); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r);
      ed.oninput(); noteBarState(ed); return;
    }
    const task = e.key === "Enter" && !e.shiftKey && selEl()?.closest("li.task-list-item");
    if (task && !task.textContent.trim() && !task.querySelector("ul, ol")) { // the box alone: the browser's own "empty item" ends the list
      task.replaceChildren(document.createElement("br")); task.classList.remove("task-list-item");
      const r = document.createRange(); r.setStart(task, 0); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r);
    }
    if (e.key === "Tab" && selEl()?.closest("li")) { e.preventDefault(); document.execCommand(e.shiftKey ? "outdent" : "indent"); return; }
    if (!(e.ctrlKey || e.metaKey)) return;
    const f = e.altKey ? { Digit0: "p", Digit1: "h1", Digit2: "h2", Digit3: "h3" }[e.code]
      : e.shiftKey ? { KeyX: "strikeThrough", Digit7: "ol", Digit8: "ul", Digit9: "task" }[e.code] : { KeyB: "bold", KeyI: "italic", KeyE: "code", KeyK: "link", KeyU: "" }[e.code];
    if (f === undefined) return;
    e.preventDefault(); e.stopPropagation();
    if (f === "link") noteLink(ed, bar, settle); else if (f) noteFormat(ed, f);
  };
  // The bar never takes the focus from the text, so the selection it formats stays.
  bar.addEventListener("mousedown", (e) => { if (!e.target.closest(".note-url")) e.preventDefault(); });
  bar.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.fmt === "link") return noteLink(ed, bar, settle);
    if (b.dataset.fmt) return noteFormat(ed, b.dataset.fmt);
    const h = selEl()?.closest("h1, h2, h3")?.tagName.toLowerCase() || "p";
    ctxAt(b, NOTE_BLOCKS.map(([t, n]) => ({ label: n, on: t === h, run: () => noteFormat(ed, t) })));
    if (!ctxEl) return;
    ctxEl.classList.add("note-blocks"); ctxEl.addEventListener("mousedown", (ev) => ev.preventDefault());
    const r = b.getBoundingClientRect(); // above the bar, which sits at the note's foot
    ctxEl.style.top = `${Math.round(Math.max(8, r.top - 6 - ctxEl.offsetHeight))}px`;
  });
}

// The real Excalidraw, bundled by the server on first use (/vendor/excalidraw.js).
let excalidrawLib = null;
const loadExcalidraw = () => (excalidrawLib ??= (async () => {
  window.EXCALIDRAW_ASSET_PATH = `${location.origin}/vendor/excalidraw/`;
  document.head.insertAdjacentHTML("beforeend", `<link rel="stylesheet" href="/vendor/excalidraw/index.css">`);
  return import("/vendor/excalidraw.js");
})().catch((e) => { excalidrawLib = null; throw e; }));
// What the sketch says, for an agent (overlook sketch / sketch_read): its texts, labelled shapes, arrows, groups, and freehand marks.
function sketchText(els, panes = orchPanes) {
  const live = (els || []).filter((x) => !x.isDeleted);
  const byId = new Map(live.map((x) => [x.id, x]));
  const label = (x) => x && (x.type === "text" ? x.text : live.find((y) => y.type === "text" && y.containerId === x.id)?.text || x.type);
  const tagOf = (x) => {
    const parts = [x.id];
    if (x.customData?.group) parts.push(`group=${x.customData.group}`);
    if (typeof x.x === "number" && typeof x.y === "number") parts.push(`@${Math.round(x.x)},${Math.round(x.y)}`);
    return `(${parts.join(" ")})`;
  };
  const lines = live.filter((x) => x.type === "text" && !x.containerId).map((x) => `- [text] ${x.text.replace(/\n/g, " ")} ${tagOf(x)}`);
  for (const x of live) if (x.type === "rectangle" || x.type === "ellipse" || x.type === "diamond" || x.type === "frame") {
    const t = x.type === "frame" ? (x.name || "frame") : label(x);
    if (t !== x.type) lines.push(`- [${x.type}] ${t.replace(/\n/g, " ")} ${tagOf(x)}`);
  }
  for (const x of live) if (x.type === "arrow" && (x.startBinding || x.endBinding)) {
    const mid = live.find((y) => y.type === "text" && y.containerId === x.id)?.text?.replace(/\n/g, " ");
    const a = label(byId.get(x.startBinding?.elementId)) || "?", b = label(byId.get(x.endBinding?.elementId)) || "?";
    lines.push(`- ${a} ${mid ? `—[${mid}]→` : "→"} ${b} ${tagOf(x)}`.replace(/\n/g, " "));
  }
  // What has no words (strokes, empty shapes) still says where the user marked: by the card it's on or nearest to.
  const where = new Map();
  for (const x of live) {
    if (x.type === "text" || x.type === "arrow" || x.type === "frame" || x.containerId || (label(x) !== x.type && x.type !== "freedraw")) continue;
    const cx = x.x + (x.width || 0) / 2, cy = x.y + (x.height || 0) / 2;
    const near = (panes || []).filter((p) => typeof p.x === "number").map((p) => ({ p, d: Math.hypot(Math.max(p.x - cx, 0, cx - p.x - p.w), Math.max(p.y - cy, 0, cy - p.y - p.h)) })).sort((a, b) => a.d - b.d)[0];
    const at = near && near.d < 220 ? `${near.d === 0 ? "on" : "next to"} card "${paneLabel(near.p)}"` : "on the open canvas";
    const kind = x.type === "freedraw" ? "freehand stroke" : `empty ${x.type}`, k = `${kind}|${at}`;
    where.set(k, (where.get(k) || 0) + 1);
  }
  for (const [k, n] of where) { const [kind, at] = k.split("|"); lines.push(`- ${n} ${kind}${n > 1 ? "s" : ""} ${at}`); }
  return lines.join("\n");
}

// The sketch layer (Maestri's "draw your reasoning"): one Excalidraw over the whole canvas, moving with its pan and
// zoom. Off, it only shows the drawing and lets every click through; on (the pencil, or D), it takes the pointer, with a
// small toolbar of ours instead of Excalidraw's own UI. The scene has its own storage key.
// Colors are Excalidraw's own palette: its dark theme inverts the canvas (swatches get the same filter, so they match).
const SKETCH_KEY = "overlook.sketch";
const SKETCH_COLORS = [["#1e1e1e", "White"], ["#e03131", "Red"], ["#9c36b5", "Violet"], ["#1971c2", "Blue"], ["#2f9e44", "Green"]];
const SKETCH_FILLS = [["#ffc9c9", "Red"], ["#ffec99", "Yellow"], ["#a5d8ff", "Blue"], ["#b2f2bb", "Green"]];
let sketchEls = (() => { try { return JSON.parse(localStorage.getItem(SKETCH_KEY) || "[]"); } catch { return []; } })();
let sketchApi = null, sketchOn = false, sketchColor = SKETCH_COLORS[0][0], sketchToolNow = "freedraw";
const sketchBox = (e) => {
  const xs = e.points ? e.points.map((p) => e.x + p[0]) : [e.x, e.x + (e.width || 0)];
  const ys = e.points ? e.points.map((p) => e.y + p[1]) : [e.y, e.y + (e.height || 0)];
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (!e.angle) return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, c = Math.cos(e.angle), s = Math.sin(e.angle);
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([px, py]) => [cx + (px - cx) * c - (py - cy) * s, cy + (px - cx) * s + (py - cy) * c]);
  const rxs = corners.map((p) => p[0]), rys = corners.map((p) => p[1]);
  return { x: Math.min(...rxs), y: Math.min(...rys), w: Math.max(...rxs) - Math.min(...rxs), h: Math.max(...rys) - Math.min(...rys) };
};
const liveSketchEls = () => (sketchApi ? sketchApi.getSceneElements() : sketchEls).filter((x) => !x.isDeleted);
function sketchExpandIds(ids, els = liveSketchEls()) {
  const byId = new Map(els.map((e) => [e.id, e]));
  const out = new Set();
  for (const id of ids) { const e = byId.get(id); if (e && !e.locked) out.add(id); }
  let added = true;
  while (added) {
    added = false;
    for (const e of els) {
      if (e.locked || out.has(e.id)) continue;
      if ((e.containerId && out.has(e.containerId)) || (e.frameId && out.has(e.frameId))) { out.add(e.id); added = true; }
    }
  }
  return out;
}
function sketchBoundsOf(ids, els = liveSketchEls()) {
  const expanded = sketchExpandIds(ids, els);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const e of els) {
    if (!expanded.has(e.id)) continue;
    const b = sketchBox(e);
    if (b.x < x0) x0 = b.x;
    if (b.y < y0) y0 = b.y;
    if (b.x + b.w > x1) x1 = b.x + b.w;
    if (b.y + b.h > y1) y1 = b.y + b.h;
  }
  return x0 <= x1 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}
function flushSketchEls() {
  if (!sketchApi) return;
  const live = sketchApi.getSceneElements().filter((x) => !x.isDeleted);
  const sig = live.map((x) => `${x.id}:${x.version}`).join();
  const prev = sketchEls.map((x) => `${x.id}:${x.version}`).join();
  if (sig === prev) return;
  sketchEls = live;
  try { localStorage.setItem(SKETCH_KEY, JSON.stringify(live)); } catch {}
  syncWires(); drawMap(); histNote();
}
function commitSketchEls(nextEls, { syncApi = true, noteHist = true } = {}) {
  const live = nextEls.filter((x) => !x.isDeleted);
  sketchEls = live;
  sketchSvgSig = "";
  try { localStorage.setItem(SKETCH_KEY, JSON.stringify(live)); } catch {}
  if (syncApi && sketchApi) sketchApi.updateScene({ elements: live, captureUpdate: "NEVER" });
  paintSketchSvg(live);
  syncWires(); drawMap();
  if (noteHist) histNote();
}
const sketchView = () => ({ scrollX: orchPanX / orchZoom, scrollY: orchPanY / orchZoom, zoom: { value: orchZoom } });
const sameView = (a, b) => Math.abs(a.scrollX - b.scrollX) < 0.05 && Math.abs(a.scrollY - b.scrollY) < 0.05 && Math.abs(a.zoom.value - b.zoom.value) < 1e-4;
// What you see of the drawing is an SVG of it (#orch-sketch-svg), moved by the same transform as the cards: it pans and
// zooms with them in the same frame, all of it. Excalidraw shows only while you draw and the view rests: it draws just
// what's on screen, so moving its canvas by a transform (it can't redraw every frame: ~35 ms) left the strokes that came
// into view blank until the view rested, the drawing's flicker. Re-rendered once the view rests (`now`: at once).
let sketchRest = 0;
function syncSketchView(now) {
  const el = $("#orch-sketch");
  if (!sketchApi || !el || (!sketchOn && !now && !el.classList.contains("live"))) return; // not drawing: Excalidraw is hidden and keeps still
  clearTimeout(sketchRest);
  // Excalidraw back once it has drawn the view (it paints on the next frame)
  const reveal = () => requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!sketchApi || !sameView(sketchApi.getAppState(), sketchView())) return;
    el.classList.remove("moving");
    if (sketchOn && !document.activeElement?.closest?.("input, textarea, select, [contenteditable]")) el.querySelector(".excalidraw")?.focus();
  }));
  if (sameView(sketchApi.getAppState(), sketchView())) return now && reveal();
  if (!el.classList.contains("moving")) { el.classList.add("moving"); paintSketchSvg(sketchApi.getSceneElements()); } // the SVG stands in
  const settle = () => { sketchApi?.updateScene({ appState: sketchView() }); reveal(); };
  if (now) return settle();
  sketchRest = setTimeout(settle, 140);
}
// The SVG is redrawn when the scene changes; `sketchSvgSig` keeps a late export from replacing a newer one.
let sketchSvgSig = "";
async function paintSketchSvg(els = sketchEls) {
  const light = isLightTheme();
  const live = els.filter((x) => !x.isDeleted), sig = `${light ? "l" : "d"}|${live.map((x) => `${x.id}:${x.version}`).join()}`;
  if (sig === sketchSvgSig) return;
  sketchSvgSig = sig;
  const lib = live.length ? await loadExcalidraw().catch(() => null) : null;
  // a server started before this change serves a bundle without exportToSvg: Excalidraw stays up (until it restarts)
  if (lib && !lib.exportToSvg) return $("#orch-sketch")?.classList.add("live");
  const svg = lib && await lib.exportToSvg({ elements: live, appState: { exportBackground: false, exportWithDarkMode: !light }, files: null, exportPadding: 0, skipInliningFonts: true }).catch(() => null);
  const box = $("#orch-sketch-svg");
  if (!box || sig !== sketchSvgSig) return;
  if (svg) { const [x, y] = lib.getCommonBounds(live); svg.style.left = `${x}px`; svg.style.top = `${y}px`; }
  box.replaceChildren(...(svg ? [svg] : []));
}
// The canvas DOM is rebuilt on every visit: a fresh layer each time, Excalidraw only once there's something to show.
function addSketchLayer(canvas) {
  sketchApi = null; sketchSvgSig = "";
  canvas.querySelector("#orch-plane").insertAdjacentHTML("afterend", `<div class="orch-sketch ${sketchOn ? "on" : ""}" id="orch-sketch"></div><div class="orch-sketch-svg" id="orch-sketch-svg" aria-hidden="true"></div><div class="orch-sketch-sel-layer" id="orch-sketch-sel-layer"><div class="orch-sketch-sel" id="orch-sketch-sel" hidden></div></div><div class="cv-island orch-sketchbar" id="orch-sketchbar" role="toolbar" aria-label="Drawing tools" ${sketchOn ? "" : "hidden"}></div>`);
  if (sketchOn) paintSketchBar();
  if (sketchOn || sketchEls.length) mountSketch();
  paintSketchSvg();
  if (histCur === null) histNote(true);
}
async function mountSketch() {
  const el = $("#orch-sketch");
  if (!el || el.dataset.mounted) return;
  el.dataset.mounted = "1";
  const lib = await loadExcalidraw().catch(() => null);
  if (!lib) { el.dataset.mounted = ""; toast("Couldn't load the drawing tools"); return; }
  if (!el.isConnected) return; // another canvas came in meanwhile
  let t = 0, last = sketchEls.map((x) => `${x.id}:${x.version}`).join();
  const cid = canvasId; // this drawing is that canvas's: a late save must not land on the next one
  const skTheme = isLightTheme() ? "light" : "dark";
  el.unmount = lib.mount(el, {
    theme: skTheme,
    initialData: { elements: sketchEls, appState: { theme: skTheme, viewBackgroundColor: "transparent", currentItemStrokeColor: sketchColor, ...sketchView() } },
    excalidrawAPI: (a) => { if (cid === canvasId) sketchApi = a; },
    onChange: (els, st) => {
      const selId = Object.keys(st.selectedElementIds || {})[0], selColor = selId && els.find((x) => x.id === selId)?.strokeColor;
      if (sketchOn && (st.activeTool?.type !== sketchToolNow || (selColor && selColor !== sketchColor))) { if (selColor) sketchColor = selColor; paintSketchBar(st.activeTool?.type); }
      if (!sketchOn && cid === canvasId) paintSketchSvg(els); // a stroke added from outside (quick ink, an agent, undo)
      clearTimeout(t);
      t = setTimeout(() => {
        const live = els.filter((x) => !x.isDeleted), sig = live.map((x) => `${x.id}:${x.version}`).join();
        if (sig === last || cid !== canvasId) return;
        last = sig; sketchEls = live;
        paintSketchSvg(live);
        try { localStorage.setItem(SKETCH_KEY, JSON.stringify(live)); } catch {}
        syncWires(); drawMap(); histNote();
      }, 400);
    },
    // Panning or zooming inside the drawing moves the canvas with it.
    onScrollChange: (scrollX, scrollY, zoom) => {
      if (!sketchOn || sameView({ scrollX, scrollY, zoom }, sketchView())) return;
      orchZoom = zoom.value; orchPanX = scrollX * zoom.value; orchPanY = scrollY * zoom.value;
      applyCanvasTransform(); saveCanvasSoon();
    },
  });
  new ResizeObserver(() => sketchApi?.refresh()).observe(el);
}
async function setSketch(on, tool = "freedraw", selectIds = null) {
  if (orchMode !== "free" || orchMax) { if (on) toast("Drawing works on the free canvas"); return; }
  sketchOn = on;
  const el = $("#orch-sketch");
  if (on) {
    orchSelected.clear(); orchSketchSelected.clear(); updateSelectionUI();
    el?.classList.add("on", "moving"); // the SVG shows until Excalidraw has drawn the view (syncSketchView)
  }
  const bar = $("#orch-sketchbar");
  if (bar) bar.hidden = !on;
  paintHud($("#orch-hud"), true);
  if (!on) {
    flushSketchEls();
    sketchApi?.updateScene({ appState: { selectedElementIds: {}, editingTextElement: null } }); sketchApi?.setActiveTool({ type: "selection" });
    if (sketchApi) await paintSketchSvg(sketchApi.getSceneElements()); // what was just drawn, before Excalidraw hides
    if (!sketchOn) el?.classList.remove("on");
    updateSelectionUI();
    return;
  }
  paintSketchBar();
  await mountSketch();
  for (let n = 0; n < 50 && !sketchApi; n++) await new Promise((r) => setTimeout(r, 100));
  syncSketchView(true); // strokes land where they're drawn, not where a resting view would put them
  sketchApi?.setActiveTool({ type: tool }); // the pen from the toolbar or D; the selection when editing a shape
  if (selectIds?.length) sketchApi?.updateScene({ appState: { selectedElementIds: Object.fromEntries(selectIds.map((id) => [id, true])) } });
  paintSketchBar(tool);
  sketchApi?.refresh();
  $("#orch-sketch .excalidraw")?.focus(); // its keys (Delete, Ctrl+Z, tool letters) work only while it has the focus
}
const SKETCH_TOOLS = [["selection", "select", "Select and move (V)"], ["freedraw", "edit", "Pen (P)"], ["rectangle", "rect", "Box (R)"], ["ellipse", "circle", "Ellipse (O)"],
  ["arrow", "arrowR", "Arrow (A): drag from one shape to another and it sticks"], ["text", "type", "Text (T)"], ["eraser", "eraser", "Eraser (E)"]];
function paintSketchBar(tool) {
  if (tool) sketchToolNow = tool;
  const bar = $("#orch-sketchbar");
  if (!bar) return;
  bar.innerHTML = SKETCH_TOOLS.map(([t, ic, tip]) => `<button type="button" class="hud-btn ${t === sketchToolNow ? "on" : ""}" data-act="sketch-tool" data-tool="${t}" title="${esc(tip)}" aria-label="${esc(tip)}">${icon(ic, 16)}</button>`).join("")
    + '<span class="orch-hud-sep"></span>'
    + SKETCH_COLORS.map(([c, n]) => `<button type="button" class="hud-btn sketch-c ${c === sketchColor ? "on" : ""}" data-act="sketch-color" data-c="${c}" title="${n}" aria-label="Color ${n}"><i style="background:${c}"></i></button>`).join("")
    + `<span class="orch-hud-sep"></span><button type="button" class="hud-btn" data-act="orch-sketch" title="Done (Esc)" aria-label="Stop drawing">${icon("x", 16)}</button>`;
}
// The topmost shape under a screen point (its box plus a few px; `edge`: only near its outline), or null. A label
// inside a box counts as the box. ponytail: boxes ignore rotation; Excalidraw's own hit test if that ever matters.
function sketchHit(cx, cy, edge = false) {
  const lay = $("#orch-sketch") || $("#orch-canvas");
  if (!lay) return null;
  const els = liveSketchEls();
  if (!els.length) return null;
  const r = lay.getBoundingClientRect(), x = (cx - r.left - orchPanX) / orchZoom, y = (cy - r.top - orchPanY) / orchZoom, pad = 8 / orchZoom;
  for (let i = els.length - 1; i >= 0; i--) {
    const e = els[i];
    if (e.locked) continue;
    const bx = sketchBox(e);
    const x0 = bx.x - pad, x1 = bx.x + bx.w + pad, y0 = bx.y - pad, y1 = bx.y + bx.h + pad;
    if (x < x0 || x > x1 || y < y0 || y > y1) continue;
    // A stroke, line or arrow is hit on its path, not its box (so a scribble over a card doesn't swallow the card).
    if (e.points && e.points.length > 1 && !e.points.some((p, j) => j && segDist(x, y, e.x + e.points[j - 1][0], e.y + e.points[j - 1][1], e.x + p[0], e.y + p[1]) < pad)) continue;
    if (edge && !e.points && x > x0 + 2 * pad && x < x1 - 2 * pad && y > y0 + 2 * pad && y < y1 - 2 * pad) continue;
    return e.containerId ? els.find((c) => c.id === e.containerId) || e : e;
  }
  return null;
}
// True when the pointer lies inside Excalidraw's active selection box or on its resize/rotation handles.
function sketchHitSelection(cx, cy) {
  const lay = $("#orch-sketch");
  const selIds = sketchSelected();
  if (!sketchApi || !lay || !selIds.length) return false;
  const b = sketchBoundsOf(selIds, liveSketchEls());
  if (!b) return false;
  const r = lay.getBoundingClientRect(), x = (cx - r.left - orchPanX) / orchZoom, y = (cy - r.top - orchPanY) / orchZoom;
  const pad = 16 / orchZoom;
  if (x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad) return true;
  // Rotation handle sits above the top-center of Excalidraw's selection box.
  const midX = b.x + b.w / 2, rotY = b.y - 26 / orchZoom;
  return Math.hypot(x - midX, y - rotY) <= 18 / orchZoom;
}
const segDist = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay, t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
};
// Every shape whose path (sampled along each segment) or box touches the canvas-space area.
function sketchIdsIn(x0, y0, x1, y1, els = liveSketchEls()) {
  const inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const touched = (el) => {
    if (el.containerId || el.locked || el.isDeleted) return false;
    if (!el.points) { const bx = sketchBox(el); return bx.x <= x1 && bx.x + bx.w >= x0 && bx.y <= y1 && bx.y + bx.h >= y0; }
    return el.points.some((p, j) => { const q = el.points[j - 1] || p; return [0, .25, .5, .75, 1].some((t) => inside(el.x + q[0] + (p[0] - q[0]) * t, el.y + q[1] + (p[1] - q[1]) * t)); });
  };
  return els.filter(touched).map((el) => el.id);
}
function sketchPickIn(x0, y0, x1, y1, keep = []) {
  if (!sketchApi) return [];
  const ids = [...new Set([...keep, ...sketchIdsIn(x0, y0, x1, y1, sketchApi.getSceneElements())])];
  sketchApi.updateScene({ appState: { selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])) } });
  return ids;
}
// Smoothly moves a set of sketch elements in canvas mode (sketchOn === false), transforming the SVG at 60fps during drag
// and committing updated element coordinates + history on drop.
function beginSketchDrag(ids) {
  const allLive = liveSketchEls();
  const moving = sketchExpandIds(ids, allLive);
  if (!moving.size) return null;
  const allSelected = moving.size === allLive.length;
  const selBox = $("#orch-sketch-sel"), svgHost = $("#orch-sketch-svg");
  let active = true, curDx = 0, curDy = 0, split = false;
  let dragSvg = allSelected ? svgHost?.querySelector("svg") : null;
  if (!allSelected && svgHost) {
    const light = isLightTheme();
    const restEls = allLive.filter((e) => !moving.has(e.id));
    const moveEls = allLive.filter((e) => moving.has(e.id));
    loadExcalidraw().then(async (lib) => {
      if (!active || !lib?.exportToSvg) return;
      const opts = { appState: { exportBackground: false, exportWithDarkMode: !light }, files: null, exportPadding: 0, skipInliningFonts: true };
      const [restSvg, moveSvg] = await Promise.all([
        restEls.length ? lib.exportToSvg({ ...opts, elements: restEls }).catch(() => null) : null,
        lib.exportToSvg({ ...opts, elements: moveEls }).catch(() => null),
      ]);
      if (!active || !svgHost.isConnected || !moveSvg) return;
      if (restSvg) { const [rx, ry] = lib.getCommonBounds(restEls); restSvg.style.left = `${rx}px`; restSvg.style.top = `${ry}px`; }
      const [mx, my] = lib.getCommonBounds(moveEls);
      moveSvg.style.left = `${mx}px`; moveSvg.style.top = `${my}px`;
      moveSvg.style.transform = `translate(${curDx}px, ${curDy}px)`;
      svgHost.replaceChildren(...(restSvg ? [restSvg, moveSvg] : [moveSvg]));
      dragSvg = moveSvg; split = true;
    }).catch(() => {});
  }
  return {
    update(dx, dy) {
      curDx = dx; curDy = dy;
      if (selBox && !selBox.hidden) selBox.style.transform = `translate(${dx}px, ${dy}px)`;
      if (dragSvg) dragSvg.style.transform = `translate(${dx}px, ${dy}px)`;
    },
    commit(dx, dy, { saveHist = true } = {}) {
      active = false;
      if (selBox) selBox.style.transform = "";
      if (dragSvg) dragSvg.style.transform = "";
      if (!dx && !dy) {
        if (split) { sketchSvgSig = ""; paintSketchSvg(allLive); }
        return false;
      }
      const now = Date.now();
      const nextEls = allLive.map((el) => moving.has(el.id)
        ? { ...el, x: el.x + dx, y: el.y + dy, version: (el.version || 0) + 1, versionNonce: (Math.random() * 2 ** 31) | 0, updated: now }
        : el);
      commitSketchEls(nextEls, { syncApi: true, noteHist: saveHist });
      updateSelectionUI();
      return true;
    },
    cancel() {
      active = false;
      if (selBox) selBox.style.transform = "";
      if (dragSvg) dragSvg.style.transform = "";
      if (split) { sketchSvgSig = ""; paintSketchSvg(allLive); }
    },
  };
}
// Dragging selected sketch elements (and any selected cards alongside them) directly on the canvas without opening drawing mode.
function startUnifiedSketchDrag(e, canvas, clickedId = null) {
  const plane = $("#orch-plane");
  const cardTargets = [...orchSelected].map((k) => orchPanes.find((x) => paneKey(x) === k)).filter((p) => p && !p.locked);
  cardTargets.forEach(ensurePaneRect);
  const startCards = cardTargets.map((tp) => ({
    p: tp, x: tp.x, y: tp.y,
    el: plane ? plane.querySelector(`.orch-pane[data-key="${CSS.escape(paneKey(tp))}"]`) : null,
  }));
  const skDrag = beginSketchDrag(orchSketchSelected);
  if (!skDrag && !startCards.length) return;
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  const x0 = e.clientX, y0 = e.clientY;
  let moved = false, lastDx = 0, lastDy = 0;
  const move = (ev) => {
    const dx = Math.round((ev.clientX - x0) / orchZoom), dy = Math.round((ev.clientY - y0) / orchZoom);
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
    lastDx = dx; lastDy = dy;
    for (const item of startCards) {
      item.p.x = item.x + dx; item.p.y = item.y + dy;
      if (item.el) { item.el.style.left = `${item.p.x}px`; item.el.style.top = `${item.p.y}px`; }
    }
    if (startCards.length) drawLinks();
    skDrag?.update(dx, dy);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    if (moved) {
      if (startCards.length) {
        for (const { p: q } of startCards) {
          delete q.home;
          if (!startCards.some((i) => i.p.kind === "terminal" && i.p.id === q.spawnedBy)) delete q.spawnedBy;
        }
        skDrag?.commit(lastDx, lastDy, { saveHist: false });
        saveCanvas(); // commits both moved cards and moved sketch elements as one undoable history step
      } else {
        skDrag?.commit(lastDx, lastDy, { saveHist: true });
      }
    } else {
      skDrag?.cancel();
      if (clickedId && !e.shiftKey && !e.metaKey && !e.ctrlKey && (orchSelected.size > 0 || orchSketchSelected.size > 1)) {
        orchSelected.clear(); orchSketchSelected.clear(); orchSketchSelected.add(clickedId);
        updateSelectionUI();
      }
    }
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}
function canvasSketchMenu(cx, cy) {
  const ids = [...orchSketchSelected];
  if (!ids.length) return canvasMenu(cx, cy);
  const paintSel = (patch) => {
    const live = liveSketchEls(), expanded = sketchExpandIds(ids, live);
    if (patch.strokeColor) sketchColor = patch.strokeColor;
    const now = Date.now();
    const next = live.map((e) => expanded.has(e.id)
      ? { ...e, ...(e.type === "text" ? { strokeColor: patch.strokeColor ?? e.strokeColor } : patch), version: (e.version || 0) + 1, versionNonce: (Math.random() * 2 ** 31) | 0, updated: now }
      : e);
    commitSketchEls(next, { syncApi: true, noteHist: true });
  };
  const sw = (list, key, extra = {}) => list.map(([c, name]) => ({ label: name, dot: c, run: () => paintSel({ [key]: c, ...extra }) }));
  const n = ids.length;
  ctxMenu(cx, cy, [
    { label: "Edit in drawing mode", ic: "edit", run: () => setSketch(true, "selection", ids) },
    "-",
    { label: "Color", ic: "edit", sub: sw(SKETCH_COLORS, "strokeColor") },
    { label: "Fill", ic: "rect", sub: [{ label: "None", ic: "x", run: () => paintSel({ backgroundColor: "transparent" }) }, ...sw(SKETCH_FILLS, "backgroundColor", { fillStyle: "solid" })] },
    { label: "Thickness", ic: "type", sub: [["Thin", 1], ["Medium", 2], ["Bold", 4]].map(([l, w]) => ({ label: l, run: () => paintSel({ strokeWidth: w }) })) },
    "-",
    { label: n > 1 ? `Delete ${n}` : "Delete", ic: "trash", kbd: "Del", danger: true, run: deleteSelectedPanes },
  ]);
}
const sketchSelected = () => Object.keys(sketchApi?.getAppState().selectedElementIds || {});
const sketchSelect = (id) => sketchApi?.updateScene({ appState: { selectedElementIds: id ? { [id]: true } : {} } });
// Change the selected shapes (their labels too) and what's drawn next; undoable with Ctrl+Z.
function sketchPaint(patch) {
  const sel = new Set(sketchSelected());
  if (patch.strokeColor) sketchColor = patch.strokeColor;
  const next = { strokeColor: "currentItemStrokeColor", backgroundColor: "currentItemBackgroundColor", strokeWidth: "currentItemStrokeWidth", fillStyle: "currentItemFillStyle" };
  sketchApi?.updateScene({
    appState: Object.fromEntries(Object.entries(patch).filter(([k]) => next[k]).map(([k, v]) => [next[k], v])),
    elements: sketchApi.getSceneElements().map((e) => sel.has(e.id) || sel.has(e.containerId) ? { ...e, ...(e.type === "text" ? { strokeColor: patch.strokeColor ?? e.strokeColor } : patch), version: e.version + 1, versionNonce: (Math.random() * 2 ** 31) | 0, updated: Date.now() } : e),
    captureUpdate: "IMMEDIATELY",
  });
  paintSketchBar();
}
// Excalidraw's own actions (duplicate, layer order, delete) through their shortcuts, so links and labels stay intact.
const sketchKey = (key, code, mods = {}) => $("#orch-sketch .excalidraw")?.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...mods }));
function sketchMenu(cx, cy) {
  const hit = sketchHit(cx, cy);
  if (hit && !sketchSelected().includes(hit.id)) sketchSelect(hit.id);
  const n = sketchSelected().length;
  const sw = (list, key, extra = {}) => list.map(([c, name]) => ({ label: name, dot: c, run: () => sketchPaint({ [key]: c, ...extra }) }));
  ctxMenu(cx, cy, n ? [
    { label: "Color", ic: "edit", sub: sw(SKETCH_COLORS, "strokeColor") },
    { label: "Fill", ic: "rect", sub: [{ label: "None", ic: "x", run: () => sketchPaint({ backgroundColor: "transparent" }) }, ...sw(SKETCH_FILLS, "backgroundColor", { fillStyle: "solid" })] },
    { label: "Thickness", ic: "type", sub: [["Thin", 1], ["Medium", 2], ["Bold", 4]].map(([l, w]) => ({ label: l, run: () => sketchPaint({ strokeWidth: w }) })) },
    "-",
    { label: "Duplicate", ic: "copy", kbd: "Ctrl+D", run: () => sketchKey("d", "KeyD", { ctrlKey: true }) },
    { label: "Bring to front", ic: "front", run: () => sketchKey("]", "BracketRight", { ctrlKey: true, shiftKey: true }) },
    { label: "Send to back", ic: "back", run: () => sketchKey("[", "BracketLeft", { ctrlKey: true, shiftKey: true }) },
    "-",
    { label: n > 1 ? `Delete ${n}` : "Delete", ic: "trash", kbd: "Del", danger: true, run: () => sketchKey("Delete", "Delete") },
  ] : [
    { label: "Select all", ic: "select", kbd: "Ctrl+A", off: !sketchEls.length, run: () => sketchApi?.updateScene({ appState: { selectedElementIds: Object.fromEntries(sketchApi.getSceneElements().map((e) => [e.id, true])) } }) },
    { label: "Stop drawing", ic: "x", kbd: "Esc", run: () => setSketch(false) },
  ]);
}
// Clicks around the sketch: while drawing is off, clicking or dragging the sketch selection box (or a stroke on open
// canvas) moves it directly on the canvas — alongside any selected cards — without hijacking into drawing mode. Double-click
// opens Excalidraw in selection mode to resize, rotate, or edit text. Clicking a card never opens Excalidraw. While drawing
// with the selection tool, dragging inside the selection box or on its handles passes through to Excalidraw; dragging
// outside starts our touch-select marquee, and clicking a card leaves drawing mode.
function bindSketchClicks(canvas) {
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || orchMode !== "free" || orchMax) return;
    if (e.altKey && !sketchOn && onCanvasBg(e.target, canvas)) { e.preventDefault(); e.stopImmediatePropagation(); quickInk(e, canvas); return; }
    if (!sketchOn) {
      if (isSpacePressed || orchTool !== "select") return;
      if (e.target.closest?.("#orch-sketch-sel")) {
        e.preventDefault(); e.stopImmediatePropagation();
        if (e.detail === 2) { setSketch(true, "selection", [...orchSketchSelected]); return; }
        startUnifiedSketchDrag(e, canvas);
        return;
      }
      // Only pick up a bare stroke on open canvas background — never steal clicks from cards.
      if (!onCanvasBg(e.target, canvas)) return;
      const hit = sketchHit(e.clientX, e.clientY, false);
      if (hit && !hit.locked) {
        e.preventDefault(); e.stopImmediatePropagation();
        if (e.detail === 2) { setSketch(true, "selection", [hit.id]); return; }
        if (e.shiftKey || e.metaKey || e.ctrlKey) {
          if (orchSketchSelected.has(hit.id)) orchSketchSelected.delete(hit.id);
          else orchSketchSelected.add(hit.id);
        } else if (!orchSketchSelected.has(hit.id)) {
          orchSelected.clear(); orchSketchSelected.clear();
          orchSketchSelected.add(hit.id);
        }
        updateSelectionUI();
        if (orchSketchSelected.has(hit.id)) startUnifiedSketchDrag(e, canvas, hit.id);
      }
      return;
    }
    if (!sketchApi) return;
    const hit = sketchHit(e.clientX, e.clientY, false), inSel = sketchHitSelection(e.clientX, e.clientY);
    if (sketchToolNow === "selection" && !hit && !inSel && document.elementsFromPoint(e.clientX, e.clientY).some((el) => el.closest(".orch-pane"))) {
      e.preventDefault(); e.stopPropagation();
      setSketch(false);
    }
  }, true);
  // Inside Excalidraw's selection tool: dragging outside any shape and outside the current selection box/handles uses our
  // touch-select marquee (selects every shape touched, not only fully enclosed). Inside the selection box or on handles,
  // Excalidraw keeps the pointer so drag/resize/rotate work natively.
  canvas.addEventListener("pointerdown", (e) => {
    if (!sketchOn || e.button !== 0 || sketchToolNow !== "selection" || !e.target.closest?.(".orch-sketch")) return;
    if (sketchHit(e.clientX, e.clientY) || sketchHitSelection(e.clientX, e.clientY)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const r = canvas.getBoundingClientRect(), at = (ev) => [(ev.clientX - r.left - orchPanX) / orchZoom, (ev.clientY - r.top - orchPanY) / orchZoom], a = at(e);
    const keep = e.shiftKey ? sketchSelected() : []; // Shift adds to what was selected
    canvas.insertAdjacentHTML("beforeend", '<div class="orch-sketch-box" id="orch-sketch-box"></div>');
    const boxEl = canvas.querySelector("#orch-sketch-box");
    const pick = (ev) => {
      const b = at(ev), x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
      Object.assign(boxEl.style, { left: `${x0 * orchZoom + orchPanX}px`, top: `${y0 * orchZoom + orchPanY}px`, width: `${(x1 - x0) * orchZoom}px`, height: `${(y1 - y0) * orchZoom}px` });
      sketchPickIn(x0, y0, x1, y1, keep);
    };
    pick(e);
    addEventListener("pointermove", pick);
    addEventListener("pointerup", () => { removeEventListener("pointermove", pick); boxEl.remove(); $("#orch-sketch .excalidraw")?.focus(); }, { once: true });
  }, true);
  canvas.addEventListener("contextmenu", (e) => {
    if (!e.target.closest?.(".orch-sketch.on")) return;
    e.preventDefault(); e.stopPropagation();
    sketchMenu(e.clientX, e.clientY);
  }, true);
}
// Esc leaves drawing, before anything else sees it: not while a label is being typed (Esc ends that first) or a menu is open.
window.addEventListener("keydown", (e) => {
  if (!sketchOn || e.key !== "Escape" || ctxEl || sketchApi?.getAppState().editingTextElement || document.querySelector("dialog[open]")) return;
  e.preventDefault(); e.stopPropagation();
  setSketch(false);
}, true);
// Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y: the canvas's history (histStep), the drawing's included, before Excalidraw sees them; a
// field keeps its own undo, a terminal its ^Z, a browser card its page's. Elsewhere Ctrl+Z brings back a deleted to-do.
window.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || (e.code !== "KeyZ" && e.code !== "KeyY")) return;
  if (e.target.closest?.("input, textarea, select, [contenteditable], .orch-br-view") || document.querySelector("dialog[open]") || sketchApi?.getAppState().editingTextElement) return;
  const back = e.code === "KeyZ" && !e.shiftKey;
  if (route().pg === "agents") { e.preventDefault(); e.stopPropagation(); histStep(back); }
  else if (back && tdGone) { e.preventDefault(); ACTIONS["td-undo"](); }
}, true);
// Alt + drag on the empty canvas: a quick freehand stroke without entering drawing (shown live, then added to the sketch).
function quickInk(e, canvas) {
  const r = canvas.getBoundingClientRect(), pts = [[e.clientX - r.left, e.clientY - r.top]];
  canvas.insertAdjacentHTML("beforeend", `<svg class="orch-ink" id="orch-ink"><polyline points="" /></svg>`);
  const line = canvas.querySelector("#orch-ink polyline");
  line.style.stroke = sketchColor; // the svg has the sketch's dark-theme filter, so it looks as it will once added
  const move = (ev) => { pts.push([ev.clientX - r.left, ev.clientY - r.top]); line.setAttribute("points", pts.join(" ")); };
  const up = async () => {
    removeEventListener("pointermove", move); removeEventListener("pointerup", up);
    if (pts.length > 2) {
      const sc = pts.map(([x, y]) => [(x - orchPanX) / orchZoom, (y - orchPanY) / orchZoom]), [x, y] = sc[0];
      const rel = sc.map(([a, b]) => [a - x, b - y]), xs = rel.map((p) => p[0]), ys = rel.map((p) => p[1]);
      await mountSketch();
      for (let n = 0; n < 50 && !sketchApi; n++) await new Promise((res) => setTimeout(res, 100));
      const lib = await loadExcalidraw().catch(() => null);
      if (sketchApi && lib) {
        const [el] = lib.restoreElements([{ type: "freedraw", id: `ink${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, x, y, points: rel, pressures: [], simulatePressure: true,
          width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys), strokeColor: sketchColor, strokeWidth: 2 }], null);
        sketchApi.updateScene({ elements: [...sketchApi.getSceneElements(), el], captureUpdate: "IMMEDIATELY" });
        await paintSketchSvg(sketchApi.getSceneElements()); // the live line goes once the stroke shows
      }
    }
    $("#orch-ink")?.remove();
  };
  addEventListener("pointermove", move); addEventListener("pointerup", up);
}
const SKETCH_COLOR_MAP = { white: "#1e1e1e", black: "#1e1e1e", red: "#e03131", violet: "#9c36b5", purple: "#9c36b5", blue: "#1971c2", green: "#2f9e44", orange: "#e8590c", yellow: "#f08c00", gray: "#868e96" };
const SKETCH_FILL_MAP = { red: "#ffc9c9", yellow: "#ffec99", blue: "#a5d8ff", green: "#b2f2bb", violet: "#eebefa", purple: "#eebefa", orange: "#ffd8a8", transparent: "transparent" };
const pickStroke = (c) => !c ? "#1e1e1e" : SKETCH_COLOR_MAP[String(c).toLowerCase()] || (/^#[0-9a-f]{3,8}$/i.test(c) ? c : "#1e1e1e");
const pickFill = (c) => !c ? "transparent" : SKETCH_FILL_MAP[String(c).toLowerCase()] || (/^#[0-9a-f]{3,8}$/i.test(c) ? c : "transparent");
const findCardOn = (panes, ref) => {
  const q = String(ref || "").replace(/^card:/i, "").trim().toLowerCase();
  if (!q) return null;
  return (panes || []).find((p) => p.id?.toLowerCase() === q || paneKey(p).toLowerCase() === q || paneLabel(p).toLowerCase().includes(q)) || null;
};

// Builds Excalidraw elements from declarative agent specs (rect, ellipse, diamond, text, arrow, frame) with optional card anchoring.
function buildAgentSketch(specs, lib, panes, existing, parent, group) {
  const skeletons = [], boxById = new Map();
  let autoX = 0, autoY = 0, hasAbsolute = false;
  const uid = (hint) => (typeof hint === "string" && /^[\w-]{1,40}$/.test(hint)) ? hint : `ag_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const nonArrows = specs.filter((e) => e.type !== "arrow");
  const arrows = specs.filter((e) => e.type === "arrow");
  for (const e of nonArrows) {
    const id = uid(e.id);
    if (e.type === "frame" && Array.isArray(e.wrap_cards) && e.wrap_cards.length) {
      const cards = e.wrap_cards.map((r) => findCardOn(panes, r)).filter((p) => p && typeof p.x === "number");
      if (cards.length) {
        hasAbsolute = true;
        const pad = Number(e.padding) || 36;
        const x = Math.min(...cards.map((p) => p.x)) - pad, y = Math.min(...cards.map((p) => p.y)) - pad - (e.label ? 28 : 0);
        const w = Math.max(...cards.map((p) => p.x + p.w)) - x + pad, h = Math.max(...cards.map((p) => p.y + p.h)) - y + pad;
        boxById.set(id, { x, y, w, h });
        skeletons.push({ id, type: "rectangle", x, y, width: w, height: h, strokeColor: pickStroke(e.color || "blue"), backgroundColor: pickFill(e.fill), strokeStyle: "dashed", strokeWidth: 2, roundness: { type: 3 }, customData: { by: parent?.id || "", group } });
        if (e.label) skeletons.push({ id: `${id}_lbl`, type: "text", x: x + 12, y: y + 8, text: String(e.label).slice(0, 120), fontSize: 18, strokeColor: pickStroke(e.color || "blue"), customData: { by: parent?.id || "", group } });
        continue;
      }
    }
    const near = e.near_card ? findCardOn(panes, e.near_card) : null;
    const w = Math.max(40, Math.min(1200, Number(e.w ?? e.width) || (e.type === "text" ? 180 : 180)));
    const h = Math.max(30, Math.min(800, Number(e.h ?? e.height) || (e.type === "text" ? 32 : 84)));
    let x, y;
    if (typeof e.x === "number" && typeof e.y === "number") { x = e.x; y = e.y; hasAbsolute = true; }
    else if (near && typeof near.x === "number") { x = near.x + near.w + 48; y = near.y + autoY; autoY += h + 28; hasAbsolute = true; }
    else { x = autoX; y = autoY; autoX += w + 70; if (autoX > 760) { autoX = 0; autoY += 140; } }
    boxById.set(id, { x, y, w, h });
    if (e.type === "text") {
      skeletons.push({ id, type: "text", x, y, text: String(e.text ?? e.label ?? "").slice(0, 1000) || "Note", fontSize: Math.max(12, Math.min(48, Number(e.size) || 18)), strokeColor: pickStroke(e.color), customData: { by: parent?.id || "", group } });
    } else {
      const kind = e.type === "rect" || e.type === "frame" ? "rectangle" : e.type;
      const fill = pickFill(e.fill);
      skeletons.push({
        id, type: kind, x, y, width: w, height: h,
        strokeColor: pickStroke(e.color), backgroundColor: fill, fillStyle: fill === "transparent" ? "hachure" : "solid",
        strokeStyle: e.type === "frame" ? "dashed" : "solid", strokeWidth: 2, roundness: kind === "rectangle" ? { type: 3 } : undefined,
        ...(e.label ? { label: { text: String(e.label).slice(0, 300), fontSize: 16 } } : {}),
        customData: { by: parent?.id || "", group },
      });
    }
  }
  const boxOf = (ref) => {
    if (!ref) return null;
    if (boxById.has(ref)) return { id: ref, box: boxById.get(ref), bind: true };
    const ex = existing.find((x) => !x.isDeleted && x.id === ref);
    if (ex) return { id: ex.id, box: sketchBox(ex), bind: true };
    const card = findCardOn(panes, ref);
    if (card && typeof card.x === "number") { hasAbsolute = true; return { id: "", box: { x: card.x, y: card.y, w: card.w, h: card.h }, bind: false }; }
    return null;
  };
  for (const e of arrows) {
    const a = boxOf(e.from), b = boxOf(e.to);
    if (!a || !b) continue;
    const ax = a.box.x + a.box.w / 2, ay = a.box.y + a.box.h / 2, bx = b.box.x + b.box.w / 2, by = b.box.y + b.box.h / 2;
    const dx = bx - ax, dy = by - ay;
    const sx = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? a.box.x + a.box.w + 4 : a.box.x - 4) : ax;
    const sy = Math.abs(dx) >= Math.abs(dy) ? ay : (dy >= 0 ? a.box.y + a.box.h + 4 : a.box.y - 4);
    const tx = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? b.box.x - 4 : b.box.x + b.box.w + 4) : bx;
    const ty = Math.abs(dx) >= Math.abs(dy) ? by : (dy >= 0 ? b.box.y - 4 : b.box.y + b.box.h + 4);
    skeletons.push({
      id: uid(e.id), type: "arrow", x: sx, y: sy, width: tx - sx, height: ty - sy,
      strokeColor: pickStroke(e.color), strokeWidth: 2,
      ...(a.bind ? { start: { id: a.id } } : {}), ...(b.bind ? { end: { id: b.id } } : {}),
      ...(e.label ? { label: { text: String(e.label).slice(0, 120), fontSize: 14 } } : {}),
      customData: { by: parent?.id || "", group },
    });
  }
  const els = lib.convertToExcalidrawElements(skeletons, { regenerateIds: false });
  return { els, hasAbsolute };
}

// An agent's `overlook draw` / `sketch_draw`: Mermaid or declarative shapes, placed beside the agent's card (or anchored to cards).
async function sketchFromAgent(spec, parent) {
  if (!$("#orch-sketch")) return { why: "the canvas isn't showing" };
  const lib = await loadExcalidraw().catch(() => null);
  if (!lib) return { why: "the drawing tools didn't load" };
  const on = hiddenOn(parent);
  if (!on) {
    await mountSketch();
    for (let n = 0; n < 50 && !sketchApi; n++) await new Promise((r) => setTimeout(r, 100));
    if (!sketchApi) return { why: "the drawing tools didn't load" };
  }
  const panes = on?.panes || orchPanes;
  const rawHad = on ? (on.sketch || []) : sketchApi.getSceneElements();
  const group = spec.group || "";
  const kept = (spec.replace && group) ? rawHad.filter((e) => e.customData?.group !== group) : rawHad;
  const had = kept.filter((e) => !e.isDeleted);
  let els = [], hasAbsolute = false;
  if (Array.isArray(spec.elements) && spec.elements.length) {
    try {
      const built = buildAgentSketch(spec.elements, lib, panes, had, parent, group);
      els = built.els; hasAbsolute = built.hasAbsolute;
    } catch (e) { return { why: `sketch elements: ${String(e?.message || e).slice(0, 160)}` }; }
  } else {
    try { els = await lib.fromMermaid(spec.text || ""); } catch (e) { return { why: `Mermaid: ${String(e?.message || e).slice(0, 160)}` }; }
  }
  if (!els.length) return { why: "nothing to draw" };
  for (const e of els) e.customData = { ...(e.customData || {}), by: parent?.id || "", ...(group ? { group } : {}) };
  if (!hasAbsolute) {
    // beside its card, below what's already there (an earlier drawing, a note), not on top of it
    const bs = els.map(sketchBox), minX = Math.min(...bs.map((b) => b.x)), minY = Math.min(...bs.map((b) => b.y));
    const at = clearSpot({ x: (parent?.x ?? 0) + (parent?.w ?? 0) + 60, y: parent?.y ?? 0, w: Math.max(...bs.map((b) => b.x + b.w)) - minX, h: Math.max(...bs.map((b) => b.y + b.h)) - minY },
      [...had.map(sketchBox), ...panes.filter((p) => typeof p.x === "number")]);
    for (const e of els) { e.x += at.x - minX; e.y += at.y - minY; }
  }
  const next = [...kept, ...els];
  if (on) { on.sketch = next; saveCanvas(); syncWires(true); }
  else {
    sketchEls = next;
    sketchApi.updateScene({ elements: next });
    await paintSketchSvg(next);
    saveCanvas(); syncWires(true);
  }
  return { why: "", result: { drawn: els.length, group, ids: els.filter((e) => !e.containerId).map((e) => e.id).slice(0, 30) } };
}
// Keep backward-compatible alias used by tests.
async function sketchFromMermaid(src, parent) { return (await sketchFromAgent({ text: src }, parent)).why; }

async function sketchClearAgent(spec, parent) {
  const on = hiddenOn(parent);
  const cur = on ? (on.sketch || []) : (sketchApi ? sketchApi.getSceneElements() : sketchEls);
  const idSet = Array.isArray(spec.ids) ? new Set(spec.ids) : null;
  const match = (e) => {
    if (e.isDeleted) return false;
    if (spec.all) return true;
    if (idSet && (idSet.has(e.id) || (e.containerId && idSet.has(e.containerId)))) return true;
    if (spec.group && e.customData?.group === spec.group) return true;
    if (spec.mine && parent && e.customData?.by === parent.id) return true;
    return false;
  };
  let removed = 0;
  const next = cur.filter((e) => { if (match(e)) { removed++; return false; } return true; });
  if (on) { on.sketch = next; saveCanvas(); syncWires(true); }
  else {
    sketchEls = next;
    if (sketchApi) sketchApi.updateScene({ elements: next });
    await paintSketchSvg(next);
    saveCanvas(); syncWires(true);
  }
  return { why: "", result: { removed } };
}

async function sketchShotAgent(spec, parent) {
  const postShot = (payload) => api("/api/canvas/sketch-shot", { id: spec.id, ...payload }).catch(() => {});
  const lib = await loadExcalidraw().catch(() => null);
  if (!lib?.exportToBlob) return postShot({ error: "drawing export unavailable (restart Overlook to rebuild the Excalidraw bundle)" });
  const on = hiddenOn(parent);
  const panes = on?.panes || orchPanes;
  const raw = on ? (on.sketch || []) : (sketchApi ? sketchApi.getSceneElements() : sketchEls);
  const live = raw.filter((e) => !e.isDeleted);
  if (!live.length) return postShot({ error: "nothing is drawn on the canvas" });
  let exportEls = [...live];
  if (spec.includeCards && lib.convertToExcalidrawElements) {
    const cardSkels = [];
    for (const p of panes) {
      if (typeof p.x !== "number" || typeof p.w !== "number") continue;
      cardSkels.push({ type: "rectangle", x: p.x, y: p.y, width: p.w, height: p.h, strokeColor: "#555a66", backgroundColor: "transparent", strokeStyle: "dashed", strokeWidth: 1, opacity: 45 });
      cardSkels.push({ type: "text", x: p.x + 10, y: p.y + 8, text: `[${p.kind}] ${paneLabel(p)}`, fontSize: 14, strokeColor: "#868e96", opacity: 65 });
    }
    if (cardSkels.length) exportEls = [...lib.convertToExcalidrawElements(cardSkels, { regenerateIds: true }), ...live];
  }
  try {
    const blob = await lib.exportToBlob({
      elements: exportEls, files: null, mimeType: "image/png",
      appState: { exportBackground: true, viewBackgroundColor: "#141416", exportWithDarkMode: true },
      exportPadding: 24, maxWidthOrHeight: 1600,
    });
    const base64 = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result || "").split(",")[1] || "");
      fr.onerror = () => rej(new Error("failed to encode PNG"));
      fr.readAsDataURL(blob);
    });
    let width = 0, height = 0;
    try { const bmp = await createImageBitmap(blob); width = bmp.width; height = bmp.height; bmp.close(); } catch {}
    await postShot({ base64, width, height, elementCount: live.length });
  } catch (e) {
    await postShot({ error: String(e?.message || e).slice(0, 200) });
  }
}
// Box b where it is, or moved down past every box it would touch (40px apart).
function clearSpot(b, boxes) {
  const hit = () => boxes.find((q) => b.x < q.x + q.w + 40 && b.x + b.w + 40 > q.x && b.y < q.y + q.h + 40 && b.y + b.h + 40 > q.y);
  for (let n = 0, q; n < 100 && (q = hit()); n++) b = { ...b, y: q.y + q.h + 40 };
  return b;
}

// A short accent ring round a card, to point at it: focusing it (pane-flash), an agent writing into a note (pane-wrote).
function flashCard(k, cls = "pane-flash", ms = 700) {
  const card = $(`.orch-pane[data-key="${CSS.escape(k)}"]`);
  card?.classList.remove(cls); void card?.offsetWidth; // a second one while the first runs starts it again
  card?.classList.add(cls); setTimeout(() => card?.classList.remove(cls), ms); // not "flash": the Home's card uses that name
  return card;
}
// The mouse's back/forward buttons (4 and 5) on a browser card, or with one clicked into, go to its page, not Overlook's.
for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "auxclick"]) addEventListener(type, (e) => {
  if (e.button !== 3 && e.button !== 4) return;
  const v = e.target.closest?.(".orch-br-view") || document.activeElement?.closest?.(".orch-br-view");
  if (!v) return;
  e.preventDefault(); e.stopPropagation();
  if (type === "pointerup") v.dispatchEvent(new CustomEvent("br-nav", { detail: e.button === 3 ? "back" : "fwd" }));
}, true);
// The browser card: a real headless browser on the server (browser.ts) whose screen streams in as JPEG frames over
// /ws/browser; the card's mouse, wheel and keys go back as input. Agents wired to it drive the same page.
const brs = new Map(); // card id -> { ws, ro, fit }
function addBrowser(at, url = "about:blank", name = "") {
  const p = { kind: "browser", id: `br${++orchSeq}`, url, ...(name && { name }) };
  if (!addAt(p, at)) return;
  saveCanvas();
  if (url === "about:blank") setTimeout(() => $(`.orch-pane[data-key="${CSS.escape(paneKey(p))}"] .orch-br-url`)?.focus(), 120);
}
// What was typed in the address bar: an address (scheme optional, localhost:port too) or a search.
const brUrl = (v) => {
  v = v.trim();
  if (/^(https?:\/\/|about:blank$)/i.test(v)) return v;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(v)) return `http://${v}`;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(v)) return `https://${v}`;
  return `https://duckduckgo.com/?q=${encodeURIComponent(v)}`;
};
// The card's title bar: the page's icon (a globe until it loads, or when it has none) and its title.
function brHead(p) {
  const t = $(`.orch-pane[data-key="${CSS.escape(paneKey(p))}"] .win-title`);
  if (!t || t.classList.contains("editing")) return;
  t.querySelector("b").textContent = paneLabel(p);
  let f = t.querySelector(".win-fav");
  if (!f) { f = document.createElement("span"); f.className = "win-fav"; t.prepend(f); }
  if (f.dataset.src === (p.icon || "")) return;
  f.dataset.src = p.icon || "";
  f.innerHTML = icon("globe", 13);
  if (!p.icon) return;
  const img = new Image(14, 14), src = p.icon;
  img.alt = ""; img.referrerPolicy = "no-referrer";
  img.onload = () => { if (f.dataset.src === src) f.replaceChildren(img); };
  img.src = src;
}
const BR_ZOOM = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2], BR_PHONE = 390;
const brBar = () => `<div class="orch-br-bar">
        <button type="button" class="orch-br-btn" data-br="back" title="Back" aria-label="Back" disabled>${icon("l", 15)}</button>
        <button type="button" class="orch-br-btn" data-br="fwd" title="Forward" aria-label="Forward" disabled>${icon("r", 15)}</button>
        <button type="button" class="orch-br-btn" data-br="reload" title="Reload" aria-label="Reload">${icon("reload", 13)}</button>
        <label class="orch-br-addr"><input class="orch-br-url" type="text" spellcheck="false" autocomplete="off" aria-label="Address" placeholder="Search or type an address"><span class="orch-br-disp" aria-hidden="true"></span></label>
        <button type="button" class="orch-br-zoom" data-brz="reset" title="Back to 100% (Ctrl+0)" hidden></button>
        <button type="button" class="orch-br-btn" data-brz="menu" title="Page width and zoom" aria-label="Page width and zoom"></button>
        <i class="orch-br-load" aria-hidden="true"></i>
      </div>`;
// In the desktop app (desktop/): the card is a real browser, Electron's <webview> in its own persistent session: sound,
// video, popups, downloads, uploads, text selection, its right-click menu. The web page streams the server's (below).
// ponytail: agents' `overlook browser` still drive the server's tab, not this one; and the page reloads when the canvas is
// rebuilt (leaving #/agents, switching canvases). Next: the server drives the webview over CDP.
const DESKTOP = !!window.overlookDesktop, wvCards = new Map(); // a webview's webContents id -> its card
const brTabApi = new Map(); // card id -> { open(url, front) }: its tabs (mountWebview)
// The last private tab gone (its tab or its card closed): the private session is wiped, as a private window's is. Checked
// on a tab's close and on every canvas save; a webview fires no "destroyed" when it leaves the page.
let hadPrivate = false;
function privateGone() {
  if (!hadPrivate) return;
  setTimeout(() => { if (hadPrivate && !document.querySelector('webview[partition="incognito"]')) { hadPrivate = false; window.overlookDesktop.privateClear?.(); } }, 0);
}
// A link meant for a new tab opens one in the same card, in front unless it asked for the background (middle click)
DESKTOP && window.overlookDesktop.onOpen((from, url, disp) => {
  const p = wvCards.get(from);
  if (p && brTabApi.has(p.id)) return brTabApi.get(p.id).open(url, disp !== "background-tab", undefined, disp === "private");
  const q = { kind: "browser", id: `br${++orchSeq}`, url, w: p?.w || 960, h: p?.h || 640 };
  if (p && typeof p.x === "number") placeBeside(p, q, orchPanes);
  if (addPane(q)) saveCanvas();
});
// Your Zen (or Firefox) cookies into the card browser: its sites open signed in. The cards reload to use them.
// Ads and trackers blocked in the cards (desktop/main.cjs shields): on unless turned off in a card's menu.
let brShields = true;
DESKTOP && window.overlookDesktop.shields?.().then((v) => { if (typeof v === "boolean") brShields = v; }, () => {});
async function setShields(on, reload) {
  const v = await window.overlookDesktop.shields?.(on).catch(() => null);
  if (typeof v !== "boolean") return toast("Couldn't change ad blocking");
  brShields = v;
  toast(v ? "Ads and trackers blocked" : "Ad blocking off");
  reload();
}
async function importLogins(from) {
  toast("Importing your logins…");
  const r = await window.overlookDesktop.importLogins(from).catch((e) => ({ error: e.message }));
  if (r.error) return toast(`Couldn't import: ${esc(r.error)}`);
  toast(`Imported ${r.count} logins from ${esc(r.browser)}`);
  document.querySelectorAll(".orch-br-view.wv webview").forEach((w) => w.reload());
}
// The desktop card is a browser the way Brave is: tabs on top (one <webview> each; the ones behind are .off, hidden and
// left alone by the zoom's freeze), the toolbar under them (back, forward, reload, the address with its lock, zoom,
// menu), the page. p.tabs/p.tab keep them; p.url, title and icon are the shown tab's, so agents (who drive the tab you
// see), the phone and the card's name follow it.
function mountWebview(feed, p) {
  const safe = (u) => (u && /^(https?:\/\/|about:blank$)/i.test(u) ? u : "about:blank");
  if (!Array.isArray(p.tabs) || !p.tabs.length) p.tabs = [{ url: safe(p.url), title: p.title || "", icon: p.icon || "" }];
  p.tab = Math.min(Math.max(0, p.tab | 0), p.tabs.length - 1);
  feed.innerHTML = `<div class="orch-br bv"><div class="bv-strip" role="tablist" aria-label="Tabs"></div>${brBar()}<div class="orch-br-view wv"></div></div>`;
  const strip = feed.querySelector(".bv-strip"), view = feed.querySelector(".orch-br-view"), bar = feed.querySelector(".orch-br-bar");
  const urlIn = feed.querySelector(".orch-br-url"), disp = feed.querySelector(".orch-br-disp");
  const [backB, fwdB] = ["back", "fwd"].map((k) => bar.querySelector(`[data-br="${k}"]`)), zoomB = bar.querySelector('[data-brz="reset"]'), menuB = bar.querySelector('[data-brz="menu"]');
  const wvs = []; // one per tab, in p.tabs' order: { wv, ready, id }
  const cur = () => wvs[p.tab];
  const mirror = () => { const t = p.tabs[p.tab]; p.url = t.url; p.title = t.title; p.icon = t.icon || undefined; };
  const showUrl = () => {
    const u = p.url === "about:blank" ? "" : p.url || "", m = /^(https?):\/\/(?:www\.)?([^/?#]*)(.*)$/i.exec(u);
    if (document.activeElement !== urlIn) urlIn.value = u;
    disp.innerHTML = m ? `${icon(m[1] === "https" ? "lock" : "globe", 13)}<b>${esc(m[2])}</b>${m[3] && m[3] !== "/" ? `<span>${esc(m[3])}</span>` : ""}` : esc(u);
  };
  const tabName = (t) => t.title || (t.url === "about:blank" ? (t.private ? "Private tab" : "New tab") : t.url.replace(/^https?:\/\/(www\.)?/, ""));
  let born = -1; // a tab just opened: it grows in once (paintTabs redraws the strip often)
  const paintTabs = () => {
    feed.querySelector(".bv").classList.toggle("private", !!p.tabs[p.tab]?.private); // Brave's purple for a private tab
    strip.innerHTML = p.tabs.map((t, i) => `<div class="bv-tab${i === p.tab ? " on" : ""}${t.private ? " private" : ""}${i === born ? " born" : ""}" role="tab" aria-selected="${i === p.tab}" data-i="${i}" title="${esc(tabName(t))}${t.private ? " (private)" : ""}">
        <span class="bv-fav">${t.private && !t.icon ? icon("mask", 15) : t.icon ? `<img src="${esc(t.icon)}" alt="" width="16" height="16" referrerpolicy="no-referrer">` : icon("globe", 14)}</span><span class="bv-name">${esc(tabName(t))}</span>
        <button type="button" class="bv-x" data-x="${i}" title="Close tab (Ctrl+W)" aria-label="Close tab">${icon("x", 11)}</button></div>`).join("")
      + `<button type="button" class="bv-new" title="New tab (Ctrl+T)" aria-label="New tab">${icon("plus", 15)}</button>`;
    born = -1;
  };
  const nav = () => {
    const c = cur();
    if (c?.ready) { backB.disabled = !c.wv.canGoBack(); fwdB.disabled = !c.wv.canGoForward(); }
    showUrl(); brHead(p); saveCanvasSoon(); syncWires();
  };
  // the server drives the shown tab for agents and shows it to a phone (browser.ts deskTab)
  const register = () => { const c = cur(); if (c?.ready) window.overlookDesktop.wvTarget?.(c.id).then((t) => t && api("/api/browser/desktop", { id: p.id, ...t })).catch(() => {}); };
  const tools = () => {
    const z = p.zoom || 1;
    zoomB.hidden = z === 1; zoomB.textContent = `${Math.round(z * 100)}%`;
    menuB.innerHTML = icon("menu", 16);
    menuB.classList.toggle("on", !!p.mobile || z !== 1);
    view.classList.toggle("phone", !!p.mobile);
    for (const r of wvs) if (r.ready) r.wv.setZoomFactor(z);
  };
  const setView = (o) => { Object.assign(p, o); if (p.zoom === 1) delete p.zoom; if (!p.mobile) delete p.mobile; tools(); saveCanvasSoon(); };
  const zoomBy = (d) => { const i = BR_ZOOM.indexOf(p.zoom || 1); setView({ zoom: d ? BR_ZOOM[Math.max(0, Math.min(BR_ZOOM.length - 1, (i < 0 ? 5 : i) + d))] : 1 }); };
  const loading = (on) => {
    if (on) { bar.classList.remove("loading", "loaded"); void bar.offsetWidth; bar.classList.add("loading"); }
    else if (bar.classList.contains("loading")) { bar.classList.remove("loading"); bar.classList.add("loaded"); }
  };
  const changed = (rec) => { paintTabs(); if (cur() === rec) { mirror(); nav(); } else saveCanvasSoon(); };
  const addWv = (i, url, priv) => {
    const wv = document.createElement("webview"), rec = { wv, ready: false, id: 0 };
    // a private tab: an in-memory session shared by the private tabs, wiped when the last of them goes (main.cjs)
    wv.setAttribute("partition", priv ? "incognito" : "persist:browser"); wv.setAttribute("allowpopups", ""); wv.setAttribute("src", safe(url));
    if (priv) hadPrivate = true;
    const tab = () => p.tabs[wvs.indexOf(rec)] || {};
    wv.addEventListener("dom-ready", () => {
      if (!rec.ready) { rec.ready = true; rec.id = wv.getWebContentsId(); wvCards.set(rec.id, p); wv.setZoomFactor(p.zoom || 1); if (cur() === rec) register(); }
      if (cur() === rec) nav();
    });
    wv.addEventListener("did-start-loading", () => cur() === rec && loading(true));
    wv.addEventListener("did-stop-loading", () => cur() === rec && loading(false));
    const went = (e) => { if (e.isMainFrame === false) return; tab().url = e.url; changed(rec); };
    wv.addEventListener("did-navigate", went);
    wv.addEventListener("did-navigate-in-page", went);
    wv.addEventListener("page-title-updated", (e) => { tab().title = e.title; changed(rec); });
    wv.addEventListener("page-favicon-updated", (e) => { const f = e.favicons?.find((u) => /^https?:/.test(u)); if (f && f !== tab().icon) { tab().icon = f; changed(rec); } });
    wv.addEventListener("ipc-message", (e) => {
      if (e.channel === "url") urlIn.focus();
      else if (e.channel === "zoom") zoomBy(e.args[0]);
      else if (e.channel === "alt") altHeld(e.args[0]);
      else if (e.channel === "tab") tabKey(e.args[0]);
      else if (e.channel === "wheel") { // the page's Ctrl + wheel / pinch (guest.cjs): the canvas zooms about that point
        const m = e.args[0], r = wv.getBoundingClientRect(), k = r.width / (m.w || r.width);
        $("#orch-canvas")?.dispatchEvent(new WheelEvent("wheel", { deltaX: m.dx, deltaY: m.dy, deltaMode: m.mode, clientX: r.left + m.x * k, clientY: r.top + m.y * k, ctrlKey: true, bubbles: true, cancelable: true }));
      }
    });
    wv.addEventListener("destroyed", () => { if (rec.id) wvCards.delete(rec.id); });
    wvs.splice(i, 0, rec);
    view.appendChild(wv);
    return rec;
  };
  const show = (i) => {
    p.tab = Math.max(0, Math.min(p.tabs.length - 1, i));
    wvs.forEach((r, j) => r.wv.classList.toggle("off", j !== p.tab));
    mirror(); paintTabs(); nav(); register(); loading(false);
    if (p.url === "about:blank") setTimeout(() => urlIn.focus(), 60); else cur().wv.focus();
  };
  // at: where it goes (a link's tab right of the one it came from; a new tab last, as in Brave)
  const open = (url = "about:blank", front = true, at = p.tab + 1, priv = false) => {
    p.tabs.splice(at, 0, { url: safe(url), title: "", icon: "", ...(priv && { private: true }) });
    const rec = addWv(at, url, priv);
    born = at;
    if (at <= p.tab) p.tab++; // the shown tab moved right
    if (front) show(at); else { rec.wv.classList.add("off"); paintTabs(); saveCanvasSoon(); }
  };
  const close = (i) => {
    if (p.tabs.length === 1) { p.tabs[0] = { url: "about:blank", title: "", icon: "" }; if (wvs[0].ready) wvs[0].wv.loadURL("about:blank"); return show(0); } // the last one: a blank tab, the card stays
    const [r] = wvs.splice(i, 1);
    p.tabs.splice(i, 1);
    if (r.id) wvCards.delete(r.id);
    r.wv.remove();
    privateGone();
    show(i < p.tab ? p.tab - 1 : i === p.tab ? Math.min(i, p.tabs.length - 1) : p.tab);
  };
  const tabKey = (k) => {
    const n = p.tabs.length;
    if (k === "new") open("about:blank", true, n);
    else if (k === "private") open("about:blank", true, n, true);
    else if (k === "close") close(p.tab);
    else if (k === "next") show((p.tab + 1) % n);
    else if (k === "prev") show((p.tab - 1 + n) % n);
    else if (typeof k === "number") show(k === 9 ? n - 1 : k - 1);
  };
  brTabApi.set(p.id, { open });
  strip.addEventListener("click", (e) => {
    const x = e.target.closest(".bv-x");
    if (x) return close(+x.dataset.x);
    if (e.target.closest(".bv-new")) return open("about:blank", true, p.tabs.length);
    const t = e.target.closest(".bv-tab");
    if (t && +t.dataset.i !== p.tab) show(+t.dataset.i);
  });
  // a favicon that doesn't load (a 404 favicon.ico): the tab's own icon instead, and it isn't asked for again
  strip.addEventListener("error", (e) => {
    const tabEl = e.target.tagName === "IMG" && e.target.closest(".bv-tab"), t = tabEl && p.tabs[+tabEl.dataset.i];
    if (!t) return;
    t.icon = "";
    e.target.outerHTML = icon(t.private ? "mask" : "globe", t.private ? 15 : 14);
  }, true);
  strip.addEventListener("auxclick", (e) => { const t = e.button === 1 && e.target.closest(".bv-tab"); if (t) { e.preventDefault(); close(+t.dataset.i); } }); // middle click closes
  strip.addEventListener("dblclick", (e) => { if (e.target === strip) open("about:blank", true, p.tabs.length); });
  urlIn.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") { const u = brUrl(urlIn.value); if (u && cur()?.ready) { cur().wv.loadURL(u); cur().wv.focus(); } }
    if (e.key === "Escape") { urlIn.value = p.url === "about:blank" ? "" : p.url || ""; cur()?.wv.focus(); }
  });
  urlIn.addEventListener("focus", () => urlIn.select());
  urlIn.addEventListener("blur", showUrl);
  const menu = () => [
    { label: "New tab", ic: "plus", kbd: "Ctrl+T", run: () => open("about:blank", true, p.tabs.length) },
    { label: "New private tab", ic: "mask", kbd: "Ctrl+Shift+N", run: () => open("about:blank", true, p.tabs.length, true) },
    { label: "Close tab", ic: "x", kbd: "Ctrl+W", run: () => close(p.tab) },
    "-",
    { label: "Desktop width", ic: "monitor", on: !p.mobile, run: () => setView({ mobile: false }) },
    { label: `Mobile width (${BR_PHONE}px)`, ic: "phone", on: !!p.mobile, run: () => setView({ mobile: true }) },
    "-",
    { label: "Zoom in", ic: "plus", kbd: "Ctrl+=", off: (p.zoom || 1) >= BR_ZOOM.at(-1), run: () => zoomBy(1) },
    { label: "Zoom out", ic: "minus", kbd: "Ctrl+-", off: (p.zoom || 1) <= BR_ZOOM[0], run: () => zoomBy(-1) },
    { label: `Actual size (${Math.round((p.zoom || 1) * 100)}%)`, ic: "search", kbd: "Ctrl+0", off: !p.zoom, run: () => zoomBy(0) },
    "-",
    { label: "Block ads and trackers", ic: "shield", on: brShields, run: () => setShields(!brShields, () => cur()?.ready && cur().wv.reload()) },
    { label: "Import logins from Brave", ic: "lock", run: () => importLogins("brave") },
    { label: "Import logins from Zen", ic: "lock", run: () => importLogins() },
  ];
  bar.addEventListener("click", (e) => {
    const b = e.target.closest("[data-br], [data-brz]");
    if (!b) return;
    if (b.dataset.brz === "menu") return ctxAt(b, menu());
    if (b.dataset.brz === "reset") return zoomBy(0);
    const c = cur();
    if (c?.ready) ({ back: () => c.wv.goBack(), fwd: () => c.wv.goForward(), reload: () => c.wv.reload() })[b.dataset.br]?.();
  });
  p.tabs.forEach((t, i) => addWv(i, t.url, t.private));
  wvs.forEach((r, j) => r.wv.classList.toggle("off", j !== p.tab));
  mirror(); paintTabs(); tools(); showUrl();
  if (p.url === "about:blank") setTimeout(() => urlIn.focus(), 120);
}
function mountBrowser(feed, p) {
  if (DESKTOP) return mountWebview(feed, p);
  brs.get(p.id)?.ws.close(); brs.get(p.id)?.ro.disconnect();
  feed.innerHTML = `<div class="orch-br">${brBar()}
      <div class="orch-br-view" tabindex="0"><canvas></canvas><div class="orch-br-msg"></div></div>
    </div>`;
  const view = feed.querySelector(".orch-br-view"), cv = view.querySelector("canvas"), g = cv.getContext("2d"), msg = view.querySelector(".orch-br-msg");
  const bar = feed.querySelector(".orch-br-bar"), urlIn = feed.querySelector(".orch-br-url"), disp = feed.querySelector(".orch-br-disp");
  const [backB, fwdB] = ["back", "fwd"].map((k) => bar.querySelector(`[data-br="${k}"]`)), zoomB = bar.querySelector('[data-brz="reset"]'), menuB = bar.querySelector('[data-brz="menu"]');
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/browser?id=${encodeURIComponent(p.id)}&url=${encodeURIComponent(p.url || "about:blank")}`);
  ws.binaryType = "arraybuffer";
  const queue = [], out = (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); else if (ws.readyState === 0) queue.push(m); };
  // What covers the page: nothing once frames come, a calm note while starting, on a blank page, or when cut off.
  let live = false, down = "", why = "";
  const state = () => {
    const s = down || (!live ? "start" : p.url === "about:blank" || !p.url ? "blank" : "");
    if (view.dataset.s === s && s !== "err") return;
    view.dataset.s = s;
    const [title, sub, act] = { start: ["Starting the browser"], blank: ["Type an address or a search above"],
      off: ["Disconnected", "Lost the connection to Overlook.", "Reconnect"], err: ["The browser couldn't start", why, "Try again"] }[s] || [];
    if (title) msg.innerHTML = `${icon("globe", 20)}<b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}${act ? `<button type="button" class="btn orch-br-retry">${esc(act)}</button>` : ""}`;
  };
  // The address bar shows the host up front and the rest faint; the field itself (full address) shows on focus.
  const showUrl = () => {
    const u = p.url === "about:blank" ? "" : p.url || "", m = /^https?:\/\/(?:www\.)?([^/?#]*)(.*)$/i.exec(u);
    if (document.activeElement !== urlIn) urlIn.value = u;
    disp.innerHTML = m ? `<b>${esc(m[1])}</b>${m[2] && m[2] !== "/" ? `<span>${esc(m[2])}</span>` : ""}` : esc(u);
  };
  // Page width and zoom live on the card (saved with the canvas); the page is laid out at the card's size over the zoom.
  let vp = [0, 0], sent = "";
  const fit = () => {
    const w = view.clientWidth, h = view.clientHeight, z = p.zoom || 1;
    if (!w || !h || view.closest(".max-anim")) return; // a card growing or shrinking resizes its page once, at the end
    const vw = Math.round(p.mobile ? Math.min(BR_PHONE, w / z) : w / z), vh = Math.round(h / z);
    cv.style.width = p.mobile ? `${vw * z}px` : "";
    view.classList.toggle("phone", !!p.mobile);
    vp = [vw, vh];
    const sig = `${vw}x${vh}@${z}${!!p.mobile}`;
    if (sig !== sent) { sent = sig; out({ t: "size", w: vw, h: vh, z, mobile: !!p.mobile }); }
  };
  const tools = () => {
    const z = p.zoom || 1;
    zoomB.hidden = z === 1; zoomB.textContent = `${Math.round(z * 100)}%`;
    menuB.innerHTML = icon(p.mobile ? "phone" : "monitor", 14);
    menuB.classList.toggle("on", !!p.mobile || z !== 1);
  };
  const setView = (o) => {
    Object.assign(p, o);
    if (p.zoom === 1) delete p.zoom;
    if (!p.mobile) delete p.mobile;
    tools(); fit(); saveCanvasSoon();
  };
  const zoomBy = (d) => {
    const i = BR_ZOOM.indexOf(p.zoom || 1);
    setView({ zoom: BR_ZOOM[Math.max(0, Math.min(BR_ZOOM.length - 1, (i < 0 ? 5 : i) + d))] });
  };
  const menu = () => [
    { label: "Desktop width", ic: "monitor", on: !p.mobile, run: () => setView({ mobile: false }) },
    { label: `Mobile width (${BR_PHONE}px)`, ic: "phone", on: !!p.mobile, run: () => setView({ mobile: true }) },
    "-",
    { label: "Zoom in", ic: "plus", kbd: "Ctrl+=", off: (p.zoom || 1) >= BR_ZOOM.at(-1), run: () => zoomBy(1) },
    { label: "Zoom out", ic: "minus", kbd: "Ctrl+-", off: (p.zoom || 1) <= BR_ZOOM[0], run: () => zoomBy(-1) },
    { label: `Actual size (${Math.round((p.zoom || 1) * 100)}%)`, ic: "search", kbd: "Ctrl+0", off: !p.zoom, run: () => setView({ zoom: 1 }) },
  ];
  // The thin line under the bar: creeps while the page loads, fills and fades when it's done.
  const loading = (on) => {
    if (on) { bar.classList.remove("loading", "loaded"); void bar.offsetWidth; bar.classList.add("loading"); }
    else if (bar.classList.contains("loading")) { bar.classList.remove("loading"); bar.classList.add("loaded"); }
  };
  let drawing = false, next = null;
  // Frames come faster than they can be drawn on a slow machine: only the newest waits, the rest are skipped.
  const draw = async (buf) => {
    if (drawing) { next = buf; return; }
    drawing = true;
    try {
      const bmp = await createImageBitmap(new Blob([buf], { type: "image/jpeg" }));
      if (cv.width !== bmp.width || cv.height !== bmp.height) { cv.width = bmp.width; cv.height = bmp.height; cv.classList.remove("held"); } // the page came at its new size
      g.drawImage(bmp, 0, 0); bmp.close();
      if (!live) { live = true; view.classList.add("framed"); state(); }
    } catch {}
    if (ws.readyState === 1) ws.send("drawn"); // the server sends the next frame only now (browser.ts frame())
    drawing = false;
    if (next) { const n = next; next = null; draw(n); }
  };
  ws.onmessage = (ev) => {
    if (typeof ev.data !== "string") return draw(ev.data);
    const m = JSON.parse(ev.data);
    if (m.t === "nav") {
      const changed = p.url !== m.url || p.title !== m.title || (p.icon || "") !== (m.icon || "");
      p.url = m.url; p.title = m.title; p.icon = m.icon || undefined;
      backB.disabled = !m.back; fwdB.disabled = !m.fwd;
      showUrl(); brHead(p); state();
      if (changed) { saveCanvasSoon(); syncWires(); }
    } else if (m.t === "load") loading(m.on);
    else if (m.t === "vp") vp = [m.w, m.h]; // a desktop card's page keeps its own size: clicks map onto that
    else if (m.t === "gone") { down = "off"; loading(false); state(); }
    // a page it opened (a sign-in popup, a link to a new tab): a card of its own beside this one, gone when that closes
    else if (m.t === "popup") { const q = { kind: "browser", id: m.id, url: "about:blank", w: 520, h: 680 }; if (typeof p.x === "number") placeBeside(p, q, orchPanes); if (addPane(q)) saveCanvas(); }
    else if (m.t === "closed") ACTIONS["orch-unpin"]({ dataset: { key: paneKey(p) } });
    else if (m.t === "error") { down = "err"; why = m.why; state(); }
  };
  ws.onclose = (e) => { if (e.code !== 1000 && brs.get(p.id)?.ws === ws && !down) { down = "off"; loading(false); state(); } };
  const ro = new ResizeObserver(fit);
  ws.onopen = () => { sent = ""; ro.observe(view); for (const m of queue.splice(0)) out(m); };
  brs.set(p.id, { ws, ro, fit });
  tools(); showUrl(); state();
  const mods = (e) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
  // Where the pointer is in the page's CSS pixels.
  const at = (e) => { const r = cv.getBoundingClientRect(); return { x: Math.round((e.clientX - r.left) / r.width * vp[0]), y: Math.round((e.clientY - r.top) / r.height * vp[1]) }; };
  const BTN = ["left", "middle", "right"];
  let held = "none", moveRaf = 0, lastMove = null;
  msg.addEventListener("click", (e) => {
    if (e.target.closest(".orch-br-retry")) return mountBrowser(feed, p);
    if (view.dataset.s === "blank") urlIn.focus();
  });
  view.addEventListener("pointerdown", (e) => {
    if (view.dataset.s) return; // the note over the page takes the click
    view.focus({ preventScroll: true });
    held = BTN[e.button] || "none";
    try { view.setPointerCapture(e.pointerId); } catch {}
    out({ t: "mouse", e: "mousePressed", ...at(e), b: held, bs: e.buttons, n: e.detail || 1, m: mods(e) });
    e.preventDefault();
  });
  view.addEventListener("pointermove", (e) => {
    if (view.dataset.s) return;
    lastMove = e;
    if (!moveRaf) moveRaf = requestAnimationFrame(() => { moveRaf = 0; const ev = lastMove; out({ t: "mouse", e: "mouseMoved", ...at(ev), b: held, bs: ev.buttons, n: 0, m: mods(ev) }); });
  });
  view.addEventListener("pointerup", (e) => { if (held === "none" && view.dataset.s) return; out({ t: "mouse", e: "mouseReleased", ...at(e), b: BTN[e.button] || "none", bs: e.buttons, n: e.detail || 1, m: mods(e) }); held = "none"; });
  view.addEventListener("contextmenu", (e) => { e.preventDefault(); e.stopPropagation(); }); // the page's own menu, not the card's
  // The wheel scrolls the page; Ctrl/Alt + wheel (or a pinch) zooms the canvas, unless you clicked into the page: then
  // that goes to the page too (an Overlook or a map in it zooms itself), until you click outside the card.
  view.addEventListener("wheel", (e) => {
    if (view.dataset.s || ((e.ctrlKey || e.altKey) && document.activeElement !== view)) return;
    e.preventDefault(); e.stopPropagation();
    const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
    out({ t: "wheel", ...at(e), dx: e.deltaX * k, dy: e.deltaY * k, m: mods(e) });
  }, { passive: false });
  // Keys typed into the page stay there, Ctrl+Alt ones too (click outside the card for the canvas's shortcuts); AltGr
  // (Ctrl+Alt on Windows) types its character. Ctrl+V pastes the clipboard of this machine, which the headless browser
  // can't read itself; Ctrl+= / Ctrl+- / Ctrl+0 zoom the page.
  // what the browser itself would do with these keys (they'd go to Overlook's own page otherwise, or nowhere)
  const navKey = (e) => ((e.altKey && !e.ctrlKey && !e.metaKey && e.key === "ArrowLeft") || (e.metaKey && !e.ctrlKey && !e.altKey && e.code === "BracketLeft") ? "back"
    : (e.altKey && !e.ctrlKey && !e.metaKey && e.key === "ArrowRight") || (e.metaKey && !e.ctrlKey && !e.altKey && e.code === "BracketRight") ? "fwd"
    : e.key === "F5" || ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === "KeyR") ? "reload" : (e.ctrlKey || e.metaKey) && !e.altKey && e.code === "KeyL" ? "url" : "");
  view.addEventListener("br-nav", (e) => out({ t: e.detail }));
  const key = (e, up) => {
    e.preventDefault(); e.stopPropagation();
    const nav = navKey(e);
    if (nav) { if (up) return; if (nav === "url") return urlIn.focus(); out({ t: nav }); if (nav === "reload") loading(true); return; }
    if (e.getModifierState?.("AltGraph") && e.key.length === 1) return out({ t: "key", e: up ? "up" : "down", key: e.key, code: e.code, m: mods(e) & 8 });
    const zk = (e.ctrlKey || e.metaKey) && { "=": 1, "+": 1, "-": -1, "_": -1, "0": 0 }[e.key];
    if (zk !== undefined && zk !== false) { if (!up) zk ? zoomBy(zk) : setView({ zoom: 1 }); return; }
    if (!up && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") { navigator.clipboard?.readText().then((text) => text && out({ t: "text", text })).catch(() => toast("The browser didn't allow reading the clipboard")); return; }
    out({ t: "key", e: up ? "up" : "down", key: e.key, code: e.code, m: mods(e) });
  };
  view.addEventListener("keydown", (e) => key(e, false));
  view.addEventListener("keyup", (e) => key(e, true));
  urlIn.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") { const u = brUrl(urlIn.value); if (u) { out({ t: "go", url: u }); loading(true); view.focus({ preventScroll: true }); } }
    if (e.key === "Escape") { urlIn.value = p.url === "about:blank" ? "" : p.url || ""; view.focus({ preventScroll: true }); }
  });
  urlIn.addEventListener("focus", () => urlIn.select());
  urlIn.addEventListener("blur", showUrl);
  bar.addEventListener("click", (e) => {
    const b = e.target.closest("[data-br], [data-brz]");
    if (!b) return;
    if (b.dataset.brz === "menu") return ctxAt(b, menu());
    if (b.dataset.brz === "reset") setView({ zoom: 1 });
    else { out({ t: b.dataset.br }); if (b.dataset.br === "reload") loading(true); }
    view.focus({ preventScroll: true });
  });
}
// A closed browser card lets its socket go (the server closes the tab after a while unwatched).
function sweepBrowsers() {
  const all = allPanes();
  for (const [id, b] of brs) if (!all.some((p) => p.kind === "browser" && p.id === id)) { b.ws.close(1000); b.ro.disconnect(); brs.delete(id); }
}

function ensurePaneRect(p, idx = 0) {
  // A terminal opens at about a Ghostty window's size (~95 columns: a fastfetch greeting fits on one line).
  p.w ??= (p.kind === "browser" ? 960 : p.kind === "diff" ? 760 : p.kind === "sticky" ? 320 : p.kind === "note" ? 480 : p.kind === "terminal" ? 940 : 580);
  p.h ??= (p.kind === "browser" ? 640 : p.kind === "diff" ? 560 : p.kind === "sticky" ? 220 : p.kind === "note" ? 440 : p.kind === "terminal" ? 600 : 430);
  if (typeof p.x !== "number") {
    // A new card opens where you're looking (the middle of the visible canvas), stepped down-right off any card there.
    const r = orchMode === "free" ? $("#orch-canvas")?.getBoundingClientRect() : null;
    let x = r?.width ? Math.round((r.width / 2 - orchPanX) / orchZoom - p.w / 2) : 24 + (idx % 2) * (p.w + 40);
    let y = r?.height ? Math.round(((r.height + CANVAS_TOP) / 2 - orchPanY) / orchZoom - p.h / 2) : 20 + Math.floor(idx / 2) * (p.h + 40);
    // Not on top of another card: step right past whatever it would cover (the view then goes to it, see focusPane).
    const hit = () => orchPanes.find((q) => q !== p && typeof q.x === "number" && x < q.x + q.w + 24 && x + p.w + 24 > q.x && y < q.y + q.h + 24 && y + p.h + 24 > q.y);
    for (let n = 0, q; n < 40 && (q = hit()); n++) x = q.x + q.w + 40;
    p.x = x; p.y = y;
  }
  return p;
}
function arrangeCanvasPanes() {
  const vis = orchPanes.map((p, i) => {
    const cols = orchPanes.length === 1 ? 1 : 2;
    const col = i % cols, row = Math.floor(i / cols);
    const w = cols === 1 ? 860 : 560, h = orchPanes.length <= 2 ? 490 : 390;
    p.x = 24 + col * (w + 20);
    p.y = 20 + row * (h + 20);
    p.w = w; p.h = h;
    return p;
  });
  slidePanes(); // while the view glides to them
  orchSigs.clear();
  orchPaint(true);
  glideView(0, CANVAS_TOP, 1);
  return vis;
}
// The cards slide to their places on the next paint (see [data-arranging]; an attribute, since orchPaint rewrites the
// plane's classes).
let arrangeT = 0;
function slidePanes() {
  const plane = $("#orch-plane");
  if (plane && !calm.matches) { plane.dataset.arranging = ""; clearTimeout(arrangeT); arrangeT = setTimeout(() => delete plane.dataset.arranging, 500); }
}
// The terminals an agent spawned hang below it like a tree: each card's children in one row under it, centred, every
// subtree as wide as it needs so cousins don't overlap. The top card stays put. `born` is a card about to be added.
// Cards outside the tree that are in its way are pushed aside (pushAside).
function treeLayout(card, born) {
  const base = hiddenOn(card)?.panes || orchPanes, panes = born ? [...base, born] : base; // the tree is on the card's own canvas
  const kids = (p) => p.kind === "terminal" ? panes.filter((q) => q.spawnedBy === p.id) : [];
  let root = card;
  for (let n = 0, up; n < 50 && (up = panes.find((q) => q.kind === "terminal" && q.id === root.spawnedBy)); n++) root = up;
  const width = new Map(), row = (ks) => ks.reduce((s, c) => s + width.get(c), 0) + 40 * (ks.length - 1);
  const measure = (p) => { const ks = kids(p); ks.forEach(measure); width.set(p, Math.max(p.w, ks.length ? row(ks) : 0)); };
  const put = (p) => {
    const ks = kids(p);
    let x = p.x + p.w / 2 - row(ks) / 2;
    for (const c of ks) { c.x = Math.round(x + (width.get(c) - c.w) / 2); c.y = p.y + p.h + 80; delete c.home; put(c); x += width.get(c) + 40; }
  };
  measure(root); put(root);
  pushAside(panes, [...width.keys()], "u"); // width holds every card of the tree
}
// Cards in `fixed` keep their place; any other card within 40px of one slides out of their way, the shortest way clear
// of all of them but never `back` (towards where they grew from), and takes the cards it spawned along, so its own tree
// keeps its shape. A card pushed pushes on whatever it then covers, the same way (a chain). The callers' slidePanes
// slides them.
function pushAside(panes, fixed, back) {
  const still = new Set(fixed), way = new Map(), on = (q) => typeof q.x === "number";
  // how far b must go each way to sit 40px clear of a
  const gap = { r: (a, b) => a.x + a.w + 40 - b.x, l: (a, b) => b.x + b.w + 40 - a.x, d: (a, b) => a.y + a.h + 40 - b.y, u: (a, b) => b.y + b.h + 40 - a.y };
  const near = (a, b) => Object.values(gap).every((f) => f(a, b) > 0);
  const step = (b, d, s) => ({ ...b, x: b.x + (d === "r" ? s : d === "l" ? -s : 0), y: b.y + (d === "d" ? s : d === "u" ? -s : 0) });
  // how far box must go way d to clear every fixed card, not only the one it's on (else it's pushed along a whole row)
  const out = (box, d) => { let s = 0; for (let n = 0, f; n < 50 && (f = fixed.find((f) => near(f, step(box, d, s)))); n++) s += gap[d](f, step(box, d, s)); return s; };
  const below = (q) => { const t = [q]; for (let i = 0; i < t.length; i++) if (t[i].kind === "terminal") t.push(...panes.filter((k) => k.spawnedBy === t[i].id && !t.includes(k))); return t; };
  for (let n = 0, moved = true; moved && n < 50; n++) {
    moved = false;
    for (const c of panes) for (const q of panes) {
      if (!(still.has(c) || way.has(c)) || q === c || still.has(q) || !on(q) || !near(c, q)) continue;
      const unit = below(q).filter((t) => on(t) && !still.has(t));
      if (unit.includes(c)) continue; // c is one of q's own cards
      const x = Math.min(...unit.map((t) => t.x)), y = Math.min(...unit.map((t) => t.y));
      const box = { x, y, w: Math.max(...unit.map((t) => t.x + t.w)) - x, h: Math.max(...unit.map((t) => t.y + t.h)) - y };
      const d = way.get(q) || way.get(c) || ["r", "l", "d", "u"].filter((k) => k !== back).sort((a, b) => out(box, a) - out(box, b))[0];
      const by = step({ x: 0, y: 0 }, d, still.has(c) ? out(box, d) : gap[d](c, box));
      for (const t of unit) { t.home ??= { x: t.x, y: t.y }; t.x += by.x; t.y += by.y; way.set(t, d); } // home: slideHome
      moved = true;
    }
  }
}
// A card pushed aside (pushAside keeps where it was: `home`) goes back there once that's clear again, with the cards it
// spawned, so its tree keeps its shape. One the user dragged since has no home. Says whether any moved.
function slideHome(panes) {
  const on = (q) => typeof q.x === "number", near = (a, b) => a.x < b.x + b.w + 40 && b.x < a.x + a.w + 40 && a.y < b.y + b.h + 40 && b.y < a.y + a.h + 40;
  const below = (q) => { const t = [q]; for (let i = 0; i < t.length; i++) if (t[i].kind === "terminal") t.push(...panes.filter((k) => k.spawnedBy === t[i].id && !t.includes(k))); return t; };
  let any = false;
  for (let n = 0, moved = true; moved && n < 20; n++) { // one going home can clear the way for another
    moved = false;
    for (const p of panes) {
      if (!p.home || !on(p) || panes.some((q) => q.home && q.kind === "terminal" && q.id === p.spawnedBy)) continue; // its parent takes it
      const unit = below(p).filter(on), dx = p.home.x - p.x, dy = p.home.y - p.y;
      const at = unit.map((t) => ({ ...t, x: t.x + dx, y: t.y + dy }));
      if (at.some((a) => panes.some((q) => on(q) && !unit.includes(q) && near(a, q)))) continue;
      for (const t of unit) { t.x += dx; t.y += dy; delete t.home; }
      moved = any = true;
    }
  }
  return any;
}
// A note or browser an agent opens goes right of it, below the ones it opened before; any other card there is pushed aside.
function placeBeside(parent, p, panes) {
  p.x = parent.x + parent.w + 40; p.y = parent.y;
  const hit = () => panes.find((q) => q.openedBy === parent.id && typeof q.x === "number" && p.x < q.x + q.w + 24 && p.x + p.w + 24 > q.x && p.y < q.y + q.h + 24 && p.y + p.h + 24 > q.y);
  for (let n = 0, q; n < 40 && (q = hit()); n++) p.y = q.y + q.h + 40;
  pushAside([...panes, p], [p, parent], "l");
}
function fitCanvasView() {
  const canvas = $("#orch-canvas");
  if (!canvas || !orchPanes.length) return;
  orchPanes.forEach(ensurePaneRect);
  const minX = Math.min(...orchPanes.map((p) => p.x)), minY = Math.min(...orchPanes.map((p) => p.y));
  const maxX = Math.max(...orchPanes.map((p) => p.x + p.w)), maxY = Math.max(...orchPanes.map((p) => p.y + p.h));
  const bw = Math.max(400, maxX - minX + 48), bh = Math.max(300, maxY - minY + 68);
  const rect = canvas.getBoundingClientRect();
  const z = Math.min(1.15, Math.max(0.55, Math.min(rect.width / bw, (rect.height - CANVAS_TOP) / bh)));
  glideView((rect.width - (maxX - minX) * z) / 2 - minX * z, CANVAS_TOP + ((rect.height - CANVAS_TOP) - (maxY - minY) * z) / 2 - minY * z, z);
}
// The view glides where it goes (a card, fit, the zoom buttons, the map, a mouse wheel's notch): an exponential ease-out,
// zooming about the one screen point both views share, so nothing drifts sideways. Any pan, pinch or drag stops it where
// it is; reduced motion jumps. viewGoal() is where it's heading, so quick clicks add up.
let glideRaf = 0, glideGoal = null, viewRaf = 0;
const viewGoal = () => glideGoal || { x: orchPanX, y: orchPanY, z: orchZoom };
const clampZoom = (z) => Math.min(2.5, Math.max(0.2, z));
function stopGlide() { cancelAnimationFrame(glideRaf); glideRaf = 0; glideGoal = null; }
function glideView(x, y, z = orchZoom, ms = 420) {
  stopGlide();
  x = Math.round(x); y = Math.round(y);
  const x0 = orchPanX, y0 = orchPanY, z0 = orchZoom;
  let t0 = performance.now(), last = t0;
  const step = (now) => {
    if (wvHold) t0 += Math.max(0, now - last); // the view waits for the pages' photos (freezeWebviews): so does the glide, or it jumped ahead
    last = Math.max(last, now);
    // a frame's time can be a little before t0 (taken in the wheel event): from there the ease ran backwards, a jolt back
    const t = calm.matches ? 1 : Math.min(1, Math.max(0, now - t0) / ms), e = t === 1 ? 1 : 1 - 2 ** (-10 * t);
    if (z === z0) { orchPanX = x0 + (x - x0) * e; orchPanY = y0 + (y - y0) * e; }
    else { orchZoom = z0 * (z / z0) ** e; const k = (orchZoom - z0) / (z - z0); orchPanX = x0 + (x - x0) * k; orchPanY = y0 + (y - y0) * k; }
    if (t === 1) { orchPanX = x; orchPanY = y; orchZoom = z; glideGoal = null; glideRaf = 0; saveCanvasSoon(); }
    else glideRaf = requestAnimationFrame(step);
    applyCanvasTransform();
  };
  glideGoal = { x, y, z };
  step(t0);
}
// The wheel and drags change the view at their own rate (a trackpad: 120+ events a second); it's drawn once a frame.
// In the desktop app a browser card's page (a <webview>: a process of its own) re-rasters on every zoom step: two cards
// kept the GPU ~75% busy through a pinch and frames dropped. While the zoom changes, a snapshot of each page stands in
// for it and the page is hidden (nothing to raster); 150 ms after the zoom rests the live page is back, at the new scale.
let wvZoom = 0, wvRest = 0, wvHold = null, wvHeld = false; // wvHeld: this zoom already waited for its photos
// The first zoom step waits for these photos (applyCanvasTransform holds the view a few frames): taken once the scale had
// changed, the page was mid-redraw and the photo came out black, so the card showed a black page all through the zoom.
// Resolves once every page is photographed (or after 150 ms).
function freezeWebviews() {
  clearTimeout(wvRest);
  wvRest = setTimeout(thawWebviews, 150);
  const live = [...document.querySelectorAll("#orch-plane webview:not(.frozen, .off)")];
  for (const wv of live) wv.classList.add("frozen"); // every one, photographed or not: an unfrozen one held the zoom forever
  return Promise.race([new Promise((r) => setTimeout(r, 150)), Promise.all(live.map(async (wv) => {
    let id;
    try { id = wv.getWebContentsId(); } catch { return; } // its page isn't up yet
    // Only a page wholly in view: the photo has only what's on screen, and the rest of the card was black as you zoomed
    // out. One partly or not on screen stays live.
    const r = wv.getBoundingClientRect(), c = $("#orch-canvas").getBoundingClientRect();
    if (r.left < c.left || r.top < c.top || r.right > c.right || r.bottom > c.bottom) return;
    const shot = await window.overlookDesktop.capture(id).catch(() => null); // a JPEG, or a PNG for a see-through page
    if (!shot || !wv.classList.contains("frozen")) return;
    const img = new Image();
    img.className = "wv-shot";
    img.src = URL.createObjectURL(new Blob([shot]));
    try { await img.decode(); } catch { return URL.revokeObjectURL(img.src); }
    if (!wv.classList.contains("frozen")) return URL.revokeObjectURL(img.src);
    Object.assign(img.style, { left: `${wv.offsetLeft}px`, top: `${wv.offsetTop}px`, width: `${wv.offsetWidth}px`, height: `${wv.offsetHeight}px` });
    wv.after(img);
    // hidden once the snapshot is on screen: swapping both in one frame cost a ~28 ms frame
    requestAnimationFrame(() => requestAnimationFrame(() => { if (wv.classList.contains("frozen")) wv.style.visibility = "hidden"; }));
  }))]);
}
function thawWebviews() {
  wvHeld = false;
  for (const wv of document.querySelectorAll("webview.frozen")) { wv.classList.remove("frozen"); wv.style.visibility = ""; }
  const shots = document.querySelectorAll(".wv-shot"); // kept a moment over the page, until it has drawn at the new scale
  setTimeout(() => shots.forEach((s) => { URL.revokeObjectURL(s.src); s.remove(); }), 120);
}
const applyCanvasSoon = () => { viewRaf ||= requestAnimationFrame(() => { viewRaf = 0; applyCanvasTransform(); }); };
let zRest = 0;
function applyCanvasTransform() {
  const plane = $("#orch-plane"), zLbl = $("#orch-zoom-lbl"), canvas = $("#orch-canvas");
  const free = orchMode === "free" && !orchMax;
  // the pan is kept exact (a trackpad's fractional steps add up) and drawn on whole pixels, so text stays sharp
  const px0 = Math.round(orchPanX), py0 = Math.round(orchPanY);
  if (DESKTOP && orchZoom !== wvZoom) {
    if (wvZoom && free) {
      if (wvHold) return; // the pages are being photographed: the view waits for them (freezeWebviews)
      if (!wvHeld && plane?.querySelector("webview:not(.frozen, .off)")) { wvHeld = true; wvHold = freezeWebviews().finally(() => { wvHold = null; applyCanvasSoon(); }); return; }
      freezeWebviews(); // still zooming: the photos stay up a while longer
    }
    wvZoom = orchZoom;
  }
  if (plane) plane.style.transform = free && orchPanes.length ? `translate(${px0}px, ${py0}px) scale(${orchZoom})` : "";
  // --z sets the cards' frame width (--bw), in 5% steps, once the zoom rests: every card inherits it, so each change
  // restyles the whole canvas (~5 ms, most of a 144 Hz frame); mid-pinch a frame a bit thin or thick doesn't show
  const zq = String(Math.round(orchZoom * 20) / 20);
  clearTimeout(zRest);
  if (plane && plane.style.getPropertyValue("--z") !== zq) zRest = setTimeout(() => plane.style.setProperty("--z", zq), plane.style.getPropertyValue("--z") ? 150 : 0);
  const sk = $("#orch-sketch"), sv = $("#orch-sketch-svg"), sl = $("#orch-sketch-sel-layer");
  if (sk) { sk.hidden = !free; syncSketchView(); }
  if (sv) { sv.hidden = !free; sv.style.transform = `translate(${px0}px, ${py0}px) scale(${orchZoom})`; } // as the plane's
  if (sl) { sl.hidden = !free; sl.style.transform = `translate(${px0}px, ${py0}px) scale(${orchZoom})`; sl.style.setProperty("--z", String(orchZoom)); }
  // Patterned backgrounds move and scale with the plane; octave step-doubling (LOD) and alpha attenuation keep
  // low zoom levels (>16px on-screen period) free of moiré shimmer or dot crowding.
  if (canvas) {
    const [bgId, , , baseStep] = bgEntry(orchBg);
    canvas.dataset.bg = bgId;
    if (orchMode === "free" && baseStep > 0) { // a maximized card keeps the canvas's background still under it
      let step = baseStep;
      while (step * orchZoom < 16) step *= 2;
      const px = Math.round(step * orchZoom * 100) / 100;
      const lod = orchZoom < 0.85 ? Math.max(0.42, Math.min(1, (orchZoom - 0.1) / 0.75)) : 1;
      // background-position/size go straight on the canvas: as CSS variables they'd be inherited by every card, and each
      // pan step then restyled the whole canvas (~10 ms a wheel event)
      canvas.style.setProperty("--bg-lod", lod.toFixed(2));
      canvas.style.backgroundPosition = `${px0}px ${py0}px`;
      canvas.style.backgroundSize = `${px}px ${px}px`;
    } else {
      canvas.style.removeProperty("--bg-lod");
      canvas.style.backgroundPosition = "";
      canvas.style.backgroundSize = "";
    }
  }
  if (zLbl) zLbl.textContent = `${Math.round(orchZoom * 100)}%`;
  drawMap();
}
// Room for one more card (split: 6, canvas: 18): the oldest viewer card goes, never a terminal or a sticky.
function makeRoom() {
  const cap = orchMode === "free" ? 18 : 6;
  if (orchPanes.length < cap) return true;
  const i = orchPanes.findIndex((p) => p.kind !== "terminal" && p.kind !== "sticky");
  if (i < 0) { toast(`The ${orchMode === "free" ? "canvas" : "split"} is full (${cap} cards): close one first`); return false; }
  orchPanes.splice(i, 1);
  return true;
}
// Puts a card on the workspace (from a click, a drop or the HUD); x/y are canvas coordinates of a drop.
const bornKeys = new Set(); // cards just added: they fade in once (orchPaint)
const bornFrom = new Map(); // spawned terminals: the point under their parent they grow out of (orchPaint)
const bornWires = new Set(); // wires ("a>b") to cards an agent just opened: they draw themselves in (wireIn)
function addPane(item, x, y) {
  const k = paneKey(item), have = orchPanes.find((p) => paneKey(p) === k), p = have || item;
  if (!have) {
    if (!makeRoom()) return false;
    ensurePaneRect(p, orchPanes.length);
    orchPanes.push(p);
    bornKeys.add(k);
  }
  if (x != null && orchMode === "free") { p.x = Math.round(x - 40); p.y = Math.round(y - 16); }
  orchActive = k; orchMax = ""; orchSigs.clear();
  agentsBody();
  return true;
}
// Cards an agent asked for (`overlook spawn` / `overlook note`, see takeSpawns in tasks.ts), wired to the card that asked,
// without taking the focus; the server hears how it went on the next poll. Terminals hang below it (treeLayout) and
// grow out of it; notes and browsers open right of it (placeBeside).
let spawnDone = [];
async function takeSpawns() {
  const all = allPanes(), panes = all.filter((p) => p.kind === "terminal").map((p) => p.id);
  if (!panes.length && !spawnDone.length) return;
  const done = spawnDone; spawnDone = [];
  const r = await api("/api/canvas/spawns", { panes, done }).catch(() => { spawnDone.push(...done); return null; });
  if (!r?.spawns?.length) return;
  const active = orchActive, wrote = [];
  for (const s of r.spawns) {
    const parent = all.find((p) => p.kind === "terminal" && p.id === s.parent), on = hiddenOn(parent); // on: its canvas, when not showing
    // An agent wrote into a sticky wired to it (overlook write): the text changes in place.
    if (s.kind === "write") {
      const note = all.find((p) => p.kind === "sticky" && paneKey(p) === s.target);
      if (note) { note.text = s.text; wrote.push(s.target); }
      spawnDone.push({ id: s.id, ...(note ? {} : { why: "that note is no longer on the canvas" }) });
      continue;
    }
    if (s.kind === "close") {
      // a browser card or note only by the agent that opened it (the server checks no more than that it's wired to the
      // caller); a note comes by its key (sticky:12)
      const is = (x) => x.id === s.target || paneKey(x) === s.target;
      const t = all.find((x) => is(x) && (x.kind === "terminal" || ((x.kind === "browser" || x.kind === "sticky") && x.openedBy === s.parent)));
      if (t && t.kind !== "terminal") dropCards((x) => x === t); // the save and paint below take it off
      else if (t) closeCardQuietly(t);
      spawnDone.push({ id: s.id, ...(t ? {} : { why: all.some(is) ? `${s.target} isn't one you opened` : "that card is no longer on the canvas" }) });
      continue;
    }
    if (s.kind === "draw") {
      sketchFromAgent(s, parent).then((r) => spawnDone.push({ id: s.id, ...(r.why ? { why: r.why } : { result: r.result }) }));
      continue;
    }
    if (s.kind === "sketch-clear") {
      sketchClearAgent(s, parent).then((r) => spawnDone.push({ id: s.id, ...(r.why ? { why: r.why } : { result: r.result }) }));
      continue;
    }
    if (s.kind === "sketch-shot") {
      sketchShotAgent(s, parent).finally(() => spawnDone.push({ id: s.id }));
      continue;
    }
    if (s.kind === "connect") {
      const links = on ? (on.links ||= []) : orchLinks;
      const pairKey = (x, y) => [x, y].sort().join("|");
      const exists = links.some((l) => pairKey(l.a, l.b) === pairKey(s.target, s.targetB));
      if (!exists) {
        links.push({ a: s.target, b: s.targetB });
        if (!on) bornWires.add(`${s.target}>${s.targetB}`);
      }
      spawnDone.push({ id: s.id, result: { connected: true, a: s.target, b: s.targetB } });
      continue;
    }
    // A server-started terminal might already be on the canvas after a reload; acknowledge without duplicating it.
    if (s.started && all.some((x) => x.kind === "terminal" && x.id === s.id)) { spawnDone.push({ id: s.id }); continue; }
    const p = s.kind === "sticky" ? { kind: "sticky", id: String(++orchSeq), text: s.text, openedBy: s.parent, ...(s.name ? { name: s.name } : {}), ...(s.tone ? { tone: s.tone } : {}) }
      : s.kind === "browser" ? { kind: "browser", id: `br${++orchSeq}`, url: s.url, openedBy: s.parent, ...(s.name ? { name: s.name } : {}), ...(s.width ? { w: s.width } : {}), ...(s.height ? { h: s.height } : {}) }
      : { kind: "terminal", id: s.id, cwd: s.cwd, ...(s.name ? { name: s.name } : {}), ...(s.branch ? { worktree: { path: s.cwd, branch: s.branch } } : {}),
        ...(s.kind === "agent" ? (s.started ? { run: { agent: s.agent, session: s.session } } : { run: newTuiRun(s.agent, s.prompt) }) : { shell: prefShell || "" }) };
    if (parent && typeof parent.x === "number") {
      ensurePaneRect(p);
      if (p.kind === "terminal") {
        // laid out before addPane, which paints at once: the siblings slide aside as it grows in
        p.spawnedBy = parent.id;
        treeLayout(parent, p); slidePanes();
        bornFrom.set(paneKey(p), { x: parent.x + parent.w / 2, y: parent.y + parent.h });
      } else { placeBeside(parent, p, on?.panes || orchPanes); slidePanes(); }
    }
    if (!parent || !(on ? on.panes.length < 18 && on.panes.push(p) : addPane(p))) { if (p.spawnedBy) treeLayout(parent); slideHome(on?.panes || orchPanes); spawnDone.push({ id: s.id, why: parent ? "the canvas is full: ask the user to close a card" : "your card is no longer on the canvas" }); continue; }
    (on ? (on.links ||= []) : orchLinks).push({ a: paneKey(parent), b: paneKey(p) });
    if (!on) bornWires.add(`${paneKey(parent)}>${paneKey(p)}`);
    if (on && p.kind === "terminal" && !s.started) termStart(p);
    spawnDone.push({ id: s.id, result: { id: p.id, key: paneKey(p), name: p.kind === "terminal" ? termName(p) : paneLabel(p) } });
  }
  orchActive = active;
  saveCanvas(); syncWires(true); orchSigs.clear(); agentsBody();
  setTimeout(() => wrote.forEach((k) => flashCard(k, "pane-wrote", 1600)), 60); // once the new text is painted
}
// Wires an agent just used to message another (from /api/pty handoffs, polled with the canvas) are drawn flowing.
let hotWires = new Set(), paneCosts = new Map();
// What each terminal does (run, wait, done; /api/pty state): a ring on its card and its colour on the minimap, so among
// many cards the ones working or just finished show at a glance. Polled with the canvas (2 s), not with S (10 s).
let paneStates = new Map();
const markState = (card, s) => { card.classList.toggle("running", s === "run"); card.classList.toggle("waiting", s === "wait"); card.classList.toggle("finished", s === "done"); };
function markStates() {
  for (const p of orchPanes) if (p.kind === "terminal") { const c = $(`.orch-pane[data-key="${CSS.escape(paneKey(p))}"]`); if (c) markState(c, paneStates.get(p.id)); }
  paintMap();
}
async function pollHandoffs() {
  if (!allPanes().some((p) => p.kind === "terminal")) { hotWires = new Set(); return; }
  if (allLinks().length && Date.now() - wiresAt > 30_000) syncWires(true); // the server forgets a canvas it hasn't heard from in 90 s (or restarted)
  const r = await api("/api/pty").catch(() => null);
  doneCards(r?.sessions || []);
  paneCosts = new Map((r?.sessions || []).filter((t) => t.cost).map((t) => [t.id, t.cost]));
  const states = new Map((r?.sessions || []).filter((t) => t.state).map((t) => [t.id, t.state]));
  if (r && [...states].join() !== [...paneStates].join()) { paneStates = states; markStates(); }
  const next = new Set((r?.handoffs || []).filter((h) => Date.now() - h.at < 6000).map((h) => [h.from.includes(":") ? h.from : `terminal:${h.from}`, `terminal:${h.to}`].sort().join("|")));
  if ([...next].join() !== [...hotWires].join()) { hotWires = next; drawLinks(); }
}
// Git on terminal cards (branch, changes, the branch's PR and its CI): one request for all of them, every 25 s while the
// canvas shows, and at once when a terminal comes or goes.
let gitPanes = {}, gitAt = 0, gitIds = "";
async function pollGit() {
  const ids = orchPanes.filter((p) => p.kind === "terminal").map((p) => p.id).join(",");
  if (document.hidden || !ids || (ids === gitIds && Date.now() - gitAt < 25_000)) return;
  gitAt = Date.now(); gitIds = ids;
  const r = await api(`/api/git?panes=${encodeURIComponent(ids)}`).catch(() => null);
  if (r && JSON.stringify(r) !== JSON.stringify(gitPanes)) { gitPanes = r; orchPaint(); }
}
const CI_LABEL = { running: "CI running", passed: "CI passed", failed: "CI failed", merged: "merged", closed: "closed", open: "open" };
const gitChip = (g, id = "") => !g ? "" : `<span class="git-chip">${icon("branch", 11)}<span class="git-br">${esc(g.branch)}</span>`
  + (g.files ? `<button type="button" class="git-diff" data-act="open-diff" data-id="${esc(id)}" title="Review diff (${g.files} file(s), +${g.add} −${g.del})"><ins>+${g.add}</ins> <del>−${g.del}</del></button>` : "")
  + (g.pr ? `<a class="git-pr" data-ci="${esc(g.pr.state)}" ${g.pr.url ? `href="${esc(g.pr.url)}" target="_blank" rel="noopener"` : ""} title="Pull request #${esc(g.pr.number)}: ${CI_LABEL[g.pr.state] || esc(g.pr.state)}">#${esc(g.pr.number)}</a>` : "") + "</span>";
// In-canvas git diff review card: shows a terminal's uncommitted or branch diff, lets you attach inline comments to any
// line, and sends the whole review batch straight into that terminal's agent via /api/pty/feedback.
const diffStates = new Map(); // terminal id -> { scope, data, loading, err, comments, draftLine, collapsed, summary, sending }
const diffStateOf = (id, scope = "uncommitted") => {
  let st = diffStates.get(id);
  if (!st) { st = { scope, data: null, loading: false, err: "", comments: [], draftLine: null, collapsed: new Set(), summary: "", sending: false }; diffStates.set(id, st); }
  return st;
};
async function loadDiff(id, scope) {
  const st = diffStateOf(id, scope);
  if (scope) st.scope = scope;
  st.loading = true; st.err = "";
  renderDiffCard(id);
  try {
    st.data = await api(`/api/git/diff?pane=${encodeURIComponent(id)}&scope=${encodeURIComponent(st.scope)}`);
  } catch (e) {
    st.err = e?.message || "Could not load diff";
    st.data = null;
  } finally {
    st.loading = false;
    renderDiffCard(id);
  }
}
function openDiffCard(termPane) {
  if (!termPane || termPane.kind !== "terminal") return;
  const k = `diff:${termPane.id}`, have = orchPanes.find((x) => paneKey(x) === k);
  const scope = gitPanes[termPane.id]?.files ? "uncommitted" : "branch";
  if (have) { focusPane(k); loadDiff(termPane.id); return; }
  const dp = { kind: "diff", id: termPane.id, openedBy: termPane.id, scope };
  ensurePaneRect(dp);
  if (typeof termPane.x === "number") { placeBeside(termPane, dp, orchPanes); slidePanes(); }
  if (!addPane(dp)) { slideHome(orchPanes); return; }
  const tk = paneKey(termPane);
  if (!orchLinks.some((l) => (l.a === k && l.b === tk) || (l.a === tk && l.b === k))) {
    orchLinks.push({ a: k, b: tk });
    bornWires.add(`${k}>${tk}`);
  }
  saveCanvas(); orchSigs.clear(); agentsBody();
  loadDiff(termPane.id, scope);
}
function renderDiffCard(id) {
  const card = $(`.orch-pane[data-key="${CSS.escape(`diff:${id}`)}"]`);
  if (!card) return;
  const feed = card.querySelector(".orch-feed");
  if (!feed) return;
  const st = diffStateOf(id), d = st.data;
  const target = allPanes().find((x) => x.kind === "terminal" && x.id === id);
  const targetName = target ? termName(target) : "agent";
  const cCount = st.comments.length;
  const commentHtml = (c) => `<div class="diff-comment" data-cid="${esc(c.id)}">
    <div class="diff-comment-meta"><span>${esc(c.file)}${c.line ? `:${c.line}` : ""}</span><button type="button" class="diff-c-del" data-cid="${esc(c.id)}" title="Remove comment">×</button></div>
    <div class="diff-comment-txt">${esc(c.text)}</div>
  </div>`;
  const draftHtml = (file, line, code) => `<div class="diff-draft" data-file="${esc(file)}" data-line="${line || ""}" data-code="${esc(code || "")}">
    <textarea class="diff-draft-in" rows="2" placeholder="Comment on ${esc(file)}${line ? `:${line}` : ""}… (Enter sends, Shift+Enter newline, Esc cancels)"></textarea>
    <div class="diff-draft-acts"><button type="button" class="btn diff-draft-cancel">Cancel</button><button type="button" class="btn peach diff-draft-add">Add comment</button></div>
  </div>`;
  let body = "";
  if (st.loading && !d) body = `<p class="empty">Loading diff…</p>`;
  else if (st.err) body = `<p class="empty">${esc(st.err)}</p>`;
  else if (!d || !d.files.length) {
    const alt = st.scope === "uncommitted" && d?.ahead > 0 ? `<button type="button" class="btn" data-diff-scope="branch">View ${d.ahead} branch commit${d.ahead > 1 ? "s" : ""}</button>`
      : st.scope === "branch" ? `<button type="button" class="btn" data-diff-scope="uncommitted">View uncommitted changes</button>` : "";
    body = `<div class="diff-empty"><p class="empty">${st.scope === "branch" ? `No commits ahead of ${esc(d?.base || "main")}.` : "Working tree is clean."}</p>${alt}</div>`;
  } else {
    body = d.files.map((f) => {
      const closed = st.collapsed.has(f.path);
      const fileComments = st.comments.filter((c) => c.file === f.path && !c.line);
      const fileDraft = st.draftLine && st.draftLine.file === f.path && !st.draftLine.line ? draftHtml(f.path, 0, "") : "";
      const hunks = closed ? "" : f.binary ? `<div class="diff-bin">Binary or large file</div>` : f.hunks.map((h) => `<div class="diff-hunk">
        <div class="diff-hunk-head">${esc(h.header)}</div>
        ${h.lines.map((l) => {
          const ln = l.newLine ?? l.oldLine ?? 0;
          const lc = st.comments.filter((c) => c.file === f.path && c.line === ln && (c.side || "new") === (l.type === "del" ? "old" : "new"));
          const side = l.type === "del" ? "old" : "new";
          const isDraft = st.draftLine && st.draftLine.file === f.path && st.draftLine.line === ln && st.draftLine.side === side;
          return `<div class="diff-line diff-${l.type}" data-file="${esc(f.path)}" data-line="${ln}" data-side="${side}" data-code="${esc(l.text.slice(0, 140))}">
            <span class="diff-ln">${l.oldLine ?? ""}</span><span class="diff-ln">${l.newLine ?? ""}</span>
            <button type="button" class="diff-add-btn" title="Comment on line ${ln}">+</button>
            <span class="diff-code">${l.type === "add" ? "+" : l.type === "del" ? "−" : " "}${esc(l.text)}</span>
          </div>${lc.map(commentHtml).join("")}${isDraft ? draftHtml(f.path, ln, l.text.slice(0, 140)) : ""}`;
        }).join("")}
      </div>`).join("");
      return `<div class="diff-file ${closed ? "closed" : ""}" data-file="${esc(f.path)}">
        <div class="diff-file-head">
          <button type="button" class="diff-file-toggle" data-file="${esc(f.path)}"><span class="diff-st diff-st-${esc(f.status)}">${esc(f.status)}</span><span class="diff-path">${esc(f.path)}</span></button>
          <span class="diff-stat"><ins>+${f.add}</ins> <del>−${f.del}</del></span>
          <button type="button" class="btn orch-icon-btn diff-file-cmt" data-file="${esc(f.path)}" title="Comment on file">+</button>
        </div>
        ${fileComments.map(commentHtml).join("")}${fileDraft}${hunks}
      </div>`;
    }).join("") + (d.truncated ? `<p class="diff-trunc">Diff truncated at 256 KB.</p>` : "");
  }
  const prevScroll = feed.querySelector(".orch-diff-body")?.scrollTop || 0;
  feed.innerHTML = `<div class="orch-diff">
    <div class="orch-diff-bar">
      <div class="diff-scopes" role="tablist">
        <button type="button" class="diff-scope ${st.scope === "uncommitted" ? "on" : ""}" data-diff-scope="uncommitted">Uncommitted</button>
        <button type="button" class="diff-scope ${st.scope === "branch" ? "on" : ""}" data-diff-scope="branch">Branch${d?.ahead ? ` (${d.ahead})` : ""}</button>
      </div>
      <span class="diff-meta">${d ? `${esc(d.branch)} · ${d.files.length} file${d.files.length === 1 ? "" : "s"} <ins>+${d.add}</ins> <del>−${d.del}</del>` : ""}</span>
      <button type="button" class="btn orch-icon-btn diff-refresh" title="Refresh diff">${icon("reload", 12)}</button>
    </div>
    <div class="orch-diff-body">${body}</div>
    <div class="orch-diff-foot">
      <input class="orch-diff-summary" type="text" placeholder="General feedback, or click any line to comment…" value="${esc(st.summary || "")}">
      <button type="button" class="btn peach diff-send" ${st.sending || (!cCount && !st.summary.trim()) ? "disabled" : ""}>${st.sending ? "Sending…" : cCount ? `Send ${cCount} comment${cCount > 1 ? "s" : ""} to ${esc(targetName)}` : `Send to ${esc(targetName)}`}</button>
    </div>
  </div>`;
  const bodyEl = feed.querySelector(".orch-diff-body");
  if (bodyEl) bodyEl.scrollTop = prevScroll;
  const root = feed.querySelector(".orch-diff");
  const sumIn = root.querySelector(".orch-diff-summary"), sendBtn = root.querySelector(".diff-send");
  sumIn.oninput = () => { st.summary = sumIn.value; sendBtn.disabled = st.sending || (!st.comments.length && !st.summary.trim()); };
  sumIn.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter" && !sendBtn.disabled) sendBtn.click(); };
  const draftIn = root.querySelector(".diff-draft-in");
  if (draftIn) {
    draftIn.focus();
    const saveDraft = () => {
      const txt = draftIn.value.trim();
      if (!txt) return;
      st.comments.push({ id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, ...st.draftLine, text: txt });
      st.draftLine = null;
      renderDiffCard(id);
    };
    draftIn.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === "Escape") { st.draftLine = null; renderDiffCard(id); }
      else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); saveDraft(); }
    };
    root.querySelector(".diff-draft-add").onclick = saveDraft;
    root.querySelector(".diff-draft-cancel").onclick = () => { st.draftLine = null; renderDiffCard(id); };
  }
  root.onclick = async (e) => {
    const scopeBtn = e.target.closest("[data-diff-scope]");
    if (scopeBtn) return loadDiff(id, scopeBtn.dataset.diffScope);
    if (e.target.closest(".diff-refresh")) return loadDiff(id);
    const tog = e.target.closest(".diff-file-toggle");
    if (tog) { const fp = tog.dataset.file; if (st.collapsed.has(fp)) st.collapsed.delete(fp); else st.collapsed.add(fp); return renderDiffCard(id); }
    const fcmt = e.target.closest(".diff-file-cmt");
    if (fcmt) { st.draftLine = { file: fcmt.dataset.file, line: 0, side: "new", code: "" }; return renderDiffCard(id); }
    const del = e.target.closest(".diff-c-del");
    if (del) { st.comments = st.comments.filter((c) => c.id !== del.dataset.cid); return renderDiffCard(id); }
    const lineEl = e.target.closest(".diff-line");
    if (lineEl && !e.target.closest(".diff-draft")) {
      st.draftLine = { file: lineEl.dataset.file, line: Number(lineEl.dataset.line) || 0, side: lineEl.dataset.side || "new", code: lineEl.dataset.code || "" };
      return renderDiffCard(id);
    }
    if (e.target.closest(".diff-send") && !st.sending) {
      if (!st.comments.length && !st.summary.trim()) return;
      st.sending = true; renderDiffCard(id);
      try {
        await api("/api/pty/feedback", { id, comments: st.comments, summary: st.summary, branch: st.data?.branch || "" });
        st.comments = []; st.summary = ""; st.draftLine = null;
        toast(`Feedback sent to ${targetName}`);
        flashCard(`terminal:${id}`, "pane-wrote", 1200);
      } catch (err) {
        toast(err?.message || "Could not send feedback");
      } finally {
        st.sending = false; renderDiffCard(id);
      }
    }
  };
}
// An agent that ran `overlook done` folds to its title bar, dimmed with a check; untouched for 30 min it closes, and
// stays reopenable from the canvas menu (the card keeps its session, so reopening resumes the conversation). Typing in it,
// a message to it or expanding it keeps it.
const CLOSED_KEY = "overlook.closed", DONE_CLOSE = 30 * 60_000;
const closedCards = () => { try { return JSON.parse(localStorage.getItem(CLOSED_KEY) || "[]"); } catch { return []; } };
function closeCardQuietly(p, why) {
  if (p.run?.session) try { localStorage.setItem(CLOSED_KEY, JSON.stringify([{ pane: { ...p, doneAt: undefined, keep: undefined, collapsed: false }, name: termName(p), at: Date.now() }, ...closedCards().filter((c) => c.pane.id !== p.id)].slice(0, 10))); } catch {}
  termClose(p.id);
  const k = paneKey(p);
  dropTerm(p.id);
  orchLinks = orchLinks.filter((l) => l.a !== k && l.b !== k);
  orchSelected.delete(k);
  if (orchActive === k) orchActive = orchPanes[0] ? paneKey(orchPanes[0]) : "";
  saveCanvas(); orchSigs.clear(); agentsBody(); orchPaint(true);
  if (why) toast(why);
}
function reopenCard(c) {
  try { localStorage.setItem(CLOSED_KEY, JSON.stringify(closedCards().filter((x) => x.pane.id !== c.pane.id))); } catch {}
  const p = { ...c.pane };
  delete p.x; delete p.y;
  eagerTerms.add(p.id);
  if (addPane(p)) { saveCanvas(); focusPane(paneKey(p), true); }
}
function doneCards(sessions) {
  const done = new Map(sessions.map((t) => [t.id, t.done || 0]));
  let changed = false;
  for (const p of allPanes()) {
    if (p.kind !== "terminal") continue;
    const at = done.get(p.id) || 0;
    if (at && p.doneAt !== at) { p.doneAt = at; p.keep = false; if (orchMode === "free") p.collapsed = true; changed = true; }
    else if (!at && p.doneAt) { p.doneAt = undefined; changed = true; } // working again
    else if (at && !p.keep && Date.now() - at > DONE_CLOSE) { closeCardQuietly(p, `Closed "${termName(p)}", done 30 min ago: reopen it from the canvas menu`); changed = false; }
  }
  if (changed) { saveCanvas(); orchSigs.clear(); orchPaint(true); }
}

// The map (bottom right, like Maestri's): the cards as coloured blocks, the screen as a frame, the rest dimmed. Its own
// zoom follows you: it frames the cards and, as you pan or zoom away from them, eases out to keep the frame in view.
// Click a card to go to it, click elsewhere to centre the view there, drag (the frame, or anywhere) to move, wheel to
// zoom. mapXf maps canvas coordinates to the map; it eases toward mapGoal, during a drag too, so the map zooms live.
let mapXf = null, mapGoal = null, mapRaf = 0;
// The map's and the canvas's sizes come from a ResizeObserver: read every frame right after the view's styles changed,
// clientWidth / getBoundingClientRect forced a layout of the whole canvas (~3 ms, half a frame at 144 Hz: the zoom lagged).
const sizes = new WeakMap(), sizeRo = new ResizeObserver((es) => { for (const e of es) sizes.set(e.target, [e.contentRect.width, e.contentRect.height]); drawMap(); });
const sizeOf = (el) => { let s = sizes.get(el); if (!s) { sizes.set(el, (s = [el.clientWidth, el.clientHeight])); sizeRo.observe(el); } return s; };
const mapView = () => {
  const [w, h] = sizeOf($("#orch-canvas"));
  return { x: -orchPanX / orchZoom, y: -orchPanY / orchZoom, w: w / orchZoom, h: h / orchZoom };
};
const mapNear = (a, b) => !!a && !!b && Math.abs(a.k - b.k) < a.k * .002 && Math.abs(a.ox - b.ox) < .3 && Math.abs(a.oy - b.oy) < .3;
function drawMap() {
  const box = $("#orch-map");
  if (!box || !$("#orch-canvas")) return;
  const on = orchMapOpen && orchMode === "free" && !orchMax;
  box.hidden = !on;
  if (!on) { mapXf = null; return; }
  const svg = box.querySelector("svg"), [W, H] = sizeOf(svg);
  if (!W || !H) return;
  const all = [...orchPanes.filter((p) => typeof p.x === "number"), mapView(), ...sketchEls.map(sketchBox)];
  const x0 = Math.min(...all.map((p) => p.x)), y0 = Math.min(...all.map((p) => p.y));
  const x1 = Math.max(...all.map((p) => p.x + p.w)), y1 = Math.max(...all.map((p) => p.y + p.h));
  const pad = Math.max(x1 - x0, y1 - y0) * .08, k = Math.min(W / (x1 - x0 + 2 * pad), H / (y1 - y0 + 2 * pad));
  mapGoal = { k, ox: W / 2 - ((x0 + x1) / 2) * k, oy: H / 2 - ((y0 + y1) / 2) * k };
  if (!mapXf || calm.matches) mapXf = { ...mapGoal };
  paintMap();
  if (!mapRaf && !mapNear(mapXf, mapGoal)) mapRaf = requestAnimationFrame(mapEase);
}
function mapEase() {
  mapRaf = 0;
  if (!mapXf || !mapGoal || $("#orch-map")?.hidden) return;
  for (const c of ["k", "ox", "oy"]) mapXf[c] += (mapGoal[c] - mapXf[c]) * .2;
  if (mapNear(mapXf, mapGoal)) mapXf = { ...mapGoal };
  paintMap();
  if (!mapNear(mapXf, mapGoal)) mapRaf = requestAnimationFrame(mapEase);
}
let mapBody = "";
function paintMap() {
  const svg = $("#orch-map svg");
  if (!svg || !mapXf) return;
  const { k, ox, oy } = mapXf, [W, H] = sizeOf(svg), v = mapView();
  const box = (x, y, w, h) => [x * k + ox, y * k + oy, Math.max(3, w * k), Math.max(3, h * k)].map((n) => Math.round(n * 10) / 10);
  const blocks = orchPanes.filter((p) => typeof p.x === "number").map((p) => {
    const [x, y, w, h] = box(p.x, p.y, p.w, p.collapsed ? 34 : p.h);
    const tint = p.kind === "sticky" ? ` style="fill:${NOTE_TONES.find(([t]) => t === (p.tone || ""))?.[2] || "var(--accent)"}"` : ""; // a note in its own colour
    const st = p.kind === "terminal" && paneStates.get(p.id);
    return `<rect class="mb m-${p.kind}${st ? ` s-${st}` : ""}${paneKey(p) === orchActive ? " on" : ""}"${tint} data-key="${esc(paneKey(p))}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(4, w / 4, h / 4).toFixed(1)}"><title>${esc(paneLabel(p))}</title></rect>`;
  }).join("");
  const ink = sketchEls.map((e) => {
    if (e.points) return `<polyline class="map-ink" points="${e.points.map((p) => [(e.x + p[0]) * k + ox, (e.y + p[1]) * k + oy].map((n) => n.toFixed(1)).join(",")).join(" ")}"/>`;
    if (e.type === "text") return "";
    const [x, y, w, h] = box(e.x, e.y, e.width, e.height);
    return `<${e.type === "ellipse" ? `ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}"` : `rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1"`} class="map-ink"/>`;
  }).join("");
  const [fx, fy, fw, fh] = box(v.x, v.y, v.w, v.h), dim = `M-2 -2H${W + 2}V${H + 2}H-2Z M${fx} ${fy}h${fw}v${fh}h${-fw}Z`;
  // a pan or zoom moves only the view's frame: the rest is rebuilt when it changes (every frame, that was ~50 elements
  // parsed and restyled)
  const frame = svg.querySelector(".map-frame");
  if (frame && mapBody === ink + blocks) {
    svg.querySelector(".map-dim").setAttribute("d", dim);
    for (const [a, n] of [["x", fx], ["y", fy], ["width", fw], ["height", fh]]) frame.setAttribute(a, n);
    return;
  }
  mapBody = ink + blocks;
  svg.innerHTML = `${ink}${blocks}<path class="map-dim" fill-rule="evenodd" d="${dim}"/><rect class="map-frame" x="${fx}" y="${fy}" width="${fw}" height="${fh}" rx="4"/>`;
}
function bindMap(box) {
  const svg = box?.querySelector("svg");
  if (!svg) return;
  const at = (ev) => { const b = svg.getBoundingClientRect(); return [(ev.clientX - b.left - mapXf.ox) / mapXf.k, (ev.clientY - b.top - mapXf.oy) / mapXf.k]; };
  // a press outside the frame glides there; a drag moves the view as it goes
  const centre = (x, y, glide) => {
    const r = $("#orch-canvas").getBoundingClientRect();
    if (glide) return glideView(r.width / 2 - x * orchZoom, r.height / 2 - y * orchZoom);
    stopGlide();
    orchPanX = Math.round(r.width / 2 - x * orchZoom); orchPanY = Math.round(r.height / 2 - y * orchZoom);
    applyCanvasSoon();
  };
  svg.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !mapXf) return;
    e.preventDefault(); e.stopPropagation();
    try { svg.setPointerCapture(e.pointerId); } catch {}
    const v = mapView(), [px, py] = at(e), key = e.target.closest?.("rect.mb")?.dataset.key;
    const inFrame = px >= v.x && px <= v.x + v.w && py >= v.y && py <= v.y + v.h;
    // The view's centre follows the pointer's moves at the map's current scale. The map keeps easing while you drag:
    // pull the frame away from the cards and it zooms out under you (each move then covers more ground), bring it back
    // and it zooms in. Pressing outside the frame first brings the view there.
    let cx = v.x + v.w / 2, cy = v.y + v.h / 2, lx = e.clientX, ly = e.clientY, moved = false;
    const jump = (glide) => { [cx, cy] = at(e); centre(cx, cy, glide); };
    if (!inFrame && !key) jump(true);
    box.classList.add("dragging");
    const move = (ev) => {
      if (!moved && Math.abs(ev.clientX - e.clientX) + Math.abs(ev.clientY - e.clientY) < 4) return;
      if (!moved && !inFrame && key) jump(); // dragging from a card outside the frame: start from there
      moved = true;
      cx += (ev.clientX - lx) / mapXf.k; cy += (ev.clientY - ly) / mapXf.k; lx = ev.clientX; ly = ev.clientY;
      centre(cx, cy);
    };
    const up = () => {
      svg.removeEventListener("pointermove", move); svg.removeEventListener("pointerup", up); svg.removeEventListener("pointercancel", up);
      box.classList.remove("dragging");
      if (!moved && key) return focusPane(key); // a click on a card: go to it
      saveCanvas();
    };
    svg.addEventListener("pointermove", move); svg.addEventListener("pointerup", up); svg.addEventListener("pointercancel", up);
  });
  // the wheel over the map zooms the canvas around the middle of the screen
  svg.addEventListener("wheel", (e) => {
    e.preventDefault(); e.stopPropagation(); stopGlide();
    const r = $("#orch-canvas").getBoundingClientRect(), cx = r.width / 2, cy = r.height / 2;
    const z = clampZoom(orchZoom * Math.exp(-e.deltaY * 0.002));
    orchPanX = cx - (cx - orchPanX) * (z / orchZoom); orchPanY = cy - (cy - orchPanY) * (z / orchZoom);
    orchZoom = z;
    applyCanvasSoon(); saveCanvasSoon();
  }, { passive: false });
}
// Links are drawn in canvas coordinates, from the right edge of the source to the left edge of the target.
function drawLinks(tmp) {
  const plane = $("#orch-plane");
  if (!plane) return;
  drawMap(); // a card moved or resized
  // Two layers: the wires over the cards (a note dropped on a terminal still shows its wire), and their click targets
  // under them (a click on a card never removes a wire that crosses it). Hovering a target marks its wire.
  const layer = (id, top) => {
    let el = plane.querySelector(`#${id}`);
    if (!el) {
      el = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      el.id = id; el.classList.add("orch-links");
      if (top) el.classList.add("over"); else el.onmouseover = el.onmouseout = (e) => svg.querySelector(`g[data-i="${e.target.dataset.i}"]`)?.classList.toggle("del", e.type === "mouseover");
      top ? plane.append(el) : plane.prepend(el);
    }
    return el;
  };
  const svg = layer("orch-links", true), hits = layer("orch-wire-hits", false);
  const byKey = new Map(orchPanes.map((p) => [paneKey(p), p]));
  orchLinks = orchLinks.filter((l) => byKey.has(l.a) && byKey.has(l.b));
  const on = orchMode === "free" && !orchMax;
  svg.style.display = hits.style.display = on ? "" : "none";
  if (!on) return;
  const curve = (x1, y1, x2, y2) => {
    const dx = x2 - x1;
    const cx = Math.max(40, Math.abs(dx) * 0.45);
    const sign = dx >= 0 ? 1 : -1;
    return `M${x1},${y1} C${x1 + cx * sign},${y1} ${x2 - cx * sign},${y2} ${x2},${y2}`;
  };
  // A wire hangs from each card at the side that faces the other one (across the wider gap: a note under a terminal
  // links bottom to top), at the point of that side closest to the other card.
  const box = (p) => ({ x: p.x, y: p.y, w: p.w, h: p.collapsed ? 34 : p.h });
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  const route = (a, b) => {
    const gx = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w)), gy = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
    const midY = (Math.max(a.y, b.y) + Math.min(a.y + a.h, b.y + b.h)) / 2, midX = (Math.max(a.x, b.x) + Math.min(a.x + a.w, b.x + b.w)) / 2;
    const at = (p, dir, x = midX, y = midY) => dir === "r" || dir === "l"
      ? { x: dir === "r" ? p.x + p.w : p.x, y: clamp(y, p.y + 16, p.y + p.h - 16), nx: dir === "r" ? 1 : -1, ny: 0 }
      : { x: clamp(x, p.x + 16, p.x + p.w - 16), y: dir === "d" ? p.y + p.h : p.y, nx: 0, ny: dir === "d" ? 1 : -1 };
    let s, t;
    if (gx < 0 && gy < 0) {
      // One card over the other: both ends leave by the edge the two cards have closest, a little apart, and the cable
      // loops outside them.
      const e = { r: Math.abs(a.x + a.w - b.x - b.w), l: Math.abs(a.x - b.x), d: Math.abs(a.y + a.h - b.y - b.h), u: Math.abs(a.y - b.y) };
      const dir = Object.keys(e).reduce((m, k) => (e[k] < e[m] ? k : m));
      t = at(b, dir);
      const side = dir === "r" || dir === "l", room = side ? a.y + a.h - 16 - t.y : a.x + a.w - 16 - t.x, off = room >= 80 ? 80 : -80;
      s = side ? at(a, dir, 0, t.y + off) : at(a, dir, t.x + off);
    } else {
      // Apart: from the edges facing each other, across the wider gap (side by side: left/right; one above the other:
      // bottom/top), each end at the point of its edge nearest the other card, so it slides along as a card moves.
      const dir = gx >= gy ? (b.x + b.w / 2 >= a.x + a.w / 2 ? "r" : "l") : (b.y + b.h / 2 >= a.y + a.h / 2 ? "d" : "u");
      s = at(a, dir); t = at(b, { r: "l", l: "r", d: "u", u: "d" }[dir]);
    }
    return { s, t };
  };
  const smooth = (p) => {
    const f = (n) => Math.round(n * 10) / 10, mid = (u, v) => `${f((u.x + v.x) / 2)},${f((u.y + v.y) / 2)}`;
    return `M${f(p[0].x)},${f(p[0].y)} ` + p.slice(1, -1).map((q, i) => `Q${f(q.x)},${f(q.y)} ${mid(q, p[i + 2])}`).join(" ") + ` L${f(p.at(-1).x)},${f(p.at(-1).y)}`;
  };
  // The DOM only changes when the set of wires does; the ropes then move their paths' d.
  const keys = orchLinks.map((l) => `${l.a}>${l.b}`), sig = keys.join(",");
  if (svg.dataset.sig !== sig) {
    svg.dataset.sig = sig;
    hits.innerHTML = keys.map((_, i) => `<path class="hit" data-act="link-del" data-i="${i}"><title>Click to remove this link</title></path>`).join("");
    svg.innerHTML = keys.map((_, i) => `<g data-i="${i}"><path class="ln"/></g>`).join("");
    for (const k of ropes.keys()) if (!keys.includes(k)) ropes.delete(k);
  }
  orchLinks.forEach((l, i) => {
    const r = rope(keys[i], route(box(byKey.get(l.a)), box(byKey.get(l.b))));
    r.ln = svg.children[i]?.firstChild; r.hit = hits.children[i];
    svg.children[i]?.classList.toggle("hot", hotWires.has([l.a, l.b].sort().join("|")));
    if (bornWires.delete(keys[i]) && !calm.matches) wireIn(r.ln);
  });
  ropePaint = () => { for (const r of ropes.values()) { const d = smooth(r.pts); r.ln?.setAttribute("d", d); r.hit?.setAttribute("d", d); } };
  let tp = svg.querySelector("path.tmp");
  if (tmp) { tp ||= svg.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "path")); tp.setAttribute("class", "ln tmp"); tp.setAttribute("d", curve(...tmp)); } else tp?.remove();
  ropeKick();
}
// A wire to a card an agent just opened draws itself out of that agent, once the card has grown in (the wires sit out
// the arranging, data-arranging): a dash as long as the rope (in its own units: the zoom is a CSS transform above the
// svg, which vector-effect doesn't undo) slides along it.
function wireIn(el) {
  if (!el) return;
  setTimeout(() => { // the rope has its path by then (ropePaint)
    const len = Math.ceil((el.getTotalLength?.() || 0) * 1.05);
    if (!len) return;
    el.style.setProperty("--len", `${len}px`); el.classList.add("ln-in");
    el.addEventListener("animationend", () => el.classList.remove("ln-in"), { once: true });
  }, 40);
}
// Wires are ropes (Verlet: points that remember where they were, pulled down by gravity, held at a fixed distance
// from each other): they hang loose between the cards, drop when wired, and swing when a card moves. The simulation
// runs only while something moves, and settles at once with reduced motion.
const ropes = new Map(); // wire ("a>b") -> { pts: [{ x, y, px, py }], seg, s, t, ln, hit }
const ROPE_N = 16, GRAVITY = .45, DAMPING = .965, SLACK = 1.12;
let ropeRaf = 0, ropeStill = 0, ropePaint = () => {};
function rope(key, { s, t }) {
  let r = ropes.get(key);
  if (!r) {
    // It starts bowed out the way its ends face (a rope hung on two left edges falls to the left, not into the cards).
    const len = Math.hypot(t.x - s.x, t.y - s.y), ox = (s.nx + t.nx) / 2 * len * .3, oy = (s.ny + t.ny) / 2 * len * .3;
    r = { pts: Array.from({ length: ROPE_N + 1 }, (_, i) => {
      const u = i / ROPE_N, bow = Math.sin(Math.PI * u), x = s.x + (t.x - s.x) * u + ox * bow, y = s.y + (t.y - s.y) * u + oy * bow;
      return { x, y, px: x, py: y };
    }) };
    ropes.set(key, r);
  }
  // As long as the ends are apart, plus slack as far as the ends are side by side: lying across it hangs loose, the
  // further the more; standing up (one card under the other) extra rope would only pile up in a kink.
  const len = Math.hypot(t.x - s.x, t.y - s.y), across = len ? Math.abs(t.x - s.x) / len : 0;
  r.seg = (len * (1 + (SLACK - 1) * across) + 30 * across + 2) / ROPE_N; r.s = s; r.t = t;
  return r;
}
function ropeStep(r) {
  const p = r.pts, n = p.length - 1;
  let moved = 0;
  for (let i = 1; i < n; i++) {
    const q = p[i], vx = (q.x - q.px) * DAMPING, vy = (q.y - q.py) * DAMPING;
    q.px = q.x; q.py = q.y; q.x += vx; q.y += vy + GRAVITY;
    moved = Math.max(moved, Math.abs(vx) + Math.abs(vy));
  }
  p[0].x = r.s.x; p[0].y = r.s.y; p[n].x = r.t.x; p[n].y = r.t.y; // the ends ride on their cards
  for (let k = 0; k < 24; k++) for (let i = 0; i < n; i++) {
    const a = p[i], b = p[i + 1], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, f = (d - r.seg) / d;
    const wa = i === 0 ? 0 : 1, wb = i + 1 === n ? 0 : 1, w = wa + wb;
    if (!w) continue;
    a.x += dx * f * wa / w; a.y += dy * f * wa / w; b.x -= dx * f * wb / w; b.y -= dy * f * wb / w;
  }
  return moved;
}
function ropeTick() {
  ropeRaf = 0;
  if (!$("#orch-links")?.isConnected) return; // left the canvas
  let moved = 0;
  for (const r of ropes.values()) moved = Math.max(moved, ropeStep(r));
  ropePaint();
  ropeStill = moved < .02 ? ropeStill + 1 : 0;
  if (ropeStill < 30) ropeRaf = requestAnimationFrame(ropeTick);
}
function ropeKick() {
  ropeStill = 0;
  if (calm.matches) { for (let i = 0; i < 400; i++) for (const r of ropes.values()) ropeStep(r); ropePaint(); return; }
  if (!ropeRaf) ropeRaf = requestAnimationFrame(ropeTick);
}
const htmlText = (h) => { const d = document.createElement("div"); d.innerHTML = h; return d.textContent.trim(); };
// What the cards linked into `key` say, shaped as a preamble for the next message (fits within `budget` chars).
async function linkedContext(key, budget) {
  const srcs = orchLinks.filter((l) => l.b === key).map((l) => orchPanes.find((p) => paneKey(p) === l.a)).filter(Boolean);
  if (budget < 300 || (!srcs.length && !orchLinks.some((l) => l.a === key || l.b === key))) return "";
  const parts = await Promise.all(srcs.map(async (p) => {
    if (p.kind === "sticky") return p.text?.trim() ? `### ${p.name ? `Note: ${p.name}` : "Sticky note"}\n${p.text.trim()}` : "";
    if (p.kind === "note") {
      const txt = p.ctx || htmlText((await api(`/api/note?path=${encodeURIComponent(p.id)}`).catch(() => null))?.html || "");
      return txt ? `### Vault note: ${p.id}\n${txt}` : "";
    }
    if (p.kind === "terminal") {
      const txt = termText(p.id);
      return txt ? `### Screen of terminal "${termName(p)}" (last lines)\n${txt}` : "";
    }
    if (p.kind !== "task" && p.kind !== "agent") return "";
    const r = await api(p.kind === "task" ? `/api/task?id=${encodeURIComponent(p.id)}` : `/api/agent?key=${encodeURIComponent(p.id)}`).catch(() => null);
    const last = r?.events?.filter((e) => e.t === "text").at(-1)?.txt;
    return last ? `### Latest answer from ${p.kind === "task" ? `task "${String(r.prompt).slice(0, 80)}"` : r.title || r.name}\n${last}` : "";
  }));
  const each = Math.floor((budget - 140) / Math.max(1, srcs.length));
  const body = parts.filter(Boolean).map((s) => (s.length > each ? `${s.slice(0, each)}…` : s)).join("\n\n");
  // A terminal wired to other terminals can talk to them itself: say how (the ids are what `overlook` takes).
  // (agents told at start, through their `canvas` args, don't need it on every message)
  const target = orchPanes.find((p) => paneKey(p) === key), knows = S.runners?.find((r) => r.id === target?.run?.agent)?.canvas;
  const peers = key.startsWith("terminal:") && !knows ? orchLinks.filter((l) => l.a === key || l.b === key).map((l) => (l.a === key ? l.b : l.a)).filter((k) => k.startsWith("terminal:")) : [];
  const how = peers.length ? `You can also talk to the wired terminals yourself: ${peers.map((k) => `"${termName(orchPanes.find((p) => paneKey(p) === k) || { id: k.slice(9) })}" = card ${k.slice(9)}`).join(", ")}. Run \`overlook send <card> "message"\` to hand work to one (it lands there as a prompt), \`overlook read <card>\` to see its screen.\n\n` : "";
  return body || how ? `${body ? `Context from cards linked to this one on the Overlook canvas:\n\n${body}\n\n` : ""}${how}---\n\n` : "";
}
const linkCount = (key) => orchLinks.filter((l) => l.b === key).length;
// A Claude session's cost and lines changed, from its canvas status line. A subscription isn't billed per session: the
// dollars are what the same tokens would cost on the API.
const costChip = (c) => c ? `<span class="orch-cost" title="≈ API price of this session (a subscription isn't billed per session) · ${c.added} lines added, ${c.removed} removed">$${c.usd.toFixed(2)}${c.added || c.removed ? ` · +${c.added} −${c.removed}` : ""}</span>` : "";

function fleetItems() {
  const items = [], seen = new Set();
  for (const t of S.tasks || []) {
    const folder = t.cwd ? shortCwd(t.cwd) : "";
    items.push({
      kind: "task", id: t.id, agent: t.agent, ic: "agents",
      title: t.routine ? `${ROUTINES[t.routine]?.[0] || t.routine} routine` : t.prompt,
      sub: [taskMeta(t), folder, ago(Date.parse(t.start))].filter(Boolean).join(" · "),
      group: !t.end ? "active" : "done", dot: liveClass(t), badge: taskStatus(t), peach: !t.end, needs: "", cost: t.cost,
      tui: S.runners?.find((r) => r.id === t.agent)?.tui && t.session && t.end ? { task: t.id, agent: t.agent } : null,
    });
  }
  for (const a of S.agents || []) {
    if (dismissedSessions.has(a.key)) continue;
    seen.add(a.key);
    const [name, ic] = AGENT_NAME[a.name] || [a.name, "agents"];
    items.push({
      kind: "agent", id: a.key, agent: a.name, ic,
      title: name, sub: `${a.cwd} · ${duration(a.seconds)}`,
      group: "active", dot: "", badge: "live", peach: false, needs: "", cost: a.cost,
    });
  }
  for (const f of S.background || []) {
    if (seen.has(f.key) || dismissedSessions.has(f.key)) continue;
    const gone = f.resumable === false, wait = !gone && (f.state === "blocked" || !!f.needs);
    const act = f.state === "working" || f.state === "running";
    items.push({
      kind: "agent", id: f.key, agent: "claude", ic: "agents",
      title: f.title, sub: `${gone ? "transcript expired · " : ""}Claude Code · ${f.cwd} · ${ago(f.since)}`,
      group: wait ? "waiting" : act && !gone ? "active" : "done",
      dot: wait ? "run" : f.state === "done" ? "idle" : "",
      badge: STATE[f.state] || f.state, peach: wait, needs: gone ? "" : f.needs || "", cost: f.cost,
      tui: !gone && f.state === "done" && S.runners?.find((r) => r.id === "claude")?.tui ? { key: f.key, agent: "claude" } : null,
    });
  }
  for (const p of allPanes()) {
    if (p && p.kind === "terminal") {
      const what = p.run ? runnerName(p.run.agent) || "Agent" : p.shell || "shell";
      const wait = S.panesWaiting?.find((w) => w.id === p.id); // its Claude asks for a permission, or ended its turn
      items.push({
        kind: "terminal", id: p.id, agent: "terminal", ic: "terminal",
        title: wait ? termName(p) : p.run ? `${what} TUI` : `Terminal (${what})`,
        sub: [shortCwd(p.cwd || orchCwd || ""), hiddenOn(p)?.name].filter(Boolean).join(" · "),
        group: wait ? "waiting" : "active", dot: "run", badge: what, peach: true, needs: wait?.needs || "", cost: paneCosts.get(p.id),
      });
    }
  }
  const rank = { waiting: 0, active: 1, done: 2 };
  return items.sort((a, b) => rank[a.group] - rank[b.group]);
}

// The task form is drawn once; the 10 s refresh redraws only #agents-body, so what you type survives.
// The phone: the canvas is no use on a small touch screen, and it lives in each browser (the PC's cards aren't there).
// There the Agents page lists the server's live terminals instead (the PC card's name, waiting for you or not), and one
// opens full screen on the same PTY: the phone takes the PTY's size while open, the PC card takes it back when clicked.
let phoneClose = null;
// What an iPhone keyboard lacks, for a TUI: Shift+Tab switches Claude's mode, ^C stops it.
const PH_KEYS = [["Esc", "\x1b"], ["Tab", "\t"], ["⇧Tab", "\x1b[Z"], ["↑", "\x1b[A"], ["↓", "\x1b[B"], ["←", "\x1b[D"], ["→", "\x1b[C"], ["^C", "\x03"]];
// Notifications that ring with Overlook closed (Web Push, push.ts): this browser subscribes, the server keeps it and sends
// a test one. An iPhone only allows it in the Home Screen app.
async function pushOn() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window))
    return toast(/iPhone|iPad/.test(navigator.userAgent) ? "Add Overlook to the Home Screen first (Share → Add to Home Screen) and open it from there" : "This browser can't get notifications");
  if (await Notification.requestPermission() !== "granted") return toast("Notifications are off for Overlook in the phone's settings");
  const reg = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const { key } = await api("/api/push/key"), raw = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }));
  await api("/api/push/subscribe", sub.toJSON());
  const r = await api("/api/push/test", {});
  toast(r.sent ? "Notifications are on: a test one is on its way" : "Subscribed, but the test one didn't go out");
}
function phoneAgents() {
  main.innerHTML = `<div class="phone"><div class="ph"><h1>Agents</h1></div><ul class="ph-list" id="ph-list"><li class="ph-empty">Loading…</li></ul></div>`;
  let list = [];
  $("#ph-list").addEventListener("click", (e) => { const b = e.target.closest("[data-ph]"); if (b) phoneTerm(list.find((t) => t.id === b.dataset.ph)); });
  const paint = async () => {
    const r = await api("/api/pty").catch(() => null), ul = $("#ph-list");
    if (!ul || !r) return;
    // waiting for you first (a question, or its turn ended: needs ""), then the last typed in
    list = r.sessions.filter((t) => t.running).sort((a, b) => (b.needs !== undefined) - (a.needs !== undefined) || b.typed - a.typed);
    ul.innerHTML = list.length ? list.map((t) => `<li><button type="button" class="ph-item" data-ph="${esc(t.id)}">
        <span><b>${esc(t.name || t.title || "Terminal")}</b><small>${esc(cwdLabel(t.cwd))}${t.agent ? ` · ${esc(t.agent)}` : ""}</small></span>
        ${t.needs ? `<i class="ph-badge wait">${esc(t.needs)}</i>` : t.needs === "" ? `<i class="ph-badge">Your turn</i>` : ""}
      </button></li>`).join("") : `<li class="ph-empty">No terminal open on the PC</li>`;
  };
  paint(); orchTimer = setInterval(paint, 3000);
}
async function phoneTerm(t) {
  if (!t) return;
  phoneClose?.();
  const box = document.createElement("div");
  box.className = "ph-term";
  box.innerHTML = `<header class="ph-bar"><button type="button" class="ph-back" aria-label="Back">${icon("l", 20)}</button><b>${esc(t.name || t.title || "Terminal")}</b></header>
    <div class="ph-screen"></div>
    <div class="ph-keys">${PH_KEYS.map(([l], i) => `<button type="button" data-k="${i}">${esc(l)}</button>`).join("")}</div>`;
  document.body.appendChild(box);
  const screen = box.querySelector(".ph-screen"), vv = window.visualViewport;
  let ws = null, term = null, gone = false;
  const send = (d) => { if (ws?.readyState === 1) ws.send(d); };
  const fit = () => {
    const cell = term?._core?._renderService?.dimensions?.css?.cell;
    if (!cell?.width || !screen.clientWidth) return;
    const cols = Math.max(20, Math.floor((screen.clientWidth - 12) / cell.width)), rows = Math.max(5, Math.floor((screen.clientHeight - 8) / cell.height));
    if (cols !== term.cols || rows !== term.rows) term.resize(cols, rows);
  };
  // iOS shrinks the visual viewport for the keyboard, not the layout one: the view follows it, the prompt stays above the keys.
  const size = () => { box.style.height = `${vv ? vv.height : innerHeight}px`; box.style.top = `${vv ? vv.offsetTop : 0}px`; fit(); };
  const connect = () => {
    const q = new URLSearchParams({ id: t.id, cols: term.cols, rows: term.rows, attach: "1" });
    const s = ws = new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ws/pty?${q}`);
    s.onmessage = (e) => term.write(e.data);
    s.onclose = (e) => { if (!gone && ws === s) term.write(`\r\n\x1b[2m[${e.code === 4001 ? "it ended" : "disconnected · tap here to reconnect"}]\x1b[0m\r\n`); };
  };
  // Back from the lock screen or another app the socket is usually gone: open it again (the server replays the screen).
  const back = () => { if (!document.hidden && term && ws?.readyState > 1) { term.reset(); connect(); } };
  const close = () => {
    gone = true; ws?.close(1000); term?.dispose(); box.remove();
    vv?.removeEventListener("resize", size); document.removeEventListener("visibilitychange", back);
    if (phoneClose === close) phoneClose = null;
  };
  phoneClose = close;
  box.querySelector(".ph-back").onclick = close;
  // pointerdown with preventDefault: the terminal keeps the focus, so the keyboard stays up
  box.querySelector(".ph-keys").addEventListener("pointerdown", (e) => { const b = e.target.closest("[data-k]"); if (!b) return; e.preventDefault(); send(PH_KEYS[b.dataset.k][1]); });
  screen.addEventListener("click", back);
  const [x, look] = await termLoad().catch(() => []);
  if (gone || !x) return;
  term = new x.Terminal({
    fontFamily: `${look.fontFamily ? `"${look.fontFamily}", ` : ""}"JetBrainsMono Nerd Font Mono", "JetBrains Mono", "Symbols Nerd Font Mono", monospace`,
    fontSize: 13, scrollback: 5000, cursorBlink: true, theme: look.theme || {},
  });
  if (look.theme?.background) box.style.background = look.theme.background;
  term.open(screen);
  size();
  vv?.addEventListener("resize", size); document.addEventListener("visibilitychange", back);
  term.onData(send);
  term.onResize(({ cols, rows }) => send("\0" + JSON.stringify({ cols, rows })));
  connect();
  term.focus();
}
function agents() {
  clearInterval(orchTimer); orchSigs.clear();
  if (phoneMq.matches) return phoneAgents();
  if (cwdOpen) closeCwdPop(false);
  const ready = (S.runners || []).filter((r) => r.ready);
  const roleRow = ORCH_ROLES.find(([k]) => k === orchRole) || ORCH_ROLES[0];
  // In the desktop app the canvas is built once and stays in the page (#canvas-host), only hidden on other pages: a
  // browser card's webview taken out of the page reloads (its scroll, a video, a half-filled form were lost).
  const host = DESKTOP ? $("#canvas-host") : main;
  if (!DESKTOP || !host.querySelector(".orch-shell")) host.innerHTML = `<div class="orch-shell">
    <form class="task glass orch-deck ${orchDeckOpen ? "open" : ""}" id="run">
      <div class="orch-bar">
        <div class="orch-cluster-prompt">
          <textarea id="run-prompt" rows="1" placeholder="${esc(roleRow[2])}" aria-label="Task for the agent"></textarea>
          <div class="orch-ctx-group">
            <select class="pick" id="run-agent" aria-label="Agent">${(S.runners || []).map((r) => `<option value="${esc(r.id)}" ${r.ready ? "" : "disabled"}>${esc(r.name)}${r.ready ? "" : " (not set up)"}</option>`).join("")}</select>
            <input type="hidden" id="run-cwd" value="${esc(orchCwd)}">
            <button type="button" class="orch-cwd-btn" id="run-cwd-btn" data-act="cwd-open" title="Folder the agent works in">${icon("folder", 13)} <span id="run-cwd-lbl">${esc(cwdLabel(orchCwd))}</span></button>
          </div>
        </div>
        <button type="button" class="bar-icon orch-more-btn ${orchDeckOpen ? "on" : ""}" data-act="orch-deck-toggle" title="Role, model, effort, more agents, routines" aria-label="Options">${icon("settings", 15)}</button>
        <button class="btn peach" id="run-submit" type="submit" ${ready.length ? "" : "disabled"}>Run ${icon("play", 13)}</button>
      </div>
      <div class="orch-presets">
        <div class="orch-roles" role="radiogroup" aria-label="Role preset">
          ${ORCH_ROLES.map(([k, l]) => `<button type="button" class="fchip ${orchRole === k ? "on" : ""}" data-act="orch-role" data-role="${esc(k)}">${esc(l)}</button>`).join("")}
        </div>
        <div class="orch-multi" id="run-multi"></div>
        <div class="orch-routines">
          <select class="pick" id="run-model" aria-label="Model" hidden></select>
          <div class="seg" id="run-effort" role="radiogroup" aria-label="Effort" hidden></div>
          ${Object.entries(D?.routines ? ROUTINES : {}).map(([k, [name, desc]]) => {
            const r = S.tasks?.find((t) => t.routine === k && !t.end);
            return `<button type="button" class="fchip orch-rt" data-act="routine" data-k="${k}" title="${esc(desc)}" ${r ? "disabled" : ""}>${icon(k === "inbox" ? "inbox" : "target", 13)} ${esc(name)}</button>`;
          }).join("")}
        </div>
      </div>
      ${ready.length ? "" : "<small>No agent is set up yet: see README › Agents.</small>"}
    </form>
    <div class="orch-work" id="agents-body"></div>
  </div>`;
  // The task bar floats over the canvas (the ✦ button): it folds away once a task started (the prompt is cleared).
  const ran = () => { if (!$("#run-prompt")?.value) deckShow(false); };
  $("#run").onsubmit = (e) => { e.preventDefault(); runPrompt().then(ran); };
  $("#run-agent").onchange = () => { orchExtra.delete($("#run-agent").value); runOptions(); renderMultiChips(); };
  $("#run-model").onchange = () => runOptions(true);
  runOptions();
  renderMultiChips();
  loadTerminals();
  $("#run-prompt").onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); runPrompt().then(ran); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); deckShow(false); }
  };
  agentsBody();
  if (afterCanvas) { const make = afterCanvas; afterCanvas = null; make(); } // a hand-off from another page (toCanvas)
  orchTimer = setInterval(() => { if (route().pg !== "agents") return clearInterval(orchTimer); orchPaint(); pollHandoffs(); takeSpawns(); pollGit(); }, 2000);
  ambient(art("agents"));
}
function renderMultiChips() {
  const box = $("#run-multi");
  if (!box) return;
  const primary = $("#run-agent")?.value;
  const others = (S.runners || []).filter((r) => r.ready && r.id !== primary);
  box.innerHTML = others.map((r) => `<button type="button" class="fchip ${orchExtra.has(r.id) ? "on" : ""}" data-act="orch-extra" data-id="${esc(r.id)}" title="Also dispatch in parallel to ${esc(r.name)}">+ ${esc(r.name)}</button>`).join("");
  const sub = $("#run-submit"), n = 1 + orchExtra.size;
  if (sub) sub.innerHTML = `Run${n > 1 ? ` (${n})` : ""} ${icon("play", 14)}`;
}
// Canvas shortcuts, tmux-style, on Ctrl+Alt so they work even while a terminal has the keyboard (capture phase,
// before the terminal sees the key) without taking keys a shell or TUI uses.
const PANE_KEYS = "Right-click: the menu of a card or of the canvas · Ctrl+Alt: ←/→ next/previous card · ↑/↓ previous/next canvas · 1–9 jump · Enter maximize · T terminal · N agent · W close · F fit · B background · M map · Z full screen · R reload · / this help · Alt+drag moves a card";
// Full screen: the canvas takes the whole monitor (the page chrome hides, the window goes fullscreen).
// While a terminal or card has focus, Esc belongs to it (Keyboard Lock stops the browser from eating the first Esc);
// clicking an empty spot on the canvas blurs the card so Esc leaves full screen.
const inCanvasCardFocus = () => Boolean(
  document.activeElement?.closest?.(".orch-pane, input, textarea, select, [contenteditable]") ||
  document.querySelector(".orch-pane.typing")
);
function blurCanvasFocus(keepSel = false) {
  for (const st of terms.values()) st.term?.blur?.();
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur?.();
  $("#orch-plane")?.querySelectorAll(".orch-pane").forEach((n) => n.classList.remove("typing", "active"));
  orchActive = "";
  if (!keepSel && (orchSelected.size || orchSketchSelected.size)) { orchSelected.clear(); orchSketchSelected.clear(); updateSelectionUI(); }
}
// The whole app in the browser's full screen (no tabs or address bar) on any page: F or the header button.
// It survives page changes; an embedded app's full screen leaves it on when it closes. Leaving the canvas's full screen
// leaves the window's too (one press, even when the window was full screen first); only leaving the canvas page keeps it.
// Esc stays with the page (dialogs, terminals); F, the button or holding Esc leave it.
let appFull = false;
function appFullToggle(on = !document.fullscreenElement) {
  appFull = on;
  if (on) document.documentElement.requestFullscreen?.().then(() => navigator.keyboard?.lock?.(["Escape"])?.catch?.(() => {})).catch(() => { appFull = false; });
  else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}
document.addEventListener("fullscreenchange", () => {
  const on = !!document.fullscreenElement, b = $("#full-btn");
  if (!on) { appFull = false; navigator.keyboard?.unlock?.(); }
  if (b) { b.classList.toggle("on", on); b.title = on ? "Leave full screen (F)" : "Full screen (F)"; }
});
function canvasFull(on = !document.body.classList.contains("canvas-full"), keepWindow = false) {
  document.body.classList.toggle("canvas-full", on);
  if (on) {
    navigator.keyboard?.lock?.(["Escape"])?.catch?.(() => {});
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().then(() => navigator.keyboard?.lock?.(["Escape"])?.catch?.(() => {})).catch(() => {});
    }
  } else if (!keepWindow) {
    navigator.keyboard?.unlock?.();
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }
  orchSigs.clear(); setTimeout(() => orchPaint(true), 60); // terminals refit to the new size
}
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && document.body.classList.contains("canvas-full") && !inCanvasCardFocus()) canvasFull(false);
});
window.addEventListener("keydown", (e) => {
  if (!e.ctrlKey || !e.altKey || e.metaKey || route().pg !== "agents") return;
  if (document.activeElement?.closest?.(".orch-br-view")) return; // clicked into a browser card: its page gets every key
  const keys = orchPanes.map(paneKey), i = keys.indexOf(orchActive);
  const act = {
    ArrowRight: () => keys.length && focusPane(keys[(i + 1) % keys.length]),
    ArrowLeft: () => keys.length && focusPane(keys[(i - 1 + keys.length) % keys.length]),
    ArrowDown: () => stepCanvas(1),
    ArrowUp: () => stepCanvas(-1),
    Enter: () => { if (orchActive) { const k = orchActive; toggleMax(k); setTimeout(() => focusPane(k, true), T3 + 40); } },
    KeyT: () => newTermPane(),
    KeyN: () => newAgentTerm(defaultAgent()),
    KeyW: () => orchActive && ACTIONS["orch-unpin"]({ dataset: { key: orchActive } }),
    KeyF: () => { if (orchMode === "free") { fitCanvasView(); saveCanvas(); } },
    KeyB: () => { if (orchMode === "free") cycleCanvasBg(); },
    KeyZ: () => canvasFull(),
    KeyR: () => location.reload(),
    Slash: () => toast(PANE_KEYS),
  }[e.code];
  const digit = /^Digit([1-9])$/.exec(e.code);
  const run = digit ? () => keys[digit[1] - 1] && focusPane(keys[digit[1] - 1]) : act;
  if (!run) return;
  e.preventDefault(); e.stopPropagation();
  run();
}, true);
// A pinch over the dock or a floating panel would zoom the whole page (and the canvas page is laid out for 100%).
window.addEventListener("wheel", (e) => { if (e.ctrlKey && document.body.classList.contains("canvas-page")) e.preventDefault(); }, { passive: false });
// Space held = pan; bound once (the canvas element is rebuilt on every visit to #/agents).
let isSpacePressed = false;
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !e.target.closest("input, textarea, select, [contenteditable], .orch-sketch") && !isSpacePressed) {
    isSpacePressed = true;
    if (orchMode === "free" && !orchMax) $("#orch-canvas")?.classList.add("space-pan");
  }
});
window.addEventListener("keyup", (e) => {
  if (e.code === "Space") { isSpacePressed = false; $("#orch-canvas")?.classList.remove("space-pan"); }
});
// Windows fires contextmenu after the button comes up: on the menu that just opened, or on the card a right-drag ended
// over. Neither should get a menu (the browser's, or the card's).
let rightPanAt = 0;
document.addEventListener("contextmenu", (e) => {
  if (e.target.closest?.(".ctx-menu") || Date.now() - rightPanAt < 400) { e.preventDefault(); e.stopPropagation(); }
}, true);
// The empty canvas (and its hint, which covers it when there are no cards); not an icon in a button or a card.
const onCanvasBg = (t, canvas) => t === canvas || t.id === "orch-plane" || t.classList?.contains("orch-links") || !!t.closest?.(".orch-empty");
function bindCanvasInteractions(canvas) {

  // a press on the canvas or a card takes the view from a glide where it is (the HUD's buttons keep adding to it)
  canvas.addEventListener("pointerdown", (e) => { if (!e.target.closest?.(".cv-island")) stopGlide(); }, true);
  canvas.addEventListener("pointerdown", (e) => {
    const onSketchSel = !!e.target.closest?.("#orch-sketch-sel");
    const isBg = onCanvasBg(e.target, canvas);
    if (isBg) blurCanvasFocus(e.shiftKey || e.metaKey || e.ctrlKey);
    if (isBg) deckShow(false); // a click on the canvas folds the task bar away, like a popover
    if (orchMode !== "free" || orchMax) return;
    // Over a card the mouse belongs to it (a terminal's middle-click paste, right-click, selection): only the
    // background pans, with the middle or right button, the Pan tool or Space held.
    if (!isBg && !onSketchSel && !isSpacePressed) return;

    if (e.button === 1 || e.button === 2 || isSpacePressed || (orchTool === "pan" && e.button === 0 && (isBg || onSketchSel))) {
      e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch {}
      const startX = orchPanX, startY = orchPanY, x0 = e.clientX, y0 = e.clientY;
      let moved = false;
      canvas.classList.add("panning");
      const movePan = (ev) => {
        if (Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) > 4) moved = true;
        orchPanX = Math.round(startX + (ev.clientX - x0));
        orchPanY = Math.round(startY + (ev.clientY - y0));
        applyCanvasSoon();
      };
      const upPan = () => {
        window.removeEventListener("pointermove", movePan);
        window.removeEventListener("pointerup", upPan);
        canvas.classList.remove("panning");
        saveCanvas();
        // A right-click that didn't drag is a click: the canvas menu (here, not on contextmenu, which fires on the
        // press on Linux and macOS, before we know whether it's a drag).
        if (e.button === 2) { rightPanAt = Date.now(); if (!moved) (onSketchSel && !orchSelected.size ? canvasSketchMenu(x0, y0) : canvasMenu(x0, y0)); }
      };
      window.addEventListener("pointermove", movePan);
      window.addEventListener("pointerup", upPan);
      return;
    }

    if (e.button === 0 && isBg) {
      e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch {}
      const x0 = e.clientX, y0 = e.clientY;
      const r = canvas.getBoundingClientRect();
      const sx0 = x0 - r.left, sy0 = y0 - r.top;
      
      if (!e.shiftKey && !e.metaKey && !e.ctrlKey) {
        orchSelected.clear();
        orchSketchSelected.clear();
        updateSelectionUI();
      }
      const initialSelection = new Set(orchSelected);
      const initialSketchSelection = new Set(orchSketchSelected);

      let marquee = canvas.querySelector(".orch-marquee");
      if (!marquee) {
        marquee = document.createElement("div");
        marquee.className = "orch-marquee";
        canvas.appendChild(marquee);
      }
      marquee.style.display = "none";
      let hasDragged = false;

      const moveMarquee = (ev) => {
        const curX = ev.clientX, curY = ev.clientY;
        const curSx = curX - r.left, curSy = curY - r.top;
        const left = Math.min(sx0, curSx), top = Math.min(sy0, curSy);
        const width = Math.abs(curSx - sx0), height = Math.abs(curSy - sy0);

        if (width > 3 || height > 3) {
          hasDragged = true;
          marquee.style.display = "block";
          marquee.style.left = `${left}px`;
          marquee.style.top = `${top}px`;
          marquee.style.width = `${width}px`;
          marquee.style.height = `${height}px`;

          const boxX1 = (left - orchPanX) / orchZoom;
          const boxY1 = (top - orchPanY) / orchZoom;
          const boxX2 = (left + width - orchPanX) / orchZoom;
          const boxY2 = (top + height - orchPanY) / orchZoom;

          for (const p of orchPanes) {
            ensurePaneRect(p);
            const k = paneKey(p);
            const pX1 = p.x, pY1 = p.y, pX2 = p.x + p.w, pY2 = p.y + p.h;
            const intersects = (pX1 < boxX2 && pX2 > boxX1 && pY1 < boxY2 && pY2 > boxY1);
            if (intersects) orchSelected.add(k);
            else if (!initialSelection.has(k)) orchSelected.delete(k);
          }
          const skHits = new Set(sketchIdsIn(boxX1, boxY1, boxX2, boxY2));
          orchSketchSelected.clear();
          for (const id of initialSketchSelection) orchSketchSelected.add(id);
          for (const id of skHits) orchSketchSelected.add(id);
          updateSelectionUI();
        }
      };

      const upMarquee = () => {
        window.removeEventListener("pointermove", moveMarquee);
        window.removeEventListener("pointerup", upMarquee);
        if (marquee) marquee.style.display = "none";
        if (!hasDragged && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
          orchSelected.clear();
          orchSketchSelected.clear();
          updateSelectionUI();
        }
      };
      window.addEventListener("pointermove", moveMarquee);
      window.addEventListener("pointerup", upMarquee);
    }
  });

  // Right-click: a card's menu, or the canvas's (free canvas: opened on release, as right-drag pans). Text fields keep the
  // browser's own menu (spelling, paste).
  canvas.addEventListener("contextmenu", (e) => {
    if (e.target.closest("textarea:not(.xterm-helper-textarea), input, [contenteditable], .orch-sketch")) return; // Excalidraw has its own menu
    e.preventDefault();
    const card = e.target.closest(".orch-pane");
    if (card) paneMenu(card.dataset.key, e.clientX, e.clientY);
    else if (orchMode !== "free" || orchMax) canvasMenu(e.clientX, e.clientY);
  });

  // Like Figma: two fingers (or the wheel) pan, a pinch (or Ctrl/Alt + wheel) zooms, anywhere on the canvas. Only the
  // card you're in (the active one) keeps a plain wheel, so its terminal scrolls back; over any other card the canvas pans.
  // A gesture keeps the target it started on until it pauses (like the OS's scroll latching): a card sliding under the
  // pointer mid-pan doesn't take the swipe over.
  let wheelTo = "", wheelAt = 0;
  canvas.addEventListener("wheel", (e) => {
    if (orchMode !== "free" || orchMax) return;
    const br = document.activeElement?.closest?.(".orch-br-view");
    if (br?.contains(e.target)) return; // clicked into a browser card's page: the wheel, Ctrl or a pinch too, is the page's
    if (e.timeStamp - wheelAt > 200) {
      const pane = e.target.closest?.(".orch-pane");
      wheelTo = onCanvasBg(e.target, canvas) || (pane && pane.dataset.key !== orchActive) ? "pan" : pane ? "card" : "";
    }
    wheelAt = e.timeStamp;
    const zoom = e.ctrlKey || e.metaKey || e.altKey;
    if (!zoom && wheelTo !== "pan") return;
    e.preventDefault();
    e.stopPropagation(); // a terminal under the pointer must not scroll as well
    // Firefox's lines and pages in pixels. A mouse notch is ±100 or so (fractional on a scaled Windows display): it
    // glides; a trackpad's small steps follow the fingers as they come.
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1, dx = e.deltaX * unit, dy = e.deltaY * unit;
    const notch = e.deltaMode !== 0 || (Math.abs(dy) >= 50 && !dx), v = viewGoal();
    if (!zoom) {
      const [mx, my] = e.shiftKey && !dx ? [dy, 0] : [dx, dy];
      if (notch) return glideView(v.x - mx, v.y - my, v.z, 200);
      stopGlide();
      orchPanX = v.x - mx; orchPanY = v.y - my;
      applyCanvasSoon(); saveCanvasSoon(); // the links move with the plane: no redraw
      return;
    }
    // A pinch comes as Ctrl + wheel: the zoom follows the fingers (a notch zooms ~18%), about the point under the pointer.
    const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const k = clampZoom(v.z * Math.exp(-dy * (notch ? 0.002 : 0.01)));
    const x = sx - (sx - v.x) * (k / v.z), y = sy - (sy - v.y) * (k / v.z);
    if (notch) return glideView(x, y, k, 200);
    stopGlide();
    orchPanX = x; orchPanY = y; orchZoom = k;
    applyCanvasSoon(); saveCanvasSoon();
  }, { passive: false, capture: true }); // capture: xterm's scroller stops the wheel before it bubbles
}
function bindPaneDragResize(card, p) {
  const head = card.querySelector(".orch-head"), port = card.querySelector(".orch-port");
  if (head) {
    const startMove = (e) => {
      if (orchMode !== "free" || orchMax || e.button !== 0 || e.target.closest("button, a, select, input")) return;
      e.preventDefault();
      // preventDefault keeps focus where it was: a terminal typed into before would still take Delete, not the canvas.
      if (document.activeElement?.closest?.(".orch-pane")) document.activeElement.blur();
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
      const curKey = paneKey(p);
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        if (orchSelected.has(curKey)) orchSelected.delete(curKey);
        else orchSelected.add(curKey);
      } else if (!orchSelected.has(curKey)) {
        orchSelected.clear();
        orchSketchSelected.clear();
        orchSelected.add(curKey);
      }
      orchActive = curKey;
      updateSelectionUI();
      // to the front now, not on the repaint after the drop: dragged under the active card, a browser card's page showed
      // through a terminal's glass (its blur can't reach a webview), the terminal's text over the page
      document.querySelectorAll("#orch-plane .orch-pane.active").forEach((c) => c !== card && c.classList.remove("active"));
      card.classList.add("active");

      const plane = $("#orch-plane");
      const targets = (orchSelected.has(curKey) && orchSelected.size > 0)
        ? [...orchSelected].map((k) => orchPanes.find((x) => paneKey(x) === k)).filter(Boolean)
        : [p];
      targets.forEach(ensurePaneRect);
      const startPositions = targets.filter((tp) => !tp.locked).map((tp) => ({
        p: tp,
        x: tp.x,
        y: tp.y,
        el: plane ? plane.querySelector(`.orch-pane[data-key="${CSS.escape(paneKey(tp))}"]`) : null
      }));
      const skDrag = orchSketchSelected.size ? beginSketchDrag(orchSketchSelected) : null;

      const x0 = e.clientX, y0 = e.clientY;
      let moved = false, lastDx = 0, lastDy = 0;
      const move = (ev) => {
        const dx = Math.round((ev.clientX - x0) / orchZoom);
        const dy = Math.round((ev.clientY - y0) / orchZoom);
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
        lastDx = dx; lastDy = dy;
        for (const item of startPositions) {
          item.p.x = item.x + dx;
          item.p.y = item.y + dy;
          if (item.el) {
            item.el.style.left = `${item.p.x}px`;
            item.el.style.top = `${item.p.y}px`;
          }
        }
        skDrag?.update(dx, dy);
        drawLinks();
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        // moved by hand away from the card that spawned it: it leaves that tree, so the next spawn won't move it back
        if (moved) {
          for (const { p: q } of startPositions) { delete q.home; if (!startPositions.some((i) => i.p.kind === "terminal" && i.p.id === q.spawnedBy)) delete q.spawnedBy; }
          skDrag?.commit(lastDx, lastDy, { saveHist: false });
        } else {
          skDrag?.cancel();
        }
        if (!moved && !e.shiftKey && !e.metaKey && !e.ctrlKey && (orchSelected.size > 1 || orchSketchSelected.size > 0)) {
          orchSelected.clear();
          orchSketchSelected.clear();
          orchSelected.add(curKey);
          updateSelectionUI();
        }
        saveCanvas();
        // A done agent's title bar is its fold toggle: a plain click opens it, another folds it back.
        if (!moved && p.doneAt && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) ACTIONS["orch-collapse"]({ dataset: { key: curKey } });
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    };
    head.addEventListener("pointerdown", startMove);
    // Alt+drag moves a card from anywhere, like a window manager: a bare terminal has no title bar to grab.
    card.addEventListener("pointerdown", (e) => { if (e.altKey && e.button === 0) { e.stopPropagation(); startMove(e); } }, true);
    // a browser card moves by the empty part of its tab strip, as a browser window does (Alt+drag can't: over its page
    // the pointer belongs to the page)
    card.addEventListener("pointerdown", (e) => { if (e.button === 0 && !e.altKey && e.target.classList?.contains("bv-strip")) { e.stopPropagation(); startMove(e); } }, true);
  }
  // Invisible edges and corners: only the cursor says "resize" (no highlight, no tooltip).
  ["nw", "ne", "sw", "se", "n", "s", "e", "w"].forEach((c) => {
    const r = document.createElement("div");
    r.className = `orch-resize ${c}`;
    card.appendChild(r);
    r.addEventListener("pointerdown", (e) => {
      if (orchMode !== "free" || orchMax || p.locked) return;
      e.preventDefault(); e.stopPropagation();
      try { r.setPointerCapture(e.pointerId); } catch {}
      ensurePaneRect(p);
      const corner = c; // which edge or corner this handle moves: n/s/e/w and their pairs
      const x0 = e.clientX, y0 = e.clientY;
      const startX = p.x, startY = p.y, startW = p.w, startH = p.h;
      const move = (ev) => {
        const dx = (ev.clientX - x0) / orchZoom;
        const dy = (ev.clientY - y0) / orchZoom;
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

        p.x = nextX; p.y = nextY; p.w = nextW; p.h = nextH;
        card.style.left = `${p.x}px`; card.style.top = `${p.y}px`;
        card.style.width = `${p.w}px`; card.style.height = `${p.h}px`;
        drawLinks();
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        saveCanvas();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  });
  // Drag from the ● port to another card: this card's content then goes along as context when you message that one.
  if (port) {
    port.addEventListener("pointerdown", (e) => {
      if (orchMode !== "free" || orchMax) return;
      e.preventDefault(); e.stopPropagation();
      try { port.setPointerCapture(e.pointerId); } catch {}
      const from = card.dataset.key, cr = $("#orch-canvas").getBoundingClientRect();
      const move = (ev) => drawLinks([p.x + p.w, p.y + p.h / 2, (ev.clientX - cr.left - orchPanX) / orchZoom, (ev.clientY - cr.top - orchPanY) / orchZoom]);
      const up = (ev) => {
        window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
        const to = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".orch-pane")?.dataset.key;
        if (to && to !== from && !orchLinks.some((l) => l.a === from && l.b === to)) {
          orchLinks.push({ a: from, b: to });
          saveCanvas();
          toast("Linked: this card now goes along as context");
          orchSigs.clear(); orchPaint(true);
        } else drawLinks();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  }
}
function agentsBody() {
  const el = $("#agents-body");
  if (!el) return;
  const all = fleetItems();
  const validKeys = new Set(all.map(paneKey)), notePaths = new Set(D.notes.map((n) => n.path));
  orchPanes = orchPanes.filter((p) => p && (p.kind === "sticky" || p.kind === "browser" || p.kind === "diff" || p.kind === "terminal" || (p.kind === "note" ? notePaths.has(p.id) : validKeys.has(paneKey(p)))));
  // Agents run in terminals (like Maestri): a task or session card turns into its own TUI as soon as nothing else
  // drives it; only a session running elsewhere (another terminal, a waiting background job) stays a read-only card.
  for (const p of [...orchPanes]) if (p.kind === "task" || p.kind === "agent") {
    const run = all.find((x) => x.kind === p.kind && x.id === p.id)?.tui;
    if (run) tuiInPlace(p, run);
  }
  orchPanes.forEach(ensurePaneRect);
  if (orchActive && !orchPanes.some((p) => paneKey(p) === orchActive)) orchActive = orchMode === "free" ? "" : (orchPanes[0] ? paneKey(orchPanes[0]) : "");
  if (!orchActive && orchMode !== "free" && orchPanes[0]) orchActive = paneKey(orchPanes[0]);
  if (orchMax && !orchPanes.some((p) => paneKey(p) === orchMax)) orchMax = "";
  document.querySelectorAll("[data-act='orch-mode']").forEach((b) => b.classList.toggle("on", b.dataset.m === orchMode));
  if (!el.querySelector(".orch-canvas")) {
    el.innerHTML = `<div class="orch-canvas" id="orch-canvas">
        <div class="orch-plane" id="orch-plane"></div>
        <nav class="cv-island cv-tl" aria-label="Canvases">
          <button type="button" class="cv-tl-btn cv-name" id="cv-name" data-act="cv-canvases" title="Canvases: switch (Ctrl+Alt+↑/↓), new, rename"><span>${esc(canvases.find((c) => c.id === canvasId)?.name)}</span></button>
        </nav>
        <div class="cv-island orch-hud" id="orch-hud" role="toolbar" aria-label="Canvas tools"></div>
        <div class="cv-br-row">
          <button type="button" class="cv-island cv-usage" id="cv-usage" aria-label="Agent usage" aria-expanded="false" aria-controls="cv-usage-panel" hidden></button>
          <div class="cv-island cv-usage-panel" id="cv-usage-panel" role="dialog" aria-label="Agent usage"></div>
          <div class="cv-island orch-hud cv-br" id="orch-hud-br" role="toolbar" aria-label="View"></div>
        </div>
        <div class="cv-island cv-map" id="orch-map" hidden>
          <svg role="img" aria-label="Map of the canvas: click or drag to move the view"></svg>
          <button type="button" class="cv-map-x" data-act="orch-map" title="Close the map (M)" aria-label="Close the map">${icon("x", 10)}</button>
        </div>
      </div>`;
    bindCanvasInteractions($("#orch-canvas"));
    addSketchLayer($("#orch-canvas"));
    bindSketchClicks($("#orch-canvas"));
    magnify($(".cv-tl"), 0, true); magnify($("#orch-hud"), 10); magnify($("#orch-hud-br"), -10);
    bindMap($("#orch-map"));
    bindUsage();
  }
  orchPaint();
}
function bindSplitResizer(plane) {
  let bar = plane.querySelector(".orch-resizer");
  if (orchMode !== "tile" || orchMax || orchPanes.length !== 2 || orchDir === "grid") {
    bar?.remove();
    plane.style.gridTemplateColumns = "";
    plane.style.gridTemplateRows = "";
    return;
  }
  if (!bar) {
    bar = document.createElement("div");
    bar.className = `orch-resizer ${orchDir}`;
    bar.innerHTML = "<i></i>";
    bar.title = "Drag to resize split · Double-click to reset 50/50";
    bar.ondblclick = () => { orchRatio = 50; bindSplitResizer(plane); };
    bar.onpointerdown = (e) => {
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      bar.classList.add("dragging");
      const rect = plane.getBoundingClientRect();
      const move = (ev) => {
        const pct = orchDir === "rows" ? ((ev.clientY - rect.top) / rect.height) * 100 : ((ev.clientX - rect.left) / rect.width) * 100;
        orchRatio = Math.max(22, Math.min(78, Math.round(pct)));
        bindSplitResizer(plane);
      };
      const up = () => { bar.classList.remove("dragging"); bar.removeEventListener("pointermove", move); bar.removeEventListener("pointerup", up); };
      bar.addEventListener("pointermove", move);
      bar.addEventListener("pointerup", up);
    };
    plane.appendChild(bar);
  }
  bar.className = `orch-resizer ${orchDir}`;
  const panes = [...plane.querySelectorAll(".orch-pane")];
  if (panes.length === 2 && bar.previousElementSibling !== panes[0]) plane.insertBefore(bar, panes[1]);
  if (orchDir === "rows") {
    plane.style.gridTemplateColumns = "minmax(0, 1fr)";
    plane.style.gridTemplateRows = `minmax(0, ${orchRatio}fr) 10px minmax(0, ${100 - orchRatio}fr)`;
  } else {
    plane.style.gridTemplateRows = "minmax(0, 1fr)";
    plane.style.gridTemplateColumns = `minmax(0, ${orchRatio}fr) 10px minmax(0, ${100 - orchRatio}fr)`;
  }
}
function detectQuota(t) {
  if (!t) return null;
  if (t.quota?.exhausted) {
    let resetsIn = t.quota.resetsIn || t.quota.resetIn;
    if (!resetsIn && t.quota.resetAt) {
      const ms = Math.max(0, new Date(t.quota.resetAt).getTime() - Date.now());
      const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
      resetsIn = `${h}h${m}m${s}s`;
    } else if (resetsIn && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(resetsIn)) {
      const ms = Math.max(0, new Date(resetsIn).getTime() - Date.now());
      const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
      resetsIn = h > 0 ? `${h}h ${m}m` : `${m}m`;
    }
    return {
      exhausted: true,
      message: t.quota.message || "Individual quota reached for this model.",
      resetsIn: resetsIn || "",
      model: t.quota.model || t.model,
      agent: t.agent,
    };
  }
  const evs = t.events || [];
  for (let i = evs.length - 1; i >= 0; i--) {
    const e = evs[i], txt = e?.txt || "";
    if (/RESOURCE_EXHAUSTED|429|Individual quota reached|quota exceeded|rate limit exceeded/i.test(txt)) {
      const resetMatch = txt.match(/resets in\s+([0-9a-z\s]+?)(?:\.|\n|$)/i);
      const resetsIn = resetMatch ? resetMatch[1].trim() : "";
      return {
        exhausted: true,
        message: txt.length > 200 ? txt.slice(0, 200) + "…" : txt,
        resetsIn,
        model: t.model,
        agent: t.agent,
      };
    }
  }
  return null;
}

function renderQuotaBanner(t, paneKeyStr) {
  const q = detectQuota(t);
  if (!q) return "";
  const runner = (S.runners || []).find((r) => r.id === t.agent);
  const ms = (runner?.models || []).map((m) => typeof m === "string" ? { id: m, label: m } : { id: m.id, label: m.label || m.id });
  const otherModels = ms.filter((m) => m.id !== (t.model || q.model));
  const suggested = otherModels.find((m) => /flash/i.test(m.id) || /flash/i.test(m.label))
    || otherModels.find((m) => /haiku/i.test(m.id) || /haiku/i.test(m.label))
    || otherModels.find((m) => /sonnet/i.test(m.id) || /sonnet/i.test(m.label))
    || otherModels[0];
  
  let actionsHtml = "";
  if (suggested) {
    actionsHtml = `<button type="button" class="btn peach quota-cta-btn" data-act="quota-retry" data-task="${esc(t.id)}" data-model="${esc(suggested.id)}" data-pane="${esc(paneKeyStr || "")}" data-agent="${esc(t.agent || "")}" data-prompt="${esc(t.prompt || "")}" data-effort="${esc(t.effort || "")}">Switch to ${esc(suggested.label)} &amp; Retry</button>`;
    if (otherModels.length > 1) {
      actionsHtml += `<div class="quota-dropdown-wrap">
        <select class="pick quota-model-sel" aria-label="Select alternate model">
          ${otherModels.map((m) => `<option value="${esc(m.id)}" ${m.id === suggested.id ? "selected" : ""}>${esc(m.label)}</option>`).join("")}
        </select>
        <button type="button" class="btn glass quota-custom-btn" data-act="quota-retry-sel" data-task="${esc(t.id)}" data-pane="${esc(paneKeyStr || "")}" data-agent="${esc(t.agent || "")}" data-prompt="${esc(t.prompt || "")}" data-effort="${esc(t.effort || "")}">Retry</button>
      </div>`;
    }
  } else {
    actionsHtml = `<button type="button" class="btn peach quota-cta-btn" data-act="quota-retry" data-task="${esc(t.id)}" data-model="${esc(t.model || "")}" data-pane="${esc(paneKeyStr || "")}" data-agent="${esc(t.agent || "")}" data-prompt="${esc(t.prompt || "")}" data-effort="${esc(t.effort || "")}">Retry</button>`;
  }

  return `<div class="quota-alert glass" data-task-id="${esc(t.id)}">
    <div class="quota-head">
      <span class="quota-badge"><span class="quota-badge-dot"></span> Quota Exhausted</span>
      ${q.resetsIn ? `<span class="quota-countdown">${icon("clock", 13)} Resets in ${esc(q.resetsIn)}</span>` : ""}
    </div>
    <div class="quota-msg">${fmt(q.message)}</div>
    <div class="quota-actions">${actionsHtml}</div>
  </div>`;
}

async function retryTask(taskId, model, paneKeyStr, opts = {}) {
  const cachedTask = S?.tasks?.find((x) => x.id === taskId) || {};
  const btn = $(`[data-task="${taskId}"]`);
  const agent = opts.agent || btn?.dataset?.agent || cachedTask.agent;
  const prompt = opts.prompt || btn?.dataset?.prompt || cachedTask.prompt;
  const effort = opts.effort || btn?.dataset?.effort || cachedTask.effort;
  model = model || opts.model || btn?.dataset?.model || cachedTask.model;

  let res;
  try {
    toast(`Switching to ${model || "alternate model"} & retrying…`);
    res = await api("/api/task/retry", { id: taskId, model });
    if (!res || !res.id) throw new Error("Retry did not return a valid task ID");
  } catch (err) {
    const msg = String(err?.message || "");
    if (msg.includes("404") || /task not found/i.test(msg)) {
      toast("Task session expired. Re-dispatching as a new task…");
      if (prompt && agent) {
        try {
          res = await api("/api/run", { agent, prompt, model, effort });
          if (!res || !res.id) throw new Error("Re-dispatch did not return a valid task ID");
        } catch (dispatchErr) {
          return toast(`Re-dispatch failed: ${dispatchErr.message}`);
        }
      } else {
        return;
      }
    } else {
      return toast(`Retry failed: ${err.message}`);
    }
  }

  if (!res || !res.id) return;
  if (paneKeyStr || (route().pg === "agents" && orchPanes.some((x) => x.kind === "task" && x.id === taskId))) {
    const p = orchPanes.find((x) => (paneKeyStr && paneKey(x) === paneKeyStr) || (x.kind === "task" && x.id === taskId));
    if (p) {
      const oldKey = paneKey(p);
      p.id = res.id;
      const newKey = paneKey(p);
      rekey(oldKey, newKey);
      orchSigs.delete(oldKey);
      orchSigs.delete(newKey);
      if (orchActive === oldKey) orchActive = newKey;
      if (orchMax === oldKey) orchMax = newKey;
      saveCanvas();
    }
    S = await api("/api/system");
    agentsBody();
    orchPaint(true);
    toast(`Switched to ${model || "new task"} & retrying in tile`);
    return;
  }
  
  toast(`Switched to ${model || "new task"} & retrying`);
  location.hash = `#/t/${encodeURIComponent(res.id)}`;
}

// Every card is a window: its title on the left; on hover, its tools, then minimize · maximize · close, on the right.
// A name the user gave the card (right-click › Rename) wins over the title it would show.
// A note's color (soft tints of the theme's own palette) and text size, kept on the pane.
const NOTE_TONES = [["", "Sand", "var(--accent)"], ["yellow", "Yellow", "var(--p5)"], ["green", "Green", "var(--p4)"], ["blue", "Blue", "var(--p2)"], ["violet", "Violet", "var(--p3)"], ["rose", "Rose", "var(--p6)"]];
const NOTE_SIZES = [["s", "Small"], ["", "Medium"], ["l", "Large"], ["xl", "Huge"]];
const NOTE_FONTS = [["", "Sans"], ["serif", "Serif"], ["mono", "Mono"], ["hand", "Hand"]];
const NOTE_SPACING = [["tight", "Compact"], ["", "Normal"], ["loose", "Airy"]];
const NOTE_LOOK = ["tone", "size", "font", "lh"]; // kept on the pane, shown as data-* on the card (app.css)
function noteStyle(key, patch) {
  const p = orchPanes.find((x) => paneKey(x) === key);
  if (!p) return;
  for (const [k, v] of Object.entries(patch)) if (v) p[k] = v; else delete p[k];
  saveCanvas(); orchPaint();
}
// The note's style, all in one place under its Aa: font, size, spacing, color. It stays open while you try them.
function noteDesign(btn, key) {
  if (ctxFrom === btn) return ctxClose();
  const p = orchPanes.find((x) => paneKey(x) === key);
  if (!p) return;
  ctxClose();
  const m = document.createElement("div");
  m.className = "ctx-menu note-design"; m.setAttribute("role", "dialog"); m.setAttribute("aria-label", "Note style");
  const row = (k, label, opts, cell) => `<div class="nd-sec"><h5>${label}</h5><div class="nd-row" role="radiogroup" aria-label="${label}">${opts.map(([v, n], i) =>
    `<button type="button" class="nd-opt${(p[k] || "") === v ? " on" : ""}" role="radio" aria-checked="${(p[k] || "") === v}" data-k="${k}" data-v="${v}" title="${n}">${cell(v, n, i)}</button>`).join("")}</div></div>`;
  const paint = () => {
    m.style.setProperty("--note", NOTE_TONES.find(([t]) => t === (p.tone || ""))[2]);
    m.innerHTML = row("font", "Font", NOTE_FONTS, (v, n) => `<b data-font="${v}">Aa</b><small>${n}</small>`)
      + row("size", "Size", NOTE_SIZES, (v, n, i) => `<b style="font-size:${11 + i * 3}px">A</b>`)
      + row("lh", "Spacing", NOTE_SPACING, (v, n) => n)
      + row("tone", "Color", NOTE_TONES, (v, n, i) => `<i style="background:${NOTE_TONES[i][2]}"></i>`)
      + `<button type="button" class="nd-raw">${icon("code", 13)} Edit as markdown</button>`;
  };
  paint();
  m.onclick = (e) => {
    const b = e.target.closest(".nd-opt");
    if (b) { const { k, v } = b.dataset, kb = m.contains(document.activeElement); noteStyle(key, { [k]: v }); paint(); if (kb) m.querySelector(`[data-k="${k}"][data-v="${v}"]`)?.focus(); }
    else if (e.target.closest(".nd-raw")) { ctxClose(); stickyRaw(key); }
  };
  document.body.appendChild(m);
  // beside the card, not over it: the note shows each choice as you try it
  const c = (btn.closest(".orch-pane") || btn).getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight;
  const x = c.right + 8 + w <= innerWidth - 8 ? c.right + 8 : c.left - 8 - w >= 8 ? c.left - 8 - w : innerWidth - w - 8;
  m.style.left = `${Math.round(x)}px`;
  m.style.top = `${Math.round(Math.max(8, Math.min(c.top, innerHeight - h - 8)))}px`;
  ctxEl = m; ctxFrom = btn;
  m.querySelector(".nd-opt.on")?.focus({ preventScroll: true });
}
const winHead = (key, title0, sub, acts = "", title = orchPanes.find((x) => paneKey(x) === key)?.name || title0) => `<div class="win-title" title="${esc(title)}"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</div><div class="orch-acts">${acts}<span class="win-ctl">
    <button type="button" class="btn orch-icon-btn" data-act="orch-collapse" data-key="${esc(key)}" title="Minimize to the title bar" aria-label="Minimize">${icon("minus", 12)}</button>
    ${orchMax === key ? `<button type="button" class="btn orch-icon-btn" data-act="orch-max" data-key="${esc(key)}" title="Restore (Esc)" aria-label="Restore">${icon("restore", 11)}</button>` : `<button type="button" class="btn orch-icon-btn" data-act="orch-max" data-key="${esc(key)}" title="Maximize (Ctrl+Alt+Enter)" aria-label="Maximize">${icon("rect", 11)}</button>`}
    <button type="button" class="btn orch-icon-btn win-close" data-act="orch-unpin" data-key="${esc(key)}" title="Close (Ctrl+Alt+W)" aria-label="Close">${icon("x", 12)}</button>
  </span></div>`;
// A re-render while the user is selecting text in a card would wipe the selection: wait for the next tick.
const selectingIn = (el) => { const s = getSelection(); return !!s && !s.isCollapsed && el.contains(s.anchorNode); };
// The canvas chrome, Maestri-style: small islands floating over the canvas. Top centre, the tools (select/pan, new
// agent, terminal, note, vault note, folder, task); bottom right, the view (background, fit, zoom, full screen);
// top left, the menu. Names and shortcuts live in tooltips; everything else is in the right-click menus.
function paintHud(hud, isFree) {
  if (!hud) return;
  const b = (act, ic, tip, extra = "", on = false) => `<button type="button" class="hud-btn ${on ? "on" : ""}" data-act="${act}" ${extra} title="${esc(tip)}" aria-label="${esc(tip)}">${icon(ic, 16)}</button>`;
  const sep = '<span class="orch-hud-sep"></span>', isFull = document.body.classList.contains("canvas-full");
  const full = b("canvas-full", "expand", isFull ? "Leave full screen (Esc)" : "Full screen (Ctrl+Alt+Z)", "", isFull);
  const tools = (isFree ? b("orch-tool", "select", "Select (S) · drag to select several", 'data-tool="select"', orchTool === "select") + b("orch-tool", "hand", "Pan (H, or hold Space)", 'data-tool="pan"', orchTool === "pan") + sep : "")
    + b("draw-card", "agents", "New agent: drag where it goes (Ctrl+Alt+N)", 'data-kind="agent"', drawing?.kind === "agent") + b("draw-card", "terminal", "New terminal: drag where it goes (Ctrl+Alt+T)", 'data-kind="terminal"', drawing?.kind === "terminal") + b("draw-card", "notes", "New note: drag where it goes", 'data-kind="sticky"', drawing?.kind === "sticky") + b("draw-card", "globe", "New browser: drag where it goes", 'data-kind="browser"', drawing?.kind === "browser") + (serviceItems().length ? b("orch-svc-menu", "services", "Open a service") : "") + b("orch-sketch", "edit", sketchOn ? "Stop drawing (Esc)" : "Draw on the canvas (D)", "", sketchOn)
    + b("orch-vault-note", "book", "Open a vault note")
    + sep + b("orch-deck-show", "spark", "New task: a prompt for one or more agents", "", !!$("#run")?.classList.contains("show"))
    // the split has no bottom-right island (it would cover a card): its layout and full screen join the tools
    + (isFree ? "" : sep + b("orch-mode", "grid", orchMax && orchMode === "free" ? "Back to the canvas (Esc)" : "Canvas: free windows, pan and zoom", 'data-m="free"')
      + (orchPanes.length === 2 && !orchMax ? b("orch-dir", orchDir === "rows" ? "cols" : "split", "Side by side / stacked") : "") + full);
  // the selection shows from two items up (or any selected sketch elements on the canvas)
  const selTotal = orchSelected.size + orchSketchSelected.size, showSel = selTotal > 1 || orchSketchSelected.size > 0;
  const view = `<span class="hud-sel" id="orch-sel-cnt" ${showSel ? "" : "hidden"}>${selTotal} selected</span>
    <button type="button" class="hud-btn danger" data-act="orch-del-sel" id="orch-del-sel" title="Remove selected items (Delete)" aria-label="Remove selected items" ${showSel ? "" : "hidden"}>${icon("trash", 16)}</button>
    ${b("orch-bg-menu", "canvasBg", `Background: ${bgEntry(orchBg)[1]} (B)`)}${b("orch-theme-menu", "palette", `Theme: ${themeLabel()}`)}${b("orch-map", "map", orchMapOpen ? "Hide the map (M)" : "Show the map (M)", "", orchMapOpen)}${b("orch-fit", "max", "Fit everything in view (Ctrl+Alt+F)")}${sep}
    <button type="button" class="hud-btn" data-act="orch-zoom" data-d="-0.15" title="Zoom out" aria-label="Zoom out"><span>−</span></button>
    <button type="button" class="hud-btn hud-zoom" data-act="orch-zoom" data-d="0" title="Back to 100%"><span id="orch-zoom-lbl">${Math.round(orchZoom * 100)}%</span></button>
    <button type="button" class="hud-btn" data-act="orch-zoom" data-d="0.15" title="Zoom in" aria-label="Zoom in"><span>+</span></button>${sep}${full}`;
  // Rewritten only when it changes: a rewrite every tick drops clicks that straddle it.
  const put = (el, html) => { if (el && el.dataset.sig !== html) { el.innerHTML = html; el.dataset.sig = html; } };
  put(hud, tools);
  const br = $("#orch-hud-br");
  put(br, isFree ? view : "");
  if (br) br.hidden = !isFree;
  scheduleCanvasBottom();
}
// Responsive bottom chrome on the canvas: keeps the dock and the bottom-right islands on the same baseline as long as
// they fit side by side (shifting the dock to the bottom-left on medium windows instead of hoisting the HUD & minimap
// up into the middle of the screen); only stacks them snugly when the viewport is genuinely too narrow.
let cvBottomRaf = 0;
function layoutCanvasBottom() {
  const b = document.body;
  if (!b.classList.contains("canvas-page") || b.classList.contains("phone")) {
    b.classList.remove("cv-dock-left", "cv-dock-stack");
    b.style.removeProperty("--cv-br-bottom");
    return;
  }
  const br = $(".cv-br-row");
  const dockEl = b.classList.contains("dock-float") ? $("#dock-pill") : $("#dock");
  const vw = innerWidth, bw = br?.offsetWidth || 0, dw = dockEl?.offsetWidth || 0, dh = dockEl?.offsetHeight || 54;
  if (!bw || !dw) {
    b.classList.remove("cv-dock-left", "cv-dock-stack");
    b.style.removeProperty("--cv-br-bottom");
    return;
  }
  const fitsCentered = dw + 2 * bw + 56 <= vw;
  const fitsSideBySide = dw + bw + 36 <= vw;
  b.classList.toggle("cv-dock-left", !fitsCentered && fitsSideBySide);
  b.classList.toggle("cv-dock-stack", !fitsCentered && !fitsSideBySide);
  if (!fitsCentered && !fitsSideBySide) b.style.setProperty("--cv-br-bottom", `${dh + 22}px`);
  else b.style.removeProperty("--cv-br-bottom");
}
const scheduleCanvasBottom = () => {
  if (cvBottomRaf) return;
  cvBottomRaf = requestAnimationFrame(() => { cvBottomRaf = 0; layoutCanvasBottom(); });
};
addEventListener("resize", scheduleCanvasBottom);
// Agent usage, bottom right (Maestri's "Agent Usage"): a mini ring per agent (its 5-hour session), a click opens rings and
// bars for the session and the week. Numbers come from what each agent itself reported (GET /api/usage); none = no data.
let usageData = null;
const usageLeft = (t) => { const m = Math.max(0, Math.round(t / 60000)), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`; };
// A window that already reset says nothing about now: shown empty, not as its old number.
const usageWin = (w, now) => w && w.resets_at * 1000 > now ? { p: Math.min(100, Math.max(0, Math.round(w.used_percentage))), left: usageLeft(w.resets_at * 1000 - now) } : null;
const usageRing = (k, size) => `<svg class="u-ring" data-k="${k}" viewBox="0 0 36 36" width="${size}" height="${size}" aria-hidden="true"><circle class="u-track" cx="18" cy="18" r="15.5" pathLength="100"/><circle class="u-fill" cx="18" cy="18" r="15.5" pathLength="100"/></svg>`;
function usagePaint() {
  const btn = $("#cv-usage"), panel = $("#cv-usage-panel");
  if (!btn || !usageData) return;
  const { agents, now } = usageData;
  btn.hidden = !agents.length;
  // Rebuilt only when the agents change; the numbers are set on the same elements so rings and bars glide to them.
  const sig = agents.map((a) => a.id).join();
  if (btn.dataset.sig !== sig) {
    btn.dataset.sig = sig;
    btn.innerHTML = agents.map((a) => usageRing(`b-${a.id}`, 22)).join("");
    panel.innerHTML = `<div class="u-head">Agent usage</div>` + agents.map((a) => `<section class="u-agent" data-a="${esc(a.id)}">
        <div class="u-top">${usageRing(`p-${a.id}`, 40)}<div class="u-name"><b>${esc(a.name)}</b><span class="u-when"></span></div><span class="u-big"></span></div>
        ${["Session", "Weekly"].map((l) => `<div class="u-row" data-w="${l}"><span class="u-lbl">${l}</span><span class="u-bar"><i></i></span><span class="u-pct"></span><span class="u-reset"></span></div>`).join("")}
      </section>`).join("");
    return void requestAnimationFrame(usagePaint); // a frame at 0 first, so they fill in
  }
  const tips = [];
  for (const a of agents) {
    const u = a.usage, s = usageWin(u?.five_hour, now), w = usageWin(u?.seven_day, now), sec = panel.querySelector(`[data-a="${CSS.escape(a.id)}"]`);
    const set = (el, p) => { el.style.setProperty("--p", p ?? 0); el.classList.toggle("hot", p >= 80); };
    for (const r of [btn.querySelector(`[data-k="b-${CSS.escape(a.id)}"]`), sec.querySelector(".u-ring")]) { set(r, s?.p); r.classList.toggle("none", !u); }
    sec.classList.toggle("none", !u);
    sec.querySelector(".u-big").textContent = s ? `${s.p}%` : "";
    const ago = u && now - u.at;
    sec.querySelector(".u-when").textContent = !u ? "No usage data" : ago < 60000 ? "Updated just now" : `Updated ${usageLeft(ago)} ago`;
    sec.classList.toggle("stale", !!u && ago > 30 * 60000);
    [s, w].forEach((x, i) => {
      const row = sec.querySelectorAll(".u-row")[i];
      row.hidden = !u;
      set(row.querySelector(".u-bar"), x?.p);
      row.querySelector(".u-pct").textContent = x ? `${x.p}%` : "--";
      row.querySelector(".u-reset").textContent = x ? `resets in ${x.left}` : "reset, no new data";
    });
    tips.push(u ? `${a.name}: session ${s ? `${s.p}%` : "--"}, weekly ${w ? `${w.p}%` : "--"}` : `${a.name}: no usage data`);
  }
  btn.title = tips.join("\n");
  scheduleCanvasBottom();
}
async function usageLoad() {
  const r = await fetch("/api/usage").catch(() => null);
  if (r?.ok) { usageData = await r.json(); usagePaint(); }
}
function usageOpen(on) {
  const btn = $("#cv-usage"), panel = $("#cv-usage-panel");
  if (!btn) return;
  panel.classList.toggle("open", on); btn.setAttribute("aria-expanded", on);
  if (on) usageLoad();
}
function bindUsage() {
  const btn = $("#cv-usage");
  btn.onclick = (e) => { e.stopPropagation(); usageOpen(btn.getAttribute("aria-expanded") !== "true"); };
  usageLoad();
}
// Live while the canvas is on screen: every 30 s, and at once when the window comes back.
setInterval(() => { if (!document.hidden && $("#cv-usage")?.isConnected) usageLoad(); }, 30000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && $("#cv-usage")?.isConnected) usageLoad(); });
document.addEventListener("pointerdown", (e) => { if (!e.target.closest?.("#cv-usage, #cv-usage-panel")) usageOpen(false); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("#cv-usage")?.getAttribute("aria-expanded") === "true") { usageOpen(false); $("#cv-usage").focus(); } });

// The task bar (agent, folder, role, model, a prompt for one or more agents) floats under the tools while it's open.
function deckShow(on = !$("#run")?.classList.contains("show")) {
  const deck = $("#run");
  if (!deck || deck.classList.contains("show") === on) return;
  deck.classList.toggle("show", on);
  if (on) setTimeout(() => $("#run-prompt")?.focus(), 30);
  paintHud($("#orch-hud"), orchMode === "free" && !orchMax);
}

// One menu for the canvas: right-click on a card or on the background, and the floating buttons. An item is
// { label, ic, sw (a background swatch), kbd, on (checked), off (disabled), danger, run, sub: [items] }, or "-" for a
// separator; falsy items are skipped, so a menu can list `cond && item`.
let ctxEl = null, ctxFrom = null;
// fades out (.ctx-menu.out) and goes; nothing finds it meanwhile (ctxEl is already the next one or null)
function ctxClose() { const m = ctxEl; if (m) { m.classList.add("out"); setTimeout(() => m.remove(), 120); } ctxEl = null; ctxFrom = null; }
function ctxBuild(items) {
  const box = document.createElement("div");
  box.className = "ctx-menu"; box.setAttribute("role", "menu");
  for (const it of items.filter(Boolean)) {
    if (it === "-") { if (box.lastChild && !box.lastChild.classList.contains("ctx-sep")) box.insertAdjacentHTML("beforeend", '<div class="ctx-sep" role="separator"></div>'); continue; }
    const b = document.createElement("button");
    b.type = "button"; b.className = `ctx-item${it.danger ? " danger" : ""}`; b.disabled = !!it.off; b.setAttribute("role", "menuitem");
    b.innerHTML = `<span class="ctx-ic">${it.dot || it.tint ? `<i class="ctx-dot${it.tint ? " tint" : ""}" style="background:${esc(it.dot || it.tint)}"></i>` : it.theme ? `<span class="ctx-theme" data-theme="${esc(it.theme)}"></span>` : it.sw ? `<span class="bg-sw" data-sw="${esc(it.sw)}"></span>` : it.ic ? icon(it.ic, 15) : ""}</span><span class="ctx-lbl">${esc(it.label)}</span>${it.on ? `<span class="ctx-on">${icon("check", 14)}</span>` : ""}${it.kbd ? `<kbd>${esc(it.kbd)}</kbd>` : ""}${it.sub ? `<span class="ctx-more">${icon("r", 13)}</span>` : ""}`;
    if (!it.sub) {
      b.onclick = (e) => { e.stopPropagation(); ctxClose(); it.run?.(e); };
      box.appendChild(b);
      continue;
    }
    const row = document.createElement("div"), sub = ctxBuild(it.sub);
    row.className = "ctx-row"; sub.classList.add("ctx-sub");
    row.append(b, sub);
    // Opens on hover, or a click / Enter (touch, keyboard), beside its row: to the left when the right has no room,
    // kept inside the window. Fixed, so a menu that scrolls (taller than the window) doesn't clip it.
    const open = () => {
      row.classList.add("open");
      const r = row.getBoundingClientRect(), w = sub.offsetWidth, h = sub.offsetHeight;
      sub.style.left = `${Math.round(r.right + w + 6 <= innerWidth ? r.right - 2 : Math.max(8, r.left - w + 2))}px`;
      sub.style.top = `${Math.round(Math.max(8, Math.min(r.top - 5, innerHeight - h - 8)))}px`;
    };
    row.addEventListener("mouseenter", open);
    row.addEventListener("mouseleave", () => row.classList.remove("open"));
    b.onclick = (e) => { e.stopPropagation(); open(); sub.querySelector(".ctx-item:not(:disabled)")?.focus(); };
    box.appendChild(row);
  }
  if (box.lastChild?.classList.contains("ctx-sep")) box.lastChild.remove();
  return box;
}
function ctxMenu(x, y, items, from = null) {
  ctxClose();
  const m = ctxBuild(items);
  if (!m.children.length) return;
  document.body.appendChild(m);
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = `${Math.round(Math.max(8, Math.min(x, innerWidth - w - 8)))}px`;
  m.style.top = `${Math.round(Math.max(8, y + h > innerHeight - 8 ? y - h : y))}px`;
  ctxEl = m; ctxFrom = from;
}
// A floating button's menu opens under it (over it in the lower half of the screen); a second click closes it.
function ctxAt(btn, items) {
  if (ctxFrom === btn && ctxEl?.dataset.hover) return delete ctxEl.dataset.hover; // opened by hover: a click pins it
  if (ctxFrom === btn) return ctxClose();
  const r = btn.getBoundingClientRect();
  ctxMenu(r.left, r.bottom + 6, items, btn);
  if (ctxEl && r.top > innerHeight / 2) ctxEl.style.top = `${Math.round(Math.max(8, r.top - 6 - ctxEl.offsetHeight))}px`;
}
document.addEventListener("pointerdown", (e) => { if (ctxEl && !e.target.closest(".ctx-menu") && !ctxFrom?.contains(e.target)) ctxClose(); }, true);
// A button whose menu also opens on hover (mouse): opened that way, it folds once the pointer has left both the button
// and the menu for a moment; a click on the button pins it open like a clicked one.
function hoverMenu(btn, open) {
  if (!btn) return;
  let t = 0;
  const stay = () => clearTimeout(t);
  const leave = () => { clearTimeout(t); t = setTimeout(() => { if (ctxFrom === btn && ctxEl?.dataset.hover) ctxClose(); }, 350); };
  btn.addEventListener("pointerenter", (e) => {
    if (e.pointerType !== "mouse") return;
    stay();
    if (ctxFrom === btn) return;
    open(btn);
    if (ctxFrom !== btn) return;
    ctxEl.dataset.hover = "1";
    ctxEl.addEventListener("pointerenter", stay);
    ctxEl.addEventListener("pointerleave", leave);
  });
  btn.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") leave(); });
}
addEventListener("wheel", (e) => { if (ctxEl && !e.target.closest(".ctx-menu")) ctxClose(); }, { capture: true, passive: true });
for (const ev of ["resize", "blur", "hashchange"]) addEventListener(ev, () => ctxClose());
// Esc closes it; ↑/↓ walk its items (Enter runs one, or opens its submenu).
document.addEventListener("keydown", (e) => {
  if (!ctxEl) return;
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); ctxClose(); return; }
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault(); e.stopPropagation();
  const list = [...ctxEl.querySelectorAll(".ctx-item:not(:disabled)")].filter((b) => b.offsetParent);
  const i = list.indexOf(document.activeElement);
  list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
}, true);

// Where a right-click landed in canvas coordinates: a card made from the menu opens there (free canvas only).
const canvasPt = (cx, cy) => {
  const r = $("#orch-canvas")?.getBoundingClientRect();
  return r && orchMode === "free" && !orchMax ? { x: (cx - r.left - orchPanX) / orchZoom, y: (cy - r.top - orchPanY) / orchZoom } : null;
};
const agentItems = () => [...(S.runners || []).filter((r) => r.ready && r.tui).map((r) => ({ label: r.name, ic: "agents", run: () => drawCard("agent", r.id) })),
  "-", { label: "Shell", ic: "terminal", run: () => drawCard("terminal") }];
// Hosted services (services.json) open as browser cards. That browser runs on the server, so localhost URLs work even
// when the canvas is opened from another device.
const serviceItems = (at) => (S.services || []).filter((s) => !s.internal).map((s) => ({ label: s.name, ic: s.icon || "services", run: () => addBrowser(at, s.url, s.name) }));
const bgItems = () => CANVAS_BGS.map(([k, l]) => ({ label: l, sw: k, on: orchBg === k, run: () => setCanvasBg(k) }));
const lookItems = () => LOOKS.map(([k, l]) => ({ label: l, on: lookMode === k, run: () => setLook(k) }));
const themeItems = () => {
  const cur = curTheme();
  const row = ([k, l]) => ({ label: l, theme: k, on: cur === k, run: () => setTheme(k) });
  return [...THEMES.filter(([k]) => LIGHT_THEMES.has(k)).map(row), "-", ...THEMES.filter(([k]) => !LIGHT_THEMES.has(k)).map(row)];
};
const canvasThemeMenuItems = () => [
  { label: "Appearance", ic: "palette", sub: lookItems() },
  "-",
  ...themeItems(),
];
const paneLabel = (p) => p.name || (p.kind === "terminal" ? termName(p)
  : p.kind === "diff" ? `Diff · ${(() => { const t = allPanes().find((x) => x.kind === "terminal" && x.id === p.id); return t ? termName(t) : p.id; })()}`
  : p.kind === "sticky" ? (p.text || "").trim().split("\n")[0].slice(0, 40) || "Note"
  : p.kind === "browser" ? p.title || (p.url && p.url !== "about:blank" ? p.url.replace(/^https?:\/\/(www\.)?/, "").split(/[/?#]/)[0] : "") || "Browser"
  : p.kind === "note" ? D.notes.find((n) => n.path === p.id)?.title || p.id
  : p.kind === "task" ? String(S.tasks?.find((t) => t.id === p.id)?.prompt || "Task").slice(0, 40)
  : S.background?.find((b) => b.key === p.id)?.title || "Session");
const copyText = (t) => navigator.clipboard?.writeText(t).then(() => toast("Copied"), () => toast("The browser didn't allow copying"));
// "Open a vault note…": the search, where the chosen note goes onto the canvas (where you right-clicked, if you did).
function openVaultNotes(at) {
  cmdkOpen((path) => { if (addPane({ kind: "note", id: path }, at?.x, at?.y)) saveCanvas(); });
}
function addSticky(at) {
  const p = { kind: "sticky", id: String(++orchSeq), text: "" };
  if (!addAt(p, at)) return;
  saveCanvas();
  setTimeout(() => $(`.orch-pane[data-key="${CSS.escape(paneKey(p))}"] .orch-sticky-ed`)?.focus(), 80);
}
// `at`: a canvas point (the card's corner goes near it) or a drawn rect {x, y, w, h} (the card fills it).
const addAt = (p, at) => (at?.w ? addPane(Object.assign(p, { x: Math.round(at.x), y: Math.round(at.y), w: Math.round(at.w), h: Math.round(at.h) })) : addPane(p, at?.x, at?.y));
// A new card is drawn, Maestri-style: pick agent / terminal / note (top bar or right-click), the cursor turns into a
// crosshair, drag where it goes and how big (a click: the default size there; Esc or a right-click cancels). An agent or
// a terminal then asks, in a small sheet at that spot, what runs, its name and its folder; Shift on release skips the
// sheet (the last agent, the last folder). The split has nothing to draw on: the sheet opens straight away.
const LAST_NEW = "overlook.new-agent";
function drawCard(kind, agent) {
  endDraw();
  const canvas = $("#orch-canvas");
  if (orchMode !== "free" || orchMax || !canvas) return drawn(kind, agent, null, false);
  const layer = document.createElement("div");
  layer.className = "draw-layer";
  canvas.appendChild(layer);
  drawing = { kind, layer };
  paintHud($("#orch-hud"), true);
  // the canvas rect from corner a to b, held to the sizes a card can be resized to
  const box = (a, b) => {
    const w = Math.min(2600, Math.max(280, Math.abs(b.x - a.x))), h = Math.min(1800, Math.max(180, Math.abs(b.y - a.y)));
    return { x: b.x < a.x ? a.x - w : a.x, y: b.y < a.y ? a.y - h : a.y, w, h };
  };
  const show = (el, r) => Object.assign(el.style, { left: `${r.x * orchZoom + orchPanX}px`, top: `${r.y * orchZoom + orchPanY}px`, width: `${r.w * orchZoom}px`, height: `${r.h * orchZoom}px` });
  layer.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); endDraw(); };
  layer.onpointerdown = (e) => {
    e.stopPropagation();
    if (cwdOpen) { closeCwdPop(); return; } // a click outside the folder picker dismisses only the picker
    if (e.button !== 0 || drawing?.sheet) { if (e.button === 0) endDraw(); return; } // a click beside the sheet cancels
    layer.setPointerCapture(e.pointerId);
    const a = canvasPt(e.clientX, e.clientY), el = document.createElement("div");
    el.className = "draw-box";
    layer.appendChild(el);
    layer.onpointermove = (ev) => show(el, box(a, canvasPt(ev.clientX, ev.clientY)));
    layer.onpointerup = (ev) => {
      layer.onpointermove = layer.onpointerup = null;
      const d = ensurePaneRect({ kind: kind === "sticky" || kind === "browser" ? kind : "terminal", x: 0 });
      const r = Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 4 ? box(a, canvasPt(ev.clientX, ev.clientY)) : { x: a.x, y: a.y, w: d.w, h: d.h };
      show(el, r);
      drawn(kind, agent, r, ev.shiftKey);
    };
  };
}
function drawn(kind, agent, at, skip) {
  if (kind === "sticky") { endDraw(); return addSticky(at); }
  if (kind === "browser") { endDraw(); return addBrowser(at); }
  const opts = [...(S.runners || []).filter((r) => r.ready && r.tui).map((r) => [r.id, r.name, "agents"]), ["", "Shell", "terminal"]];
  let last = "";
  try { last = localStorage.getItem(LAST_NEW) || ""; } catch {}
  let pick = kind === "agent" ? [agent, last, defaultAgent()].find((id) => id && opts.some((o) => o[0] === id)) || "" : "";
  if (skip) { endDraw(); return pick ? newAgentTerm(pick, at) : newTermPane(undefined, at); }
  const sheet = document.createElement("div");
  sheet.className = "ns-sheet";
  sheet.setAttribute("role", "dialog"); sheet.setAttribute("aria-label", "New terminal");
  sheet.innerHTML = `<div class="ns-title">New terminal</div>
    <div class="ns-quick" role="radiogroup" aria-label="Quick start">${opts.map(([id, name, ic]) => `<button type="button" role="radio" data-id="${esc(id)}">${icon(ic, 18)}<span>${esc(name)}</span></button>`).join("")}</div>
    <label class="ns-field"><span>Name</span><input class="ns-name" type="text" autocomplete="off" spellcheck="false"></label>
    <div class="ns-field"><span>Folder</span><button type="button" class="ns-cwd" data-act="cwd-open" title="The folder it works in">${icon("folder", 14)}<span class="ns-cwd-lbl"></span></button></div>
    <div class="ns-foot"><button type="button" class="btn ns-cancel">Cancel</button><button type="button" class="btn peach ns-ok">Create <kbd>↵</kbd></button></div>`;
  document.body.appendChild(sheet);
  drawing = { ...drawing, kind, sheet };
  const name = sheet.querySelector(".ns-name"), radios = [...sheet.querySelectorAll("[role=radio]")];
  const choose = (id) => {
    pick = id;
    for (const b of radios) { b.setAttribute("aria-checked", b.dataset.id === id); b.tabIndex = b.dataset.id === id ? 0 : -1; }
    name.placeholder = opts.find((o) => o[0] === id)[1];
  };
  const ok = () => {
    const extra = name.value.trim() ? { name: name.value.trim() } : {};
    if (pick) try { localStorage.setItem(LAST_NEW, pick); } catch {}
    endDraw();
    if (pick) newAgentTerm(pick, at, extra); else newTermPane(undefined, at, extra);
  };
  sheet.onclick = (e) => {
    const r = e.target.closest("[role=radio]");
    if (r) { choose(r.dataset.id); name.focus(); } else if (e.target.closest(".ns-ok")) ok(); else if (e.target.closest(".ns-cancel")) endDraw();
  };
  sheet.onkeydown = (e) => {
    e.stopPropagation(); // the page's own keys (arrows, letters, Ctrl+K) stay out of the sheet; Esc is caught before
    if (e.key === "Enter" && !e.target.closest(".ns-cancel, .ns-cwd")) { e.preventDefault(); ok(); }
    else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && e.target.matches("[role=radio]")) {
      e.preventDefault();
      const i = opts.findIndex((o) => o[0] === pick), n = opts.length;
      choose(opts[(i + (e.key === "ArrowRight" ? 1 : -1) + n) % n][0]);
      sheet.querySelector('[aria-checked="true"]').focus();
    }
  };
  choose(pick);
  // over the middle of the drawn rect (of the canvas, in the split), inside the window
  const cr = $("#orch-canvas")?.getBoundingClientRect() ?? { left: 0, top: 0, width: innerWidth, height: innerHeight };
  const sr = at ? { x: cr.left + at.x * orchZoom + orchPanX, y: cr.top + at.y * orchZoom + orchPanY, w: at.w * orchZoom, h: at.h * orchZoom } : { x: cr.left, y: cr.top, w: cr.width, h: cr.height };
  const w = sheet.offsetWidth, h = sheet.offsetHeight;
  sheet.style.left = `${Math.round(Math.max(8, Math.min(sr.x + sr.w / 2 - w / 2, innerWidth - w - 8)))}px`;
  sheet.style.top = `${Math.round(Math.max(8, Math.min(sr.y + sr.h / 2 - h / 2, innerHeight - h - 8)))}px`;
  sheetCwd();
}
// The sheet's folder is the last one picked (the bar's); the folder popover changes it, and gives the focus back.
function sheetCwd() {
  const s = drawing?.sheet;
  if (!s) return;
  s.querySelector(".ns-cwd-lbl").textContent = cwdLabel($("#run-cwd")?.value || orchCwd);
  if (!s.contains(document.activeElement)) s.querySelector(".ns-name").focus();
}
function endDraw() {
  if (!drawing) return;
  const { layer, sheet } = drawing;
  drawing = null;
  layer?.remove();
  if (sheet) {
    sheet.classList.add("out");
    setTimeout(() => sheet.remove(), 150);
    if (cwdOpen) closeCwdPop(false);
  }
  paintHud($("#orch-hud"), orchMode === "free" && !orchMax);
}
// Alt held: a browser card's page (another process) stops taking the mouse, so Alt+drag moves the card from anywhere on
// it, as it does a terminal. The page reports Alt itself when it has the keys (guest.cjs).
const altHeld = (on) => document.body.classList.toggle("alt-held", !!on);
addEventListener("keydown", (e) => { if (e.key === "Alt") altHeld(true); }, true);
addEventListener("keyup", (e) => { if (e.key === "Alt") altHeld(false); }, true);
addEventListener("blur", () => altHeld(false));
addEventListener("keydown", (e) => { if (drawing && e.key === "Escape" && !cwdOpen) { e.preventDefault(); e.stopPropagation(); endDraw(); } }, true);
addEventListener("hashchange", () => endDraw());
// Copy card / Duplicate: what it takes to make the card again. A terminal starts fresh in the same folder, an agent
// starts a new session of the same agent; notes, tasks and sessions are one card each, so they have none.
let canvasClip = null;
function paneSpec(p) {
  if (p.kind === "sticky") return { kind: "sticky", text: p.text || "", name: p.name, tone: p.tone, size: p.size, font: p.font, lh: p.lh, w: p.w, h: p.h };
  if (p.kind === "browser") return { kind: "browser", url: p.url || "", zoom: p.zoom, mobile: p.mobile, w: p.w, h: p.h };
  if (p.kind === "terminal") return { kind: "terminal", shell: p.shell || "", cwd: p.cwd || "", agent: p.run?.agent || "", fontSize: p.fontSize, w: p.w, h: p.h };
  return null;
}
function placeSpec(s, at) {
  if (!s) return;
  const p = s.kind === "sticky" ? { kind: "sticky", id: String(++orchSeq), text: s.text }
    : s.kind === "browser" ? { kind: "browser", id: `br${++orchSeq}`, url: s.url, ...(s.zoom ? { zoom: s.zoom } : {}), ...(s.mobile ? { mobile: true } : {}) }
    : { kind: "terminal", id: `term_${Date.now()}`, shell: s.shell, cwd: s.cwd, ...(S.runners?.find((r) => r.id === s.agent)?.tui ? { run: newTuiRun(s.agent) } : {}) };
  Object.assign(p, { w: s.w, h: s.h }, s.fontSize ? { fontSize: s.fontSize } : {});
  if (s.kind === "sticky") for (const k of ["name", ...NOTE_LOOK]) if (s[k]) p[k] = s[k];
  if (addPane(p, at?.x, at?.y)) { saveCanvas(); focusPane(paneKey(p), !!at); }
}
function toggleLink(a, b) {
  const i = orchLinks.findIndex((l) => l.a === a && l.b === b);
  if (i >= 0) orchLinks.splice(i, 1); else orchLinks.push({ a, b });
  saveCanvas(); orchSigs.clear(); orchPaint(true);
  toast(i >= 0 ? "Link removed" : "Linked: this card now goes along as context");
}
// Text size per terminal (d = +1 / -1 px, 0 = back to the Ghostty size).
function termFont(p, d) {
  const st = terms.get(p.id);
  if (!st?.term) return;
  if (d) p.fontSize = Math.max(8, Math.min(32, (p.fontSize || st.font0) + d)); else delete p.fontSize;
  st.term.options.fontSize = p.fontSize || st.font0;
  requestAnimationFrame(() => st.fit?.fit()); // the cell size is measured on the next frame
  saveCanvas(); st.term.focus();
}
// Restart: the PTY goes and a new one starts in the same card (a shell starts over, an agent resumes its session).
const restarting = new Set(); // pane ids whose old PTY is closing: no repaint mounts them until it's gone
async function termRestart(p) {
  restarting.add(p.id);
  await termClose(p.id);
  restarting.delete(p.id);
  eagerTerms.add(p.id);
  orchSigs.delete(paneKey(p)); orchPaint(true);
}
// Rename in place: the title turns into a field; Enter or a click away keeps it, Esc cancels, empty goes back.
function renamePane(p) {
  const key = paneKey(p), t = $(`.orch-pane[data-key="${CSS.escape(key)}"] .win-title`);
  if (!t) return;
  const inp = document.createElement("input");
  inp.className = "win-rename"; inp.value = p.kind === "sticky" ? p.name || "" : paneLabel(p); inp.setAttribute("aria-label", "Card name");
  if (p.kind === "sticky") { inp.placeholder = "Title"; inp.setAttribute("aria-label", "Note title"); }
  const v0 = inp.value; // unchanged = no name, so the title keeps following the shell, the agent or the note
  t.replaceChildren(inp); t.classList.add("editing");
  inp.focus(); inp.select();
  let done = false;
  const end = (save) => {
    if (done) return;
    done = true;
    const v = inp.value.trim();
    if (save && v !== v0) { if (v) p.name = v; else delete p.name; saveCanvas(); }
    inp.remove(); t.classList.remove("editing"); orchSigs.delete(key); orchPaint(true);
  };
  inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") end(true); if (e.key === "Escape") end(false); };
  inp.onblur = () => end(true);
}
function canvasMenu(cx, cy) {
  const at = canvasPt(cx, cy), free = orchMode === "free" && !orchMax, any = orchPanes.length > 0, svc = serviceItems(at);
  ctxMenu(cx, cy, [
    { label: "New agent", ic: "agents", sub: agentItems() },
    { label: "New terminal", ic: "terminal", kbd: "Ctrl+Alt+T", run: () => drawCard("terminal") },
    { label: "New note", ic: "notes", run: () => drawCard("sticky") },
    { label: "New browser", ic: "globe", run: () => drawCard("browser") },
    svc.length && { label: "Open a service", ic: "services", sub: svc },
    { label: "Draw on the canvas", ic: "edit", run: () => setSketch(true) },
    { label: "Open a vault note…", ic: "book", run: () => openVaultNotes(at) },
    closedCards().length && { label: "Reopen a closed agent", ic: "reload", sub: closedCards().map((c) => ({ label: c.name || "Agent", ic: "agents", run: () => reopenCard(c) })) },
    { label: "New task…", ic: "spark", run: () => deckShow(true) },
    "-",
    { label: "Paste card", ic: "paste", off: !canvasClip, run: () => placeSpec(canvasClip, at) },
    free && { label: "Select all", ic: "select", off: !any && !liveSketchEls().length, run: () => { orchPanes.forEach((p) => orchSelected.add(paneKey(p))); liveSketchEls().forEach((e) => { if (!e.containerId && !e.locked) orchSketchSelected.add(e.id); }); updateSelectionUI(); } },
    "-",
    free && { label: "Arrange windows", ic: "grid", off: !any, run: arrangeCanvasPanes },
    free && { label: "Fit everything", ic: "max", kbd: "Ctrl+Alt+F", off: !any, run: () => { fitCanvasView(); saveCanvas(); } },
    free && { label: "Zoom to 100%", ic: "search", run: () => ACTIONS["orch-zoom"]({ dataset: { d: "0" } }) },
    free && { label: "Background", ic: "canvasBg", sub: bgItems() },
    { label: "Theme", ic: "palette", sub: themeItems() },
    { label: "Appearance", ic: "palette", sub: lookItems() },
    { label: orchMode === "free" ? "Switch to split" : "Switch to canvas", ic: orchMode === "free" ? "split" : "grid", run: () => ACTIONS["orch-mode"]({ dataset: { m: orchMode === "free" ? "tile" : "free" } }) },
    { label: document.body.classList.contains("canvas-full") ? "Leave full screen" : "Full screen", ic: "expand", kbd: "Ctrl+Alt+Z", run: () => canvasFull() },
    "-",
    { label: "Keyboard shortcuts", run: () => toast(PANE_KEYS) },
  ]);
}
function paneMenu(key, cx, cy) {
  const p = orchPanes.find((x) => paneKey(x) === key);
  if (!p) return;
  const free = orchMode === "free" && !orchMax;
  // Several cards selected, this one among them: the menu acts on all of them.
  if (free && orchSelected.size > 1 && orchSelected.has(key)) {
    const sel = orchPanes.filter((x) => orchSelected.has(paneKey(x))), locked = sel.every((x) => x.locked);
    return ctxMenu(cx, cy, [
      { label: locked ? `Unlock ${sel.length} cards` : `Lock ${sel.length} cards in place`, ic: "lock", run: () => { sel.forEach((x) => { x.locked = !locked; }); saveCanvas(); orchPaint(); } },
      "-",
      { label: `Close ${sel.length} cards`, ic: "trash", danger: true, kbd: "Delete", run: deleteSelectedPanes },
    ]);
  }
  const term = p.kind === "terminal" ? terms.get(p.id)?.term : null, card = $(`.orch-pane[data-key="${CSS.escape(key)}"]`);
  const ws = getSelection(), picked = term ? term.getSelection() : ws && !ws.isCollapsed && card?.contains(ws.anchorNode) ? ws.toString() : "";
  const others = orchPanes.filter((x) => x !== p), spec = paneSpec(p), git = p.kind === "terminal" && gitPanes[p.id];
  ctxMenu(cx, cy, [
    term && { label: "Copy", ic: "copy", kbd: "Ctrl+C", off: !picked, run: () => copyText(picked) },
    term && { label: "Paste", ic: "paste", kbd: "Ctrl+V", run: () => navigator.clipboard?.readText().then((t) => { if (t) term.paste(t); term.focus(); }, () => toast("The browser didn't allow reading the clipboard")) },
    term && { label: "Select all", ic: "select", run: () => term.selectAll() },
    term && { label: "Clear screen", ic: "clear", run: () => { term.clear(); term.focus(); } },
    !term && picked && { label: "Copy", ic: "copy", run: () => copyText(picked) },
    p.kind === "sticky" && { label: "Copy text", ic: "copy", off: !p.text, run: () => copyText(p.text) },
    p.kind === "sticky" && { label: "Edit as markdown", ic: "code", run: () => stickyRaw(key) },
    p.kind === "sticky" && { label: "Color", ic: "canvasBg", sub: NOTE_TONES.map(([t, n, c]) => ({ label: n, tint: c, on: (p.tone || "") === t, run: () => noteStyle(key, { tone: t }) })) },
    p.kind === "sticky" && { label: "Font", ic: "type", sub: NOTE_FONTS.map(([f, n]) => ({ label: n, on: (p.font || "") === f, run: () => noteStyle(key, { font: f }) })) },
    p.kind === "sticky" && { label: "Text size", ic: "edit", sub: NOTE_SIZES.map(([z, n]) => ({ label: n, on: (p.size || "") === z, run: () => noteStyle(key, { size: z }) })) },
    p.kind === "sticky" && { label: "Spacing", ic: "menu", sub: NOTE_SPACING.map(([l, n]) => ({ label: n, on: (p.lh || "") === l, run: () => noteStyle(key, { lh: l }) })) },
    p.kind === "note" && { label: "Open in the reader", ic: "book", run: () => { location.hash = `#/n/${encodeURIComponent(p.id)}`; } },
    (p.kind === "task" || p.kind === "agent") && { label: "Open its page", ic: "ext", run: () => { location.hash = `#/${p.kind === "task" ? "t" : "a"}/${encodeURIComponent(p.id)}`; } },
    "-",
    term && { label: "Text size", ic: "type", sub: [
      { label: "Larger", run: () => termFont(p, 1) },
      { label: "Smaller", run: () => termFont(p, -1) },
      { label: "Default", off: !p.fontSize, run: () => termFont(p, 0) },
    ] },
    term && { label: p.run ? "Restart (resumes the session)" : "Restart", ic: "reload", run: () => termRestart(p) },
    p.kind === "terminal" && !p.run && { label: "Open in desktop terminal", ic: "ext", run: () => ACTIONS["term-launch-app"]({ dataset: { key } }) },
    p.cwd && { label: "Copy folder path", ic: "folder", run: () => copyText(p.cwd) },
    // a terminal's git, which its card no longer shows on the canvas (nothing on top of it)
    git && { label: `${git.branch}${git.files ? ` · +${git.add} −${git.del} in ${git.files} file${git.files > 1 ? "s" : ""}` : ""}`, ic: "branch", off: true },
    p.kind === "terminal" && { label: "Review diff", ic: "edit", run: () => openDiffCard(p) },
    git?.pr && { label: `PR #${git.pr.number}: ${CI_LABEL[git.pr.state] || git.pr.state}`, ic: "ext", off: !git.pr.url, run: () => window.open(git.pr.url, "_blank", "noopener") },
    "-",
    { label: "Rename…", ic: "edit", run: () => renamePane(p) },
    free && { label: p.collapsed ? "Expand" : "Minimize", ic: "fold", run: () => ACTIONS["orch-collapse"]({ dataset: { key } }) },
    { label: orchMax === key ? "Restore" : "Maximize", ic: "max", kbd: "Ctrl+Alt+Enter", run: () => ACTIONS["orch-max"]({ dataset: { key } }) },
    canvases.length > 1 && { label: "Move to canvas", ic: "grid", sub: canvases.filter((c) => c.id !== canvasId).map((c) => ({ label: c.name, run: () => moveToCanvas(key, c.id) })) },
    free && others.length && { label: "Give context to", ic: "link", sub: others.map((o) => ({ label: paneLabel(o), on: orchLinks.some((l) => l.a === key && l.b === paneKey(o)), run: () => toggleLink(key, paneKey(o)) })) },
    orchLinks.some((l) => l.a === key || l.b === key) && { label: "Remove its links", ic: "gap", run: () => { orchLinks = orchLinks.filter((l) => l.a !== key && l.b !== key); saveCanvas(); orchSigs.clear(); orchPaint(true); } },
    "-",
    spec && { label: "Duplicate", ic: "copy", run: () => placeSpec(spec, free ? { x: p.x + 70, y: p.y + 46 } : null) },
    spec && { label: "Copy card", ic: "copy", run: () => { canvasClip = spec; toast("Card copied: right-click the canvas › Paste card"); } },
    free && { label: p.locked ? "Unlock" : "Lock in place", ic: "lock", run: () => { p.locked = !p.locked; saveCanvas(); orchPaint(); } },
    "-",
    { label: "Close", ic: "trash", danger: true, kbd: "Ctrl+Alt+W", run: () => ACTIONS["orch-unpin"]({ dataset: { key } }) },
  ]);
}
// Puts the shown canvas (cards, wires, view, drawing) back in its entry and brings another in. No card closes: a terminal
// that goes keeps its PTY and its xterm (terms) and shows again as it was.
// dir: which way you went (Ctrl+Alt+↓: 1, ↑: -1); otherwise from the switcher's order.
let slideT = 0;
function switchCanvas(id, dir) {
  const cur = canvases.find((c) => c.id === canvasId), next = canvases.find((c) => c.id === id);
  if (!next || next === cur) return;
  stopGlide(); endDraw(); ctxClose();
  Object.assign(cur, { panes: orchPanes, links: orchLinks, panX: orchPanX, panY: orchPanY, zoom: orchZoom, active: orchActive, max: orchMax, sketch: sketchEls });
  ({ panes: orchPanes = [], links: orchLinks = [], panX: orchPanX = 24, panY: orchPanY = CANVAS_TOP, zoom: orchZoom = 1, active: orchActive = "", max: orchMax = "", sketch: sketchEls = [] } = next);
  for (const k of ["panes", "links", "panX", "panY", "zoom", "active", "max", "sketch"]) delete next[k];
  canvasId = id; orchSelected.clear(); orchSketchSelected.clear(); orchSigs.clear(); mapXf = null;
  try { localStorage.setItem(SKETCH_KEY, JSON.stringify(sketchEls)); } catch {}
  histCur = null; // addSketchLayer starts this canvas's history
  saveCanvas();
  const cv = $("#orch-canvas"), sk = $("#orch-sketch");
  if (cv) { sk?.unmount?.(); sk?.remove(); $("#orch-sketchbar")?.remove(); addSketchLayer(cv); }
  // the cards you leave go the way you went and the new ones come in from the other side (orchPaint's pane-out and
  // pane-in, turned by data-slide); the wires sit it out (slidePanes)
  const plane = $("#orch-plane"), way = dir ?? Math.sign(canvases.indexOf(next) - canvases.indexOf(cur));
  if (plane && way && !calm.matches) {
    plane.dataset.slide = way > 0 ? "down" : "up"; slidePanes();
    for (const p of orchPanes) bornKeys.add(paneKey(p)); // so they come in (pane-in) instead of just being there
    clearTimeout(slideT); slideT = setTimeout(() => delete plane.dataset.slide, 450);
  }
  paintCanvasName(); updateSelectionUI(); agentsBody();
}
// Ctrl+Alt+↓/↑: the next/previous canvas in the switcher's order (wrapping), its last focused card taking the keyboard.
const canvasStep = (d) => canvases[(canvases.findIndex((c) => c.id === canvasId) + d + canvases.length) % canvases.length];
function stepCanvas(d) {
  if (canvases.length < 2) return toast("One canvas only: New canvas is in the menu of its name, top left");
  switchCanvas(canvasStep(d).id, d);
  if (orchActive) setTimeout(() => focusPane(orchActive, true), 80);
}
// A card on a canvas that isn't showing (from Home, a hand-off): its canvas comes in first.
function showCanvasOf(test) { const c = canvases.find((x) => x.panes?.some(test)); if (c) switchCanvas(c.id); }
const paintCanvasName = () => { const b = $("#cv-name span"); if (b) b.textContent = canvases.find((c) => c.id === canvasId)?.name || ""; };
function newCanvas() {
  const id = `c${Date.now().toString(36)}`;
  canvases.push({ id, name: `Canvas ${canvases.length + 1}` });
  switchCanvas(id);
  renameCanvas();
}
function renameCanvas() {
  const b = $("#cv-name"), c = canvases.find((x) => x.id === canvasId);
  if (!b || !c) return;
  const inp = document.createElement("input");
  inp.className = "cv-rename"; inp.value = c.name; inp.maxLength = 40; inp.setAttribute("aria-label", "Canvas name");
  b.hidden = true; b.after(inp); inp.focus(); inp.select();
  let done = false;
  const end = (save) => {
    if (done) return;
    done = true;
    if (save && inp.value.trim()) { c.name = inp.value.trim(); saveCanvas(); }
    inp.remove(); b.hidden = false; paintCanvasName();
  };
  inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") end(true); if (e.key === "Escape") end(false); };
  inp.onblur = () => end(true);
}
// Only an empty canvas goes (no card, no drawing): deleting never closes a terminal.
function deleteCanvas() {
  const gone = canvasId;
  if (orchPanes.length || sketchEls.length || canvases.length < 2) return;
  switchCanvas(canvases.find((c) => c.id !== gone).id);
  canvases = canvases.filter((c) => c.id !== gone);
  saveCanvas();
}
// A card moves with its PTY running; its wires to cards left behind go (a wire is within one canvas).
function moveToCanvas(key, id) {
  const p = orchPanes.find((x) => paneKey(x) === key), c = canvases.find((x) => x.id === id);
  if (!p || !c) return;
  orchPanes = orchPanes.filter((x) => x !== p);
  orchLinks = orchLinks.filter((l) => l.a !== key && l.b !== key);
  delete p.x; delete p.y; delete p.spawnedBy; delete p.openedBy; delete p.home; // placed where you look once that canvas shows (ensurePaneRect), out of any tree; moved on purpose, so it stays when its agent goes
  (c.panes ||= []).push(p);
  orchSelected.delete(key);
  if (orchActive === key) orchActive = "";
  if (orchMax === key) orchMax = "";
  saveCanvas(); orchSigs.clear(); updateSelectionUI(); agentsBody();
  toast(`Moved to ${c.name}`);
}
function canvasesMenu(btn) {
  const empty = !orchPanes.length && !sketchEls.length;
  ctxAt(btn, [
    ...canvases.map((c) => ({ label: c.name, ic: "grid", on: c.id === canvasId, kbd: c.id === canvasId ? "" : c === canvasStep(1) ? "Ctrl+Alt+↓" : c === canvasStep(-1) ? "Ctrl+Alt+↑" : "", run: () => switchCanvas(c.id) })),
    "-",
    { label: "New canvas", ic: "plus", run: newCanvas },
    { label: "Rename…", ic: "edit", run: renameCanvas },
    canvases.length > 1 && { label: empty ? "Delete this canvas" : "Delete (empty it first)", ic: "trash", danger: true, off: !empty, run: deleteCanvas },
  ]);
}
async function orchPaint(force) {
  reapTerms();
  const canvas = $("#orch-canvas"), plane = $("#orch-plane"), hud = $("#orch-hud");
  if (!canvas || !plane) return;
  if (!orchPanes.length) {
    orchSigs.clear();
    canvas.className = `orch-canvas ${orchMode === "free" ? `free tool-${orchTool}` : "tiled"}`; // keeps its size and dot grid
    plane.className = `orch-plane ${orchMode === "free" ? "free" : "single"}`;
    plane.innerHTML = `<div class="orch-empty glass"><p class="empty">Right-click anywhere to open an agent, a terminal or a note.<br><small>Or use the tools above.</small></p></div>`;
    applyCanvasTransform();
    paintHud(hud, orchMode === "free");
    drawLinks();
    return;
  }
  const vis = orchMax ? orchPanes.filter((p) => paneKey(p) === orchMax) : orchPanes;
  const visKeys = new Set(vis.map(paneKey));
  if (plane.querySelector(".orch-empty")) plane.innerHTML = "";
  const regrow = new Set();
  let closed = false;
  for (const node of [...plane.querySelectorAll(".orch-pane[data-key]")]) {
    const k = node.dataset.key;
    if (visKeys.has(k)) continue;
    orchSigs.delete(k);
    const gone = !orchPanes.some((p) => paneKey(p) === k);
    closed ||= gone;
    // A closed card of a spawn tree, however it closed: its parent's tree closes the gap (below).
    const parent = gone && node.dataset.from && orchPanes.find((p) => p.kind === "terminal" && p.id === node.dataset.from);
    if (parent) regrow.add(parent);
    // A closed card fades out where it was (keyless meanwhile, so nothing finds it); one hidden by a maximized card just goes.
    if (orchMode === "free" && !orchMax && !calm.matches && gone) {
      node.removeAttribute("data-key"); node.classList.add("pane-out");
      setTimeout(() => node.remove(), 200);
    } else node.remove();
  }
  // then the cards it pushed aside go back where they were, if that's clear now (slideHome); this paint slides them there
  regrow.forEach((p) => treeLayout(p));
  if ((closed && slideHome(orchPanes)) || regrow.size) { slidePanes(); orchSigs.clear(); saveCanvas(); }
  const isFree = orchMode === "free" && !orchMax;
  // a card maximized on the free canvas lies over it: the canvas keeps its background, where it was
  canvas.className = `orch-canvas ${isFree ? `free tool-${orchTool}` : orchMax && orchMode === "free" ? "tiled free tool-select" : "tiled"}`;
  plane.className = `orch-plane ${isFree ? "free" : vis.length === 1 ? "single" : vis.length === 2 ? `split-${orchDir}` : "grid"}${orchMax ? " maxed" : ""}`;
  applyCanvasTransform();
  paintHud(hud, isFree);
  await Promise.all(vis.map(async (p, idx) => {
    const key = paneKey(p);
    ensurePaneRect(p, idx);
    let card = plane.querySelector(`.orch-pane[data-key="${CSS.escape(key)}"]`);
    if (!card) {
      card = document.createElement("section");
      card.className = "orch-pane";
      card.dataset.key = key;
      card.dataset.kind = p.kind;
      card.innerHTML = `<div class="orch-head"></div>
        <div class="feed list orch-feed"><p class="empty">Loading…</p></div>
        <div class="orch-needs"></div>
        <form class="talk orch-talk">
          <textarea class="orch-msg" rows="1" placeholder="Reply or send follow-up… Enter sends, Shift+Enter adds a line" aria-label="Follow-up message"></textarea>
          <button class="btn peach" type="submit">Send ${icon("r", 14)}</button>
        </form>
        <div class="orch-port" title="Drag onto another card to give it this one's context"></div>`;
      // The card can be rekeyed in place (new tile -> task), so handlers read its key at event time.
      card.addEventListener("pointerdown", (e) => {
        const key = card.dataset.key;
        if (e.target.closest("button, a, select, input, textarea, .orch-resize, .orch-port, .dot, .orch-br-view")) return;
        // Selection (for Delete / multi-move) only exists on the free canvas.
        if (orchMode !== "free" || orchMax) { orchSelected.clear(); orchSketchSelected.clear(); }
        else if (e.shiftKey || e.metaKey || e.ctrlKey) {
          if (orchSelected.has(key)) orchSelected.delete(key);
          else orchSelected.add(key);
        } else if (!orchSelected.has(key)) {
          orchSelected.clear();
          orchSketchSelected.clear();
          orchSelected.add(key);
        }
        if (orchActive !== key) {
          orchActive = key;
          plane.querySelectorAll(".orch-pane").forEach((n) => n.classList.toggle("active", n.dataset.key === orchActive));
        }
        updateSelectionUI();
      });
      const form = card.querySelector(".orch-talk"), msg = card.querySelector(".orch-msg");
      form.onsubmit = (e) => { e.preventDefault(); orchSend(p, card); };
      msg.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); orchSend(p, card); } };
      // Each card keeps its unsent draft across re-renders and reloads.
      msg.value = p.draft || "";
      msg.oninput = () => { p.draft = msg.value; saveCanvas(); };
      const head = card.querySelector(".orch-head");
      head.addEventListener("dblclick", (e) => {
        const key = card.dataset.key;
        if (e.target.closest("button, a, select, input, textarea")) return;
        if (card.dataset.kind === "sticky" && !orchMax) return renamePane(p);
        toggleMax(key);
      });
      bindPaneDragResize(card, p);
      if (bornKeys.delete(key)) {
        // a spawned terminal grows out from under the card that spawned it; the others fade in where they are
        const from = bornFrom.get(key); bornFrom.delete(key);
        if (from) { card.style.setProperty("--sx", `${Math.round(from.x - p.x - p.w / 2)}px`); card.style.setProperty("--sy", `${Math.round(from.y - p.y)}px`); }
        // the class goes once it has come in: the waiting ring (an animation too) waits for that
        if (!calm.matches) {
          card.classList.add(from ? "pane-sprout" : "pane-in");
          card.addEventListener("animationend", function done(e) {
            if (e.target !== card || !/^pane-(in|sprout|from-)/.test(e.animationName)) return;
            card.classList.remove("pane-in", "pane-sprout"); card.removeEventListener("animationend", done);
          });
        }
      }
      plane.appendChild(card);
    }
    card.classList.toggle("active", key === orchActive);
    card.classList.toggle("collapsed", !!p.collapsed && isFree);
    card.classList.toggle("done", !!p.doneAt);
    markState(card, p.kind === "terminal" ? paneStates.get(p.id) : undefined);
    card.classList.toggle("selected", orchSelected.has(key));
    card.classList.toggle("locked", !!p.locked && isFree);
    card.dataset.kind = p.kind;
    card.dataset.from = p.spawnedBy || ""; // the pane is gone once it closes: the tree's regrow reads its parent here
    if (card.querySelector(".win-rename")) return; // being renamed: a repaint would wipe the field
    if (card.classList.contains("max-anim")) {} // growing, shrinking or sliding: toggleMax / slideCard own its box until it lands
    else if (isFree) {
      const was = "arranging" in plane.dataset && ["left", "top", "width", "height"].map((k) => parseFloat(card.style[k]));
      if (was && was.every(Number.isFinite) && (was[0] !== p.x || was[1] !== p.y || was[2] !== p.w || was[3] !== p.h)) slideCard(card, was, p);
      else {
        card.style.left = `${p.x}px`; card.style.top = `${p.y}px`;
        card.style.width = `${p.w}px`; card.style.height = `${p.h}px`;
      }
    } else {
      card.style.left = card.style.top = card.style.width = card.style.height = "";
    }
    const inCount = linkCount(key), outCount = orchLinks.filter((l) => l.a === key).length;
    const linkBadge = !isFree && (inCount || outCount)
      ? `<small title="${inCount ? `Receives context from ${inCount} card(s). ` : ""}${outCount ? `Gives context to ${outCount} card(s).` : ""}">${inCount ? `← ${inCount}` : ""}${inCount && outCount ? " · " : ""}${outCount ? `${outCount} →` : ""}</small>`
      : "";
    const paneBtns = `${linkBadge}
      ${!isFree && orchPanes.length > 1 && idx > 0 ? `<button type="button" class="btn glass orch-icon-btn" data-act="orch-swap" data-key="${esc(key)}" title="Move pane first">⇄</button>` : ""}
`;
    const form = card.querySelector(".orch-talk");
    // A terminal is typed into directly; its message line only shows when wires bring other cards' context to it.
    // Between terminals a wire is a hand-off (overlook send), so a terminal's message line only shows when a note or a
    // sticky is wired into it, to bring their text along.
    const ctxIn = orchLinks.filter((l) => l.b === key && !l.a.startsWith("terminal:")).length;
    if (form) form.style.display = (p.kind === "note" || p.kind === "sticky" || p.kind === "browser" || p.kind === "diff" || (p.kind === "terminal" && !(p.run && ctxIn))) ? "none" : "";
    if (p.kind === "note") {
      const n = await api(`/api/note?path=${encodeURIComponent(p.id)}`).catch(() => null);
      if (!n || !card.isConnected) return;
      const sig = `note|${n.path}|${n.mtime}|${orchPanes.length}|${orchMax}|${isFree}|${inCount}|${outCount}`;
      if (!force && orchSigs.get(key) === sig) return;
      orchSigs.set(key, sig);
      p.ctx = htmlText(n.html);
      card.querySelector(".orch-head").innerHTML = winHead(key, n.title, n.folder || "vault", `${paneBtns}
          <a class="btn orch-icon-btn" href="#/n/${encodeURIComponent(n.path)}" title="Open in the note reader">${icon("ext", 12)}</a>
          <a class="btn orch-icon-btn" href="${obs(n.path)}" title="Open in Obsidian">${icon("bolt", 12)}</a>`);
      card.querySelector(".orch-needs").innerHTML = "";
      const feed = card.querySelector(".orch-feed");
      feed.innerHTML = `<div class="orch-note-view prose">${n.html}</div>`;
      if (form) form.style.display = "none";
      return;
    }
    if (p.kind === "diff") {
      const sig = `diff|${p.id}|${orchPanes.length}|${orchMax}|${isFree}|${inCount}|${outCount}`;
      if (!force && orchSigs.get(key) === sig && card.querySelector(".orch-diff")) return;
      orchSigs.set(key, sig);
      card.querySelector(".orch-head").innerHTML = winHead(key, paneLabel(p), "", paneBtns);
      card.querySelector(".orch-needs").innerHTML = "";
      if (form) form.style.display = "none";
      if (!diffStates.has(p.id)) loadDiff(p.id, p.scope || "uncommitted");
      else renderDiffCard(p.id);
      return;
    }
    if (p.kind === "browser") {
      const sig = `browser|${orchPanes.length}|${orchMax}|${isFree}|${inCount}|${outCount}`;
      if (!force && orchSigs.get(key) === sig) return;
      orchSigs.set(key, sig);
      card.querySelector(".orch-head").innerHTML = winHead(key, paneLabel(p), "", paneBtns);
      brHead(p);
      card.querySelector(".orch-needs").innerHTML = "";
      if (form) form.style.display = "none";
      const feed = card.querySelector(".orch-feed");
      if (!feed.querySelector(".orch-br")) mountBrowser(feed, p);
      return;
    }
    if (p.kind === "sticky") {
      p.w ??= 320; p.h ??= 220;
      for (const k of NOTE_LOOK) card.dataset[k] = p[k] || "";
      const ed0 = card.querySelector(".orch-sticky-ed");
      if (ed0 && p.scroll && !ed0.scrollTop && !p.collapsed) ed0.scrollTop = p.scroll; // back from minimized: where it was
      const sig = `sticky|${p.name}|${orchPanes.length}|${orchMax}|${isFree}|${inCount}|${outCount}`;
      if (!force && orchSigs.get(key) === sig) return;
      orchSigs.set(key, sig);
      // A note's bar is its title (double-click edits it) and, on hover, its style (Aa) and close.
      card.querySelector(".orch-head").innerHTML = winHead(key, "", "", `${paneBtns}<button type="button" class="btn orch-icon-btn note-aa" data-act="note-design" data-key="${esc(key)}" title="Font, size, spacing and color" aria-label="Note style">Aa</button>`);
      card.querySelector(".orch-needs").innerHTML = "";
      const feed = card.querySelector(".orch-feed");
      let ed = feed.querySelector(".orch-sticky-ed");
      if (!ed) {
        feed.innerHTML = `<div class="orch-sticky-wrap"><div class="orch-sticky-ed" contenteditable="true" spellcheck="false" role="textbox" aria-multiline="true" aria-label="Note" data-ph="Write here. Wire it to an agent and it becomes context."></div>${noteBar()}</div>`;
        ed = feed.querySelector(".orch-sticky-ed");
        bindSticky(ed, p);
      }
      stickyRender(ed, p.text || "");
      if (form) form.style.display = "none";
      return;
    }
    if (p.kind === "terminal") {
      if (restarting.has(p.id)) return;
      const cwd = p.cwd || orchCwd || "";
      const title = terms.get(p.id)?.title || (p.run ? runnerName(p.run.agent || p.agent) || "Agent" : cwdLabel(cwd));
      // the title is in the signature: the slim title bar follows what the shell or the agent names the window
      const chip = gitChip(gitPanes[p.id], p.id), cost = costChip(paneCosts.get(p.id));
      const sig = `terminal|${p.id}|${title}|${orchPanes.length}|${orchMax}|${isFree}|${inCount}|${outCount}|${chip}|${cost}`;
      if (!force && orchSigs.get(key) === sig && card.querySelector(".orch-term-view")) return;
      orchSigs.set(key, sig);
      card.querySelector(".orch-head").innerHTML = winHead(key, title, "", `${paneBtns}
          ${p.run ? "" : `<button type="button" class="btn orch-icon-btn" data-act="term-launch-app" data-key="${esc(key)}" title="Open this folder in your desktop terminal">${icon("ext", 12)}</button>`}`);
      if (chip) card.querySelector(".win-title").insertAdjacentHTML("afterend", chip);
      card.querySelector(".win-title b").insertAdjacentHTML("afterend", cost);
      if (termBg) card.style.setProperty("--win-bg", termBg); // the window is the terminal: its Ghostty theme color
      card.querySelector(".orch-needs").innerHTML = "";
      if (p.run) card.querySelector(".orch-msg").placeholder = `Message ${runnerName(p.run.agent) || "the agent"}… Enter sends · linked cards add their context`;
      mountTerminalPane(card, p);
      return;
    }
    if (p.kind === "task") {
      const t = await api(`/api/task?id=${encodeURIComponent(p.id)}`).catch(() => null);
      if (!t || !card.isConnected) return;
      const qInfo = detectQuota(t);
      const qSig = qInfo ? `${qInfo.exhausted}|${qInfo.model}|${qInfo.resetsIn}` : "";
      const sig = `${t.end}|${t.ok}|${t.events.length}|${t.events.at(-1)?.txt?.length || 0}|${qSig}|${costChip(t.cost)}|${orchPanes.length}|${orchMax}|${isFree}|${inCount}|${outCount}`;
      if (!force && (orchSigs.get(key) === sig || selectingIn(card))) return;
      orchSigs.set(key, sig);
      const folder = t.cwd ? shortCwd(t.cwd) : "";
      card.querySelector(".orch-head").innerHTML = winHead(key, t.routine ? `${ROUTINES[t.routine]?.[0] || t.routine} routine` : t.prompt, [runnerName(t.agent), folder].filter(Boolean).join(" · "), `${paneBtns}
          <span class="live ${liveClass(t)}"></span><small class="orch-status-txt">${taskStatus(t)}</small>
          ${t.end ? "" : `<button class="btn" data-act="stop" data-id="${esc(t.id)}">Stop</button>`}
          ${S.runners?.find((r) => r.id === t.agent)?.tui && t.session && t.end ? `<button class="btn orch-open-btn" data-act="pane-tui" data-key="${esc(key)}" data-agent="${esc(t.agent)}" title="Continue this session in the agent's own terminal UI">${icon("terminal", 12)} <span class="orch-btn-lbl">TUI</span></button>` : ""}
          ${openButtons(S.runners?.find((r) => r.id === t.agent), `data-task="${esc(t.id)}"`, !!t.session)}
          <a class="btn orch-icon-btn" href="#/t/${esc(t.id)}" title="Open the task page">${icon("ext", 12)}</a>`);
      card.querySelector(".win-title b").insertAdjacentHTML("afterend", costChip(t.cost));
      card.querySelector(".orch-needs").innerHTML = renderQuotaBanner(t, key);
      card.querySelector(".orch-msg").placeholder = !t.end ? "Running — wait or Stop to send a follow-up…" : "Send a follow-up in this workspace… Enter sends";
      const feed = card.querySelector(".orch-feed"), atEnd = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 90;
      feed.innerHTML = renderEvents(t.events, runnerName(t.agent)) || `<p class="empty">Waiting for output…</p>`;
      if (atEnd) feed.scrollTop = feed.scrollHeight;
    } else {
      const a = await api(`/api/agent?key=${encodeURIComponent(p.id)}`).catch(() => null);
      if (!a || !card.isConnected) return;
      const sig = `${a.live}|${a.state}|${a.events.length}|${a.events.at(-1)?.txt?.length || 0}|${costChip(a.cost)}|${orchPanes.length}|${orchMax}|${isFree}|${inCount}|${outCount}`;
      if (!force && (orchSigs.get(key) === sig || selectingIn(card))) return;
      orchSigs.set(key, sig);
      const name = a.title || AGENT_NAME[a.name]?.[0] || a.name;
      card.querySelector(".orch-head").innerHTML = winHead(key, name, [AGENT_NAME[a.name]?.[0] || a.name, a.cwd].filter(Boolean).join(" · "), `${paneBtns}
          <span class="live ${a.live ? "" : a.state === "blocked" ? "run" : "idle"}"></span>
          ${S.runners?.find((r) => r.process === a.name)?.tui && !a.live && a.resumable !== false ? `<button class="btn orch-open-btn" data-act="pane-tui" data-key="${esc(key)}" data-agent="${esc(a.name)}" title="Continue this session in the agent's own terminal UI">${icon("terminal", 12)} <span class="orch-btn-lbl">TUI</span></button>` : ""}
          ${openButtons(S.runners?.find((r) => r.process === a.name), `data-key="${esc(p.id)}"`, true)}
          <a class="btn orch-icon-btn" href="#/a/${esc(p.id)}" title="Open the session page">${icon("ext", 12)}</a>`);
      card.querySelector(".win-title b").insertAdjacentHTML("afterend", costChip(a.cost));
      card.querySelector(".orch-needs").innerHTML = a.needs ? `<div class="needs orch-needs-bar"><b>Needs you:</b> <span>${fmt(a.needs)}</span></div>` : "";
      card.querySelector(".orch-msg").placeholder = a.name === "agy" ? "Reply in AGY… Enter sends, Shift+Enter adds a line" : "Reply in background (claude --bg --resume)… Enter sends";
      const feed = card.querySelector(".orch-feed"), atEnd = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 90;
      feed.innerHTML = renderEvents(a.events, AGENT_NAME[a.name]?.[0] || a.name) || `<p class="empty">Nothing to show yet.</p>`;
      if (atEnd) feed.scrollTop = feed.scrollHeight;
    }
  }));
  bindSplitResizer(plane);
  drawLinks();
  saveCanvas();
}
async function orchSend(p, card) {
  const t = card?.querySelector(".orch-msg"), text = t?.value.trim();
  if (!text || t.disabled || !p) return;
  t.disabled = true;
  const oldKey = paneKey(p);
  const ctx = await linkedContext(oldKey, 4000);
  const fullText = ctx ? `${ctx}${text}` : text;
  try {
    if (p.kind === "terminal") {
      const st = terms.get(p.id);
      if (st?.dormant) { wakeTerm(st, p); return toast("Resuming agent — press Enter again once ready"); }
      if (!termPrompt(p.id, fullText)) return toast("This terminal is not connected — press Enter in it to reconnect");
      t.value = ""; p.draft = ""; saveCanvas();
      if (ctx && linkCount(oldKey)) toast(`Sent with context from ${linkCount(oldKey)} linked card(s)`);
      return;
    }
    if (p.kind === "task") {
      await api("/api/task/talk", { id: p.id, text: fullText });
      t.value = ""; toast("Follow-up started");
      orchSigs.delete(oldKey);
      S = await api("/api/system"); agentsBody(); orchPaint(true);
    } else if (p.kind === "agent") {
      const r = await api("/api/talk", { key: p.id, text: fullText });
      t.value = ""; toast("Message sent");
      orchSigs.delete(oldKey);
      if (r.key && r.key !== p.id) {
        rekey(oldKey, `agent:${r.key}`);
        p.id = r.key;
        card.dataset.key = paneKey(p);
        if (orchActive === oldKey) orchActive = paneKey(p);
        if (orchMax === oldKey) orchMax = paneKey(p);
      }
      saveCanvas();
      S = await api("/api/system"); setTimeout(() => { agentsBody(); orchPaint(true); }, 1200);
    }
  } catch (e) { toast(`Not sent: ${e.message}`); } finally { t.disabled = false; t.focus(); }
}

// Model and effort pickers follow the chosen agent: only what agents.json lists for it. Effort levels can differ per model.
function runOptions(keepModel, p = "run") {
  const r = S.runners?.find((x) => x.id === $(`#${p}-agent`)?.value) || {}, ms = r.models || [], sel = $(`#${p}-model`);
  if (sel && !keepModel) { sel.hidden = !ms.length; sel.innerHTML = ms.map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join(""); }
  const es = ms.find((m) => m.id === sel?.value)?.efforts || r.efforts || [], pick = es.includes(r.effort) ? r.effort : es[0];
  const seg = $(`#${p}-effort`);
  if (seg) {
    seg.hidden = !es.length;
    seg.innerHTML = es.map((e) => `<button type="button" role="radio" aria-checked="${e === pick}" class="${e === pick ? "on" : ""}" data-act="effort" data-v="${esc(e)}">${esc(e)}</button>`).join("");
  }
  const mWrap = $(`#${p}-model-wrap`);
  if (mWrap) mWrap.hidden = !ms.length;
  const eRow = $(`#${p}-effort-row`);
  if (eRow) eRow.hidden = !es.length;
}
const runChoice = (p = "run") => ({ agent: $(`#${p}-agent`)?.value, model: $(`#${p}-model`)?.hidden ? undefined : $(`#${p}-model`)?.value, effort: $(`#${p}-effort`)?.hidden ? undefined : $(`#${p}-effort .on`)?.dataset.v });
// Agent, model and effort pickers; runOptions(false, p) fills the last two for the chosen agent.
const agentPicker = (p) => `<select class="pick" id="${p}-agent" aria-label="Agent">${(S.runners || []).map((r) => `<option value="${esc(r.id)}" ${r.ready ? "" : "disabled"}>${esc(r.name)}${r.ready ? "" : " (not set up)"}</option>`).join("")}</select>
  <select class="pick" id="${p}-model" aria-label="Model" hidden></select><div class="seg" id="${p}-effort" role="radiogroup" aria-label="Effort" hidden></div>`;
// "Open in…" buttons: the commands agents.json gives the agent; the ones that need a session only when there is one.
const openButtons = (runner, attrs, hasSession) => (runner?.open || []).filter((o) => !o.session || hasSession)
  .map((o) => `<button class="btn glass orch-open-btn" data-act="open" data-via="${esc(o.label)}" title="${esc(o.label)}" ${attrs}>${icon("ext", 12)} <span class="orch-btn-lbl">${esc(o.label)}</span></button>`).join("");
const taskMeta = (t) => [runnerName(t.agent), t.model, t.effort].filter(Boolean).join(" · ");
async function runPrompt() {
  const t = $("#run-prompt"), prompt = t.value.trim();
  if (!prompt || t.disabled) return;
  t.disabled = true;
  const cwd = ($("#run-cwd")?.value ?? orchCwd) || undefined, role = orchRole || undefined, primary = runChoice();
  const ctx = orchActive ? await linkedContext(orchActive, 4000) : "";
  const fullPrompt = ctx ? `${ctx}${prompt}` : prompt;
  try {
    // Agents with a TUI open as windows running the prompt (one each, in parallel); others run headless as before.
    const picked = [primary, ...[...orchExtra].map((id) => ({ agent: id }))];
    if (picked.every((x) => S.runners?.find((r) => r.id === x.agent)?.tui)) {
      const text = role ? `[Role: ${role}]\n\n${fullPrompt}` : fullPrompt;
      const opened = picked.filter((x, i) => addPane({ kind: "terminal", id: `term_${Date.now()}_${i}`, cwd: cwd || "", run: newTuiRun(x.agent, text, x.model, x.effort) }));
      if (!opened.length) return; // no room: makeRoom said so, and the prompt stays
      t.value = ""; saveCanvas();
      return toast(picked.length > 1 ? `${picked.length} agents started on the canvas` : `${runnerName(primary.agent)} started`);
    }
    const payload = orchExtra.size
      ? { agents: [primary, ...[...orchExtra].map((id) => ({ agent: id }))], prompt: fullPrompt, cwd, role }
      : { ...primary, prompt: fullPrompt, cwd, role };
    const r = await api("/api/run", payload);
    t.value = "";
    S = await api("/api/system");
    orchMax = "";
    if (r.ids?.length > 1) {
      orchPanes = r.ids.slice(0, 4).map((id, i) => ensurePaneRect({ kind: "task", id }, i));
      orchActive = `task:${r.ids[0]}`;
    } else if (orchPanes.length > 1) {
      const idx = orchPanes.findIndex((p) => paneKey(p) === orchActive);
      const next = ensurePaneRect({ kind: "task", id: r.id }, idx >= 0 ? idx : orchPanes.length);
      if (idx >= 0) orchPanes[idx] = next; else orchPanes.push(next);
      orchActive = `task:${r.id}`;
    } else {
      orchPanes = [ensurePaneRect({ kind: "task", id: r.id }, 0)];
      orchActive = `task:${r.id}`;
    }
    agentsBody(); orchPaint(true);
    toast(r.ids?.length > 1 ? `Dispatched ${r.ids.length} agents in parallel on Canvas` : "Task started");
  } catch (e) { toast(`Not started: ${e.message}`); } finally { t.disabled = false; }
}

// ---------------------------------------------------------------- Task
let taskTimer = null, taskLast = "";
async function taskPage(id) {
  clearInterval(taskTimer); taskLast = "";
  main.innerHTML = `<div class="ph" id="task-head"></div><div id="task-needs"></div><div class="feed list glass" id="feed"><p class="empty">Loading…</p></div>
    <form class="talk glass" id="task-talk"><textarea id="task-msg" rows="2" placeholder="Send a follow-up prompt… Enter sends, Shift+Enter adds a line" aria-label="Follow-up prompt"></textarea>
      <button class="btn peach" type="submit">Continue ${icon("r", 14)}</button><small id="task-hint">Continues this task session in the same workspace.</small></form>`;
  const paint = async () => {
    if (route().pg !== "t" || route().arg !== id) return clearInterval(taskTimer);
    const t = await api(`/api/task?id=${encodeURIComponent(id)}`).catch(() => null);
    if (!t) { main.innerHTML = `<div class="ph"><h1>Task not found</h1><p>Overlook keeps the last 50 tasks; older ones are gone.</p></div><a class="btn glass" href="#/agents">Back to Agents</a>`; return clearInterval(taskTimer); }
    const qInfo = detectQuota(t);
    const qSig = qInfo ? `${qInfo.exhausted}|${qInfo.model}|${qInfo.resetsIn}` : "";
    const signature = `${t.end}|${t.events.length}|${t.events.at(-1)?.txt?.length || 0}|${qSig}`;
    if (signature === taskLast) return;
    taskLast = signature;
    $("#task-head").innerHTML = `<h1><span class="h-av">${avatar(t.agent, "agents", 30)}</span>${esc(t.routine ? `${ROUTINES[t.routine]?.[0] || t.routine} routine` : "Task")}</h1><p>${esc([taskMeta(t), t.cwd ? shortCwd(t.cwd) : "", `started ${ago(Date.parse(t.start))}`].filter(Boolean).join(" · "))}</p>
      <div class="r"><span class="live ${liveClass(t)}"></span><small style="color:var(--muted)">${taskStatus(t)}</small>${t.end ? "" : `<button class="btn glass" data-act="stop" data-id="${esc(t.id)}">Stop</button>`}
        ${openButtons(S.runners?.find((r) => r.id === t.agent), `data-task="${esc(t.id)}"`, !!t.session)}</div>`;
    $("#task-needs").innerHTML = renderQuotaBanner(t, "");
    const feed = $("#feed"), atEnd = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
    feed.innerHTML = renderEvents(t.events, runnerName(t.agent)) || `<p class="empty">Waiting for output…</p>`;
    if (atEnd) feed.scrollTop = feed.scrollHeight;
  };
  const send = async () => {
    const inp = $("#task-msg"), text = inp.value.trim();
    if (!text || inp.disabled) return;
    inp.disabled = true;
    try { await api("/api/task/talk", { id, text }); inp.value = ""; taskLast = ""; toast("Follow-up started"); await paint(); }
    catch (e) { toast(`Not started: ${e.message}`); } finally { inp.disabled = false; inp.focus(); }
  };
  $("#task-talk").onsubmit = (e) => { e.preventDefault(); send(); };
  $("#task-msg").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } };
  await paint();
  taskTimer = setInterval(paint, 2000);
  ambient(art(`task ${id}`));
}

// ---------------------------------------------------------------- Live agent
// Reads the conversation from disk (Claude: the session .jsonl; AGY: SQLite) every 3 s, only while the page is open.
// The message box is drawn once; only the header and feed update, so what you type isn't wiped.
const WHO = { you: "you", result: "result" };
// Minimal Markdown (links, bold, code, heading) applied AFTER escaping: conversation text never becomes HTML.
const fmt = (s) => esc(s)
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)&]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
  .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
  .replace(/`([^`\n]+)`/g, "<code>$1</code>")
  .replace(/^#{1,4} (.+)$/gm, "<b>$1</b>");
function renderEvents(events, whoLabel) {
  return (events || []).map((e) => {
    const tm = e.at ? new Date(e.at).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }) : "";
    if (e.t === "you" || e.t === "text") {
      return `<div class="chat-msg ${e.t}">
        <div class="chat-meta"><span class="chat-who">${esc(e.t === "you" ? "You" : whoLabel)}</span>${tm ? `<span class="chat-time">${tm}</span>` : ""}</div>
        <div class="chat-txt">${fmt(e.txt)}</div>
      </div>`;
    }
    return `<div class="row ev chat-tool ${e.t}">
      <span class="who">${esc(e.t === "tool" ? `⚙ ${e.name}` : e.t === "result" ? "↳ output" : e.t)}</span>
      <div class="txt">${esc(e.txt)}</div>
      ${tm ? `<span class="x">${tm}</span>` : ""}
    </div>`;
  }).join("");
}
const STATE = { blocked: "waiting for you", working: "working", running: "working", done: "finished", idle: "idle" };
let agTimer = null, agLast = "";
async function agentPage(key) {
  clearInterval(agTimer); agLast = "";
  main.innerHTML = `<div class="ph" id="agent-head"></div><div id="agent-needs"></div><div class="feed list glass" id="feed"><p class="empty">Reading the conversation…</p></div>
    <form class="talk glass" id="talk"><textarea id="msg" rows="2" placeholder="Send a message… Enter sends, Shift+Enter adds a line" aria-label="Message to the agent"></textarea>
      <button class="btn peach" type="submit">Send ${icon("r", 14)}</button><small id="talk-hint"></small></form>`;
  const paint = async () => {
    if (route().pg !== "a" || route().arg !== key) return clearInterval(agTimer);
    const a = await api(`/api/agent?key=${encodeURIComponent(key)}`).catch(() => null);
    if (!a) { main.innerHTML = `<div class="ph"><h1>Conversation not found</h1></div><a class="btn glass" href="#/agents">Back to Agents</a>`; return clearInterval(agTimer); }
    const signature = a.live + a.state + a.events.length + (a.events.at(-1)?.txt || "");
    if (signature === agLast) return;
    agLast = signature;
    const name = a.title || AGENT_NAME[a.name]?.[0] || a.name;
    $("#agent-head").innerHTML = `<h1><span class="h-av">${avatar(a.name, "agents", 30)}</span>${esc(name)}</h1><p>${esc(AGENT_NAME[a.name]?.[0] || a.name)} · ${esc(a.cwd)}${a.seconds ? ` · ${duration(a.seconds)}` : ""}</p>
      <div class="r"><span class="live ${a.live ? "" : a.state === "blocked" ? "run" : "idle"}"></span>
        ${openButtons(S.runners?.find((r) => r.process === a.name), `data-key="${esc(key)}"`, true)}</div>`;
    $("#agent-needs").innerHTML = a.needs ? `<div class="needs glass"><b>Needs you</b>${fmt(a.needs)}</div>` : "";
    $("#talk-hint").textContent = a.name === "agy" ? "Continues this conversation in AGY (agy -p --conversation)."
      : a.live ? "This session is open in a terminal: the reply comes in a background copy, and the terminal stays intact."
      : "Continues this session in the background (claude --bg --resume).";
    const feed = $("#feed"), atEnd = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
    feed.innerHTML = renderEvents(a.events, AGENT_NAME[a.name]?.[0] || a.name) || `<p class="empty">Nothing to show yet.</p>`;
    if (atEnd) feed.scrollTop = feed.scrollHeight;
  };
  const send = async () => {
    const t = $("#msg"), text = t.value.trim();
    if (!text || t.disabled) return;
    t.disabled = true;
    try {
      const r = await api("/api/talk", { key, text });
      t.value = ""; toast("Message sent");
      if (r.key !== key) { location.hash = `#/a/${r.key}`; return; } // Claude opened a background copy: follow it
      agLast = ""; setTimeout(paint, 1500);
    } catch (e) { toast(`Not sent: ${e.message}`); } finally { t.disabled = false; t.focus(); }
  };
  $("#talk").onsubmit = (e) => { e.preventDefault(); send(); };
  $("#msg").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } };
  await paint();
  agTimer = setInterval(paint, 3000);
  ambient(art(`agent ${key}`));
}

// ---------------------------------------------------------------- Images (what the cards show)
// Two sources: a folder of your own photos and the Pinterest board. Hide an image and it never shows; star some and
// switch to "Starred only" to fix which images the cards use, in that order.
let imgTimer = null, imgSource = "";
async function imagesPage() {
  clearTimeout(imgTimer);
  const p = await api("/api/images").catch(() => null);
  if (route().pg !== "images") return;
  if (!p) { main.innerHTML = '<p class="empty">Images are not available.</p>'; return; }
  const pin = p.pinterest, visible = p.images.filter((i) => !p.hidden.includes(i.id));
  const starred = p.starred.filter((id) => visible.some((i) => i.id === id));
  const inUse = p.mode === "fixed" && starred.length ? starred.length : visible.length;
  const count = (src) => p.images.filter((i) => i.source === src).length;
  const list = p.images.filter((i) => !imgSource || i.source === imgSource);
  const boardUrl = pin.board ? `https://www.pinterest.com/${pin.board.replace(/^\/|\/$/g, "")}/` : "";
  main.innerHTML = `<div class="ph"><h1>Images</h1><p>${p.images.length} images · ${inUse} in use on the cards</p></div>
    <div class="img-sources">
      <form class="img-set glass" id="img-folder">
        <b>Your photos</b><small>${p.folder ? (p.folderOk ? `${count("folder")} in the folder` : "folder not found") : "a folder on this computer"}</small>
        <input id="img-folder-path" value="${esc(p.folder)}" placeholder="~/Pictures/my-photos" autocomplete="off" aria-label="Folder with your photos">
        <button class="btn glass" type="submit">Save</button>
      </form>
      <form class="img-set glass" id="img-board-form">
        <b>Pinterest</b><small>${pin.board ? `${count("pinterest")} from <a href="${esc(boardUrl)}" target="_blank">${esc(pin.board)} ↗</a>` : "a board"}${pin.status === "error" ? ` · <em class="bad">${esc(pin.error)}</em>` : ""}</small>
        <input id="img-board" value="${esc(pin.board)}" placeholder="user/board" autocomplete="off" aria-label="Pinterest board">
        <button class="btn glass" type="submit">Save</button>
        <button class="btn glass" type="button" data-act="pinsync" ${pin.syncing || !pin.board ? "disabled" : ""}>${pin.syncing ? "Syncing…" : "Sync"}</button>
      </form>
    </div>
    <div class="img-bar">
      <div class="seg" role="radiogroup" aria-label="Show">${[["", `All ${p.images.length}`], ["folder", `Your photos ${count("folder")}`], ["pinterest", `Pinterest ${count("pinterest")}`]].map(([k, l]) =>
        `<button type="button" role="radio" aria-checked="${imgSource === k}" class="${imgSource === k ? "on" : ""}" data-act="img-source" data-k="${k}">${l}</button>`).join("")}</div>
      <span class="sp"></span>
      <div class="seg" role="radiogroup" aria-label="Which images the cards use">${[["random", "Random, changes daily"], ["fixed", `Starred only${starred.length ? ` (${starred.length})` : ""}`]].map(([k, l]) =>
        `<button type="button" role="radio" aria-checked="${p.mode === k}" class="${p.mode === k ? "on" : ""}" data-act="img-mode" data-k="${k}">${l}</button>`).join("")}</div>
    </div>
    ${p.mode === "fixed" && !starred.length ? '<p class="empty">No starred images yet, so the cards still rotate. Star the ones you want.</p>' : ""}
    <div class="img-grid">${list.map((im) => {
      const off = p.hidden.includes(im.id), n = p.starred.indexOf(im.id) + 1;
      return `<figure class="img ${off ? "off" : ""} ${n ? "star" : ""}">
        <img src="/pin/${im.id}?thumb" loading="lazy" alt="${esc(im.title || "Image")}">
        ${n ? `<span class="n">${n}</span>` : ""}<span class="src">${im.source === "folder" ? "yours" : "pinterest"}</span>
        <figcaption><button type="button" data-act="img-star" data-id="${im.id}" aria-pressed="${!!n}" title="${n ? "Unstar" : "Star: use it when the cards show starred images only"}">${n ? "★ Starred" : "☆ Star"}</button>
          <button type="button" data-act="img-hide" data-id="${im.id}" aria-pressed="${off}">${off ? "Show" : "Hide"}</button>
          ${im.link ? `<a href="${esc(im.link)}" target="_blank" aria-label="Open on Pinterest">↗</a>` : ""}</figcaption></figure>`;
    }).join("") || `<p class="empty">${p.images.length ? "Nothing here." : "No images yet: point to a folder of your photos, or set a Pinterest board."}</p>`}</div>`;
  $("#img-folder").onsubmit = async (e) => { e.preventDefault(); if (await savePrefs({ folder: $("#img-folder-path").value })) toast("Folder saved"); };
  $("#img-board-form").onsubmit = async (e) => { e.preventDefault(); if (await savePrefs({ board: $("#img-board").value })) toast("Board saved, syncing it now"); };
  if (pin.syncing) imgTimer = setTimeout(imagesPage, 2500); // follow a sync in progress
  ambient(art("images"));
}
async function savePrefs(change) {
  let ok = true;
  try { await api("/api/images/prefs", change); } catch (e) { toast(e.message); ok = false; }
  D = await api("/api");
  imagesPage();
  return ok;
}
// The picker: every visible image, to give a Home card its image (Automatic hands it back) or an agent its icon.
let pickKey = "", pickAgent = "";
const IMG_ACTIONS = {
  "pick-open": async (el) => {
    const s = SG[Number(el.dataset.i)];
    if (!s) return;
    pickKey = cardKey(s); pickAgent = "";
    openPicker(`Image for “${esc(s.title)}”`, D.pinCards?.[pickKey]?.id, '<button type="button" class="btn glass" data-act="pick" data-id="">Automatic</button>');
  },
  // The same picker sets an agent's icon from the card images.
  "avatar-pick": (el) => { pickAgent = el.dataset.id; openPicker(`Icon for ${esc(runnerName(pickAgent))}`, "", ""); },
  "pick-close": () => $("#picker").close(),
  pick: async (el) => {
    if (pickAgent) {
      try { await api("/api/avatar", { agent: pickAgent, image: el.dataset.id }); } catch (e) { return toast(e.message); }
      $("#picker").close(); S = await api("/api/system"); settingsPage(); return toast("Icon saved");
    }
    try { await api("/api/images/prefs", { cards: { [pickKey]: el.dataset.id || null } }); } catch (e) { return toast(e.message); }
    $("#picker").close(); D = await api("/api"); home(); toast(el.dataset.id ? "Image chosen for this card" : "Back to automatic");
  },
};
async function openPicker(title, cur, extra) {
  const p = await api("/api/images").catch(() => null);
  if (!p) return toast("Images are not available");
  const imgs = p.images.filter((i) => !p.hidden.includes(i.id));
  $("#picker").innerHTML = `<div class="pk-head"><h3>${title}</h3>${extra}
        <button type="button" class="btn glass" data-act="pick-close" aria-label="Close">Close <kbd>Esc</kbd></button></div>
      <div class="pk-grid">${imgs.map((im) => `<button type="button" class="${im.id === cur ? "on" : ""}" data-act="pick" data-id="${im.id}" aria-label="${esc(im.title || "Image")}"><img src="/pin/${im.id}?thumb" loading="lazy" alt=""></button>`).join("")
        || '<p class="empty">No images yet: add a photo folder or a Pinterest board in Images.</p>'}</div>`;
  $("#picker").showModal();
}
Object.assign(IMG_ACTIONS, {
  "img-mode": (el) => savePrefs({ mode: el.dataset.k }),
  "img-source": (el) => { imgSource = el.dataset.k; imagesPage(); },
  "img-hide": async (el) => { const p = await api("/api/images"), id = el.dataset.id; savePrefs({ hidden: p.hidden.includes(id) ? p.hidden.filter((x) => x !== id) : [...p.hidden, id] }); },
  "img-star": async (el) => { const p = await api("/api/images"), id = el.dataset.id; savePrefs({ starred: p.starred.includes(id) ? p.starred.filter((x) => x !== id) : [...p.starred, id] }); },
});

// ---------------------------------------------------------------- Services
function renderDeploy(s) {
  const d = s.deploy;
  if (!d || typeof d !== "object") return "";
  const apps = Array.isArray(d.apps) ? d.apps : [];
  const rows = apps.map((a) => {
    const dot = a.status === "running" ? "" : a.status === "building" ? "run" : a.status === "idle" ? "idle" : "off";
    const name = a.url ? `<a class="deploy-name" href="${esc(a.url)}" target="_blank">${esc(a.name)} ${icon("ext", 11)}</a>` : `<span class="deploy-name">${esc(a.name)}</span>`;
    return `<div class="deploy-item"><span class="live ${dot}"></span>${name}<span class="pill">${esc(a.status)}</span>
      <span class="deploy-acts">${a.canDeploy ? `<button type="button" class="btn glass" data-act="svc-deploy" data-service="${esc(s.id)}" data-app="${esc(a.id)}" data-kind="${esc(a.kind || "")}" data-action="deploy">Deploy</button>` : ""}
      ${a.canRestart ? `<button type="button" class="btn glass" data-act="svc-deploy" data-service="${esc(s.id)}" data-app="${esc(a.id)}" data-kind="${esc(a.kind || "")}" data-action="restart" aria-label="Restart ${esc(a.name)}" data-tip="Restart">${icon("reload", 12)}</button>` : ""}</span></div>`;
  }).join("");
  const note = d.status === "no-token" || (!d.status && d.provider) ? `<small class="deploy-note">Set <code>${esc(d.key || "COOLIFY_TOKEN")}</code> in <code>.env</code> to list &amp; trigger ${esc(d.provider)} deploys.</small>`
    : d.status === "error" ? `<small class="deploy-note">${esc(d.provider || "deploy")}: ${esc(d.error || "error")}</small>`
    : !apps.length ? `<small class="deploy-note">No apps found.</small>` : "";
  return `<div class="deploy-list">${rows}${note}</div>`;
}
function services() {
  main.innerHTML = `<div class="ph"><h1>Services</h1><p>Your local apps. Listed in <code>services.json</code>.</p><div class="r"><a class="btn glass" href="#/images">Manage images</a></div></div>
    <div class="cards">${S.services.map((s) => {
      if (s.internal === "pinterest") {
        const p = s.pinterest || {};
        const board = p.board ? `https://www.pinterest.com/${p.board.replace(/^\/|\/$/g, "")}/` : s.url;
        return `<div class="ag glass"><div class="hd"><span class="ic">${icon(s.icon || "book")}</span>
            <div><h4>${esc(s.name)}</h4><small>${esc(p.status === "error" ? p.error : s.desc)}</small></div><span class="live ${s.ok ? "" : p.status === "error" ? "off" : "idle"}" style="margin-left:auto"></span></div>
          <div class="ft"><span class="pill">${esc(p.board || "pinterest")}</span><span class="pill">${p.total ?? 0} images</span>
            <span style="margin-left:auto;display:flex;gap:6px"><button class="btn glass" data-act="pinsync" ${p.syncing ? "disabled" : ""}>${p.syncing ? "Syncing…" : "Sync"}</button>
            <a class="btn glass" href="${esc(board)}" target="_blank" aria-label="Open the board on Pinterest" data-tip="Open on Pinterest">${icon("ext", 14)}</a>
            <a class="btn peach" href="#/images">Manage images</a></span></div></div>`;
      }
      const apps = Array.isArray(s.deploy?.apps) ? s.deploy.apps : [];
      const canView = Boolean(s.ok && address(s) && !s.internal);
      return `<div class="ag glass ${s.deploy ? "has-deploy" : ""}"><div class="hd"><span class="ic">${icon(s.icon || "services")}</span>
          <div><h4>${esc(s.name)}</h4><small>${esc(s.desc)}</small></div><span class="live ${s.ok ? "" : "off"}" style="margin-left:auto"></span></div>
        ${renderDeploy(s)}
        <div class="ft"><span class="pill">${esc(new URL(address(s) || s.url).host)}</span><span class="pill">${s.ok ? `${s.ms} ms` : "down"}</span>
          ${apps.length ? `<span class="pill">${apps.filter((a) => a.status === "running").length}/${apps.length} up</span>` : ""}
          <span style="margin-left:auto;display:flex;gap:6px">${s.deploy ? `<button type="button" class="btn glass" data-act="svc-refresh" data-service="${esc(s.id)}" aria-label="Refresh deploys" data-tip="Refresh deploys">${icon("reload", 14)}</button>` : ""}
          ${canView ? `<a class="btn peach" href="#/s/${esc(s.id)}">View here</a>` : ""}
          <a class="btn ${canView ? "glass" : "peach"}" href="${esc(remote ? address(s) || "#/services" : s.url)}" target="_blank">Open ${icon("ext", 14)}</a></span></div></div>`;
    }).join("") || '<p class="empty">No services yet. Copy <code>services.example.json</code> to <code>services.json</code>.</p>'}</div>`;
  ambient(art("services"));
}

// ---------------------------------------------------------------- Embedded service
function svcFull(on = !document.body.classList.contains("svc-full")) {
  document.body.classList.toggle("svc-full", on);
  if (on && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  if (!on && document.fullscreenElement && !appFull) document.exitFullscreen?.().catch(() => {});
  const btn = $('[data-act="svc-full"]');
  if (btn) {
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-label", on ? "Exit full screen" : "Toggle full screen");
    btn.dataset.tip = on ? "Exit full screen (Esc)" : "Full screen";
  }
}
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && document.body.classList.contains("svc-full")) svcFull(false);
});

function service(id) {
  const s = S.services.find((x) => x.id === id);
  if (!s) { main.innerHTML = '<p class="empty">Service not found in services.json.</p>'; return; }
  const src = address(s), tab = remote ? src : s.url;
  const embeddable = (S.services || []).filter((x) => !x.internal && address(x));
  const switcher = embeddable.length ? `<div class="svc-switch">${embeddable.map((x) =>
    `<a class="svc-tab ${x.id === s.id ? "on" : ""}" href="#/s/${esc(x.id)}" title="${esc(x.name)}">${icon(x.icon || "services", 13)}<span>${esc(x.name)}</span></a>`
  ).join("")}</div>` : "";
  const isFull = document.body.classList.contains("svc-full");
  $("#svcbar").innerHTML = `${switcher}<span class="live ${s.ok ? "" : "off"}"></span><span class="pill">${esc(new URL(src || s.url).host)}${s.ok ? ` · ${s.ms} ms` : " · down"}</span>
    <button class="btn glass" data-act="reload" aria-label="Reload" data-tip="Reload">${icon("reload", 15)}</button>
    <a class="btn glass" href="${esc(tab)}" target="_blank" aria-label="Open in a tab" data-tip="Open in tab">${icon("ext", 15)}</a>
    <button class="btn glass ${isFull ? "on" : ""}" data-act="svc-full" aria-label="${isFull ? "Exit full screen" : "Toggle full screen"}" data-tip="${isFull ? "Exit full screen (Esc)" : "Full screen"}">${icon("expand", 15)}</button>`;
  const sw = $("#svcbar .svc-switch"), onTab = sw?.querySelector(".svc-tab.on");
  if (sw && onTab) try { sw.scrollTo({ left: Math.max(0, onTab.offsetLeft - (sw.clientWidth - onTab.clientWidth) / 2) }); } catch {}
  main.innerHTML = `<div class="frame ${s.width ? "phone" : ""}" style="${s.width ? `--w:${s.width}px` : s.max ? `max-width:${s.max}px;margin:0 auto` : ""}">
      ${!src ? `<p class="empty">${esc(s.name)} isn't published on Tailscale ("tailnet" field in services.json).</p>`
        : s.ok ? `<iframe id="svcf" src="${esc(src)}" title="${esc(s.name)}"></iframe>` : `<p class="empty">${esc(s.name)} is down.</p>`}</div>`;
  ambient(art(s.name));
}

// ---------------------------------------------------------------- Settings
async function settingsPage() {
  const cfg = await api("/api/settings").catch(() => null);
  if (route().pg !== "settings") return;
  if (!cfg) { main.innerHTML = '<p class="empty">Settings are not available.</p>'; return; }
  const seg = (act, cur) => `<div class="seg" role="radiogroup">${[["pinned", "Pinned"], ["float", "Floating"]].map(([k, l]) =>
    `<button type="button" role="radio" aria-checked="${cur === k}" class="${cur === k ? "on" : ""}" data-act="${act}" data-v="${k}">${l}</button>`).join("")}</div>`;
  main.innerHTML = `<div class="ph"><h1>Settings</h1><p>One place for layout, vault, card images, agents and services.</p></div>
    <h3>Appearance</h3>
    <div class="img-sources">
      <div class="img-set glass"><b>Light or dark</b><small>Auto follows your system. Overlook, Graphite, Sequoia and Sonoma adapt to both; classic themes stay dark.</small>
        <div class="seg" role="radiogroup">${[["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]].map(([k, l]) =>
          `<button type="button" role="radio" aria-checked="${lookMode === k}" class="${lookMode === k ? "on" : ""}" data-act="set-look" data-v="${k}">${l}</button>`).join("")}</div></div>
      <div class="img-set glass"><b>Interface</b><small>Classic glass &amp; carousel, or Minimal matte workbench.</small>
        <div class="seg" role="radiogroup">${[["classic", "Classic"], ["minimal", "Minimal"]].map(([k, l]) =>
          `<button type="button" role="radio" aria-checked="${uiMode === k}" class="${uiMode === k ? "on" : ""}" data-act="set-ui" data-v="${k}">${l}</button>`).join("")}</div></div>
      <div class="img-set glass"><b>Calendar</b><small>Week strip under the top bar, or a pill that opens on hover.</small>${seg("set-cal", calMode)}</div>
      <div class="img-set glass"><b>Dock</b><small>Navigation bar at the bottom, or a compact pill that opens on hover. The canvas follows it too.</small>${seg("set-dock", dockMode)}</div>
      <div class="img-set glass"><b>Card art</b><small>Your images, animated ascii scenes, or images when you have them.</small>
        <div class="seg" role="radiogroup">${[["auto", "Auto"], ["images", "Images"], ["ascii", "ASCII"]].map(([k, l]) =>
          `<button type="button" role="radio" aria-checked="${cardArt === k}" class="${cardArt === k ? "on" : ""}" data-act="set-art" data-v="${k}">${l}</button>`).join("")}</div></div>
      <div class="img-set glass"><b>Canvas</b><small>Background surface for the free-form agent workbench.</small>
        <div class="seg" role="radiogroup">${CANVAS_BGS.map(([k, l, d]) =>
          `<button type="button" role="radio" aria-checked="${orchBg === k}" class="${orchBg === k ? "on" : ""}" data-act="set-canvas-bg" data-v="${k}" title="${esc(d)}">${l}</button>`).join("")}</div></div>
    </div>
    <h3>Theme</h3>
    <div class="themes">${THEMES.map(([k, l]) => `<button type="button" class="theme-sw ${(document.documentElement.dataset.theme || "overlook") === k ? "on" : ""}" data-act="set-theme" data-v="${k}">
      <span class="sw" data-theme="${k}"><i style="background:var(--surface-2)"></i><i style="background:var(--accent)"></i><i style="background:var(--accent-2)"></i><i style="background:var(--ink)"></i></span>${l}</button>`).join("")}</div>
    <h3>Vault &amp; server</h3>
    <form class="task glass" id="set-vault">
      <div class="set-row">
        <label>Vault path <input id="set-vault-dir" value="${esc(cfg.vaultDir)}" autocomplete="off"></label>
        <label>Language <select class="pick" id="set-vault-lang"><option value="en" ${cfg.vaultLang === "en" ? "selected" : ""}>English (en)</option><option value="pt" ${cfg.vaultLang === "pt" ? "selected" : ""}>Portuguese (pt)</option></select></label>
        <label>Port <input id="set-port" type="number" min="1024" max="65535" value="${esc(cfg.port)}"></label>
        <button class="btn peach" type="submit">Save</button>
      </div>
      <small>Vault path and language apply immediately and persist to <code>.env</code>; port takes effect on the next restart.</small>
    </form>
    <h3>Terminal &amp; Shell</h3>
    <form class="task glass" id="set-terminal">
      <div class="set-row">
        <label>Primary emulator
          <select class="pick" id="set-term-primary">
            ${(cfg.terminals || []).map((t) => `<option value="${esc(t.id)}" ${t.id === cfg.defaultTerminal ? "selected" : ""}>${esc(t.name)}</option>`).join("") || '<option value="">None detected</option>'}
          </select>
        </label>
        <label>Fallback emulator
          <select class="pick" id="set-term-fallback">
            <option value="" ${!cfg.fallbackTerminal ? "selected" : ""}>None</option>
            ${(cfg.terminals || []).map((t) => `<option value="${esc(t.id)}" ${t.id === cfg.fallbackTerminal ? "selected" : ""}>${esc(t.name)}</option>`).join("")}
          </select>
        </label>
        <label>Default shell
          <select class="pick" id="set-term-shell">
            ${(cfg.shells || []).map((s) => `<option value="${esc(s.id)}" ${s.id === cfg.defaultShell ? "selected" : ""}>${esc(s.name)}</option>`).join("") || '<option value="bash">Bash</option>'}
          </select>
        </label>
        <button class="btn peach" type="submit">Save</button>
      </div>
      <small>Auto-detects installed emulators (Ghostty, Kitty, etc.). Falls back to secondary emulator if primary is unavailable.</small>
    </form>
    <h3>Card images</h3>
    <form class="task glass" id="set-images">
      <div class="set-row">
        <label>Photo folder <input id="set-folder" value="${esc(cfg.folder)}" placeholder="~/Pictures/my-photos" autocomplete="off"></label>
        <label>Pinterest board <input id="set-board" value="${esc(cfg.board)}" placeholder="user/board" autocomplete="off"></label>
        <a class="btn glass" href="#/images">Manage images</a>
        <button class="btn peach" type="submit">Save</button>
      </div>
      <small>Saved in <code>pinterest.json</code>. Use Manage images to star, hide or pick images per card.</small>
    </form>
    <h3>Agents (<code>agents.json</code>)</h3>
    <form class="task glass" id="set-agents-form">
      <textarea class="code" id="set-agents" rows="10" spellcheck="false" aria-label="Agents JSON">${esc(JSON.stringify(cfg.agents, null, 2))}</textarea>
      <div class="task-bar"><small>Each agent has <code>id</code>, <code>name</code>, and <code>run</code> (CLI command with <code>{prompt}</code>, <code>{model}</code>, <code>{effort}</code>, <code>{session}</code>) or <code>api</code> (<code>anthropic</code> / <code>openai</code>), plus optional <code>models</code>, <code>efforts</code> and <code>open</code> commands.</small>
        <button class="btn peach" type="submit">Save</button></div>
    </form>
    <h3>Agent icons</h3>
    <div class="av-grid">${(S.runners || []).map((r) => `<div class="av-item glass">
        <span class="av-pic">${avatar(r.id, "agents", 56)}</span><b>${esc(r.name)}</b>
        <button type="button" class="btn glass" data-act="avatar-pick" data-id="${esc(r.id)}">From your images</button>
        <label class="btn glass">From a file…<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-avatar="${esc(r.id)}" hidden></label>
        ${r.avatar ? `<button type="button" class="btn glass" data-act="avatar-remove" data-id="${esc(r.id)}">Remove</button>` : ""}</div>`).join("") || '<p class="empty">No agents yet.</p>'}</div>
    <h3>Services (<code>services.json</code>)</h3>
    <form class="task glass" id="set-services-form">
      <textarea class="code" id="set-services" rows="8" spellcheck="false" aria-label="Services JSON">${esc(JSON.stringify(cfg.services, null, 2))}</textarea>
      <div class="task-bar"><small>Each service has <code>id</code>, <code>name</code>, <code>url</code> and <code>desc</code> (plus optional <code>icon</code>, <code>dock</code>, <code>width</code>, <code>max</code>, <code>proxy</code>, <code>tailnet</code>, and <code>deploy</code> for Coolify, Dokploy or custom <code>targets</code>).</small>
        <button class="btn peach" type="submit">Save</button></div>
    </form>`;
  // A picked file goes up as a data URL; the server squares it to 256 px.
  main.querySelectorAll("[data-avatar]").forEach((inp) => inp.onchange = () => {
    const f = inp.files[0];
    if (!f) return;
    if (f.size > 2_000_000) return toast("Pick an image under 2 MB");
    const rd = new FileReader();
    rd.onload = async () => {
      try { await api("/api/avatar", { agent: inp.dataset.avatar, data: rd.result }); S = await api("/api/system"); settingsPage(); toast("Icon saved"); } catch (err) { toast(err.message); }
    };
    rd.readAsDataURL(f);
  });
  $("#set-vault").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/settings", { vaultDir: $("#set-vault-dir").value, vaultLang: $("#set-vault-lang").value, port: Number($("#set-port").value) });
      [D, S] = await Promise.all([api("/api"), api("/api/system")]); topBar(); toast("Vault & server settings saved");
    } catch (err) { toast(err.message); }
  };
  $("#set-terminal").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/settings", {
        defaultTerminal: $("#set-term-primary").value,
        fallbackTerminal: $("#set-term-fallback").value,
        defaultShell: $("#set-term-shell").value,
      });
      prefTerm = $("#set-term-primary").value;
      prefShell = $("#set-term-shell").value;
      try {
        localStorage.setItem("overlook.terminal", prefTerm);
        localStorage.setItem("overlook.shell", prefShell);
      } catch {}
      toast("Terminal preferences saved");
      settingsPage();
    } catch (err) { toast(err.message); }
  };
  $("#set-images").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/settings", { folder: $("#set-folder").value, board: $("#set-board").value });
      D = await api("/api"); toast("Card image sources saved");
    } catch (err) { toast(err.message); }
  };
  $("#set-agents-form").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const list = JSON.parse($("#set-agents").value);
      await api("/api/settings", { agents: list });
      S = await api("/api/system"); topBar(); toast("Agents saved");
    } catch (err) { toast(err.message); }
  };
  $("#set-services-form").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const list = JSON.parse($("#set-services").value);
      await api("/api/settings", { services: list });
      S = await api("/api/system"); topBar(); toast("Services saved");
    } catch (err) { toast(err.message); }
  };
  ambient(art("settings"));
}

// ---------------------------------------------------------------- routes and events
// ---------------------------------------------------------------- Command bar: "/" or Ctrl/⌘+K from any page
// One field for notes (title, then text), pages and actions; after Apple Spotlight and the Combobox on 21st.dev.
const GO = [["", "Home", "home"], ["notes", "Notes", "notes"], ["review", "Review", "review"], ["graph", "Graph", "graph"],
  ["agents", "Agents", "agents"], ["services", "Services", "services"], ["settings", "Settings", "settings"]];
const ck = { items: [], sel: 0, timer: 0, pick: null };
// pick(path): a chosen note goes there instead of opening, and only notes are listed (the canvas's note picker).
function cmdkOpen(pick = null) {
  const d = $("#cmdk");
  if (d.open) return;
  ck.pick = pick;
  $("#cmdk-q").placeholder = pick ? "Find a note to put on the canvas" : "Search notes, pages and actions";
  $("#cmdk-q").value = ""; cmdkFill(""); d.showModal(); $("#cmdk-q").focus();
}
function cmdkFill(q) {
  const terms = fold(q).trim().split(/\s+/).filter((t) => t && !STOP.has(t)), has = (s) => terms.every((t) => fold(s).includes(t));
  const acts = [{ ic: "spark", title: "Capture a thought", sub: "Action", run: () => ACTIONS.capture() },
    ...(D.focus?.length || !D.routines ? [] : [{ ic: "target", title: "Start the day", sub: "Action", run: () => ACTIONS["start-day"]() }]),
    ...GO.map(([h, title, ic]) => ({ ic, title, sub: "Page", href: `#/${h}` }))];
  const whole = terms.join(" "), rank = (n) => { const t = fold(n.title); return t === whole ? 0 : t.startsWith(whole) ? 1 : t.includes(terms[0] || "") ? 2 : 3; };
  const notes = (terms.length ? D.notes.filter((n) => has(`${n.title} ${n.summary} ${n.tags.join(" ")}`))
    .sort((a, b) => rank(a) - rank(b) || a.title.length - b.title.length) : ck.pick ? D.notes : []).slice(0, 8)
    .map((n) => ({ ic: n.type === "project" ? "bolt" : "notes", title: n.title, sub: folderLabel(n.folder), href: noteHref(n.path), path: n.path }));
  ck.items = [...notes, ...(ck.pick ? [] : acts.filter((a) => !terms.length || has(a.title)))]; ck.sel = 0; cmdkPaint();
  clearTimeout(ck.timer);
  if (terms.join("").length < 3) return;
  ck.timer = setTimeout(async () => {
    const hits = await api(`/api/search?q=${encodeURIComponent(terms.join(" "))}`).catch(() => []);
    if ($("#cmdk-q").value !== q || !$("#cmdk").open) return;
    const seen = new Set(ck.items.map((it) => it.href));
    const more = hits.filter((h) => !seen.has(noteHref(h.path))).slice(0, 6).map((h) => ({ ic: "notes", title: h.title, sub: h.line, href: noteHref(h.path), path: h.path, text: true }));
    if (more.length) { ck.items = [...ck.items, ...more]; cmdkPaint(); }
  }, 200);
}
function cmdkPaint() {
  $("#cmdk-list").innerHTML = ck.items.map((it, i) => `${it.text && !ck.items[i - 1]?.text ? '<div class="ck-sep">In the text</div>' : ""}
    <button type="button" class="ck-row ${i === ck.sel ? "on" : ""}" data-i="${i}" role="option" aria-selected="${i === ck.sel}">${icon(it.ic, 16)}<span class="ck-t">${esc(it.title)}</span><span class="ck-s">${esc(it.sub)}</span></button>`).join("")
    || `<div class="ck-empty">Nothing matches. <button type="button" class="btn glass" data-ck="capture">Capture it as a question</button></div>`;
}
function cmdkGo(i) {
  const it = ck.items[i];
  if (!it) return;
  $("#cmdk").close();
  if (ck.pick && it.path) ck.pick(it.path); else if (it.href !== undefined) location.hash = it.href; else it.run();
}
$("#cmdk-q").addEventListener("input", (e) => cmdkFill(e.target.value));
$("#cmdk").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    ck.sel = (ck.sel + (e.key === "ArrowDown" ? 1 : -1) + ck.items.length) % Math.max(1, ck.items.length);
    cmdkPaint(); $("#cmdk-list .ck-row.on")?.scrollIntoView({ block: "nearest" });
  }
  if (e.key === "Enter") { e.preventDefault(); cmdkGo(ck.sel); }
});
$("#cmdk").addEventListener("click", (e) => {
  if (e.target.id === "cmdk") return e.target.close(); // the backdrop
  if (e.target.closest("[data-ck=capture]")) { $("#cmdk").close(); return ACTIONS.capture(); }
  const row = e.target.closest(".ck-row");
  if (row) cmdkGo(Number(row.dataset.i));
});
$("#cmdk-list").addEventListener("pointermove", (e) => {
  const row = e.target.closest(".ck-row");
  if (row && Number(row.dataset.i) !== ck.sel) { ck.sel = Number(row.dataset.i); $("#cmdk-list").querySelectorAll(".ck-row").forEach((r) => r.classList.toggle("on", r === row)); }
});

// Icons swell toward the pointer, macOS-style (after the Floating Dock on 21st.dev): the dock and the canvas's floating
// bars. lift: how far the nearest button moves at full swell (negative = up, for a bar at the bottom; positive = down,
// for one at the top). inside: only what the buttons show (icon, label) swells, within their outline (the ☰ / Home pill).
// Mouse only; off with reduced motion. Bound once per bar: its buttons can be redrawn freely.
const calm = matchMedia("(prefers-reduced-motion: reduce)");
function magnify(bar, lift = -26, inside = false) {
  if (!bar) return;
  const parts = () => [...bar.querySelectorAll("a, button")].flatMap((el) => (inside ? [...el.children] : [el]));
  bar.addEventListener("pointermove", (e) => {
    if (calm.matches || e.pointerType !== "mouse") return;
    for (const el of bar.querySelectorAll("a, button")) {
      const r = el.getBoundingClientRect(), k = Math.max(0, 1 - Math.abs(e.clientX - (r.left + r.width / 2)) / 110);
      if (inside) { for (const c of el.children) c.style.transform = k > .005 ? `scale(${(1 + .22 * k).toFixed(3)})` : ""; continue; }
      const s = 1 + .3 * k;
      el.style.transform = s > 1.001 ? `translateY(${(lift * (s - 1)).toFixed(1)}px) scale(${s.toFixed(3)})` : "";
    }
  });
  bar.addEventListener("pointerleave", () => { for (const el of parts()) el.style.transform = ""; });
}
magnify($("#dock"));

const PAGES = { "": [home, "Home"], notes: [notes, "Notes"], n: [reader, "Note"], w: [wiki, "Note"], review: [review, "Review"], graph: [graph, "Graph"], agents: [agents, "Agents"], services: [services, "Services"], images: [imagesPage, "Images"], settings: [settingsPage, "Settings"], s: [service, "Service"], a: [agentPage, "Agent"], t: [taskPage, "Task"] };
function route() { const [, pg = "", ...r] = location.hash.split("/"); return { pg: PAGES[pg] ? pg : "", arg: decodeURIComponent(r.join("/")) }; }
function render() {
  if (!D) return;
  if (cwdOpen) closeCwdPop(false);
  if (document.activeElement?.closest?.("#dockwrap, .crumb")) document.activeElement.blur(); // a floating dock folds after you pick a page; no ring left on the name
  graphStop?.(); graphStop = null; clearInterval(orchTimer); phoneClose?.();
  const { pg, arg } = route();
  // the canvas's layout stays on the canvas; leaving it from the dock keeps the browser in full screen
  if (pg !== "agents" && document.body.classList.contains("canvas-full")) { appFull ||= !!document.fullscreenElement; canvasFull(false, appFull); }
  if (pg !== "s" && document.body.classList.contains("svc-full")) svcFull(false);
  $("#crumb").textContent = pg === "a" ? S.background?.find((x) => x.key === arg)?.title || AGENT_NAME[S.agents.find((x) => x.key === arg)?.name]?.[0] || "Agent" : pg === "s" ? S.services.find((s) => s.id === arg)?.name || "Service" : PAGES[pg][1];
  document.body.classList.toggle("home", !pg);
  document.body.classList.toggle("app", pg === "s"); // an embedded app takes over the week strip's height
  document.body.classList.toggle("agents", pg === "agents" || pg === "a" || pg === "t");
  document.body.classList.toggle("canvas-page", pg === "agents"); // the canvas takes the whole screen: no header; the dock stays
  // the desktop's kept canvas (agents()): off it, nothing in it keeps the keyboard
  if (DESKTOP && pg !== "agents" && $("#canvas-host").contains(document.activeElement)) document.activeElement.blur();
  document.body.classList.toggle("desk-canvas", DESKTOP && !phoneMq.matches);
  if (pg !== "s") $("#svcbar").innerHTML = "";
  main.style.animation = "none"; main.offsetHeight; main.style.animation = "";
  topBar();
  PAGES[pg][0](arg);
  scheduleCanvasBottom();
}

let captureMode = "daily";
function initCaptureAgent() {
  const agentSel = $("#capture-agent");
  if (!agentSel) return;
  const runners = (S.runners || []).filter((r) => r.ready);
  const cur = agentSel.value;
  agentSel.innerHTML = (runners.length ? runners : S.runners || []).map((r) => `<option value="${esc(r.id)}" ${r.ready ? "" : "disabled"}>${esc(r.name)}${r.ready ? "" : " (not set up)"}</option>`).join("");
  if (cur && (S.runners || []).some((r) => r.id === cur)) agentSel.value = cur;
  agentSel.onchange = () => runOptions(false, "capture");
  const modelSel = $("#capture-model");
  if (modelSel) modelSel.onchange = () => runOptions(true, "capture");
  runOptions(false, "capture");
}
function setCaptureMode(mode) {
  captureMode = mode;
  const isAgent = mode === "agent";
  document.querySelectorAll(".capture-tabs button").forEach((b) => {
    const on = b.dataset.tab === mode;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
  $("#capture-agent-panel").hidden = !isAgent;
  $("#capture-hint").hidden = isAgent;
  $("#capture-text").placeholder = isAgent ? "What should the agent research and write up?" : "An idea, a link, a question";
  $("#capture-submit-btn span").textContent = isAgent ? "Send to agent" : "Save";
  if (isAgent) initCaptureAgent();
}

const ACTIONS = {
  ...CAL_ACTIONS, ...IMG_ACTIONS,
  prev: () => move(-1), next: () => move(1), go: (el) => { idx = Number(el.dataset.i); place(); },
  filter: (el) => { filter = el.dataset.k; notes(); },
  "card-show": (el) => { rvShown = el.dataset.id; rvRedraw(); },
  "card-yes": (el) => cardDo("answer", el.dataset.id, true), "card-no": (el) => cardDo("answer", el.dataset.id, false), "card-rm": (el) => cardDo("remove", el.dataset.id),
  trash: async (el) => {
    if (!(await askOk(`Delete "${el.dataset.p}"?`, "It goes to the vault's .trash folder.", "Delete note"))) return;
    try { await api("/api/trash", { path: el.dataset.p }); } catch (e) { return toast(e.message); }
    D = await api("/api"); toast("Moved to .trash"); location.hash = "#/notes";
  },
  cmdk: () => cmdkOpen(),
  "phone-more": (el) => ctxAt(el, [
    { label: "Search", ic: "search", run: () => cmdkOpen() },
    { label: "Capture", ic: "spark", run: () => ACTIONS.capture() },
    { label: "Notifications", ic: "bell", run: () => pushOn().catch((e) => toast(e.message || "Couldn't turn notifications on")) },
    "-",
    ...(S.services.length ? [{ label: "Services", ic: "services", run: () => { location.hash = "#/services"; } }] : []),
    { label: "Settings", ic: "settings", run: () => { location.hash = "#/settings"; } },
  ]),
  "start-day": async () => {
    const agent = (S.runners || []).find((r) => r.ready)?.id;
    if (!agent) return toast("No agent is ready: add one in Settings");
    try { const r = await api("/api/routine", { name: "morning", agent }); S = await api("/api/system"); location.hash = `#/t/${r.id}`; } catch (e) { toast(e.message); }
  },
  // A note into review: the card "What is X?", answered by the note's summary.
  enroll: async (el) => {
    try { const r = await api("/api/cards/add", { path: el.dataset.p }); D.cards = r.cards; toast(`In review: “${esc(r.card.q)}” comes back tomorrow`); } catch (e) { toast(e.message); }
    render();
  },
  routine: async (el) => {
    try {
      const r = await api("/api/routine", { name: el.dataset.k, ...runChoice() });
      S = await api("/api/system");
      if (route().pg === "agents") {
        orchMax = "";
        orchPanes = [{ kind: "task", id: r.id }]; orchActive = `task:${r.id}`;
        agentsBody(); orchPaint(true); toast("Routine started");
      } else location.hash = `#/t/${r.id}`;
    } catch (e) { toast(e.message); }
  },
  "cwd-open": async (el) => {
    const pane = el.dataset.pane || "";
    if (cwdOpen && cwdPaneKey === pane && lastCwdBtn === el) { closeCwdPop(); return; }
    document.querySelectorAll('[data-act="cwd-open"][aria-expanded]').forEach((b) => b.removeAttribute("aria-expanded"));
    cwdPaneKey = pane;
    lastCwdBtn = el;
    el.setAttribute("aria-expanded", "true");
    cwdOpen = true;
    cwdQuery = ""; cwdIdx = 0; cwdNotice = "";
    const cur = pane ? (orchPanes.find((p) => paneKey(p) === pane)?.cwd ?? orchCwd) : orchCwd;
    paintCwdPop();
    const inp = $("#cwd-q"); if (inp) { inp.value = ""; inp.focus(); }
    placeCwdPop(el);
    await loadCwdBrowser(cur || "~/dev", true);
    if (cwdOpen) {
      placeCwdPop(el);
      $("#cwd-q")?.focus();
    }
  },
  "cwd-close": () => closeCwdPop(),
  "cwd-clear": () => {
    cwdQuery = ""; cwdIdx = 0; cwdNotice = "";
    const inp = $("#cwd-q"); if (inp) { inp.value = ""; inp.focus(); }
    paintCwdPop();
  },
  "cwd-nav": (el) => cwdGo(el.dataset.path ?? "~/dev"),
  "cwd-pick": (el) => pickCwd(el.dataset.path ?? ""),
  "orch-role": (el) => {
    orchRole = el.dataset.role;
    el.parentElement.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === el));
    const row = ORCH_ROLES.find(([k]) => k === orchRole) || ORCH_ROLES[0];
    const inp = $("#run-prompt"); if (inp) { inp.placeholder = row[2]; inp.focus(); }
  },
  "orch-extra": (el) => {
    const id = el.dataset.id;
    if (orchExtra.has(id)) orchExtra.delete(id); else orchExtra.add(id);
    renderMultiChips();
  },
  "orch-deck-toggle": (el) => {
    orchDeckOpen = !orchDeckOpen;
    $("#run")?.classList.toggle("open", orchDeckOpen);
    document.querySelectorAll('[data-act="orch-deck-toggle"]').forEach((b) => b.classList.toggle("on", orchDeckOpen));
    if (!orchDeckOpen && el) el.blur();
  },
  "cv-canvases": (el) => canvasesMenu(el),
  "orch-deck-show": () => deckShow(),
  "orch-vault-note": () => openVaultNotes(),
  "note-ask": (el) => askAgent(el.dataset.p),
  // Ask the vault: an agent on the canvas answers from the notes, says which, and looks it up when they don't have it.
  // The question comes back as a review card: the agent adds it to Review.md once it has answered.
  "vault-ask": (el) => {
    const q = (el?.dataset?.q ?? query).trim();
    if (!q) return $("#search")?.focus();
    agentOnCanvas(`My question: ${q}\n\nAnswer it from this vault's notes first: search them (titles and text) and cite the ones you used as [[links]]. If the vault doesn't have it, say so, look it up, answer, and ask me whether to save what you found as a note (following AGENTS.md). Answer in the language of my question.\n\nOnce you have answered, add my question as a review card, so it comes back to me in a few days: one line at the end of ${D.cardsFile || "Review.md"} at the vault root (create the file if it's missing): \`- <my question, short> :: <your answer in one or two plain sentences> [[<the note it comes from, if any>]]\`. If that question is already there, replace its line.`);
  },
  // Save as a note: a link or a few lines (what you just learned) become a note, filed by an agent following AGENTS.md.
  "vault-save": async () => {
    const q = query.trim();
    if (!q) return $("#search")?.focus();
    try {
      const r = await api("/api/note/agent", { topic: q });
      query = ""; if (route().pg === "notes") notes();
      toast(`An agent is writing the note · <a href="#/t/${esc(r.id)}">See it</a>`);
    } catch (e) { toast(e.message); }
  },
  // Check a deduced note: an agent compares it with its source, fixes it and marks it confirmed.
  "vault-check": (el) => {
    const n = D.notes.find((x) => x.path === el.dataset.p);
    if (n) agentOnCanvas(`Check the note [[${nameOf(n.path)}]] (${n.path}): its confidence is "${n.confidence}", written by deduction and never confirmed. Compare what it says with its source (the code, the database, the documents it cites), fix what's wrong, and once it's confirmed update its confidence and date as AGENTS.md says. Tell me what changed. Answer in the language of the note.`);
  },
  // Write a missing note: an agent writes it from the notes that already link it.
  "vault-write": async (el) => {
    try {
      const r = await api("/api/note/agent", { topic: `${el.dataset.t}: the vault links [[${el.dataset.t}]] ${el.dataset.n} times but the note doesn't exist yet. Read the notes that link it first, then write it from what they say` });
      toast(`An agent is writing "${esc(el.dataset.t)}" · <a href="#/t/${esc(r.id)}">See it</a>`);
    } catch (e) { toast(e.message); }
  },
  "note-canvas": (el) => noteToCanvas(el.dataset.p),
  // Graph: click a note to focus it (again: open it), how far around it, what depends on it, the layout.
  "gm-focus": (el) => {
    const id = el.dataset.id, n = D.notes.find((x) => nameOf(x.path) === id);
    location.hash = id === route().arg.split("/")[0] && n ? noteHref(n.path) : `#/graph/${encodeURIComponent(id)}`;
  },
  "gm-depth": (el) => { gDepth = +el.dataset.d; gImpact = false; graph(route().arg); },
  "gm-impact": () => { gImpact = !gImpact; graph(route().arg); },
  "gm-link": (el) => {
    const m = gmModel(), me = m.byId.get(route().arg.split("/")[0]), x = m.byId.get(el.dataset.id);
    if (!me || !x) return;
    const common = [...me.nb].filter((z) => x.nb.has(z)).map((z) => `[[${z.id}]]`).join(", ");
    agentOnCanvas(`[[${me.id}]] and [[${x.id}]] don't link each other but both link ${common}. Read the two notes: if they really relate, add a [[${x.id}]] link in [[${me.id}]] where it fits (and the other way, if it makes sense), following AGENTS.md. If they don't, say so and change nothing. Answer in the language of the notes.`);
  },
  "gm-explain": () => {
    const [a, b] = route().arg.split("/"), m = gmModel(), p = m.byId.get(a) && m.byId.get(b) && gmPath(m.byId.get(a), m.byId.get(b));
    if (p) agentOnCanvas(`In this vault [[${a}]] connects to [[${b}]] through ${p.map((x) => `[[${x.id}]]`).join(" → ")}. Read those notes and explain in a few sentences how one leads to the other, and anything in between I should know. Answer in the language of the notes.`);
  },
  "gm-lane": (el) => { const l = +el.dataset.l; gShow.has(l) ? gShow.delete(l) : gShow.add(l); graph(route().arg); },
  "gm-mode": (el) => { gMode = el.dataset.m; graph(route().arg); },
  "gm-ask": () => {
    const me = gmModel().byId.get(route().arg);
    if (!me) return;
    const down = gmReach(me, 2, DOWN), ring = (h) => [...down].filter(([, d]) => d === h).map(([x]) => `[[${x.id}]]`).join(", ") || "none";
    agentOnCanvas(`I'm thinking of changing [[${me.id}]] (${me.n.type || "a note"}). In this vault these notes link to it and may depend on it:\n- directly: ${ring(1)}\n- through those: ${ring(2)}\n\nRead [[${me.id}]] and those notes, then tell me what would break or need changing if it changed, and what to check first. The list comes from links between notes, which have no direction, so say which ones don't really depend on it. Answer in the language of the notes.`);
  },
  "focus-done": async (el) => {
    el.classList.add("ticking");
    try { const r = await api("/api/focus/done", { text: el.dataset.t }); setTimeout(() => { D.focus = r.focus; tdRender(true); }, 180); } catch (e) { el.classList.remove("ticking"); toast(e.message); }
  },
  "td-done": (el) => { const t = tdAll().find((x) => x.id === el.dataset.id); if (!t) return; el.classList.add("ticking"); setTimeout(() => tdSave(t.id, { done: !t.done }), 180); },
  "td-edit": (el) => { tdOpen = el.dataset.id; tdRender(true); $(".td-edit .td-title")?.focus(); },
  "td-move": (el) => tdSave(el.dataset.id, { due: addDays(D.today, Number(el.dataset.d)) }),
  "td-set": (el) => { const id = el.closest(".td-edit")?.dataset.id; if (id) tdSave(id, el.dataset.f === "prio" ? { prio: !!el.dataset.v } : { [el.dataset.f]: el.dataset.v, ...(el.dataset.f === "due" && !el.dataset.v ? { time: "" } : {}) }); },
  "td-pick": (el) => { const i = el.parentElement.querySelector("input"); try { i.showPicker(); } catch { i.focus(); } },
  "td-more": () => { tdMore = !tdMore; tdRender(true); },
  "td-agent": (el) => { const t = tdAll().find((x) => x.id === el.dataset.id); if (t) agentOnCanvas(`A task from my to-do list: ${t.text}${t.note ? `\n\nNotes:\n${t.note}` : ""}\n\nWork on it in this vault; tell me first, in two lines, what you will do.`); },
  "td-del": async (el) => {
    const t = tdAll().find((x) => x.id === el.dataset.id);
    if (!t) return;
    tdOpen = "";
    try { const r = await api("/api/todos/delete", { id: t.id }); D.todos = r.todos; tdGone = t; tdRender(true); toast(`Deleted "${esc(t.text)}" · <button type="button" class="toast-act" data-act="td-undo">Undo</button>`); }
    catch (e) { toast(e.message); }
  },
  // Undo a delete: the task comes back with its date, repeat, time, importance and note (as a new line at the end).
  "td-undo": async () => {
    const t = tdGone;
    if (!t) return;
    tdGone = null;
    try {
      const r = await api("/api/todos/add", { text: t.text });
      await tdSave(r.todo.id, { text: t.text, due: t.due, time: t.time, repeat: t.repeat, prio: t.prio, note: t.note });
    } catch (e) { toast(e.message); }
  },
  "home-agent": (el) => toCanvas(() => ACTIONS["orch-sel"]({ dataset: { kind: el.dataset.kind, id: el.dataset.id } })),
  "orch-map": () => { orchMapOpen = !orchMapOpen; saveCanvas(); drawMap(); paintHud($("#orch-hud"), orchMode === "free" && !orchMax); },
  "term-new-pane": () => newTermPane(),
  "term-launch-app": async (el) => {
    const key = el.dataset.key;
    const p = orchPanes.find((x) => paneKey(x) === key);
    const cwd = p?.cwd || $("#run-cwd")?.value || orchCwd;
    const terminal = p?.emulator || prefTerm || "ghostty";
    try {
      const res = await api("/api/terminal/open", { terminal, shell: p?.shell || prefShell || undefined, cwd });
      toast(res.fallback ? `${res.terminal} (fallback) opened in ${cwdLabel(res.cwd)}` : `${res.terminal} opened in ${cwdLabel(res.cwd)}`);
    } catch (e) {
      toast(e.message);
    }
  },
  "orch-mode": (el) => {
    if (orchMax && orchMode === "free" && (el.dataset.m || el.dataset.mode) === "free") return toggleMax(orchMax);
    orchMode = (el.dataset.m || el.dataset.mode) === "free" ? "free" : "tile";
    orchMax = "";
    document.querySelectorAll('[data-act="orch-mode"]').forEach((b) => b.classList.toggle("on", (b.dataset.m || b.dataset.mode) === orchMode));
    if (orchMode === "free") orchPanes.forEach(ensurePaneRect);
    orchSigs.clear();
    agentsBody();
    if (orchMode === "free" && orchPanX === 24 && orchPanY === CANVAS_TOP && orchZoom === 1) fitCanvasView();
  },
  "draw-card": (el) => (drawing?.kind === el.dataset.kind ? endDraw() : drawCard(el.dataset.kind)),
  "orch-bg-menu": (el) => ctxAt(el, bgItems()),
  "orch-theme-menu": (el) => ctxAt(el, canvasThemeMenuItems()),
  "orch-svc-menu": (el) => ctxAt(el, serviceItems()),
  "orch-bg": (el) => setCanvasBg(el.dataset.bg || el.dataset.v),
  "set-canvas-bg": (el) => { setCanvasBg(el.dataset.v); if (route().pg === "settings") settingsPage(); },
  "orch-dir": () => {
    orchDir = orchDir === "cols" ? "rows" : "cols";
    orchSigs.clear();
    agentsBody();
  },
  "orch-arrange": () => arrangeCanvasPanes(),
  "orch-fit": () => fitCanvasView(),
  "orch-zoom": (el) => {
    const d = Number(el.dataset.d || 0);
    const canvas = $("#orch-canvas");
    const r = canvas ? canvas.getBoundingClientRect() : { width: 800, height: 600 };
    const cx = r.width / 2, cy = r.height / 2, v = viewGoal();
    // steps by a factor (±15%), so a click zooms as much at 30% as at 200%; 0 is back to 100%
    const k = d ? clampZoom(v.z * Math.exp(d)) : 1;
    glideView(cx - (cx - v.x) * (k / v.z), cy - (cy - v.y) * (k / v.z), k, 260);
  },
  "orch-del-sel": () => deleteSelectedPanes(),
  "orch-tool": (el) => {
    orchTool = el.dataset.tool || "select";
    const canvas = $("#orch-canvas");
    if (canvas) {
      canvas.classList.toggle("tool-pan", orchTool === "pan");
      canvas.classList.toggle("tool-select", orchTool === "select");
    }
    const hud = $("#orch-hud");
    if (hud) {
      hud.querySelectorAll("button[data-act='orch-tool']").forEach((b) => b.classList.toggle("on", b.dataset.tool === orchTool));
    }
  },
  "orch-swap": (el) => {
    const k = el.dataset.key, idx = orchPanes.findIndex((p) => paneKey(p) === k);
    if (idx < 0 || orchPanes.length < 2) return;
    const nextIdx = (idx + 1) % orchPanes.length;
    const tmp = orchPanes[idx]; orchPanes[idx] = orchPanes[nextIdx]; orchPanes[nextIdx] = tmp;
    orchSigs.clear();
    orchPaint(true);
  },
  "canvas-full": () => canvasFull(),
  "app-full": () => appFullToggle(),
  "orch-collapse": (el) => {
    const p = orchPanes.find((x) => paneKey(x) === el.dataset.key);
    if (!p) return;
    if (orchMode !== "free" || orchMax) return toast("Minimize works on the free canvas");
    foldPane(p, () => {
      p.collapsed = !p.collapsed;
      if (p.doneAt) p.keep = true; // looked at: it stays until closed by hand
      saveCanvas(); orchSigs.clear(); orchPaint(true);
    });
  },
  "pane-tui": (el) => {
    const p = orchPanes.find((x) => paneKey(x) === el.dataset.key);
    if (!p) return;
    const agent = p.kind === "task" ? el.dataset.agent : S.runners?.find((r) => r.process === el.dataset.agent)?.id;
    delete p.cwd; // the server takes the folder from the session
    paneToTui(p, p.kind === "task" ? { task: p.id, agent } : { key: p.id, agent });
  },
  "link-del": (el) => {
    const i = Number(el.dataset.i);
    if (i >= 0 && i < orchLinks.length) {
      orchLinks.splice(i, 1);
      saveCanvas();
      orchSigs.clear();
      orchPaint(true);
      toast("Link removed");
    }
  },
  "orch-sketch": () => setSketch(!sketchOn),
  "sketch-tool": (el) => { sketchApi?.setActiveTool({ type: el.dataset.tool }); paintSketchBar(el.dataset.tool); },
  "sketch-color": (el) => sketchPaint({ strokeColor: el.dataset.c }),
  // Home's agent row opens its session on the canvas (as a TUI when idle) or brings it into view; it never replaces a card.
  "orch-sel": (el) => {
    askWaitNotify(el.dataset.id);
    const item = { kind: el.dataset.kind, id: el.dataset.id }, k = paneKey(item);
    showCanvasOf((p) => paneKey(p) === k);
    if (orchPanes.some((p) => paneKey(p) === k)) return focusPane(k);
    if (openTui(item)) return;
    addPane(item);
  },
  "open-diff": (el) => {
    const t = allPanes().find((x) => x.kind === "terminal" && x.id === el.dataset.id);
    if (t) openDiffCard(t);
  },
  "orch-max": (el) => toggleMax(el.dataset.key),
  "note-design": (el) => noteDesign(el, el.dataset.key),
  "orch-unpin": async (el) => {
    const k = el.dataset.key;
    if (!(await closeLiveOk([k]))) return;
    orchMax = "";
    const pane = orchPanes.find((p) => paneKey(p) === k);
    if (pane && pane.kind === "terminal") termClose(pane.id);
    orchPanes = orchPanes.filter((p) => paneKey(p) !== k);
    orchSelected.delete(k);
    updateSelectionUI();
    if (orchActive === k) orchActive = orchPanes[0] ? paneKey(orchPanes[0]) : "";
    saveCanvas();
    orchSigs.clear();
    agentsBody();
    orchPaint(true);
  },
  open: async (el) => {
    try { await api("/api/open", { via: el.dataset.via, key: el.dataset.key, task: el.dataset.task }); toast(`Opening in ${el.dataset.via}`); } catch (e) { toast(e.message); }
  },
  effort: (el) => el.parentElement.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b === el); b.setAttribute("aria-checked", b === el); }),
  "avatar-remove": async (el) => { await api("/api/avatar", { agent: el.dataset.id, remove: true }).catch((e) => toast(e.message)); S = await api("/api/system"); settingsPage(); },
  "set-theme": (el) => { setTheme(el.dataset.v, true); if (route().pg === "settings") settingsPage(); },
  "set-art": (el) => { cardArt = el.dataset.v; try { localStorage.setItem(ART_KEY, cardArt); } catch {} settingsPage(); toast(`Card art: ${el.textContent}`); },
  "set-ui": (el) => { setUi(el.dataset.v); toast(`Interface: ${el.textContent}`); },
  "ui-toggle": () => { setUi(uiMode === "minimal" ? "classic" : "minimal"); toast(`Interface: ${uiMode === "minimal" ? "Minimal" : "Classic"}`); },
  "cycle-art": () => { cardArt = asciiCards() ? "images" : "ascii"; try { localStorage.setItem(ART_KEY, cardArt); } catch {} place(); toast(`Card art: ${cardArt === "ascii" ? "ASCII" : "Images"}`); },
  stop: async (el) => { await api("/api/task/stop", { id: el.dataset.id }).catch(() => {}); toast("Stopping…"); S = await api("/api/system"); if (route().pg === "agents") { agentsBody(); orchPaint(true); } },
  pinsync: async (el) => {
    el.disabled = true; el.textContent = "Syncing…";
    try {
      const p = await api("/api/pinterest/sync", {});
      toast(p.status === "ok" ? `${p.images.length} images in the cache` : p.error || "Sync failed");
    } catch (e) { toast(e.message); }
    [D, S] = await Promise.all([api("/api"), api("/api/system")]); render();
  },
  reload: () => { const f = $("#svcf"); f.src = f.src; },
  "svc-full": () => svcFull(),
  "svc-deploy": async (el) => {
    const { service, app, action, kind } = el.dataset;
    el.disabled = true;
    if (action === "deploy") el.textContent = "Deploying…";
    try {
      const r = await api("/api/deploy", { service, app, action, kind });
      toast(r.output ? `${action === "restart" ? "Restarted" : "Deploy triggered"}: ${r.output}` : `${action === "restart" ? "Restart" : "Deploy"} triggered`);
    } catch (e) { toast(e.message); }
    S = await api("/api/system");
    if (route().pg === "services") services();
  },
  "svc-refresh": async (el) => {
    el.disabled = true;
    try { await api("/api/deploy", { refresh: true }); } catch {}
    S = await api("/api/system");
    if (route().pg === "services") services();
  },
  capture: () => {
    setCaptureMode("daily");
    initCaptureAgent();
    $("#capture-day").textContent = D?.today || "";
    $("#capture").showModal();
    $("#capture-text").focus();
  },
  "capture-tab": (el) => setCaptureMode(el.dataset.tab),
  "capture-save": async () => {
    const ta = $("#capture-text");
    const text = ta.value.trim();
    if (!text) return;
    if (captureMode === "agent") {
      const { agent, model, effort } = runChoice("capture");
      ta.value = "";
      $("#capture").close();
      try {
        const res = await api("/api/note/agent", { topic: text, agent, model, effort });
        const taskId = res?.id || res?.taskId;
        if (taskId) {
          toast(`<a href="#/t/${esc(taskId)}">Agent dispatched: "${esc(text)}"</a>`);
          if (route().pg === "agents") {
            orchPanes.push({ kind: "task", id: taskId });
            orchActive = `task:${taskId}`;
            saveCanvas();
            S = await api("/api/system");
            agentsBody();
            orchPaint(true);
          } else {
            location.hash = `#/t/${encodeURIComponent(taskId)}`;
          }
        } else {
          toast(`Agent dispatched: "${text}"`);
        }
      } catch (e) {
        toast(`Dispatch failed: ${e.message}`);
      }
    } else {
      ta.value = "";
      $("#capture").close();
      await api("/api/capture", { text });
      toast("Captured in the daily note");
      D = await api("/api");
      if (!route().pg) home();
      topBar();
    }
  },
  "quota-retry": (el) => retryTask(el.dataset.task, el.dataset.model, el.dataset.pane, { agent: el.dataset.agent, prompt: el.dataset.prompt, effort: el.dataset.effort }),
  "quota-retry-sel": (el) => {
    const sel = el.parentElement?.querySelector(".quota-model-sel");
    retryTask(el.dataset.task, sel?.value, el.dataset.pane, { agent: el.dataset.agent, prompt: el.dataset.prompt, effort: el.dataset.effort });
  },
};
document.addEventListener("click", (e) => {
  if (e.target.closest("a[target]")) return;
  if (cwdOpen && !e.target.closest("#cwd-pop") && !e.target.closest('[data-act="cwd-open"]')) {
    closeCwdPop();
  }
  if (!e.target.closest("#dockwrap") || e.target.closest("#dock a")) $("#dockwrap")?.classList.remove("open");
  const el = e.target.closest("[data-act]");
  if (el) { e.preventDefault(); ACTIONS[el.dataset.act]?.(el); return; }
  const res = e.target.closest(".ev.result");
  if (res && !getSelection().toString()) res.classList.toggle("open");
  const side = e.target.closest(".card.side");
  if (side) { e.preventDefault(); idx = Number(side.dataset.i); place(); }
});
document.addEventListener("input", (e) => { if (e.target.id === "search") { query = e.target.value; grid(); } });
$("#capture-text").addEventListener("keydown", async (e) => {
  if (e.key !== "Enter" || e.shiftKey) return;
  e.preventDefault();
  ACTIONS["capture-save"]();
});
document.querySelectorAll("dialog").forEach((d) => {
  d.addEventListener("click", (e) => {
    if (e.target === d) {
      const r = d.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
    }
  });
});
$("#dock-pill")?.addEventListener("click", () => {
  $("#dockwrap")?.classList.toggle("open");
});
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k" && !(route().pg === "agents" && e.target.closest("input, textarea, [contenteditable]"))) { e.preventDefault(); cmdkOpen(); return; }
  if (e.key === "Escape" && cwdOpen) { e.preventDefault(); closeCwdPop(); return; }
  if (e.key === "Escape" && calDay && !document.querySelector("dialog[open]")) { calDay = ""; calRender(); return; }
  if (e.key === "Escape" && document.body.classList.contains("svc-full")) { svcFull(false); return; }
  if (e.key === "Escape" && route().pg === "agents" && !document.querySelector("dialog[open]") && !inCanvasCardFocus()) {
    if (orchSelected.size > 0 || orchSketchSelected.size > 0) {
      orchSelected.clear();
      orchSketchSelected.clear();
      updateSelectionUI();
      return;
    }
    if (orchMax) { e.preventDefault(); toggleMax(orchMax); return; }
    if (document.body.classList.contains("canvas-full")) {
      e.preventDefault();
      canvasFull(false);
      return;
    }
  }
  const macBackspace = e.key === "Backspace" && !e.ctrlKey && !e.metaKey && !e.altKey && /Mac/i.test(navigator?.platform || navigator?.userAgent || "");
  const sketchDel = orchSketchSelected.size > 0 && (e.key === "Delete" || (e.key === "Backspace" && !e.ctrlKey && !e.metaKey && !e.altKey));
  if (((e.key === "Delete" && orchSelected.size > 0) || (macBackspace && orchSelected.size > 0) || sketchDel) && route().pg === "agents" && !orchMax && !document.querySelector("dialog[open]")) {
    if (!sketchOn && !e.target.closest("input, textarea, select, [contenteditable], .xterm")) {
      e.preventDefault();
      deleteSelectedPanes();
      return;
    }
  }
  // ←/→ walk the dock's pages, also from an empty text field (Home and Notes focus theirs on open; there the arrows move
  // nothing), never from the canvas's fields or a terminal. The Classic Home's carousel keeps them for its cards.
  if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !cwdOpen && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !document.querySelector("dialog[open]")
    && (!e.target.closest("input, textarea, select, [contenteditable]") || (e.target.matches("textarea, input:is(:not([type]), [type=text], [type=search])") && !e.target.value && !e.target.closest(".orch-shell, #cwd-pop")))) {
    e.preventDefault();
    const d = e.key === "ArrowLeft" ? -1 : 1;
    if (!route().pg && $("#car")) move(d); else dockStep(d);
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
  const { pg } = route();
  if (sketchOn) return; // letters are Excalidraw's tools (Esc is handled first, below bindSketchClicks)
  if (pg === "agents" && (e.key === "d" || e.key === "D") && orchMode === "free" && !orchMax) { e.preventDefault(); setSketch(true); return; }
  if (pg === "agents" && orchMode === "free" && !orchMax) {
    if (e.key === "h") { e.preventDefault(); ACTIONS["orch-tool"]({ dataset: { tool: "pan" } }); return; }
    if (e.key === "s") { e.preventDefault(); ACTIONS["orch-tool"]({ dataset: { tool: "select" } }); return; }
    if (e.key === "b" || e.key === "B") { e.preventDefault(); cycleCanvasBg(); return; }
    if (e.key === "m" || e.key === "M") { e.preventDefault(); ACTIONS["orch-map"](); return; }
  }
  if (e.key === "c" || e.key === "C") { e.preventDefault(); ACTIONS.capture(); }
  if (e.key === "v" || e.key === "V") { e.preventDefault(); ACTIONS["ui-toggle"](); }
  if (e.key === "f" || e.key === "F") { e.preventDefault(); appFullToggle(); }
  if (e.key === "/" && pg !== "agents") { e.preventDefault(); cmdkOpen(); }
  if (pg === "graph" && route().arg) {
    if (e.key === "1" || e.key === "2" || e.key === "3") { gDepth = +e.key; gImpact = false; graph(route().arg); }
    if (e.key === "Escape") location.hash = "#/graph";
  }
  const card = pg === "review" && due()[0];
  if (card) {
    if (e.key === " " && rvShown !== card.id) { e.preventDefault(); rvShown = card.id; review(); }
    if (rvShown === card.id && (e.key === "1" || e.key === "2")) cardDo("answer", card.id, e.key === "2");
  }
});
// Swipe on the carousel (pointer + touch).
let x0 = null, touchStartX = null, touchStartY = null;
document.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "touch") return;
  x0 = e.target.closest("#car") ? e.clientX : null;
});
document.addEventListener("pointerup", (e) => {
  if (e.pointerType === "touch") return;
  if (x0 !== null && Math.abs(e.clientX - x0) > 60) move(e.clientX < x0 ? 1 : -1);
  x0 = null;
});
document.addEventListener("touchstart", (e) => {
  if (e.target.closest("#car")) {
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }
}, { passive: true });
document.addEventListener("touchend", (e) => {
  if (touchStartX !== null && touchStartY !== null && e.changedTouches?.length) {
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    touchStartX = null; touchStartY = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) move(dx < 0 ? 1 : -1);
  }
}, { passive: true });
document.addEventListener("touchcancel", () => {
  touchStartX = null; touchStartY = null;
}, { passive: true });
window.addEventListener("resize", () => { if (cwdOpen) placeCwdPop(lastCwdBtn); });

addEventListener("hashchange", render);
async function vault() { D = await api("/api"); }
async function system() { S = await api("/api/system"); notifyWaiting(); }
// Live: system every 10 s (agents, services), vault when you come back to the tab and every minute.
setInterval(async () => {
  await system(); topBar();
  const { pg } = route();
  if (!pg) { tiles(); tdSide(); }
  else if (pg === "agents" && !cwdOpen && !document.activeElement?.closest?.(".orch-talk, .orch-sticky-wrap")) agentsBody();
  else if (pg === "services") services();
}, 10000);
setInterval(async () => { await vault(); topBar(); if (!route().pg) { tiles(); tdRender(); tdSide(); } }, 60000); // Tasks.md edited in Obsidian shows up
// (the to-do list redraws unless you're typing in it: a draft survives switching windows)
addEventListener("focus", async () => { await vault(); topBar(); const { pg } = route(); if (!pg) uiMode === "minimal" ? (tdRender(), tdSide()) : home(); else if (pg === "notes") grid(); });
setInterval(clock, 1000);
clock();
Promise.all([vault(), system()]).then(render);

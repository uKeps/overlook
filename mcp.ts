// Overlook native MCP server (JSON-RPC 2.0 over stdio, zero external dependencies).
// Launched via `overlook mcp` by Claude Code (--mcp-config), Antigravity (integrations/agy/mcp_config.json), or any MCP client.
// When running inside a canvas terminal (OVERLOOK_URL, OVERLOOK_PANE, OVERLOOK_TOKEN set), exposes the full canvas toolset;
// outside a canvas terminal, exposes only standalone vault & todo tools so global plugins stay quiet and useful everywhere.
import { resolve } from "node:path";

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;
type ToolDef = { name: string; description: string; inputSchema: Record<string, any> };
type McpContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
type ToolResult = { content: McpContent[]; isError?: boolean };

export type McpConfig = {
  url?: string;
  from?: string;
  token?: string;
  fetchFn?: FetchFn;
};

const CANVAS_INSTRUCTIONS = [
  "You are connected to an Overlook canvas via the `overlook` MCP server.",
  "1. Start with `canvas_list` to see your own card, wired agents (with live run/wait/done state), wired notes, wired browsers, and whether an Excalidraw sketch exists.",
  "2. Browser: always open dev servers/previews with `browser_open` (the user sees the same card). Run `browser_snapshot` first to get `@e1/@e2` refs before clicking or filling; use `browser_screenshot` to inspect visuals.",
  "3. Notes: prefer `note_edit` over `note_write` to avoid overwriting user edits; pass `name` and `color` to `note_create` for a stable title.",
  "4. Agent comms: check `canvas_list` before spawning; use `agent_ask` for request/reply, `agent_send` for fire-and-forget/batch/raw shell keys, `agent_connect` to wire cards together, and `agent_done` when your delegated task finishes.",
  "5. Excalidraw whiteboard: if `canvas_list` or context shows a sketch (especially freehand strokes), call `sketch_snapshot` to visually see what the user drew! Use `sketch_draw` (Mermaid OR declarative shapes/arrows/frames/card-annotations with a `group` tag) whenever a diagram or visual callout explains better than prose.",
].join("\n");

const STANDALONE_TOOLS: ToolDef[] = [
  {
    name: "vault_search",
    description: "Search notes in the Overlook Obsidian vault by keywords (accents and case ignored). Returns matching paths, titles, and snippets.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search terms (all terms must match)." },
        limit: { type: "integer", description: "Max results to return (default 15, max 30)." },
      },
      required: ["query"],
    },
  },
  {
    name: "vault_read",
    description: "Read the raw Markdown content of any note in the Overlook vault by its relative path (from vault_search or canvas_list).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative path inside the vault, e.g. '6 Projects/App.md'." },
      },
      required: ["path"],
    },
  },
  {
    name: "todo_list",
    description: "List today's and open to-dos from Overlook Tasks.md.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "todo_add",
    description: "Add a natural-language to-do to Overlook Tasks.md (supports dates, times, repeats, e.g. 'pay server on the 15th every month').",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", description: "To-do description with optional date/time/repeat." } },
      required: ["text"],
    },
  },
];

const CANVAS_TOOLS: ToolDef[] = [
  {
    name: "canvas_list",
    description: "List your own card, all wired agents/terminals (with live state: run/wait/done/idle, foreground agent, cwd, relation), wired notes (sticky & vault), wired browser cards, and Excalidraw sketch status. Always call this first before messaging, spawning, or interacting.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "agent_send",
    description: "Send a message or command to one or more wired agent/terminal cards. Supports single target (`to` + `message`), parallel `batch` (`{ card: message }`), and `raw: true` for interactive menus/keys/Ctrl-C (`\\n`, `\\t`, `\\e`, `\\x03`).",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Target card ID or unique part of its name (omit when using `batch`)." },
        message: { type: "string", description: "Message or shell command to send." },
        batch: { type: "object", additionalProperties: { type: "string" }, description: "Send to multiple cards in parallel: map of card ID/name -> message." },
        raw: { type: "boolean", description: "Send raw terminal bytes without wrapper (supports \\n, \\t, \\e, \\x03)." },
      },
    },
  },
  {
    name: "agent_ask",
    description: "Send a prompt to a wired agent or shell card and wait for its reply (via `agent_done`/`agent_send` back, or shell command completion) up to `timeout_sec`. Prefer this for questions or bounded tasks; if it times out, do not re-send blindly — call `agent_read`.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Target card ID or unique part of its name." },
        prompt: { type: "string", description: "Prompt or command to send." },
        timeout_sec: { type: "integer", description: "Max seconds to wait (default 90, max 600)." },
      },
      required: ["to", "prompt"],
    },
  },
  {
    name: "agent_read",
    description: "Read the current terminal screen and recent scrollback of a wired agent or shell card.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Target card ID or unique part of its name." },
        lines: { type: "integer", description: "Number of lines to read (default 60, max 400)." },
      },
      required: ["to"],
    },
  },
  {
    name: "agent_spawn",
    description: "Open a new agent or shell card wired to yours on the canvas (starts immediately on the server). Omit `agent` to see available agent IDs. Give spawned agents a clear `name` and self-contained `prompt`; pass `worktree` (true for auto branch or a branch name like 'feat/foo') when parallel agents edit the same git repo so they never mix edits.",
    inputSchema: {
      type: "object",
      properties: {
        agent: { type: "string", description: "Agent ID (e.g. 'claude', 'agy') or 'shell'. Omit to list available agents." },
        prompt: { type: "string", description: "Self-contained initial task for the spawned agent." },
        cwd: { type: "string", description: "Working directory (defaults to your current cwd)." },
        name: { type: "string", description: "Custom display name for the spawned card." },
        worktree: { oneOf: [{ type: "boolean" }, { type: "string" }], description: "Isolate the spawned card in a sibling git worktree: true for an auto branch, or a branch name (e.g. 'feat/api')." },
      },
    },
  },
  {
    name: "agent_connect",
    description: "Wire two cards in your reachable canvas tree together (e.g. agent↔agent, note↔agent, browser↔agent) so they can collaborate directly.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "First card ID, key, or name ('me' for yourself)." },
        to: { type: "string", description: "Second card ID, key, or name." },
      },
      required: ["from", "to"],
    },
  },
  {
    name: "agent_done",
    description: "Mark your delegated task finished: sends your summary to the card that spawned you and folds your card on the canvas.",
    inputSchema: {
      type: "object",
      properties: {
        summary: { type: "string", description: "Concise summary of what was completed and verified." },
      },
    },
  },
  {
    name: "card_close",
    description: "Close a card that YOU opened (`agent_spawn`, `browser_open`, or `note_create`) once its work is done; removes its Overlook-created git worktree when clean (dirty worktrees stay safe on disk).",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "Card ID, key, or note name to close." },
      },
      required: ["target"],
    },
  },
  {
    name: "note_create",
    description: "Create a sticky note on the canvas wired to your card. Pass `name` to pin a stable title and `color` to color-code plans, bugs, or decisions.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Markdown content of the note." },
        name: { type: "string", description: "Pinned display title that stays stable even if content changes." },
        color: { type: "string", enum: ["sand", "yellow", "green", "blue", "violet", "rose"], description: "Note accent color." },
      },
      required: ["text"],
    },
  },
  {
    name: "note_read",
    description: "Read a wired sticky or vault note with line numbers.",
    inputSchema: {
      type: "object",
      properties: {
        note: { type: "string", description: "Note key, name, or partial path (from canvas_list)." },
        start_line: { type: "integer", description: "1-based start line (default 1)." },
        max_lines: { type: "integer", description: "Max lines to read (default 200, max 500)." },
      },
      required: ["note"],
    },
  },
  {
    name: "note_edit",
    description: "Surgically replace a substring inside a wired sticky or vault note without overwriting the rest. Preferred over `note_write` for existing notes.",
    inputSchema: {
      type: "object",
      properties: {
        note: { type: "string", description: "Note key, name, or partial path." },
        old_text: { type: "string", description: "Exact substring to replace." },
        new_text: { type: "string", description: "Replacement text." },
        replace_all: { type: "boolean", description: "Replace all occurrences (default false; errors if ambiguous)." },
      },
      required: ["note", "old_text", "new_text"],
    },
  },
  {
    name: "note_write",
    description: "Replace or append (`append: true`) text on a wired sticky or vault note.",
    inputSchema: {
      type: "object",
      properties: {
        note: { type: "string", description: "Note key, name, or partial path." },
        text: { type: "string", description: "New Markdown content or text to append." },
        append: { type: "boolean", description: "Append to the end instead of replacing (default false)." },
      },
      required: ["note", "text"],
    },
  },
  {
    name: "browser_open",
    description: "Open a URL in a browser card on the canvas (visible to both you and the user). Always use this for dev servers, previews, or docs instead of asking the user to open links.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "HTTP(S) URL or localhost:port to open." },
        card: { type: "string", description: "Existing wired browser card ID/name to navigate (optional)." },
        new_card: { type: "boolean", description: "Force opening a new browser card even if one is already wired." },
        name: { type: "string", description: "Optional title for a new browser card." },
        width: { type: "integer", description: "Optional card width in px (e.g. 390 for mobile)." },
        height: { type: "integer", description: "Optional card height in px (e.g. 844 for mobile)." },
      },
      required: ["url"],
    },
  },
  {
    name: "browser_snapshot",
    description: "Get a compact accessibility tree of visible interactive elements with refs (`@e1`, `@e2`, ...) plus viewport, URL, and title. Always call this before clicking or filling forms.",
    inputSchema: {
      type: "object",
      properties: {
        card: { type: "string", description: "Optional browser card ID or name (defaults to first wired browser)." },
      },
    },
  },
  {
    name: "browser_interact",
    description: "Interact with a wired browser card: click, fill (clear+set input value), type, key (supports combos like ctrl+a, shift+tab, Enter), hover, select dropdown option, scroll, back, forward, reload, wait (ms or selector/@e1/text=...), or resize viewport.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["click", "fill", "type", "key", "hover", "select", "scroll", "back", "forward", "reload", "wait", "resize"],
          description: "Browser action to perform.",
        },
        target: { type: "string", description: "Element ref (`@e3`), CSS selector, `text=...`, or `x,y` coordinates." },
        value: { type: "string", description: "Text to fill/type, key/combo (e.g. 'ctrl+a', 'Enter'), select option, or wait ms." },
        direction: { type: "string", enum: ["up", "down", "left", "right"], description: "Scroll direction (for action='scroll')." },
        px: { type: "integer", description: "Scroll distance in px (default 400)." },
        width: { type: "integer", description: "Viewport width in px (for action='resize')." },
        height: { type: "integer", description: "Viewport height in px (for action='resize')." },
        mobile: { type: "boolean", description: "Enable mobile layout emulation (for action='resize')." },
        card: { type: "string", description: "Optional browser card ID or name." },
      },
      required: ["action"],
    },
  },
  {
    name: "browser_read",
    description: "Read data from a wired browser card: visible page text (`text`), element text (`element_text`), page/element `html`, metadata (`info`), captured `console` logs/errors, or `eval` JavaScript.",
    inputSchema: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["text", "element_text", "html", "info", "console", "eval"], description: "What to read from the page." },
        target: { type: "string", description: "Element ref (`@e1`) or CSS selector (for `element_text` or scoped `html`)." },
        expression: { type: "string", description: "JavaScript expression to evaluate (for mode='eval')." },
        clear: { type: "boolean", description: "Clear console buffer after reading (for mode='console')." },
        card: { type: "string", description: "Optional browser card ID or name." },
      },
      required: ["mode"],
    },
  },
  {
    name: "browser_screenshot",
    description: "Capture a PNG screenshot of a wired browser card and return both the image directly and its saved file path.",
    inputSchema: {
      type: "object",
      properties: {
        card: { type: "string", description: "Optional browser card ID or name." },
      },
    },
  },
  {
    name: "sketch_read",
    description: "Read a structured text summary of the Excalidraw whiteboard on your canvas (element IDs, groups, coordinates, labelled shapes, arrows, and freehand stroke counts near cards).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "sketch_snapshot",
    description: "Render the Excalidraw whiteboard on your canvas to a PNG image (including subtle dashed card outlines so you see which cards the user circled or pointed at) and return the image directly. Use this whenever the user sketched by hand!",
    inputSchema: {
      type: "object",
      properties: {
        include_cards: { type: "boolean", description: "Overlay subtle dashed outlines of canvas cards for spatial context (default true)." },
      },
    },
  },
  {
    name: "sketch_draw",
    description: "Draw on the canvas Excalidraw whiteboard! Pass EITHER `mermaid` (flowchart/sequence/class) OR declarative `elements` (rect, ellipse, diamond, text, arrow, frame with colors/fills, `near_card`, `wrap_cards`, and arrows connecting element IDs or `card:<name>`). Pass `group` + `replace: true` to update a diagram cleanly instead of duplicating.",
    inputSchema: {
      type: "object",
      properties: {
        mermaid: { type: "string", description: "Mermaid diagram source, e.g. 'flowchart LR; Client --> API --> DB'." },
        elements: {
          type: "array",
          description: "Declarative Excalidraw elements for custom diagrams, annotations, or card frames.",
          items: {
            type: "object",
            properties: {
              type: { type: "string", enum: ["rect", "ellipse", "diamond", "text", "arrow", "frame"] },
              id: { type: "string", description: "Optional local ID so arrows can connect `from`/`to` this shape." },
              label: { type: "string", description: "Text label inside the shape, frame, or arrow." },
              text: { type: "string", description: "Text content (for type='text')." },
              x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" },
              size: { type: "number", description: "Font size for text (default 18)." },
              color: { type: "string", description: "Stroke color: white, red, blue, green, violet, orange, yellow, gray, or #hex." },
              fill: { type: "string", description: "Fill color: red, yellow, blue, green, violet, orange, transparent, or #hex." },
              near_card: { type: "string", description: "Anchor this shape beside a canvas card (ID or name)." },
              wrap_cards: { type: "array", items: { type: "string" }, description: "For type='frame': wrap a dashed labeled box around these canvas cards." },
              from: { type: "string", description: "For type='arrow': source element ID or `card:<id|name>`." },
              to: { type: "string", description: "For type='arrow': target element ID or `card:<id|name>`." },
            },
            required: ["type"],
          },
        },
        group: { type: "string", description: "Logical tag for this drawing so you can update (`replace: true`) or clear it later." },
        replace: { type: "boolean", description: "Replace prior elements in the same `group` (default false)." },
      },
    },
  },
  {
    name: "sketch_clear",
    description: "Remove elements from the Excalidraw whiteboard: by `ids`, by `group`, all elements drawn by you (`mine: true`, default), or `all: true` (only when the user explicitly asks to wipe the whole whiteboard).",
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" }, description: "Specific element IDs to delete (from sketch_read)." },
        group: { type: "string", description: "Delete all elements tagged with this group name." },
        mine: { type: "boolean", description: "Delete all elements previously drawn by this agent card." },
        all: { type: "boolean", description: "Wipe the entire canvas sketch (destructive; only when user asks)." },
      },
    },
  },
];

const txt = (text: string, isError = false): ToolResult => ({ content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) });

function formatList(data: any): string {
  const lines: string[] = [];
  lines.push(`You: "${data.me.name}" (${data.me.id})  cwd: ${data.me.cwd}${data.me.parent ? `  parent: ${data.me.parent}` : ""}`);
  lines.push("");
  lines.push(`Wired agents (${data.peers.length}):`);
  if (!data.peers.length) lines.push("  (none)");
  for (const p of data.peers) {
    lines.push(`  - ${p.id}\t"${p.name}"  state=${p.state}${p.agent ? `  fg=${p.agent}` : ""}  rel=${p.relation}  cwd=${p.cwd}`);
  }
  lines.push("");
  lines.push(`Wired notes (${data.notes.length}):`);
  if (!data.notes.length) lines.push("  (none)");
  for (const n of data.notes) {
    lines.push(`  - ${n.key}\t"${n.name}"  kind=${n.kind}${n.color ? `  color=${n.color}` : ""}${n.path ? `  path=${n.path}` : ""}`);
  }
  lines.push("");
  lines.push(`Wired browsers (${data.browsers.length}):`);
  if (!data.browsers.length) lines.push("  (none)");
  for (const b of data.browsers) {
    lines.push(`  - ${b.id}\t"${b.name}"  url=${b.url || "(blank)"}${b.title ? `  title="${b.title}"` : ""}`);
  }
  lines.push("");
  const sk = data.sketch;
  if (sk?.hasSketch) {
    lines.push(`Excalidraw sketch: YES (${sk.count || "some"} elements, ${sk.freehand || 0} freehand strokes)${sk.freehand ? " — call sketch_snapshot to see hand-drawn strokes!" : " — call sketch_read to inspect"}`);
  } else {
    lines.push("Excalidraw sketch: empty (use sketch_draw when a visual diagram helps)");
  }
  return lines.join("\n");
}

export function createMcpServer(cfg: McpConfig = {}) {
  const baseUrl = (cfg.url || process.env.OVERLOOK_URL || `http://127.0.0.1:${process.env.PORT || 3333}`).replace(/\/$/, "");
  const from = cfg.from ?? process.env.OVERLOOK_PANE ?? "";
  const token = cfg.token ?? process.env.OVERLOOK_TOKEN ?? "";
  const hasCanvas = !!(from && token);
  const fetchFn: FetchFn = cfg.fetchFn ?? ((u, i) => fetch(u, i));
  const tools = hasCanvas ? [...CANVAS_TOOLS, ...STANDALONE_TOOLS] : [...STANDALONE_TOOLS];

  async function apiPost(path: string, body: Record<string, any> = {}, withAuth = true) {
    const payload = withAuth ? { from, token, ...body } : body;
    const r = await fetchFn(baseUrl + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const raw = await r.text();
    if (!r.ok) throw new Error(raw || `HTTP ${r.status}`);
    return raw ? JSON.parse(raw) : {};
  }
  async function apiGet(path: string) {
    const r = await fetchFn(baseUrl + path);
    const raw = await r.text();
    if (!r.ok) throw new Error(raw || `HTTP ${r.status}`);
    return raw ? JSON.parse(raw) : {};
  }

  async function callTool(name: string, a: Record<string, any> = {}): Promise<ToolResult> {
    if (!tools.some((t) => t.name === name)) return txt(`Unknown tool "${name}"${!hasCanvas ? " (canvas tools require running inside an Overlook canvas terminal)" : ""}`, true);
    try {
      switch (name) {
        case "canvas_list": {
          const data = await apiPost("/api/pty/list");
          return txt(formatList(data));
        }
        case "agent_send": {
          if (a.batch && typeof a.batch === "object") {
            const r = await apiPost("/api/pty/send-batch", { messages: a.batch, raw: !!a.raw });
            return txt(r.results.map((x: any) => `${x.to}: ${x.ok ? "sent" : `error (${x.error})`}`).join("\n"));
          }
          if (!a.to) return txt("Pass either `to` + `message` or `batch`.", true);
          await apiPost("/api/pty/send", { to: a.to, text: a.message ?? "", raw: !!a.raw });
          return txt(`sent to ${a.to}`);
        }
        case "agent_ask": {
          const r = await apiPost("/api/pty/ask", { to: a.to, text: a.prompt, timeout: a.timeout_sec ?? 90 });
          if (r.replied) return txt(`Reply from "${r.name}" (${r.from}):\n${r.reply ?? r.screen ?? "(empty)"}`);
          return txt(`No reply from "${r.name}" (${r.from})${r.timedOut ? " (timed out)" : r.exited ? " (exited)" : ""}.\n${r.hint || ""}\n\nLatest screen:\n${r.screen || "(empty)"}`);
        }
        case "agent_read": {
          const r = await apiPost("/api/pty/read", { to: a.to, lines: a.lines ?? 60 });
          return txt(`--- ${r.name} (${r.id})\n${r.text}`);
        }
        case "agent_spawn": {
          const cwd = a.cwd ? resolve(String(a.cwd)) : "";
          const wt = a.worktree === true ? "auto" : typeof a.worktree === "string" && a.worktree.trim() ? a.worktree.trim() : "";
          const r = await apiPost("/api/pty/spawn", { agent: a.agent ?? "", cwd, prompt: a.prompt ?? "", ...(a.name ? { name: a.name } : {}), ...(wt ? { worktree: wt } : {}) });
          const wtNote = r.branch ? ` (worktree ${r.cwd}, branch ${r.branch})` : "";
          return txt(r.queued ? `${r.id}: queued (opens when the Overlook canvas shows this card)` : `${r.id}${r.name ? ` ("${r.name}")` : ""}: opened and wired to your card${wtNote}`);
        }
        case "agent_connect": {
          const r = await apiPost("/api/pty/connect", { a: a.from, b: a.to });
          return txt(r.queued ? `queued wire ${r.a} ↔ ${r.b}` : `connected ${r.a} ↔ ${r.b}`);
        }
        case "agent_done": {
          const r = await apiPost("/api/pty/done", { text: a.summary ?? "" });
          return txt(r.reported ? `done; reported to ${r.reported}` : r.why ? `done (report failed: ${r.why})` : "done");
        }
        case "card_close": {
          const r = await apiPost("/api/pty/close-card", { to: a.target });
          return txt(r.text || "closed");
        }
        case "note_create": {
          const r = await apiPost("/api/pty/spawn", { note: a.text, ...(a.name ? { name: a.name } : {}), ...(a.color ? { color: a.color } : {}) });
          return txt(r.queued ? `note "${r.name || a.name || "Note"}" queued` : `created note "${r.name || a.name || "Note"}" (${r.key || r.id})`);
        }
        case "note_read": {
          const r = await apiPost("/api/pty/note-read", { to: a.note, startLine: a.start_line ?? 1, maxLines: a.max_lines ?? 200 });
          return txt(`# ${r.name} (${r.key}, ${r.kind}${r.path ? `, ${r.path}` : ""}) — ${r.totalLines} lines\n${r.numbered || "(empty)"}`);
        }
        case "note_edit": {
          const r = await apiPost("/api/pty/note-edit", { to: a.note, oldText: a.old_text, newText: a.new_text, replaceAll: !!a.replace_all });
          return txt(`edited "${r.name}" (${r.replacements} replacement${r.replacements === 1 ? "" : "s"})`);
        }
        case "note_write": {
          const r = await apiPost("/api/pty/write", { to: a.note, text: a.text, append: !!a.append });
          return txt(`${a.append ? "appended to" : "wrote"} "${r.name}"`);
        }
        case "browser_open": {
          const r = await apiPost("/api/pty/browser", {
            cmd: "open", arg: a.url, card: a.card, newCard: !!a.new_card, name: a.name, width: a.width, height: a.height,
          });
          return txt(r.text);
        }
        case "browser_snapshot": {
          const r = await apiPost("/api/pty/browser", { cmd: "snapshot", arg: "", card: a.card });
          return txt(r.text);
        }
        case "browser_interact": {
          const r = await apiPost("/api/pty/browser", {
            cmd: a.action, arg: a.value ?? a.target ?? "", card: a.card,
            target: a.target, value: a.value, direction: a.direction, px: a.px, width: a.width, height: a.height, mobile: a.mobile,
          });
          return txt(r.text);
        }
        case "browser_read": {
          const cmd = a.mode === "text" ? "read" : a.mode === "element_text" ? "text" : a.mode;
          const r = await apiPost("/api/pty/browser", {
            cmd, arg: a.expression ?? a.target ?? "", card: a.card, target: a.target, value: a.expression, clear: !!a.clear,
          });
          return txt(r.text);
        }
        case "browser_screenshot": {
          const r = await apiPost("/api/pty/browser", { cmd: "shot", arg: "", card: a.card });
          const content: McpContent[] = [];
          if (r.imageBase64) content.push({ type: "image", data: r.imageBase64, mimeType: r.mimeType || "image/png" });
          content.push({ type: "text", text: `Screenshot saved to ${r.imagePath || r.text}${r.card ? ` (card ${r.card})` : ""}` });
          return { content };
        }
        case "sketch_read": {
          const r = await apiPost("/api/pty/sketch");
          if (!r.text && !r.count) return txt("Nothing is drawn on the canvas.");
          const note = r.freehand ? `\n\n(${r.freehand} freehand stroke${r.freehand === 1 ? "" : "s"} present — call sketch_snapshot to visually inspect them.)` : "";
          return txt((r.text || `${r.count} elements`) + note);
        }
        case "sketch_snapshot": {
          const r = await apiPost("/api/pty/sketch-shot", { includeCards: a.include_cards !== false });
          const content: McpContent[] = [];
          if (r.base64) content.push({ type: "image", data: r.base64, mimeType: r.mimeType || "image/png" });
          content.push({ type: "text", text: `Sketch snapshot saved to ${r.path} (${r.width}x${r.height}, ${r.elementCount} elements)` });
          return { content };
        }
        case "sketch_draw": {
          const r = await apiPost("/api/pty/draw", { mermaid: a.mermaid, elements: a.elements, group: a.group, replace: !!a.replace });
          if (r.queued) return txt("queued: drawing will appear when the Overlook canvas shows this card");
          return txt(`drawn ${r.drawn ?? ""} elements on the canvas${r.group ? ` (group="${r.group}")` : ""}${r.ids?.length ? ` [${r.ids.slice(0, 10).join(", ")}]` : ""}`);
        }
        case "sketch_clear": {
          const r = await apiPost("/api/pty/sketch-clear", { ids: a.ids, group: a.group, mine: a.mine, all: a.all });
          return txt(r.queued ? "queued clear" : `removed ${r.removed ?? 0} element(s) from the canvas`);
        }
        case "vault_search": {
          const rows = await apiGet(`/api/search?q=${encodeURIComponent(String(a.query ?? ""))}`);
          const lim = Math.min(30, Math.max(1, Number(a.limit) || 15));
          const list = Array.isArray(rows) ? rows.slice(0, lim) : [];
          if (!list.length) return txt(`No vault notes matched "${a.query}".`);
          return txt(list.map((n: any) => `- ${n.path}  (${n.title})${n.line ? `\n  ${n.line}` : ""}`).join("\n"));
        }
        case "vault_read": {
          const r = await apiGet(`/api/note?path=${encodeURIComponent(String(a.path ?? ""))}&raw=1`);
          return txt(`# ${r.title} (${r.path})\n\n${r.markdown}`);
        }
        case "todo_list": {
          const { todos, today } = await apiGet("/api/todos");
          const show = (t: any) => `${t.due && today && t.due < today ? `[late ${t.due}] ` : ""}${t.time ? `${t.time} ` : ""}${t.text}${t.due ? ` · ${t.due}` : ""}${t.repeat ? ` (${t.repeat})` : ""}`;
          const open = (todos || []).filter((t: any) => !t.done);
          const now = open.filter((t: any) => t.due && t.due <= today);
          const out = [now.map(show).join("\n") || "Nothing due today."];
          if (open.length > now.length) out.push(`(${open.length - now.length} more upcoming or undated)`);
          return txt(out.join("\n"));
        }
        case "todo_add": {
          const { todo } = await apiPost("/api/todos/add", { text: a.text }, false);
          return txt(`added to-do: ${todo.text}${todo.due ? ` · ${todo.due}` : ""}${todo.time ? ` ${todo.time}` : ""}`);
        }
        default:
          return txt(`Unhandled tool "${name}"`, true);
      }
    } catch (e: any) {
      return txt(`Error: ${String(e?.message || e)}`, true);
    }
  }

  async function handleMessage(msg: any): Promise<any | null> {
    if (!msg || typeof msg !== "object") return null;
    const { id, method, params } = msg;
    // JSON-RPC notifications have no id and require no reply.
    if (id === undefined && typeof method === "string" && method.startsWith("notifications/")) return null;
    if (method === "initialize") {
      return {
        jsonrpc: "2.0", id,
        result: {
          protocolVersion: typeof params?.protocolVersion === "string" ? params.protocolVersion : "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "overlook", version: "1.0.0" },
          instructions: hasCanvas ? CANVAS_INSTRUCTIONS : "Overlook vault & to-do MCP server (outside a canvas terminal).",
        },
      };
    }
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
    if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools } };
    if (method === "tools/call") {
      const res = await callTool(String(params?.name ?? ""), params?.arguments ?? {});
      return { jsonrpc: "2.0", id, result: res };
    }
    if (id === undefined) return null;
    return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
  }

  return { listTools: () => tools, handleMessage, callTool, hasCanvas };
}

export async function serveStdio(cfg: McpConfig = {}) {
  const server = createMcpServer(cfg);
  const decoder = new TextDecoder();
  let buf = "";
  const write = (obj: any) => process.stdout.write(JSON.stringify(obj) + "\n");
  for await (const chunk of Bun.stdin.stream()) {
    buf += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg: any;
      try { msg = JSON.parse(line); } catch {
        write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
        continue;
      }
      const res = await server.handleMessage(msg);
      if (res) write(res);
    }
  }
}

if (import.meta.main) await serveStdio();

import { test, expect } from "bun:test";
import { createMcpServer } from "../mcp";
import { withCanvas, decodeRawEscapes, CANVAS_MCP, CANVAS_HINT, CANVAS_SETTINGS } from "../tasks";

const mockJson = (data: any, status = 200) =>
  new Response(typeof data === "string" ? data : JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

test("MCP server standalone mode exposes only vault and todo tools outside a canvas", async () => {
  const mcp = createMcpServer({ url: "http://127.0.0.1:3333", from: "", token: "" });
  expect(mcp.hasCanvas).toBe(false);
  const init = await mcp.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
  expect(init.result.protocolVersion).toBe("2025-03-26");
  expect(init.result.serverInfo.name).toBe("overlook");
  const listed = await mcp.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const names = listed.result.tools.map((t: any) => t.name);
  expect(names).toEqual(["vault_search", "vault_read", "todo_list", "todo_add"]);
  const blocked = await mcp.handleMessage({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "canvas_list", arguments: {} } });
  expect(blocked.result.isError).toBe(true);
  expect(blocked.result.content[0].text).toContain("Unknown tool");
  expect(await mcp.handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
  const unk = await mcp.handleMessage({ jsonrpc: "2.0", id: 4, method: "unknown/method" });
  expect(unk.error.code).toBe(-32601);
});

test("MCP server canvas mode exposes full toolset and dispatches all tool families cleanly", async () => {
  const calls: { url: string; body?: any }[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    if (url.endsWith("/api/pty/list")) {
      return mockJson({
        me: { id: "t1", name: "Lead", cwd: "/repo", parent: "" },
        peers: [{ id: "t2", name: "Reviewer", running: true, state: "run", agent: "claude", cwd: "/repo", relation: "child" }],
        notes: [{ key: "sticky:1", name: "Plan", kind: "sticky", color: "yellow" }],
        browsers: [{ id: "br1", name: "App", url: "http://localhost:3000", title: "Local" }],
        sketch: { hasSketch: true, count: 5, freehand: 3, text: "- 3 freehand strokes" },
      });
    }
    if (url.endsWith("/api/pty/send-batch")) return mockJson({ results: [{ to: "t2", ok: true }] });
    if (url.endsWith("/api/pty/ask")) return mockJson({ replied: true, from: "t2", name: "Reviewer", reply: "LGTM" });
    if (url.endsWith("/api/pty/connect")) return mockJson({ connected: true, a: "terminal:t2", b: "sticky:1" });
    if (url.endsWith("/api/pty/note-read")) return mockJson({ key: "sticky:1", name: "Plan", kind: "sticky", totalLines: 2, startLine: 1, numbered: "1: a\n2: b" });
    if (url.endsWith("/api/pty/note-edit")) return mockJson({ key: "sticky:1", name: "Plan", replacements: 1 });
    if (url.endsWith("/api/pty/spawn")) {
      if (body.note !== undefined) return mockJson({ id: "sticky:2", key: "sticky:2", name: "Bugs" });
      return mockJson({ id: "term_9", started: true, name: body.name || "Worker", cwd: "/tmp/repo-wt-feat", ...(body.worktree ? { branch: body.worktree === "auto" ? "overlook/auto" : body.worktree, worktree: "/tmp/repo-wt-feat" } : {}) });
    }
    if (url.endsWith("/api/pty/browser")) {
      if (body.cmd === "shot") return mockJson({ text: "/tmp/br1.png", imagePath: "/tmp/br1.png", imageBase64: "iVBORw0KGgo=", mimeType: "image/png", card: "br1" });
      if (body.cmd === "snapshot") return mockJson({ text: "viewport: 900x600  url: http://localhost:3000\n@e1 button \"Go\" [10,10 60x30]" });
      return mockJson({ text: `ok:${body.cmd}` });
    }
    if (url.endsWith("/api/pty/sketch-shot")) return mockJson({ path: "/tmp/sketch.png", base64: "iVBORw0KGgo=", mimeType: "image/png", width: 800, height: 600, elementCount: 5 });
    if (url.endsWith("/api/pty/draw")) return mockJson({ queued: false, drawn: 3, group: "arch", ids: ["a1", "a2"] });
    if (url.endsWith("/api/pty/sketch-clear")) return mockJson({ queued: false, removed: 3 });
    if (url.includes("/api/search")) return mockJson([{ path: "1 Inbox/idea.md", title: "Idea", line: "great idea" }]);
    if (url.includes("/api/note?")) return mockJson({ path: "1 Inbox/idea.md", title: "Idea", markdown: "# Idea\nHello" });
    return mockJson("not found", 404);
  };

  const mcp = createMcpServer({ url: "http://127.0.0.1:3399", from: "t1", token: "tok", fetchFn });
  expect(mcp.hasCanvas).toBe(true);
  const tools = mcp.listTools();
  expect(tools.length).toBe(25);
  for (const t of tools) {
    expect(t.name).toMatch(/^[a-z0-9_]+$/);
    expect(t.description.length).toBeGreaterThan(15);
    expect(t.inputSchema.type).toBe("object");
  }

  const list = await mcp.callTool("canvas_list");
  expect(list.content[0]).toMatchObject({ type: "text" });
  expect((list.content[0] as any).text).toContain("Reviewer");
  expect((list.content[0] as any).text).toContain("sketch_snapshot");

  const batch = await mcp.callTool("agent_send", { batch: { t2: "hello" } });
  expect((batch.content[0] as any).text).toContain("t2: sent");

  const ask = await mcp.callTool("agent_ask", { to: "Reviewer", prompt: "review?", timeout_sec: 30 });
  expect((ask.content[0] as any).text).toContain("LGTM");

  const conn = await mcp.callTool("agent_connect", { from: "t2", to: "Plan" });
  expect((conn.content[0] as any).text).toContain("connected terminal:t2 ↔ sticky:1");

  const wtSpawn = await mcp.callTool("agent_spawn", { agent: "claude", name: "API Worker", prompt: "fix route", worktree: "feat/api" });
  expect((wtSpawn.content[0] as any).text).toContain('term_9 ("API Worker"): opened and wired to your card (worktree /tmp/repo-wt-feat, branch feat/api)');
  expect(calls.at(-1)!.body).toMatchObject({ agent: "claude", name: "API Worker", worktree: "feat/api" });

  const ncreate = await mcp.callTool("note_create", { text: "bug 1", name: "Bugs", color: "rose" });
  expect((ncreate.content[0] as any).text).toContain('created note "Bugs"');
  expect(calls.at(-1)!.body).toMatchObject({ note: "bug 1", name: "Bugs", color: "rose" });

  const nread = await mcp.callTool("note_read", { note: "Plan" });
  expect((nread.content[0] as any).text).toContain("1: a");

  const nedit = await mcp.callTool("note_edit", { note: "Plan", old_text: "a", new_text: "A" });
  expect((nedit.content[0] as any).text).toContain("1 replacement");

  const snap = await mcp.callTool("browser_snapshot");
  expect((snap.content[0] as any).text).toContain("@e1 button");

  const bshot = await mcp.callTool("browser_screenshot");
  expect(bshot.content[0]).toEqual({ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" });
  expect((bshot.content[1] as any).text).toContain("/tmp/br1.png");

  const sshot = await mcp.callTool("sketch_snapshot", { include_cards: true });
  expect(sshot.content[0]).toEqual({ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" });
  expect((sshot.content[1] as any).text).toContain("800x600");

  const sdraw = await mcp.callTool("sketch_draw", { elements: [{ type: "rect", id: "n1", label: "API" }], group: "arch", replace: true });
  expect((sdraw.content[0] as any).text).toContain('group="arch"');

  const sclear = await mcp.callTool("sketch_clear", { group: "arch" });
  expect((sclear.content[0] as any).text).toContain("removed 3");

  const vsearch = await mcp.callTool("vault_search", { query: "idea" });
  expect((vsearch.content[0] as any).text).toContain("1 Inbox/idea.md");

  const vread = await mcp.callTool("vault_read", { path: "1 Inbox/idea.md" });
  expect((vread.content[0] as any).text).toContain("# Idea");
});

test("overlook mcp stdio transport responds to initialize, tools/list, and ping", async () => {
  const proc = Bun.spawn([process.execPath, `${import.meta.dir}/../bin/overlook`, "mcp"], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, OVERLOOK_URL: "http://127.0.0.1:3399", OVERLOOK_PANE: "t_stdio", OVERLOOK_TOKEN: "tok" },
  });
  const reqs = [
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } }),
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }),
    JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
  ].join("\n") + "\n";
  proc.stdin.write(reqs);
  proc.stdin.end();
  const out = await new Response(proc.stdout).text();
  const code = await proc.exited;
  expect(code).toBe(0);
  const lines = out.trim().split("\n").map((l) => JSON.parse(l));
  expect(lines.length).toBe(3);
  expect(lines[0].id).toBe(1);
  expect(lines[0].result.serverInfo.name).toBe("overlook");
  expect(lines[1]).toEqual({ jsonrpc: "2.0", id: 2, result: {} });
  expect(lines[2].id).toBe(3);
  expect(lines[2].result.tools.some((t: any) => t.name === "sketch_snapshot")).toBe(true);
  expect(lines[2].result.tools.some((t: any) => t.name === "browser_snapshot")).toBe(true);
});

test("withCanvas injects --mcp-config for Claude even on legacy personal agents.json", () => {
  const legacyClaude = { id: "claude", name: "Claude Code", process: "claude", canvas: ["--append-system-prompt", "{canvas}", "--settings", "{canvas-settings}"] };
  const argv = withCanvas(legacyClaude, ["claude"]);
  expect(argv).toEqual(["claude", "--append-system-prompt", CANVAS_HINT, "--settings", CANVAS_SETTINGS, "--mcp-config", CANVAS_MCP]);

  const modernClaude = { ...legacyClaude, canvas: ["--append-system-prompt", "{canvas}", "--mcp-config", "{canvas-mcp}"] };
  const argv2 = withCanvas(modernClaude, ["claude"]);
  expect(argv2.filter((x) => x === "--mcp-config").length).toBe(1);
});

test("decodeRawEscapes translates common terminal escape sequences", () => {
  expect(decodeRawEscapes("2\\n")).toBe("2\r");
  expect(decodeRawEscapes("\\x03")).toBe("\x03");
  expect(decodeRawEscapes("\\e[A\\t\\\\")).toBe("\x1b[A\t\\");
});

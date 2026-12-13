---
name: overlook
description: Collaborate on the Overlook canvas using the native `overlook` MCP server — drive browser cards with accessibility snapshots, communicate with wired agents, read/edit sticky & vault notes, and read/draw on the Excalidraw whiteboard. Use when working inside an Overlook canvas card.
user-invocable: true
---

# Overlook Canvas Workflows

Prefer the native `overlook` MCP tools over shell commands (typed schemas, direct PNG images, no quoting bugs). The `overlook` CLI remains available as fallback.

## 1. Take Stock First
Call `canvas_list` to see:
- `You`: your card ID, name, cwd, and parent
- `Wired agents`: ID, name, live state (`run` / `wait` / `done` / `idle`), foreground process, relation
- `Wired notes`: sticky & vault notes (key, name, color/path)
- `Wired browsers`: ID, name, current URL & title
- `Excalidraw sketch`: element count and whether hand-drawn freehand strokes are present

## 2. Browser Automation
1. `browser_open(url, name?, width?, height?, new_card?)` — open URL on a canvas browser card the user also sees.
2. `browser_snapshot(card?)` — get interactive accessibility tree with `@e1`, `@e2`, ... refs + viewport/URL.
3. `browser_interact(action, target?, value?, ...)` — `click`, `fill`, `type`, `key` (supports `ctrl+a`, `shift+tab`, `Enter`), `hover`, `select`, `scroll`, `back`, `forward`, `reload`, `wait`, `resize`.
4. `browser_read(mode, target?, expression?, clear?)` — `text`, `element_text`, `html`, `info`, `console`, `eval`.
5. `browser_screenshot(card?)` — returns the PNG directly in the tool result + saved path.

## 3. Agent Orchestration & Comms
- Reuse existing wired peers shown in `canvas_list` before calling `agent_spawn`.
- `agent_ask(to, prompt, timeout_sec?)` — send a prompt and wait for a reply (`agent_done` / `agent_send` back) or shell completion. If it times out, call `agent_read` instead of re-sending blindly.
- `agent_send(to?, message?, batch?, raw?)` — fire-and-forget, parallel `batch` (`{ "Card A": "...", "Card B": "..." }`), or `raw: true` for interactive menus / Ctrl-C (`\x03`).
- `agent_spawn(agent?, prompt?, cwd?, name?, worktree?)` — spawn a teammate or `shell` card wired to yours (starts right away on the server); pass `worktree: true` or a branch name when parallel agents edit the same git repo so they work in isolated sibling worktrees; omit `agent` to list available agents.
- `agent_connect(from, to)` — wire two cards in your team tree together (agent↔agent, note↔agent, browser↔agent).
- `agent_done(summary)` — report back to the card that spawned you and fold your card.

## 4. Notes & Vault
- `note_create(text, name?, color?)` — pin a stable `name` and pick a color (`sand`, `yellow`, `green`, `blue`, `violet`, `rose`).
- `note_read(note, start_line?, max_lines?)` — read a wired note with line numbers.
- `note_edit(note, old_text, new_text, replace_all?)` — surgical edit without clobbering user text.
- `note_write(note, text, append?)` — full replace or append.
- `vault_search(query, limit?)` & `vault_read(path)` — search and read any note in the Obsidian vault.

## 5. Excalidraw Whiteboard
- **See what the user drew:** call `sketch_read` for structured elements/IDs and `sketch_snapshot(include_cards=true)` whenever freehand strokes exist — you receive the PNG image with subtle dashed card outlines showing where each card sits!
- **Draw visually:** call `sketch_draw` with either `mermaid` OR declarative `elements` (`rect`, `ellipse`, `diamond`, `text`, `arrow`, `frame` with `wrap_cards`, `near_card`, `from`/`to` referencing element IDs or `card:<name>`, plus `color`/`fill`). Always pass a `group` name so you can update cleanly later with `replace: true` or remove with `sketch_clear(group=...)`.

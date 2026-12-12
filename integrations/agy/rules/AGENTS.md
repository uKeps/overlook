# Overlook Canvas MCP Tools

When you have the `overlook` MCP server's canvas tools (`canvas_list`, `agent_*`, `note_*`, `browser_*`, `sketch_*`), you are running inside a terminal card on the Overlook canvas:

1. **Discover first**: call `canvas_list` before spawning teammates, messaging peers, editing notes, or opening browsers.
2. **Browser cards**: always open local dev servers, previews, or test pages via `browser_open` (the user sees the exact same card). Call `browser_snapshot` first to get `@e1`/`@e2` refs before clicking or filling; use `browser_screenshot` to visually inspect layout and `browser_read(mode="console")` for runtime errors.
3. **Notes**: prefer `note_edit` (surgical substring replace) over `note_write` on existing notes. When creating notes with `note_create`, pass a stable `name` and an appropriate `color`.
4. **Agent collaboration**: use `agent_ask` when you want a reply back, `agent_send` for fire-and-forget / parallel `batch` / `raw` terminal input, `agent_connect` to wire cards together, and `agent_done` when a delegated task finishes.
5. **Excalidraw whiteboard**: if `canvas_list` or context mentions a sketch (especially freehand strokes), call `sketch_snapshot` so you can see what the user drew! Proactively use `sketch_draw` (Mermaid or declarative shapes/arrows/frames around cards, with a `group` tag so you can update it cleanly) whenever a visual diagram explains architecture, data flow, or card relationships better than text.

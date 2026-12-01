import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// The canvas note's editor (app.js) turns its HTML back into markdown (stickyMd). Taken out of app.js and run on a small
// DOM built from the HTML the server renders (/api/md: Bun.markdown), or from what editing in the browser leaves.
const js = readFileSync(`${import.meta.dir}/../app.js`, "utf8");
const src = [/^const MD_BLOCK = .*$/m, /^const mdKids = .*$/m, ...["mdInline", "mdBlocks", "mdBlock", "mdList"].map((n) => new RegExp(`^function ${n}\\([\\s\\S]*?^}`, "m")), /^const stickyMd = .*$/m]
  .map((re) => js.match(re)![0]).join("\n");
const stickyMd = new Function(`${src}; return stickyMd;`)();

// shortcut: just enough DOM for the serializer (tags, attributes, text, closest, :scope > child), on well-formed HTML.
const VOID = new Set(["br", "hr", "img", "input"]);
const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
const matches = (n: any, sel: string) => sel.split(",").some((s) => { const [, tag, attr, val] = s.trim().match(/^(\w*)(?:\[(\w+)=(\w+)\])?$/)!; return (!tag || n.tagName === tag.toUpperCase()) && (!attr || n.attrs[attr] === val); });
function el(tag: string, attrs: Record<string, string> = {}): any {
  const n: any = {
    nodeType: 1, tagName: tag.toUpperCase(), attrs, childNodes: [], parentElement: null,
    get children() { return n.childNodes.filter((c: any) => c.nodeType === 1); },
    get textContent(): string { return n.childNodes.map((c: any) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join(""); },
    get checked() { return "checked" in attrs; },
    get className() { return attrs.class || ""; },
    get rows() { const out: any[] = []; const walk = (x: any) => x.children.forEach((c: any) => (c.tagName === "TR" ? out.push(c) : walk(c))); walk(n); return out; },
    get cells() { return n.children.filter((c: any) => c.tagName === "TD" || c.tagName === "TH"); },
    getAttribute: (k: string) => attrs[k] ?? null,
    closest(sel: string) { for (let x = n; x; x = x.parentElement) if (matches(x, sel)) return x; return null; },
    querySelector(sel: string) {
      if (sel.startsWith(":scope > ")) return n.children.find((c: any) => matches(c, sel.slice(9))) ?? null;
      const walk = (x: any): any => { for (const c of x.children) { if (matches(c, sel)) return c; const f = walk(c); if (f) return f; } return null; };
      return walk(n);
    },
  };
  return n;
}
function dom(html: string) {
  const root = el("div"), stack = [root];
  for (const [, close, tag, rest, text] of html.trim().replace(/>\n+</g, "><").matchAll(/<(\/?)(\w+)([^>]*)>|([^<]+)/g)) {
    const top = stack.at(-1)!;
    if (text !== undefined) { top.childNodes.push({ nodeType: 3, nodeValue: decode(text), textContent: decode(text) }); continue; }
    if (close) { stack.pop(); continue; }
    const attrs = Object.fromEntries([...rest.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(([, k, v]) => [k, decode(v ?? "")]));
    const n = el(tag, attrs);
    n.parentElement = top; top.childNodes.push(n);
    if (!VOID.has(tag) && !rest.endsWith("/")) stack.push(n);
  }
  return root;
}
const html = (md: string) => Bun.markdown.html(md, { noHtmlBlocks: true, noHtmlSpans: true });

test("a note an agent wrote comes back as the same markdown when nobody edits it", () => {
  const md = [
    "# Sprint notes",
    "Ship the **note editor** this week. Keep it *simple*, not ~~clever~~.\nAsk [Ana](https://example.com) about `deploy` and `` a `tick` ``.",
    "## Today",
    "- [x] Fix the scroll bug\n- [ ] Format bar\n  - nested under it\n- plain item",
    "1. Review\n2. Merge",
    "> Small PRs,\n> often.",
    "| a | b |\n| --- | :-: |\n| 1 | 2 |",
    "```js\nconst x = 1;\n```",
    "---",
    "![chart](https://example.com/c.png)",
  ].join("\n\n");
  expect(stickyMd(dom(html(md)))).toBe(md);
});

test("what editing leaves in the note (div, b, nbsp, nested lists, boxes, br) becomes plain markdown", () => {
  const edited = '<div>Some <b>bold</b>&nbsp;text</div><p><ul><li>first</li><ul><li>nested</li></ul><li class="task-list-item"><input type="checkbox" checked>done</li></ul></p>'
    + "<blockquote>quoted</blockquote><p>line a\nline b<br></p><p><b>outer <b>inner</b></b></p>";
  expect(stickyMd(dom(edited))).toBe("Some **bold** text\n\n- first\n  - nested\n- [x] done\n\n> quoted\n\nline a\nline b\n\n**outer inner**");
});

test("ticking a box flips only its own [ ] in the text, and gives up when the boxes don't match the text", () => {
  const tickMd = new Function(`${js.match(/^function tickMd\([\s\S]*?^}/m)![0]}; return tickMd;`)();
  const md = "# List\n\n* [ ] one\n  1. [X] two\n\n```\n- [ ] in code\n```\n\n- [ ] three";
  expect(tickMd(md, 2, true, 3)).toBe(md.replace("- [ ] three", "- [x] three"));
  expect(tickMd(md, 1, false, 3)).toBe(md.replace("[X] two", "[ ] two"));
  expect(tickMd("> - [ ] quoted", 0, true, 1)).toBeNull();
});

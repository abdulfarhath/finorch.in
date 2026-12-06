/** The text card's tiny markdown reader: basic markup only, and never any HTML from the model. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseInline, parseMarkdown } from "./markdown";
import { Text } from "./renderers/data";

test("inline: bold, code and links as plain text", () => {
  assert.deepEqual(parseInline("a **b** `c` [d](https://x.in) e"), [
    { t: "text", v: "a " }, { t: "b", v: "b" }, { t: "text", v: " " }, { t: "code", v: "c" },
    { t: "text", v: " d (https://x.in) e" },
  ]);
});

test("blocks: paragraphs, bullets, numbered lists, headings", () => {
  const b = parseMarkdown("# Title\n\nline one\nline two\n\n- x\n* y\n\n3. p\n4. q");
  assert.deepEqual(b.map((x) => x.t), ["h", "p", "ul", "ol"]);
  assert.equal(b[1]?.t === "p" && b[1].lines.length, 2);
  assert.equal(b[2]?.t === "ul" && b[2].items.length, 2);
  assert.equal(b[3]?.t === "ol" && b[3].start, 3);
});

test("the text card renders markup as elements and escapes any HTML", () => {
  const html = renderToStaticMarkup(
    createElement(Text, { data: { markdown: "**hi** <script>alert(1)</script>\n\n- [x](javascript:alert(1))" }, onAction: () => {} } as never),
  );
  assert.match(html, /<strong>hi<\/strong>/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>|<a /);
  assert.match(html, /<ul class="tpl-list"><li>x \(javascript:alert\(1\)\)<\/li><\/ul>/);
});

test("tables: a small pipe table is a table; a big or broken one stays text (D-153)", () => {
  const b = parseMarkdown("Here:\n| Site | Status |\n|---|---|\n| WhatsApp | **done** |\n| Gmail | open |\nEnd.");
  assert.deepEqual(b.map((x) => x.t), ["p", "table", "p"]);
  const t = b[1]!;
  assert.ok(t.t === "table");
  assert.equal(t.head.length, 2);
  assert.equal(t.rows.length, 2);
  assert.deepEqual(t.rows[0]![1], [{ t: "b", v: "done" }]);
  // No rule row: plain text. Too many columns: plain text.
  assert.deepEqual(parseMarkdown("| a | b |\n| c | d |").map((x) => x.t), ["p"]);
  assert.deepEqual(parseMarkdown("|a|b|c|d|e|\n|-|-|-|-|-|\n|1|2|3|4|5|").map((x) => x.t), ["p"]);
  // A short row is padded; a pipe inside a cell is kept with "\\|".
  const p = parseMarkdown("| x | y |\n|---|---|\n| a \\| b |");
  assert.ok(p[0]!.t === "table" && p[0]!.rows[0]![0]![0]!.v === "a | b" && p[0]!.rows[0]![1]!.length === 0);
});

test("tables render as a real table, text only", () => {
  const html = renderToStaticMarkup(createElement(Text, { data: { markdown: "| A | B |\n|---|---|\n| <b>x</b> | y |" }, onAction: () => {} } as never));
  assert.match(html, /<table class="tpl-table">/);
  assert.match(html, /<th scope="col">A<\/th>/);
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
});

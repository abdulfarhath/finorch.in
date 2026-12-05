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

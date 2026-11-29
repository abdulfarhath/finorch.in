// Tests for the DOM adapter's label fallbacks (FIX_DECISIONS_TAKEN D-109), on fake DomLike nodes: no browser needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromDom, type DomLike } from "./dom.ts";

const txt = (s: string): DomLike => ({ nodeType: 3, nodeValue: s, textContent: s, childNodes: [] });

function el(tag: string, attrs: Record<string, string> = {}, kids: DomLike[] = []): DomLike {
  let prev: DomLike | null = null;
  for (const k of kids) {
    if (k.nodeType !== 1) continue;
    k.previousElementSibling = prev;
    prev = k;
  }
  return { nodeType: 1, nodeValue: null, textContent: null, tagName: tag.toUpperCase(), childNodes: kids, getAttribute: (a) => attrs[a] ?? null };
}

test("icon-only button takes the name of its inner icon", () => {
  const node = fromDom(el("button", {}, [el("img", { alt: "Compose" })]));
  assert.equal(node.label, "Compose");
  assert.equal(node.iconName, true);
});

test("button with its own text gets no icon name", () => {
  const node = fromDom(el("button", {}, [txt("Send"), el("img", { alt: "arrow" })]));
  assert.equal(node.label, undefined);
  assert.equal(node.iconName, undefined);
});

test("text field with no label takes the short text of the element before it", () => {
  const row = fromDom(el("div", {}, [el("span", {}, [txt("Subject")]), el("input", { type: "text" })]));
  assert.equal(row.children[1]?.label, "Subject");
});

test("a field's own label wins over the sibling text", () => {
  const row = fromDom(el("div", {}, [el("span", {}, [txt("Subject")]), el("input", { "aria-label": "Topic" })]));
  assert.equal(row.children[1]?.label, "Topic");
});

test("sibling label never carries a nested field's value (R2/R3)", () => {
  const typed = el("textarea", {}, [txt("ABCDE1234F")]);
  const row = fromDom(el("div", {}, [el("span", {}, [txt("To"), typed]), el("input", {})]));
  assert.equal(row.children[1]?.label, "To");
});

test("a field is not a label for the next field", () => {
  const row = fromDom(el("div", {}, [el("input", {}), el("input", {})]));
  assert.equal(row.children[1]?.label, undefined);
});

// Tests for the stable key in the value-blind snapshot (loop 3.2, SPEC.md milestone 3).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fnv64, fnv64Prefixes, snapshot, toBudgetTable, toTable, type SnapNode } from "./core.ts";

const node = (tag: string, extra: Partial<SnapNode> = {}): SnapNode => ({ tag, attrs: {}, text: "", children: [], ...extra });
const page = (...children: SnapNode[]): SnapNode => ({ tag: "body", attrs: {}, text: "", children });
const URL = "https://example.test/form";
const els = (root: SnapNode) => snapshot(root, { url: URL }).snapshot.els;

test("the key is kept only on a control with no label", () => {
  const [bare, named, field] = els(page(
    node("button", { key: "submitBtn" }),
    node("button", { key: "sendBtn", text: "Send" }),
    node("input", { key: "pan-field", label: "PAN" }),
  ));
  assert.equal(bare?.key, "submitBtn");
  assert.equal(named?.key, undefined);
  assert.equal(field?.key, undefined);
});

test("a value-like key is dropped (R2/R3)", () => {
  const [pan, phone] = els(page(node("button", { key: "ABCDE1234F" }), node("button", { key: "btn9876543210" })));
  assert.equal(pan?.key, undefined);
  assert.equal(phone?.key, undefined);
});

test("the key is not part of the page signature", () => {
  const sig = (k?: string) =>
    snapshot(page(node("input", { label: "PAN", key: k }), node("button", { key: k })), { url: URL }).snapshot.page_sig;
  assert.equal(sig(undefined), sig("submitBtn"));
});

test("the key is not in the AI's page tables", () => {
  const s = snapshot(page(node("button", { key: "submitBtn" })), { url: URL }).snapshot;
  assert.doesNotMatch(toTable(s), /submitBtn/);
  assert.doesNotMatch(toBudgetTable(s).text, /submitBtn/);
});

// L3 (6 Dec 2026, WhatsApp "No message input box visible"): a long chat list of row buttons comes before the message
// box in the page. Over the size budget, the explorer's table must cut buttons before it cuts a field.
test("over the budget, the message box at the end of the page is kept and chat buttons are cut first", () => {
  const rows = Array.from({ length: 300 }, (_, i) => node("button", { label: `Chat contact number ${i}` }));
  const box = node("div", { attrs: { contenteditable: "true", role: "textbox" }, label: "Type a message" });
  const s = snapshot(page(...rows, box, node("button", { label: "Send" })), { url: "https://web.whatsapp.com/" }).snapshot;
  const t = toBudgetTable(s).text;
  assert.ok(t.length <= 7_000 + 200, "the table stays near the budget");
  assert.match(t, /textbox "Type a message"/);
  assert.match(t, /more elements not shown/);
});

test("fnv64Prefixes gives the same hash as fnv64 for every prefix of head + tail (M9 H1)", () => {
  const head = "0a1b2c3d4e5f";
  const tail = "chinnu kumār 😀 ok";
  const got = fnv64Prefixes(head, tail, 3);
  assert.equal(got.length, tail.length - 2);
  got.forEach((h, i) => assert.equal(h, fnv64(head + tail.slice(0, i + 3))));
  assert.deepEqual(fnv64Prefixes(head, "ab", 3), []);
  assert.deepEqual(fnv64Prefixes("", "abcd", 3, 3), [fnv64("abc")]);
});

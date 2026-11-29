// Tests for the stable key in the value-blind snapshot (loop 3.2, SPEC.md milestone 3).
import assert from "node:assert/strict";
import { test } from "node:test";
import { snapshot, toBudgetTable, toTable, type SnapNode } from "./core.ts";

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

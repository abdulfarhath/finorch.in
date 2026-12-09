import assert from "node:assert/strict";
import { test } from "node:test";
import { RULES_MAX } from "@orchesh/shared";
import { rulesFromRows } from "./save-rules";

test("rows become signed-shape rules with server ids", () => {
  const r = rulesFromRows({
    failure: [{ text: " No records found ", outcome: "nothing to download" }],
    check: [{ text: "Acknowledgement number", role: "text" }, { text: "Paid", state: "disabled" }],
  });
  assert.ok(r.ok);
  if (r.ok) {
    assert.deepEqual(r.rules, {
      v: 1,
      failure: [{ id: "f1", when: { text: "No records found" }, outcome: "nothing to download" }],
      check: [{ id: "c1", expect: { text: "Acknowledgement number", role: "text" } }, { id: "c2", expect: { text: "Paid", state: "disabled" } }],
    });
  }
});
test("empty rows are an empty rule set", () => {
  const r = rulesFromRows({ failure: [], check: [] });
  assert.ok(r.ok);
});
test("untrusted rows are refused: empty text, unknown role or state, extra keys, no outcome, too many", () => {
  const bad: unknown[] = [
    { failure: [], check: [{ text: "  " }] },
    { failure: [], check: [{ text: "x", role: "div" }] },
    { failure: [], check: [{ text: "x", state: "weird" }] },
    { failure: [], check: [{ text: "x", id: "evil" }] },
    { failure: [{ text: "x", outcome: "" }], check: [] },
    { failure: [], check: Array.from({ length: RULES_MAX + 1 }, () => ({ text: "x" })) },
    { check: [] }, null, "x",
  ];
  for (const b of bad) assert.equal(rulesFromRows(b).ok, false, JSON.stringify(b)?.slice(0, 60));
});

test("R2: a rule's text or outcome that looks like a value is refused, naming the row", () => {
  const bad: [unknown, RegExp][] = [
    [{ failure: [], check: [{ text: "ABCDE1234F" }] }, /end check 1/],
    [{ failure: [], check: [{ text: "ok" }, { text: "mail me at a@b.com" }] }, /end check 2/],
    [{ failure: [{ text: "x", outcome: "call 9876543210" }], check: [] }, /stop rule 1/],
    [{ failure: [{ text: "ARN 123456789", outcome: "stop" }], check: [] }, /stop rule 1/],
  ];
  for (const [rows, re] of bad) {
    const r = rulesFromRows(rows);
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, re);
  }
  assert.ok(rulesFromRows({ failure: [{ text: "No records found", outcome: "nothing to download" }], check: [{ text: "Acknowledgement number" }] }).ok);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Snapshot } from "@orchesh/snapshot";
import { handSeenOf, handSent, outCount } from "./hand-send";

const steps = [{ op: "TYPE" as const, target: { role: "textbox", label: ["Type a message"] } }];
const snap = (box: "filled" | "empty" | "none", outs: number, ins = 0): Snapshot => ({
  page_sig: "s", url_path: "/", text_hashes: [],
  els: [
    ...(box === "none" ? [] : [{ id: 0, role: "textbox" as const, label: "Type a message", state: box }]),
    ...Array.from({ length: outs }, (_, i) => ({ id: 10 + i, role: "text" as const, shape: { len: 3, digits: false }, dir: "out" as const })),
    ...Array.from({ length: ins }, (_, i) => ({ id: 30 + i, role: "text" as const, shape: { len: 3, digits: false }, dir: "in" as const })),
  ],
});

test("D-rev35 handSent: filled at the gate, empty now, one more outgoing item", () => {
  const seen = handSeenOf(steps, snap("filled", 1));
  assert.deepEqual(seen, { filled: true, out: 1 });
  assert.equal(handSent(steps, seen, snap("empty", 2)), true);
});

test("D-rev35 handSent: each of the three facts is needed", () => {
  const seen = handSeenOf(steps, snap("filled", 1));
  assert.equal(handSent(steps, seen, snap("filled", 2)), false, "the box still holds text");
  assert.equal(handSent(steps, seen, snap("empty", 1)), false, "no new outgoing item");
  assert.equal(handSent(steps, seen, snap("empty", 1, 1)), false, "an incoming item is not an outgoing one");
  assert.equal(handSent(steps, handSeenOf(steps, snap("empty", 1)), snap("empty", 2)), false, "the box was empty at the gate");
  assert.equal(handSent(steps, seen, snap("none", 2)), false, "the box is not found");
  assert.equal(handSent(steps, undefined, snap("empty", 2)), false, "nothing was seen at the gate");
  assert.equal(handSent([], seen, snap("empty", 2)), false, "no TYPE step");
  assert.equal(outCount(snap("empty", 3, 2)), 3);
});

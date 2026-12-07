import assert from "node:assert/strict";
import { test } from "node:test";
import type { SnapEl, Snapshot } from "@orchesh/snapshot";
import { handSeenOf, handSent, refreshSeen } from "./hand-send";

const steps = [{ op: "TYPE" as const, target: { role: "textbox", label: ["Type a message"] } }];
type It = [dir: "in" | "out" | "-", len: number, reg?: number, digits?: boolean];
const snap = (box: "filled" | "empty" | "none", items: It[]): Snapshot => ({
  page_sig: "s", url_path: "/", text_hashes: [],
  els: [
    ...(box === "none" ? [] : [{ id: 0, role: "textbox", label: "Type a message", state: box } as SnapEl]),
    ...items.map(([dir, len, reg = 1, digits = false], i): SnapEl => ({ id: 10 + i, role: "text", shape: { len, digits }, reg, ...(dir === "-" ? {} : { dir }) })),
  ],
});
const OLD: It[] = [["in", 11], ["out", 7]];
const seenOld = () => handSeenOf(steps, snap("filled", OLD))!;

test("D-rev36 handSent: a new item at the END, last item out, box empty: sent", () => {
  assert.equal(handSent(steps, seenOld(), snap("empty", [...OLD, ["out", 9]])), true);
  assert.equal(handSent(steps, seenOld(), snap("empty", [...OLD, ["in", 4], ["out", 9]])), true, "a reply came in too");
  assert.equal(handSent(steps, handSeenOf(steps, snap("filled", []))!, snap("empty", [["out", 9]])), true, "an empty chat before");
});

test("D-rev36 handSent: no proof from a count, a prepend, a timestamp or another region", () => {
  assert.equal(handSent(steps, seenOld(), snap("empty", [["out", 30], ...OLD])), false, "an older own bubble prepended: the end did not change");
  assert.equal(handSent(steps, seenOld(), snap("empty", [...OLD, ["out", 5, 1, true]])), false, "digits-only shape (a time) is ignored");
  assert.equal(handSent(steps, seenOld(), snap("empty", [...OLD, ["out", 5, 2]])), false, "another region (the chat list) is not the message list");
  assert.equal(handSent(steps, seenOld(), snap("empty", [...OLD, ["in", 9]])), false, "the last item is incoming");
  assert.equal(handSent(steps, seenOld(), snap("empty", [...OLD, ["-", 9]])), false, "the last item has no side");
  assert.equal(handSent(steps, seenOld(), snap("empty", OLD)), false, "nothing new");
});

test("D-rev36 handSent: the box facts are still needed", () => {
  const grown = [...OLD, ["out", 9] as It];
  assert.equal(handSent(steps, seenOld(), snap("filled", grown)), false, "the box still holds text");
  assert.equal(handSent(steps, seenOld(), snap("none", grown)), false, "the box is not found");
  assert.equal(handSent(steps, handSeenOf(steps, snap("empty", OLD)), snap("empty", grown)), false, "the box was empty at the gate");
  assert.equal(handSent(steps, undefined, snap("empty", grown)), false);
  assert.equal(handSent([], seenOld(), snap("empty", grown)), false, "no TYPE step");
});

test("D-rev36 refreshSeen: a later ask while the box is filled replaces the facts; an empty box keeps the old", () => {
  const first = handSeenOf(steps, snap("empty", OLD));
  const later = handSeenOf(steps, snap("filled", [...OLD, ["in", 3]]));
  assert.equal(refreshSeen(first, later), later);
  assert.equal(refreshSeen(later, handSeenOf(steps, snap("empty", [...OLD, ["in", 3]]))), later);
  assert.equal(refreshSeen(undefined, first), first);
});

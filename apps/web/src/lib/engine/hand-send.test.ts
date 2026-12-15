import assert from "node:assert/strict";
import { test } from "node:test";
import type { SnapEl, Snapshot } from "@orchesh/snapshot";
import { asksToSend, handSeenOf, handSent, messageLeftInBox, refreshSeen } from "./hand-send";

const steps = [{ op: "TYPE" as const, target: { role: "textbox", label: ["Type a message"] } }];
type It = [dir: "in" | "out" | "-", len: number, reg?: string, num?: boolean];
const snap = (box: "filled" | "empty" | "none", items: It[]): Snapshot => ({
  page_sig: "s", url_path: "/", text_hashes: [],
  els: [
    ...(box === "none" ? [] : [{ id: 0, role: "textbox", label: "Type a message", state: box } as SnapEl]),
    ...items.map(([dir, len, reg = "log.1.8", num = false], i): SnapEl => ({ id: 10 + i, role: "text", shape: { len, digits: num, ...(num ? { num: true as const } : {}) }, reg, ...(dir === "-" ? {} : { dir }) })),
  ],
});
const OLD: It[] = [["in", 11], ["out", 7]];
const seenOld = () => handSeenOf(steps, snap("filled", OLD))!;

test("D-rev36 handSent: a new item at the END, last item out, box empty: sent", () => {
  assert.equal(handSent(steps, seenOld(), snap("empty", [...OLD, ["out", 9]])), true);
  assert.equal(handSent(steps, seenOld(), snap("empty", [...OLD, ["in", 4], ["out", 9]])), true, "a reply came in too");
  assert.equal(handSent(steps, handSeenOf(steps, snap("filled", []))!, snap("empty", [["out", 9]])), true, "an empty chat before");
});

test("D-rev37 handSent: the other side replied before done: a new out item among the new ones is enough", () => {
  assert.equal(handSent(steps, seenOld(), snap("empty", [...OLD, ["out", 9], ["in", 4]])), true);
  assert.equal(handSent(steps, seenOld(), snap("empty", [...OLD, ["in", 4], ["out", 9], ["in", 6]])), true);
});

test("D-rev37 handSent: a short own message with a digit is proof (only number-only text is ignored)", () => {
  // "ok at 5" has digits but is not number-only: it is an item (num false).
  assert.equal(handSent(steps, seenOld(), snap("empty", [...OLD, ["out", 7]])), true);
});

test("D-rev37 handSent: the old items must all be there (a scrolled list is not a send)", () => {
  const abc: It[] = [["in", 1], ["in", 2], ["in", 3]];
  const seen = handSeenOf(steps, snap("filled", abc))!;
  assert.equal(handSent(steps, seen, snap("empty", [["in", 2], ["in", 3], ["out", 9]])), false, "[a,b,c] -> [b,c,out]: the top went away");
  const seen2 = handSeenOf(steps, snap("filled", [["out", 5], ["out", 5]]))!;
  assert.equal(handSent(steps, seen2, snap("empty", [["out", 5], ["out", 5]])), false, "unchanged [out,out]");
  assert.equal(handSent(steps, seen2, snap("empty", [["out", 5], ["out", 5], ["out", 5]])), true, "one more out");
});

test("D-rev36 handSent: no proof from a count, a prepend, a timestamp or another region", () => {
  assert.equal(handSent(steps, seenOld(), snap("empty", [["out", 30], ...OLD])), false, "an older own bubble prepended: the end did not change");
  assert.equal(handSent(steps, seenOld(), snap("empty", [...OLD, ["out", 5, "log.1.8", true]])), false, "digits-only shape (a time) is ignored");
  assert.equal(handSent(steps, seenOld(), snap("empty", [...OLD, ["out", 5, "list.0.5"]])), false, "another region (the chat list) is not the message list");
  assert.equal(handSent(steps, seenOld(), snap("empty", [...OLD, ["in", 9]])), false, "only an incoming item is new");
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

test("WhatsApp bug 2: DONE is refused while the typed message is still in the box", () => {
  const typed = [{ op: "TYPE" as const, value: "session.message", target: { role: "textbox", label: ["Type a message"] } }];
  const order = "send hi to Chinnu on WhatsApp";
  assert.equal(messageLeftInBox(typed, snap("filled", OLD), order), true, "typed, never sent");
  assert.equal(messageLeftInBox(typed, snap("empty", [...OLD, ["out", 2]]), order), false, "box empty: it went");
  assert.equal(messageLeftInBox([...typed, { op: "CLICK" as const, target: { role: "button", label: ["Send"] } }], snap("filled", OLD), order), false, "a Send click came after");
  assert.equal(messageLeftInBox([...typed, { gate: { kind: "SUBMIT" } } as never], snap("filled", OLD), order), false, "a SUBMIT gate came after");
  assert.equal(messageLeftInBox(typed, snap("filled", OLD), "fill the form on httpbin but don't submit"), false, "the order says not to send");
  assert.equal(messageLeftInBox(typed, snap("filled", OLD), "open youtube and play a song"), false, "the order sends nothing");
  const search = [{ op: "TYPE" as const, value: "session.contact", target: { role: "textbox", label: ["Search or start a new chat"] } }];
  const searchSnap: Snapshot = { page_sig: "s", url_path: "/", text_hashes: [], els: [{ id: 0, role: "textbox", label: "Search or start a new chat", state: "filled" } as SnapEl] };
  assert.equal(messageLeftInBox(search, searchSnap, order), false, "a search box is not the message box");
});

test("asksToSend: send words yes, a no-send order no", () => {
  for (const g of ["send hi to amma", "reply ok to the last mail", "whatsapp ravi happy birthday", "post this on the form and submit"]) assert.equal(asksToSend(g), true, g);
  for (const g of ["fill the form but do not submit", "type my name without sending", "on wikipedia find the population of Hyderabad"]) assert.equal(asksToSend(g), false, g);
});

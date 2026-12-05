// M8 F3: "done" always works. The page before the hand-off is compared with the page now; a step the user did
// without a recorded target is saved as "you did: …" and replay hands it to the user. Hand-made snapshots, no DB.
import assert from "node:assert/strict";
import { test } from "node:test";
import { zRecipeStep } from "@orchesh/shared";
import type { SnapEl, Snapshot } from "@orchesh/snapshot";
import {
  HUMAN_ROLE, NO_CHANGE_WORDS, doneIntent, humanDoneStep, isHumanDoneStep, MARK_KEYS_MAX, pageChanged, pageMark,
} from "./human-done";

const snap = (page_sig: string, url_path: string, els: Omit<SnapEl, "id">[]): Snapshot =>
  ({ page_sig, url_path, els: els.map((e, id) => ({ id, ...e })), text_hashes: [] });

const LIST: Omit<SnapEl, "id">[] = [
  { role: "textbox", label: "Search or start a new chat" },
  { role: "button", label: "chinnu", row: true },
  { role: "button", label: "New chat" },
];
const list = snap("aaaa", "/", LIST);

test("pageMark keeps page facts and short element keys only (no label text)", () => {
  const m = pageMark(list);
  assert.equal(m.sig, "aaaa");
  assert.equal(m.path, "/");
  assert.equal(m.count, 3);
  assert.equal(m.keys.length, 3);
  for (const k of m.keys) assert.match(k, /^[0-9a-f]{8}$/);
  assert.ok(!JSON.stringify(m).includes("chinnu"), "no label in the mark");
});

test("pageMark caps the keys", () => {
  const many = snap("bbbb", "/", Array.from({ length: MARK_KEYS_MAX + 50 }, (_, i) => ({ role: "button" as const, label: `b${i}` })));
  assert.equal(pageMark(many).keys.length, MARK_KEYS_MAX);
  assert.equal(pageMark(many).count, MARK_KEYS_MAX + 50);
});

test("pageChanged: same page = no change", () => {
  assert.equal(pageChanged(pageMark(list), snap("aaaa", "/", LIST)), false);
});

test("pageChanged: another signature, path, element count or a new element = changed", () => {
  const m = pageMark(list);
  assert.equal(pageChanged(m, snap("cccc", "/", LIST)), true, "signature");
  assert.equal(pageChanged(m, snap("aaaa", "/chat", LIST)), true, "path");
  assert.equal(pageChanged(m, snap("aaaa", "/", [...LIST, { role: "textbox", label: "Type a message" }])), true, "count + new element");
  // Same count, one element swapped (WhatsApp opened the chat: the message box replaced a button).
  assert.equal(pageChanged(m, snap("aaaa", "/", [LIST[0]!, LIST[1]!, { role: "textbox", label: "Type a message" }])), true, "new element");
});

test("pageChanged: no page before the hand-off = changed (it cannot be shown that nothing happened)", () => {
  assert.equal(pageChanged(undefined, list), true);
});

test("humanDoneStep: a valid recipe step, by you, with the human marker; replay knows it", () => {
  const s = humanDoneStep({ id: "s03", intent: "open the chat with the contact", page: "aaaa", after: snap("dddd", "/", LIST) });
  assert.ok(zRecipeStep.safeParse(s).success, JSON.stringify(zRecipeStep.safeParse(s).error?.issues));
  assert.equal(s.by, "you");
  assert.equal(s.intent, "you did: open the chat with the contact");
  assert.equal(s.target?.role, HUMAN_ROLE);
  assert.deepEqual(s.expect, { next_page: "dddd" });
  assert.equal(isHumanDoneStep(s), true);
  // An ordinary step of the user or the AI is not one.
  assert.equal(isHumanDoneStep({ ...s, target: { role: "button", label: ["Send"] } }), false);
  assert.equal(isHumanDoneStep({ ...s, by: "ai" }), false);
});

test("humanDoneStep: no page after (left the site) or the same page = no expect; intent max 80", () => {
  const long = "x".repeat(200);
  const s = humanDoneStep({ id: "s01", intent: long, page: "aaaa" });
  assert.ok(zRecipeStep.safeParse(s).success);
  assert.deepEqual(s.expect, {});
  assert.ok(s.intent.length <= 80);
  assert.deepEqual(humanDoneStep({ id: "s01", intent: "a", page: "aaaa", after: list }).expect, {});
});

test("doneIntent: a session value in the intent is never saved (R2)", () => {
  // In training.ts the check is hintHasValue (any run of words) against the session's bind hashes.
  const isValue = (t: string) => /\bchinnu\b/i.test(t);
  assert.equal(doneIntent("open the chat with chinnu", isValue), "the step I could not do");
  assert.equal(doneIntent("open the chat", isValue), "open the chat");
  assert.equal(doneIntent(undefined, isValue), "the step I could not do");
});

test("the no-change question is one short line", () => {
  assert.equal(NO_CHANGE_WORDS, "I see no change on the page. Continue anyway?");
});

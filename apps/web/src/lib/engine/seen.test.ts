/**
 * M12 J10 (owner: "like a Claude Code agent … you see what it sees"): the value-blind "what I see" facts kept when an
 * act is sent: the page's first heading and the label + role of the control the act is on. Never a value: a label
 * that is the text of a session value (the chat row "chinnu" found by typing the value) is dropped.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Snapshot } from "@orchesh/snapshot";
import { seenOf } from "./seen";

const snap = (els: Snapshot["els"]): Snapshot => ({ page_sig: "p1", url_path: "/", els, text_hashes: [] });
const none = () => false;

test("J10: the page's first heading and the target's label + role", () => {
  const s = snap([
    { id: 1, role: "text", label: "Welcome back" },
    { id: 2, role: "heading", label: "New GST registration" },
    { id: 3, role: "heading", label: "Part A" },
    { id: 4, role: "textbox", label: "Legal name of business" },
  ]);
  assert.deepEqual(seenOf(s, 4, none), { page: "New GST registration", target: { role: "textbox", label: "Legal name of business" } });
});

test("J10: no heading, no target, no label: those parts are left out", () => {
  const s = snap([{ id: 1, role: "button" }, { id: 2, role: "textbox", secret: true, label: "Password" }]);
  assert.deepEqual(seenOf(s, 1, none), {});
  assert.deepEqual(seenOf(s, undefined, none), {});
  assert.deepEqual(seenOf(undefined, 1, none), {});
  // a password / OTP box keeps its label (a label, never the value)
  assert.deepEqual(seenOf(s, 2, none), { target: { role: "textbox", label: "Password" } });
});

test("J10: a list row (a chat in WhatsApp) is a row, not a button", () => {
  const s = snap([{ id: 1, role: "button", label: "Family group", row: true }]);
  assert.deepEqual(seenOf(s, 1, none), { target: { role: "row", label: "Family group" } });
});

test("J10 R2: a label or heading that is a session value's text is dropped", () => {
  const s = snap([{ id: 1, role: "heading", label: "chinnu" }, { id: 2, role: "button", label: "chinnu" }, { id: 3, role: "button", label: "Send" }]);
  const held = (t: string) => t === "chinnu";
  assert.deepEqual(seenOf(s, 2, held), {});
  assert.deepEqual(seenOf(s, 3, held), { target: { role: "button", label: "Send" } });
});

test("J10: a session tag or a long label is cleaned and cut", () => {
  const s = snap([{ id: 1, role: "heading", label: `Results for [session.q] ${"x".repeat(200)}` }, { id: 2, role: "link", label: "y".repeat(200) }]);
  const r = seenOf(s, 2, none);
  assert.ok(r.page && r.page.length <= 60 && !/session|\[/.test(r.page), r.page);
  assert.ok(r.target && r.target.label.length <= 40, r.target?.label);
});

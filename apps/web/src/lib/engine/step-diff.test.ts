// EXT (lane X): the end card's diff is labels only, and code picks the default button from it.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RecipeStep } from "@orchesh/shared";
import { diffSteps, pickDefault } from "./step-diff.ts";

const st = (id: string, o: Record<string, unknown> = {}) => ({ id, intent: id, op: "CLICK", gate: null, target: { role: "button", label: [id], name: id }, ...o }) as unknown as RecipeStep;
const search = st("search", { op: "TYPE", value: "session.contact", target: { role: "searchbox", label: ["Search"], name: "Search" } });
const open = st("open", { target: { role: "row", label: ["{contact}"], name: "{contact}" } });
const type = st("type", { op: "TYPE", value: "session.message", target: { role: "textbox", label: ["Type a message"], name: "Type a message" } });
const send = st("send", { gate: "SUBMIT", op: "CLICK", kind: "send", target: { role: "button", label: ["Send"], name: "Send" } });
const like = st("like", { target: { role: "button", label: ["Like"], name: "Like" } });
const old = [search, open, type, send];

test("steps added at the end only: update", () => {
  const d = diffSteps(old, [...old, like]);
  assert.equal(d.kept, 4);
  assert.deepEqual(d.rows.map((r) => [r.op, r.atEnd, r.step.act, r.step.target]), [["add", true, "CLICK", "a button"]]);
  assert.equal(pickDefault(d), "update");
});

test("nothing changed: update (nothing to lose)", () => {
  assert.equal(pickDefault(diffSteps(old, old)), "update");
});

test("a loop: new", () => {
  const d = diffSteps(old, old, { loop: true });
  assert.equal(d.loop, true);
  assert.equal(pickDefault(d), "new");
});

test("a new outcome (one more send): new", () => {
  const d = diffSteps(old, [...old, type, send]);
  assert.equal(d.newOutcome, true);
  assert.equal(pickDefault(d), "new");
});

test("an old step changed: new", () => {
  const other = st("open", { target: { role: "row", label: ["Archive"], name: "Archive" } });
  const d = diffSteps(old, [search, other, type, send]);
  assert.deepEqual(d.rows.map((r) => r.op), ["change"]);
  assert.equal(d.rows[0]!.was?.target, "Contact", "the old template is shown as the value's label");
  assert.equal(pickDefault(d), "new");
});

test("an old step removed: new", () => {
  const d = diffSteps(old, [search, open, send]);
  assert.deepEqual(d.rows.map((r) => [r.op, r.step.value]), [["remove", "Message"]]);
  assert.equal(pickDefault(d), "new");
});

test("a step added before an old one is not at the end: new", () => {
  const d = diffSteps(old, [search, like, open, type, send]);
  assert.deepEqual(d.rows.map((r) => [r.op, r.atEnd]), [["add", undefined]]);
  assert.equal(pickDefault(d), "new");
});

test("rows hold labels only: a value name is a label, a template is a label, never a value (R2)", () => {
  const d = diffSteps([], [search, open, type]);
  const text = JSON.stringify(d);
  assert.ok(text.includes("Contact") && text.includes("Message"), "the labels of session.contact / session.message");
  assert.ok(!text.includes("session."), "no value name");
  assert.ok(!text.includes("{contact}"), "no template");
});

test("L-5: an untemplated target name (maybe a contact's own name) is never shown, only the control's kind", () => {
  const chat = st("open", { target: { role: "row", label: ["Chinnu Kumar"], name: "Chinnu Kumar" } });
  const d = diffSteps([search], [search, chat]);
  assert.equal(d.rows[0]!.step.target, "a row");
  assert.ok(!JSON.stringify(d).includes("Chinnu"));
  assert.ok(!JSON.stringify(diffSteps([], [st("x", { target: { role: "row", label: ["Chat with {contact}"], name: "Chat with {contact}" } })])).includes("Chat with"), "a mixed name is not a template either");
});

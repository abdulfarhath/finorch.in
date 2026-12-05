/**
 * M5 D4: a step the AI repair fixed (same intent, the target's label changed) is saved in the draft new version:
 * the new label goes first in the step's labels. A label that is a session value's text is never saved (R2).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SkillContent } from "@orchesh/db";
import type { Recipe } from "@orchesh/shared";
import { textHash, type Snapshot } from "@orchesh/snapshot";
import { addNote, applyNotes, skillContext, targetNote } from "./repair-notes";

const recipe = {
  v: 3, name: "Sample message", domains: ["web.whatsapp.com"],
  steps: [
    { id: "s01", intent: "open the chat search", page: "p1", target: { role: "textbox", label: ["Search or start new chat"] }, op: "CLICK", by: "ai" },
    { id: "s02", intent: "press the send button", page: "p2", target: { role: "button", label: ["Send"] }, op: "CLICK", by: "ai" },
  ],
} as unknown as Recipe;
const before: SkillContent = { recipe, fieldmap: {}, gates: [] } as unknown as SkillContent;
const snap = (els: Snapshot["els"]) => ({ page_sig: "p1", els } as unknown as Snapshot);
const step = recipe.steps[0]!;

test("a repaired step with a new label becomes a target note", () => {
  const s = snap([{ id: 4, role: "textbox", label: "Search" }]);
  assert.deepEqual(targetNote(step, s, 4, new Set()), { kind: "target", before: "s01", role: "textbox", label: "Search" });
});

test("no note when the label is already saved, missing, secret, or a session value's text", () => {
  assert.equal(targetNote(step, snap([{ id: 4, role: "textbox", label: "search or start new chat" }]), 4, new Set()), undefined);
  assert.equal(targetNote(step, snap([{ id: 4, role: "textbox" }]), 4, new Set()), undefined);
  assert.equal(targetNote(step, snap([{ id: 4, role: "textbox", label: "OTP", secret: true }]), 4, new Set()), undefined);
  assert.equal(targetNote(step, snap([{ id: 4, role: "button", label: "Chinnu" }]), 4, new Set([textHash("Chinnu")])), undefined);
  assert.equal(targetNote(step, snap([{ id: 4, role: "button", label: "Chats", row: true }]), 4, new Set()), undefined, "a list row is not saved");
  assert.equal(targetNote(step, snap([{ id: 4, role: "text", label: "Hello" }]), 4, new Set()), undefined, "plain text is not a target");
  assert.equal(targetNote(step, snap([{ id: 4, role: "textbox", label: "Search" }]), 9, new Set()), undefined);
  assert.equal(targetNote(step, snap([{ id: 4, role: "textbox", label: "Search" }]), undefined, new Set()), undefined);
});

test("the draft version puts the new label first and keeps the old ones (max 3)", () => {
  const notes = [] as Parameters<typeof addNote>[0];
  assert.equal(addNote(notes, { kind: "target", before: "s01", role: "textbox", label: "Search" }), true);
  assert.equal(addNote(notes, { kind: "target", before: "s01", role: "textbox", label: "search" }), false);
  const after = applyNotes(before, notes);
  assert.deepEqual(after.recipe.steps[0]!.target, { role: "textbox", label: ["Search", "Search or start new chat"] });
  assert.deepEqual(after.recipe.steps[1]!.target, recipe.steps[1]!.target, "other steps unchanged");
  assert.equal(after.recipe.steps.length, 2, "no step added");
  assert.deepEqual(before.recipe.steps[0]!.target!.label, ["Search or start new chat"], "input not changed");
  const many = applyNotes(
    { ...before, recipe: { ...recipe, steps: [{ ...step, target: { role: "textbox", label: ["a", "b", "c"] } }] } as Recipe },
    [{ kind: "target", before: "s01", role: "textbox", label: "d" }],
  );
  assert.deepEqual(many.recipe.steps[0]!.target!.label, ["d", "a", "b"]);
});

// M10 I6: the user's approved rules (site + this subagent) reach the replay repair's resolver prompt.
test("I6 skillContext: the skill line, then the taught rules block; no rules -> the skill line only", () => {
  assert.equal(skillContext(recipe, []), "Skill: Sample message. Steps: 2.");
  const c = skillContext(recipe, [{ text: "Search the name first, never pick a chat by position" }]);
  assert.equal(c, "Skill: Sample message. Steps: 2.\n\nRules the user taught you:\n- Search the name first, never pick a chat by position");
});

// EXT / D-cc2 (7 Dec): the labels of the loop card and the marked [Yes, N] gate id. (The bind hash and the cover's life are bench rows.)
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Recipe, RecipeStep } from "@orchesh/shared";
import { COVER_MARK, coverNames, coverWords } from "./cover";

const t = (id: string, value: string, over: Partial<RecipeStep> = {}) => ({ id, op: "TYPE", value, gate: null, intent: id, by: "ai", target: { role: "textbox", label: [id] }, ...over }) as unknown as RecipeStep;
const send = { id: "s04", op: "CLICK", gate: "SUBMIT", intent: "send", by: "gate", target: { role: "button", label: ["Send"] } } as unknown as RecipeStep;
const recipe = { steps: [t("s01", "session.contact"), t("s03", "session.message"), send], repeat: { from: "s03", to: "s04", count: "session.repeat_count" } } as Pick<Recipe, "steps" | "repeat">;

test("the card names the message and the contact by their labels, never a value", () => {
  assert.deepEqual(coverWords(recipe, { "session.message": { label: "Message" } } as never), { message: "Message", contact: "Contact" });
});

test("the cover is bound to the values the loop types and the count", () => {
  assert.deepEqual(coverNames([t("s03", "session.message"), send]), ["session.message", "session.repeat_count"]);
});

test("the marked gate id is a suffix the plain gate id never has", () => {
  assert.ok(`01abc${COVER_MARK}`.endsWith(COVER_MARK) && !"01abc".endsWith(COVER_MARK));
});

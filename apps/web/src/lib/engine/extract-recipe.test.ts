// Feature #7: the extract step in the recipe (3-way step shape), learn-v4 kind, repair note extract_map, the EXTRACT explorer act.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SkillContent } from "@orchesh/db";
import { zRecipe, zRecipeStep, type ExtractionMap, type Recipe, type RecipeStep } from "@orchesh/shared";
import { zExploreAct, zExploreActs } from "./explore-schema";
import { kindOf, toFormat4 } from "./learn-v4";
import { addNote, applyNotes } from "./repair-notes";
import { collapseRepeats } from "./step-saver";

const map = (amount = "Amount"): ExtractionMap => ({
  v: 1, source: { kind: "table", headers: ["Invoice No", amount], index: 0 },
  columns: [{ header: "Invoice No", field: "invoice_no", type: "id" }, { header: amount, field: "amount", type: "money" }],
  pagination: { next: { role: "button", label: "Next page" }, max_pages: 20 }, format: "xlsx",
});
const ext = (id = "s02", m = map()): RecipeStep => ({ id, intent: "pull the invoice table", page: "p1", extract: { map: m }, by: "ai" }) as RecipeStep;
const open: RecipeStep = { id: "s01", intent: "open invoices", page: "p1", op: "CLICK", target: { role: "link", label: ["Invoices"] }, expect: {}, by: "ai" } as RecipeStep;

test("a step is exactly one of gate / action / extract", () => {
  assert.ok(zRecipeStep.safeParse(ext()).success);
  assert.ok(!zRecipeStep.safeParse({ ...ext(), op: "CLICK" }).success, "extract + op");
  assert.ok(!zRecipeStep.safeParse({ ...ext(), gate: "OTP" }).success, "extract + gate");
  assert.ok(!zRecipeStep.safeParse({ id: "s", intent: "x", page: "p" }).success, "none of the three");
  assert.ok(!zRecipeStep.safeParse({ ...ext(), extract: { map: { ...map(), v: 2 } } }).success, "a bad map");
});

test("the kind of an extract step is extract; toFormat4 keeps the map and no target", () => {
  assert.equal(kindOf(ext()), "extract");
  const r = toFormat4({ steps: [open, ext()], startUrl: "https://invoices.test/", host: "invoices.test", pageOf: { p1: { url_pattern: "https://invoices.test/invoices", landmarks: [] } }, tagOf: () => undefined })!;
  const s = r.steps[1]!;
  assert.equal(s.kind, "extract");
  assert.deepEqual(s.extract!.map, map());
  assert.equal(s.target, undefined);
  const recipe = zRecipe.safeParse({ ...r, name: "invoices", domains: ["invoices.test"], questions: [] });
  assert.ok(recipe.success, recipe.success ? "" : JSON.stringify(recipe.error.issues));
});

test("two extract steps in a row are not folded as a repeat", () => {
  assert.equal(collapseRepeats([ext("s01"), ext("s02", map("Total"))]).length, 2);
});

test("repair note extract_map: one per step; applyNotes swaps the map and keeps id, page and intent", () => {
  const recipe = { name: "inv", domains: ["invoices.test"], steps: [open, ext()], questions: [] } as Recipe;
  const before = { recipe, fieldmap: {}, gates: [] } as unknown as SkillContent;
  const notes = [] as Parameters<typeof applyNotes>[1];
  assert.ok(addNote(notes, { kind: "extract_map", before: "s02", map: map("Invoice amount") }));
  assert.ok(!addNote(notes, { kind: "extract_map", before: "s02", map: map("Other") }), "same step noted once");
  const out = applyNotes(before, notes);
  const s = out.recipe.steps[1]!;
  assert.equal(s.extract!.map.columns[1]!.header, "Invoice amount");
  assert.equal(s.extract!.map.columns[1]!.field, "amount");
  assert.equal(s.id, "s02");
  assert.equal(s.intent, "pull the invoice table");
  assert.equal(before.recipe.steps[1]!.extract!.map.columns[1]!.header, "Amount", "the old version is untouched");
  assert.ok(zRecipe.safeParse(out.recipe).success);
});

test("explorer act EXTRACT: format is optional (the map model reads it from the goal), a bad one is refused; the list shape accepts it", () => {
  assert.ok(zExploreAct.safeParse({ op: "EXTRACT", reason: "pull the table" }).success);
  assert.ok(zExploreAct.safeParse({ op: "EXTRACT", format: "csv", reason: "pull the table" }).success);
  assert.ok(!zExploreAct.safeParse({ op: "EXTRACT", format: "pdf", reason: "x" }).success);
  assert.ok(zExploreActs.safeParse({ acts: [{ op: "EXTRACT", format: "xlsx", reason: "r" }] }).success);
});

test("D-ext8: the EXTRACT rule rides on the goal of an extract or download order only", async () => {
  const { withExtract } = await import("../extract/goal");
  assert.match(withExtract("g", "extract"), /use op `EXTRACT`/);
  assert.match(withExtract("g", "download"), /use op `EXTRACT`/);
  assert.match(withExtract("g", "download"), /If the site gives the asked file itself/, "a download order prefers the site's own file (round-5 MED-1)");
  assert.doesNotMatch(withExtract("g", "extract"), /If the site gives/);
  assert.equal(withExtract("g", "send_message"), "g");
  assert.equal(withExtract("g", undefined), "g");
});

// Replay-lists (incident 01a25e5b): what a learned list step saves (A1, A2), what a healed one saves (A3), and the
// self-heal answers (B1, B2). Pure: no DB, no browser, no value in clear.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RepairNote } from "@orchesh/db";
import { zRecipe, type Recipe, type RecipeStep } from "@orchesh/shared";
import { textHash } from "@orchesh/snapshot";
import { kindOf, listPlaceAllowed, normaliseSteps, toFormat4 } from "./learn-v4";
import { fallbackGoal, FALLBACK_TURNS, healAct, healGoal } from "./replay-v4";
import { applyNotes } from "./repair-notes";

const step = (s: Partial<RecipeStep> & Pick<RecipeStep, "id" | "intent" | "page">): RecipeStep => ({ gate: null, by: "ai", ...s }) as RecipeStep;
const SIG_HOME = "1111111111111111";
const SIG_RES = "2222222222222222";
const SIG_WATCH = "3333333333333333";
const pageOf = {
  [SIG_HOME]: { url_pattern: "https://youtube.test/", landmarks: [{ role: "textbox", name: "Search" }] },
  [SIG_RES]: { url_pattern: "https://youtube.test/results", landmarks: [{ role: "heading", name: "Results" }] },
  [SIG_WATCH]: { url_pattern: "https://youtube.test/watch", landmarks: [{ role: "textbox", name: "Search" }] },
};
const LIST = { key: "ul>li.result", n: 0 };
const search = step({ id: "s01", intent: "search the song", page: SIG_HOME, op: "TYPE", target: { role: "textbox", label: ["Search"] }, value: "session.song", expect: { state: "filled", no_field_error: true } });
const click = (label: string, o: Partial<RecipeStep> = {}) => step({
  id: "s02", intent: "open the first search result", page: SIG_RES, op: "CLICK", target: { role: "link", label: [label], list: LIST },
  expect: { next_page: SIG_WATCH }, post: { kind: "play", title: "{song}" }, ...o,
});
const v4 = (steps: RecipeStep[], tagOf: (h: string) => string | undefined) => {
  const r = toFormat4({ steps: normaliseSteps(steps, tagOf), startUrl: "https://youtube.test/", host: "youtube.test", pageOf, tagOf })!;
  return { ...r, name: "play a song", domains: ["youtube.test"], questions: [] } as Recipe;
};
const none = () => undefined;
const songTag = (h: string) => (h === textHash("husn song") ? "session.song" : undefined);

test("A2: a value-dependent list click with a literal title saves its list place only (no title of the old order's results)", () => {
  const r = v4([search, click("HUSN SONG 1 Hour Loop")], none);
  const s = r.steps[1]!;
  assert.deepEqual(s.target, { role: "link", label: ["link 1"], list: LIST });
  assert.equal(s.kind, "open_item");
  assert.deepEqual(s.post, { kind: "open_item", page: "p3" }, "no title / header check: the new value's titles need not hold it");
  assert.equal(s.selectors, undefined);
  assert.doesNotMatch(JSON.stringify(r), /HUSN/);
  assert.ok(zRecipe.safeParse(r).success, "the recipe parses (format 4)");
});

test("A2: a list click whose title holds the value keeps the template name first and the place second", () => {
  const r = v4([search, click("husn song (official video)")], songTag);
  const t = r.steps[1]!.target!;
  assert.equal(t.name, "{song} (official video)");
  assert.deepEqual(t.list, LIST);
  assert.equal(kindOf(r.steps[1]!), "open_item");
});

test("A2: never a list place for a row that IS the value (a chat row {contact}), nor for a list no value decided", () => {
  const contact = (h: string) => (h === textHash("chinnu") ? "session.contact" : undefined);
  const wa = [
    step({ ...search, value: "session.contact" }),
    click("chinnu", { intent: "open the chat", target: { role: "button", label: ["chinnu"], list: { key: "div[list]>div[listitem]", n: 2 } }, post: { kind: "open_item" } }),
  ];
  const row = v4(wa, contact).steps[1]!.target!;
  assert.equal(row.name, "{contact}");
  assert.equal(row.list, undefined, "the row named by the value is the target, never 'the third row'");
  // A menu link clicked before any value was typed: a plain step, no list place.
  const menu = v4([click("Shorts", { id: "s01", post: { kind: "click" } })], none).steps[0]!.target!;
  assert.deepEqual([menu.name, menu.list], ["Shorts", undefined]);
});

test("A3: a healed list step becomes the list place in the next version (old labels gone, kind open_item)", () => {
  const before: Recipe = v4([search, click("husn song (official video)")], songTag);
  const old = { ...before, steps: before.steps.map((s, i) => (i === 1 ? { ...s, kind: "click" as const, target: { role: "link", label: ["Old title"], name: "Old title" }, post: { kind: "click", page: "p3" } } : s)) };
  const note: RepairNote = { kind: "target", before: "s02", role: "link", label: "link 1", list: LIST };
  const after = applyNotes({ recipe: old, fieldmap: {}, gates: { gates: [] } } as never, [note]).recipe;
  const s = after.steps[1]!;
  assert.deepEqual(s.target, { role: "link", label: ["link 1"], list: LIST });
  assert.equal(s.kind, "open_item");
  assert.deepEqual(s.post, { page: "p3", kind: "open_item" });
  assert.ok(zRecipe.safeParse(after).success);
});

test("B1/B2: WAIT is a wait, DONE is checked by code; the fallback has its own goal and a bounded turn count", () => {
  assert.deepEqual(healAct({ op: "WAIT", reason: "wait for results load" }), { op: "WAIT", reason: "wait for results load" });
  assert.deepEqual(healAct({ op: "DONE", reason: "it plays" }), { op: "DONE", reason: "it plays" });
  assert.equal(healAct({ op: "GATE", reason: "login" }).op, "BLOCKED", "a gate is still the owner's");
  const st = { id: "s02", intent: "open the first search result", page: "p2" } as RecipeStep;
  assert.match(fallbackGoal({ name: "play a song", stepNo: 2 }, st), /another way to do only this step/);
  assert.notEqual(fallbackGoal({ name: "x", stepNo: 2 }, st), healGoal({ name: "x", stepNo: 2 }, st));
  assert.ok(FALLBACK_TURNS >= 1 && FALLBACK_TURNS <= 3, "R7: a small, fixed number of tries");
});

test("review fix: a login name typed earlier does not make a portal menu a result list; a later Send or a valued key drops the place", () => {
  const login = step({ id: "s01", intent: "type the user name", page: SIG_HOME, op: "TYPE", target: { role: "textbox", label: ["Username"] }, value: "session.username", expect: { state: "filled", no_field_error: true } });
  const menu = v4([login, click("Returns", { post: { kind: "click" } })], none).steps[1]!.target!;
  assert.deepEqual([menu.name, menu.list], ["Returns", undefined], "a menu link keeps its name, no place");
  const pick = click("husn song (official video)");
  const send = { id: "s03", intent: "approve: click Send", page: SIG_WATCH, target: { role: "button", label: ["Send"] }, gate: "SUBMIT", by: "gate" } as RecipeStep;
  const withSend = v4([search, pick, send], songTag).steps[1]!.target!;
  assert.equal(withSend.list, undefined, "an item picked before a Send is a recipient: never by place");
  assert.equal(listPlaceAllowed(pick, "link 1", "ul>li.husn", [search], [], (h) => songTag(h)), true, "a word that is no whole value span stays");
  const keyTag = Object.assign((h: string) => songTag(h), { fold: (x: string) => (x.toLowerCase().replace(/-/g, " ") === "husn song" ? "session.song" : undefined) });
  assert.equal(listPlaceAllowed(pick, "link 1", "ul>li.result-husn-song", [search], [], keyTag), false, "a list key that holds the value is never saved (R2)");
});

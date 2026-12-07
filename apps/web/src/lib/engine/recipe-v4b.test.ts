// CORE2-3 follow-ups: every saved skill is a parameterised format 4 recipe (demo, Teach, Recorder import, old format 3
// skills), Prepare ticks {param} steps, the search before a row click is typed once, the re-learn guide is value-blind.
import assert from "node:assert/strict";
import { test } from "node:test";
import { zRecipe, type Recipe, type RecipeStep, type Trace } from "@orchesh/shared";
import { textHash, type SnapEl, type Snapshot } from "@orchesh/snapshot";
import { draftSteps, pageOfTrace, searchFirst, toFormat4, upgradeFormat3 } from "./learn-v4";
import { HEAL_TURNS, v4Of } from "./replay-v4";
import { v4HumanDone } from "./prepare-v4";
import { relearnGuide, relearnStartUrl, relearnStateOf } from "./relearn";
import { newSeen, noteSeen, seenAll } from "./upgrade-v4";
import { teachFormat4 } from "../teach";

const snap = (els: Omit<SnapEl, "id">[], page_sig = "1111111111111111", url_path = "/"): Snapshot =>
  ({ page_sig, url_path, els: els.map((e, id) => ({ id, ...e })), text_hashes: [] });
const tags = (v: Record<string, string>) => {
  const m = new Map(Object.entries(v).map(([tag, text]) => [textHash(text), tag]));
  return (h: string) => m.get(h);
};
const hashes = (v: Record<string, string>) => (p: string) => (v[p] !== undefined ? new Set([textHash(v[p]!)]) : undefined);
const step = (s: Partial<RecipeStep> & Pick<RecipeStep, "id" | "intent" | "page">): RecipeStep => ({ gate: null, by: "you", ...s }) as RecipeStep;

const LIST = "1111111111111111";
const CHAT = "2222222222222222";
const listPage = snap([{ role: "textbox", label: "Search" }, { role: "heading", label: "WhatsApp test" }, { role: "button", label: "chinnu", row: true }, { role: "button", label: "husn", row: true }], LIST);
const chatPage = (who: string) => snap([{ role: "textbox", label: "Search" }, { role: "heading", label: who }, { role: "textbox", label: "Type a message", state: "filled" }, { role: "button", label: "Send" }], CHAT);
const tagOf = tags({ "session.contact": "chinnu", "session.message": "hi" });

// What a demo / Recorder import gives writeDraft: format 3 steps with a value label and a value in an intent.
const recorded: RecipeStep[] = [
  step({ id: "s01", intent: "type in Search", page: LIST, op: "TYPE", target: { role: "textbox", label: ["Search"] }, value: "session.contact", expect: { state: "filled", no_field_error: true } }),
  step({ id: "s02", intent: "click chinnu", page: LIST, op: "CLICK", target: { role: "button", label: ["chinnu"] }, expect: { next_page: CHAT } }),
  step({ id: "s03", intent: "type in Type a message", page: CHAT, op: "TYPE", target: { role: "textbox", label: ["Type a message"] }, value: "session.message", expect: { state: "filled", no_field_error: true } }),
  { id: "s04", intent: "approve: click Send", page: CHAT, target: { role: "button", label: ["Send"] }, gate: "SUBMIT", by: "gate" },
];

test("demo / import: toFormat4 alone (the one shared function) normalises values: {param} labels, params, start, page ids", () => {
  const trace: Pick<Trace, "events"> = {
    events: [
      { type: "NAVIGATE", host: "whatsapp.test", page_sig: LIST, snapshot: listPage },
      { type: "CLICK", target: 2, page_sig: LIST, snapshot: listPage },
      { type: "CLICK", target: 3, page_sig: CHAT, snapshot: chatPage("chinnu") },
    ] as Trace["events"],
  };
  const pageOf = pageOfTrace(trace, "whatsapp.test", tagOf);
  assert.deepEqual(Object.keys(pageOf), [LIST, CHAT]);
  const v4 = toFormat4({ steps: recorded, startUrl: "https://whatsapp.test/", host: "whatsapp.test", pageOf, tagOf })!;
  const r: Recipe = { ...v4, name: "message", domains: ["whatsapp.test"], questions: [] };
  assert.equal(zRecipe.safeParse(r).success, true, JSON.stringify(zRecipe.safeParse(r).error?.issues));
  assert.equal(r.format, 4);
  assert.deepEqual(r.params!.map((p) => p.name), ["contact", "message"]);
  assert.equal(r.steps[1]!.target!.name, "{contact}");
  assert.equal(r.steps[1]!.intent, "click {contact}");
  assert.deepEqual(r.steps.map((s) => s.page), ["p1", "p1", "p2", "p2"]);
  assert.ok(!JSON.stringify(r).includes("chinnu"), "no value in the saved recipe");
  // No snapshots (a Recorder import): every page is the start pattern; still format 4 with start and params.
  const bare = toFormat4({ steps: recorded, host: "whatsapp.test", pageOf: {}, tagOf })!;
  assert.equal(zRecipe.safeParse({ ...bare, name: "x", domains: ["whatsapp.test"], questions: [] }).success, true);
  assert.deepEqual(bare.start, { url: "https://whatsapp.test/", url_pattern: "https://whatsapp.test/*", reset: "reload" });
});

test("Teach: the draft recipe becomes format 4 (start from the first site recorded, profile values as {param})", () => {
  const recipe: Recipe = { name: "message", domains: ["whatsapp.test"], steps: recorded, questions: [] };
  const trace = { events: [{ type: "NAVIGATE", host: "whatsapp.test", page_sig: LIST, snapshot: listPage }] as Trace["events"] };
  const r = teachFormat4(recipe, trace, tagOf);
  assert.equal(r.format, 4);
  assert.equal(r.start?.url, "https://whatsapp.test/");
  assert.equal(zRecipe.safeParse(r).success, true);
  assert.ok(!JSON.stringify(r).includes("chinnu"));
});

// An old format 3 skill: the row was saved by position ("button 3"), the intent names no value.
const old: Recipe = {
  name: "message a contact", domains: ["whatsapp.test"], questions: [],
  steps: [
    recorded[0]!,
    step({ id: "s02", intent: "open the chat", page: LIST, op: "CLICK", target: { role: "button", label: ["button 3"] }, expect: { next_page: CHAT } }),
    recorded[2]!, recorded[3]!,
  ],
};

test("format 3 -> 4 on a full replay: acted labels become {param} names, start + params + pages, valid and signed-ready", () => {
  const seen = newSeen();
  noteSeen(seen, old.steps[0]!, listPage, "whatsapp.test", 0);
  assert.equal(seenAll(old.steps, seen), false, "not every step done yet: no upgrade");
  noteSeen(seen, old.steps[1]!, listPage, "whatsapp.test", 2);
  noteSeen(seen, old.steps[2]!, chatPage("chinnu"), "whatsapp.test", 2);
  assert.equal(seenAll(old.steps, seen), true);
  const r = upgradeFormat3(old, { startUrl: "https://whatsapp.test/", host: "whatsapp.test", pageOf: seen.pageOf, acted: seen.acted, tagOf })!;
  assert.equal(zRecipe.safeParse(r).success, true, JSON.stringify(zRecipe.safeParse(r).error?.issues));
  assert.equal(r.format, 4);
  assert.equal(r.steps[1]!.target!.name, "{contact}", "the old position becomes the order's own contact");
  assert.deepEqual(r.steps[1]!.target!.label, ["{contact}", "button 3"]);
  assert.deepEqual(r.params!.map((p) => p.name), ["contact", "message"]);
  assert.equal(r.start?.url, "https://whatsapp.test/");
  assert.deepEqual(r.steps.map((s) => s.page), ["p1", "p1", "p2", "p2"]);
  assert.ok(!JSON.stringify(r).includes("chinnu"));
  assert.equal(upgradeFormat3(r, { pageOf: {}, acted: {}, tagOf }), null, "format 4 already: nothing to do");
});

test("Prepare on format 4: a {param} step ticks when the order's own value is on the page (filled by hash), not another", () => {
  const v4 = toFormat4({ steps: recorded, startUrl: "https://whatsapp.test/", host: "whatsapp.test", pageOf: pageOfTrace({ events: [
    { type: "NAVIGATE", host: "whatsapp.test", page_sig: LIST, snapshot: listPage },
    { type: "CLICK", target: 3, page_sig: CHAT, snapshot: chatPage("chinnu") },
  ] as Trace["events"] }, "whatsapp.test", tagOf), tagOf })!;
  const parts = v4Of({ ...v4, name: "m", domains: ["whatsapp.test"], questions: [] })!;
  const done = v4HumanDone(parts, "whatsapp.test", hashes({ contact: "chinnu", message: "hi" }));
  const open = v4.steps[1]!;
  assert.equal(open.target!.name, "{contact}");
  assert.equal(done(open, listPage), false, "the chat is not open yet");
  assert.equal(done(open, chatPage("chinnu")), true, "chinnu's chat is open: ticked");
  assert.equal(done(open, chatPage("husn")), false, "another chat is open: not ticked");
  const search = v4.steps[0]!;
  const typed = snap([{ role: "textbox", label: "Search", state: "filled" }, { role: "heading", label: "WhatsApp test" }], LIST);
  assert.equal(done(search, typed), true);
  assert.equal(done(search, listPage), false, "the search box is empty");
});

test("search before a row click: typed once per value name (a box that takes nothing is not typed until the act limit)", () => {
  const page = snap([{ role: "textbox", label: "Search" }, { role: "button", label: "chinnu", row: true }]);
  assert.deepEqual(searchFirst(page, page.els[1], "session.contact", [], []), { boxId: 0, name: "session.contact" });
  assert.equal(searchFirst(page, page.els[1], "session.contact", [], [textHash("chinnu")]), undefined);
  assert.equal(searchFirst(page, page.els[1], "session.search_text", [], [textHash("chinnu")]), undefined, "the same row under another value name");
});

test("self-heal: one AI re-inference per step miss (RC-8)", () => {
  assert.equal(HEAL_TURNS, 1);
});

test("relearnGuide: the old recipe's steps and start, value-blind for an old format 3 intent", () => {
  const withValue: Recipe = { ...old, steps: [old.steps[0]!, { ...old.steps[1]!, intent: "open chinnu's chat" }, old.steps[2]!, old.steps[3]!] };
  const g = relearnGuide(withValue, tagOf);
  assert.match(g, /2\. open \{contact\}'s chat/);
  assert.ok(!g.includes("chinnu"));
  const other = relearnGuide(withValue, tags({ "a value of an earlier order": "chinnu" }));
  assert.ok(!other.includes("chinnu"), "another order's value: the intent is replaced");
  assert.match(other, /2\. click button/);
  const v4 = toFormat4({ steps: recorded, startUrl: "https://whatsapp.test/", host: "whatsapp.test", pageOf: {}, tagOf })!;
  assert.match(relearnGuide({ ...v4 }), /Start from https:\/\/whatsapp\.test\//);
  // D-rev25 (5, R2): the start page goes in as origin + path only: a query holds the learned order's value.
  const yt = relearnGuide({ ...v4, start: { ...v4.start!, url: "https://youtube.test/results?search_query=husn+song#x" } });
  assert.match(yt, /Start from https:\/\/youtube\.test\/\./);
  assert.ok(!/husn|search_query/.test(yt), "no value of the old order in the guide");
  assert.equal(relearnStartUrl({ start: { ...v4.start!, url: "https://youtube.test/results?search_query=husn" } }), "https://youtube.test/", "the origin: a results page path is the old order too");
  assert.equal(relearnStartUrl({}), undefined);
});

test("D-rev25 (3): relearn state: due after two failed replays; tried once a re-learn ran after them (ask, not again)", () => {
  const bad = { status: "needs_repair", loopState: null };
  assert.equal(relearnStateOf([bad, bad], []), "due");
  assert.equal(relearnStateOf([bad, { status: "done", loopState: null }], []), "none");
  const t0 = new Date("2026-12-07T10:00:00Z"), t1 = new Date("2026-12-07T11:00:00Z");
  assert.equal(relearnStateOf([{ ...bad, createdAt: t0 }, { ...bad, createdAt: t0 }], [{ createdAt: t1 }]), "tried");
  assert.equal(relearnStateOf([{ ...bad, createdAt: t1 }, { ...bad, createdAt: t1 }], [{ createdAt: t0 }]), "due", "an older re-learn does not count");
});

// Review fixes (evaluator): the paths the builder's tests did not cover.
test("format 3 -> 4: a list row acted on whose label is no value of this order is not pinned as a literal name (no upgrade)", () => {
  const seen = newSeen();
  noteSeen(seen, old.steps[0]!, listPage, "whatsapp.test", 0);
  noteSeen(seen, old.steps[1]!, listPage, "whatsapp.test", 3); // the row clicked is "husn": not this order's contact
  noteSeen(seen, old.steps[2]!, chatPage("husn"), "whatsapp.test", 2);
  assert.equal(seenAll(old.steps, seen), true);
  const r = upgradeFormat3(old, { startUrl: "https://whatsapp.test/", host: "whatsapp.test", pageOf: seen.pageOf, acted: seen.acted, rows: seen.rows, tagOf });
  assert.equal(r, null, "a person's name from the list is never saved as the step's fixed target");
});

test("a save with no site (no start) still holds no value: steps are normalised even when format 4 cannot be built", () => {
  const steps = draftSteps({ steps: recorded, pageOf: {}, tagOf });
  assert.equal(steps.v4, null);
  assert.ok(!JSON.stringify(steps.steps).includes("chinnu"), "no value label in a format 3 fallback save");
  const recipe: Recipe = { name: "message", domains: [], steps: recorded, questions: [] };
  assert.ok(!JSON.stringify(teachFormat4(recipe, { events: [] }, tagOf)).includes("chinnu"), "Teach with no site: no value either");
});

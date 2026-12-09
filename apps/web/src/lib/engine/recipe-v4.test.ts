// CORE2-3 (SPEC-5 §5.2): recipe v2 = file format 4, learning and replay parts that need no DB, no browser, no model.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RepairNote } from "@orchesh/db";
import { zRecipe, type Recipe, type RecipeStep } from "@orchesh/shared";
import { textHash, type SnapEl, type Snapshot } from "@orchesh/snapshot";
import { kindOf, normaliseSteps, searchFirst, searchNameFrom, startOf, toFormat4 } from "./learn-v4";
import { healAct, healGoal, v4Check, v4Of } from "./replay-v4";
import { endedInRepair, LOADING_CAP, relearnFrom, relearnGuide } from "./relearn";
import { applyNotes } from "./repair-notes";
import { failedOnLoadingPage, markRepair, pageStillLoading } from "./guard";

const snap = (els: Omit<SnapEl, "id">[], url_path = "/", page_sig = "aaaaaaaaaaaaaaaa"): Snapshot =>
  ({ page_sig, url_path, els: els.map((e, id) => ({ id, ...e })), text_hashes: [] });
const tags = (v: Record<string, string>) => {
  const m = new Map(Object.entries(v).map(([tag, text]) => [textHash(text), tag]));
  return (h: string) => m.get(h);
};
const step = (s: Partial<RecipeStep> & Pick<RecipeStep, "id" | "intent" | "page">): RecipeStep => ({ gate: null, by: "ai", ...s }) as RecipeStep;

// The owner's WhatsApp order as the training loop saved it (format 3 steps, page signatures, a value label).
const SIG_LIST = "1111111111111111";
const SIG_CHAT = "2222222222222222";
const learned: RecipeStep[] = [
  step({ id: "s01", intent: "search the contact", page: SIG_LIST, op: "TYPE", target: { role: "textbox", label: ["Search"] }, value: "session.contact", expect: { state: "filled", no_field_error: true } }),
  step({ id: "s02", intent: "open chinnu's chat", page: SIG_LIST, op: "CLICK", target: { role: "button", label: ["chinnu"] }, expect: { next_page: SIG_CHAT } }),
  step({ id: "s03", intent: "type the message", page: SIG_CHAT, op: "TYPE", target: { role: "textbox", label: ["Type a message"] }, value: "session.message", expect: { state: "filled", no_field_error: true } }),
  { id: "s04", intent: "approve: click Send", page: SIG_CHAT, target: { role: "button", label: ["Send"] }, gate: "SUBMIT", by: "gate" },
];
const pageOf = {
  [SIG_LIST]: { url_pattern: "https://whatsapp.test/", landmarks: [{ role: "textbox", name: "Search" }, { role: "heading", name: "chinnu" }, { role: "heading", name: "WhatsApp test" }] },
  [SIG_CHAT]: { url_pattern: "https://whatsapp.test/", landmarks: [{ role: "textbox", name: "Search" }, { role: "textbox", name: "Type a message" }, { role: "button", name: "Send" }] },
};
const tagOf = tags({ "session.contact": "chinnu", "session.message": "hi" });

function wa(): Recipe {
  const v4 = toFormat4({ steps: normaliseSteps(learned, tagOf), startUrl: "https://whatsapp.test/", host: "whatsapp.test", pageOf, tagOf })!;
  return { ...v4, name: "message a contact", domains: ["whatsapp.test"], questions: [] };
}

test("RC-3: learning saves a value label and intent as {param}, never the value", () => {
  const out = normaliseSteps(learned, tagOf);
  assert.deepEqual(out[1]!.target!.label, ["{contact}"]);
  assert.equal(out[1]!.intent, "open {contact}'s chat");
  assert.ok(!JSON.stringify(out).includes("chinnu"));
  const other = normaliseSteps([step({ id: "s1", intent: "click Amma", page: SIG_LIST, op: "CLICK", target: { role: "button", label: ["Amma"] }, expect: {} })], tags({ "a value of an earlier order": "Amma" }));
  assert.ok(!JSON.stringify(other).includes("Amma"), "another order's value is dropped, not templated");
});

test("RC-1, RC-4, RC-5, RC-6: the format 4 recipe: params, start, pages by landmarks, strict names, kinds, selectors", () => {
  const r = wa();
  assert.equal(zRecipe.safeParse(r).success, true, JSON.stringify(zRecipe.safeParse(r).error?.issues));
  assert.equal(r.format, 4);
  assert.deepEqual(r.params!.map((p) => p.name), ["contact", "message"]);
  assert.deepEqual(r.start, { url: "https://whatsapp.test/", url_pattern: "https://whatsapp.test/*", reset: "reload" });
  assert.deepEqual(Object.keys(r.pages!), ["p1", "p2"]);
  assert.deepEqual(r.pages!.p1!.landmarks, [{ role: "textbox", name: "Search" }, { role: "heading", name: "WhatsApp test" }], "a landmark that is a value is dropped at the end");
  assert.deepEqual(r.steps.map((s) => s.page), ["p1", "p1", "p2", "p2"]);
  assert.deepEqual(r.steps.map((s) => s.kind), ["search", "open_item", "type", "send"]);
  const open = r.steps[1]!;
  assert.equal(open.target!.name, "{contact}");
  assert.deepEqual(open.selectors, [["aria/{contact}"], ["text/{contact}"]]);
  assert.deepEqual(open.post, { kind: "open_item", header: "{contact}", page: "p2" });
  assert.equal(open.expect?.next_page, undefined, "RC-5: no exact next page signature");
  assert.deepEqual(r.steps[0]!.post, { kind: "search", query: "{contact}" });
  assert.ok(!JSON.stringify(r).includes("chinnu"), "RC-10: the recipe holds no value");
});

test("RC-1: format 3 recipes still parse; format 4 refuses a {param} it does not declare and a page it does not have", () => {
  assert.equal(zRecipe.safeParse({ name: "x", domains: ["a.test"], steps: learned, questions: [] }).success, true);
  const r = wa();
  assert.equal(zRecipe.safeParse({ ...r, params: r.params!.filter((p) => p.name !== "contact") }).success, false);
  assert.equal(zRecipe.safeParse({ ...r, steps: r.steps.map((s) => ({ ...s, page: s.gate ? s.page : "p9" })) }).success, false);
  assert.equal(zRecipe.safeParse({ ...r, start: undefined }).success, false);
});

test("start page: the learning run's start URL, else the host; kinds from what a step does", () => {
  assert.deepEqual(startOf(undefined, "youtube.test"), { url: "https://youtube.test/", url_pattern: "https://youtube.test/*", reset: "reload" });
  assert.equal(startOf(undefined, undefined), undefined);
  assert.equal(kindOf(step({ id: "a", intent: "x", page: "p", op: "CLICK", target: { role: "link", label: ["{q} (official video)"], name: "{q} (official video)" }, expect: {} })), "play");
  assert.equal(kindOf(step({ id: "a", intent: "x", page: "p", op: "CLICK", target: { role: "button", label: ["Next"] }, expect: {} })), "click");
  assert.equal(kindOf({ id: "a", intent: "x", page: "p", target: { role: "button", label: ["Submit"] }, gate: "SUBMIT", by: "gate" }), "submit");
});

test("search before open: a row named by a value of the run, with no search yet, needs the search box first", () => {
  const page = snap([{ role: "textbox", label: "Search" }, { role: "button", label: "chinnu", row: true }, { role: "button", label: "Send" }]);
  assert.deepEqual(searchFirst(page, page.els[1], "session.contact", []), { boxId: 0, name: "session.contact" });
  assert.equal(searchFirst(page, page.els[1], "session.contact", [learned[0]!]), undefined, "searched already");
  assert.equal(searchFirst(page, page.els[2], "session.contact", []), undefined, "not a list row");
  assert.equal(searchFirst(snap([{ role: "button", label: "chinnu", row: true }]), { id: 0, role: "button", label: "chinnu", row: true }, "session.contact", []), undefined, "no search box");
  assert.equal(searchNameFrom(["Open WhatsApp", "Search the contact", "Open the chat"]), "session.contact");
  assert.equal(searchNameFrom(undefined), "session.search_text");
});

test("RC-5 replay check: a click passes when the page after it is the step's next page id", () => {
  const v4 = v4Of(wa())!;
  const check = v4Check(v4, () => "whatsapp.test");
  const open = wa().steps[1]!;
  const chat = snap([{ role: "textbox", label: "Search" }, { role: "textbox", label: "Type a message" }, { role: "button", label: "Send" }]);
  const list = snap([{ role: "textbox", label: "Search" }, { role: "heading", label: "WhatsApp test" }, { role: "button", label: "chinnu", row: true }]);
  assert.equal(check(open, chat, undefined).ok, true);
  assert.equal(check(open, list, undefined).ok, false);
  assert.equal(v4Of({ name: "x", domains: ["a.test"], steps: learned, questions: [] }), undefined, "format 3: no v4 parts");
});

test("RC-8 self-heal: the explorer gets the intent template only; a non-step answer is BLOCKED", () => {
  const goal = healGoal({ name: "message a contact", stepNo: 2 }, wa().steps[1]!);
  assert.match(goal, /step 2: open \{contact\}'s chat/);
  assert.deepEqual(healAct({ op: "TYPE", target_id: 3, value: "session.contact", reason: "search" }), { op: "TYPE", target_id: 3, bind: "session.contact", reason: "search" });
  assert.equal(healAct({ op: "STUCK", reason: "two chats match" }).op, "BLOCKED");
  assert.equal(healAct({ op: "OPEN", reason: "x" }).op, "BLOCKED");
});

test("RC-8: a healed target becomes the step's strict name and the page landmark in the next version", () => {
  const r = wa();
  const note: RepairNote = { kind: "target", before: "s01", role: "textbox", label: "Search or start a new chat" };
  const after = applyNotes({ recipe: r, fieldmap: { "session.contact": { label: "Contact", role: "textbox", required: true }, "session.message": { label: "Message", role: "textbox", required: true } }, gates: [{ kind: "SUBMIT", where: { step_id: "s04", page: "p2" } }] }, [note]);
  assert.equal(after.recipe.steps[0]!.target!.name, "Search or start a new chat");
  assert.deepEqual(after.recipe.pages!.p1!.landmarks[0], { role: "textbox", name: "Search or start a new chat" });
  assert.equal(zRecipe.safeParse(after.recipe).success, true);
  // A gate note on a page signature lands on the step's page id.
  const gated = applyNotes({ recipe: r, fieldmap: {}, gates: [] }, [{ kind: "gate", before: "s03", page: "9999999999999999", gate: "PAYMENT" }]);
  assert.equal(gated.recipe.steps.find((s) => s.gate === "PAYMENT")!.page, "p2");
});

test("RC-9: two replays in a row that needed repair make the next order learn again", () => {
  const rep = { status: "stopped", loopState: { needsRepair: "s01" } };
  const ok = { status: "done", loopState: {} };
  assert.ok(endedInRepair({ status: "failed", loopState: null }));
  assert.ok(endedInRepair({ status: "needs_repair", loopState: {} }));
  assert.ok(!endedInRepair({ status: "done", loopState: { needsRepair: "s01" } }), "a run that ended done healed itself");
  assert.ok(relearnFrom([rep, rep]));
  assert.ok(!relearnFrom([rep, ok]));
  assert.ok(!relearnFrom([rep]));
  const guide = relearnGuide(wa());
  assert.match(guide, /1\. search the contact/);
  assert.match(guide, /Start from https:\/\/whatsapp\.test\//);
});

test("9 Dec: a replay that failed only because the page was still loading does not count for a re-learn", () => {
  const loading = { status: "stopped", loopState: { needsRepair: "s01", repairWhy: "page_loading" as const } };
  const broken = { status: "stopped", loopState: { needsRepair: "s01" } };
  assert.ok(!endedInRepair(loading));
  assert.ok(!endedInRepair({ status: "failed", loopState: { repairWhy: "page_loading" } }));
  assert.ok(!relearnFrom([loading, broken]), "one loading failure and one real repair: not 2 in a row");
  assert.ok(relearnFrom([broken, broken]), "two real repairs still re-learn");
  assert.equal(pageStillLoading(snap([], "/")), true, "0 controls");
  assert.equal(pageStillLoading(snap([{ role: "button", label: ["a"] }, { role: "link", label: ["b"] }] as never)), false, "2 controls: loaded");
});

// ── CORE2-4 (SPEC-5 §5.3): the postcondition a learning run checked goes into the format 4 step ─────────────────

test("CORE2-4 PC-4: the learnt post (ready box, searched row, sent message) is kept in format 4, templates only", () => {
  const withPost = learned.map((s): RecipeStep => {
    if (s.id === "s01") return { ...s, post: { kind: "search", query: "{contact}", item: "{contact}" } };
    if (s.id === "s02") return { ...s, post: { kind: "open_item", header: "{contact}", ready: { role: "textbox", name: "Type a message" } } };
    if (s.id === "s04") return { ...s, post: { kind: "send", contains: "{message}", composer: { role: "textbox", name: "Type a message" } } };
    return s;
  });
  const v4 = toFormat4({ steps: normaliseSteps(withPost, tagOf), startUrl: "https://whatsapp.test/", host: "whatsapp.test", pageOf, tagOf })!;
  const r: Recipe = { ...v4, name: "message a contact", domains: ["whatsapp.test"], questions: [] };
  assert.equal(zRecipe.safeParse(r).success, true, JSON.stringify(zRecipe.safeParse(r).error?.issues));
  assert.deepEqual(r.steps[0]!.post, { kind: "search", query: "{contact}", item: "{contact}" });
  assert.deepEqual(r.steps[1]!.post, { kind: "open_item", header: "{contact}", ready: { role: "textbox", name: "Type a message" }, page: "p2" });
  assert.deepEqual(r.steps[3]!.post, { kind: "send", contains: "{message}", composer: { role: "textbox", name: "Type a message" } });
  assert.ok(!JSON.stringify(r).includes("chinnu") && !JSON.stringify(r).includes("\"hi\""), "RC-10: no value");
});

test("CORE2-4 PC-3: the replay check fails a step whose page does not show its postcondition (open_item: another chat)", () => {
  const r = wa();
  const v4 = v4Of(r)!;
  const hashes = (p: string) => (p === "contact" ? new Set([textHash("chinnu")]) : undefined);
  const check = v4Check(v4, () => "whatsapp.test", hashes);
  const open = { ...r.steps[1]!, post: { kind: "open_item", header: "{contact}" } };
  const chat = (h: string) => snap([{ role: "textbox", label: "Search" }, { role: "heading", label: h }, { role: "textbox", label: "Type a message" }, { role: "button", label: "Send" }]);
  assert.equal(check(open, chat("chinnu"), undefined).ok, true);
  const bad = check(open, chat("New chat 1"), undefined);
  assert.equal(bad.ok, false);
  assert.ok(!bad.ok && bad.failure === "expect_failed" && /postcondition/.test(bad.detail ?? ""), "a miss for the self-heal (RC-8)");
});

test("fix-relearn2: loading failures in a row count after all at the cap; a marker on a run that did not need repair means nothing", () => {
  const loading = { status: "needs_repair", loopState: { repairWhy: "page_loading" as const } };
  assert.ok(!relearnFrom([loading, loading]), "two blank-page replays: no re-learn");
  assert.ok(relearnFrom(Array.from({ length: LOADING_CAP }, () => loading)), `${LOADING_CAP} in a row: a page that never loads is a real problem`);
  assert.ok(!relearnFrom([loading, loading, { status: "done", loopState: null }]));
  assert.ok(!endedInRepair({ status: "done", loopState: { repairWhy: "page_loading" } }));
});

test("fix-relearn2: only the failure snapshot marks loading, never the loaded error page of few_ok", () => {
  const blank = snap([], "/");
  const reload = snap([{ role: "link", label: "Reload" }] as never, "/err", "bbbbbbbbbbbbbbbb");
  assert.equal(failedOnLoadingPage({}, blank), true, "the page after the failure still shows nothing");
  assert.equal(failedOnLoadingPage({ loadedSig: reload.page_sig }, reload), false, "few_ok: one control through the whole wait is an error page");
  assert.equal(failedOnLoadingPage({}, undefined), false);
  assert.equal(failedOnLoadingPage({}, snap([{ role: "button", label: "a" }, { role: "link", label: "b" }] as never)), false);
});

test("fix-relearn2 r3: loading replays are skipped between real ones; a stopped blank-page run still counts at the cap", () => {
  const loading = { status: "stopped", loopState: { needsRepair: "s01", repairWhy: "page_loading" as const } };
  const real = { status: "stopped", loopState: { needsRepair: "s01" } };
  const done = { status: "done", loopState: null };
  assert.ok(relearnFrom([loading, real, loading, real]), "real, loading, real, loading: the two real ones are two in a row");
  assert.ok(!relearnFrom([loading, real, loading, done]), "a real success between them stops it");
  assert.ok(!relearnFrom([loading, done, real, real]), "newest real replay was fine");
  assert.ok(relearnFrom([loading, loading, loading]), "stopped blank-page runs: the cap fires");
  assert.ok(!relearnFrom([loading, loading, done]));
});

test("fix-relearn2 r3: a real repair earlier in a run is never hidden by a later loading one", () => {
  const a: { needsRepair?: string; repairWhy?: "page_loading" } = {};
  markRepair(a, true, "s01");
  assert.deepEqual(a, { needsRepair: "s01", repairWhy: "page_loading" }, "loading only: marked, and the run counts as a step it could not do");
  markRepair(a, true, "s01");
  assert.equal(a.repairWhy, "page_loading", "the same hand-over twice (runStep, then handToHuman) says the same");
  markRepair(a, false, "s02");
  assert.equal(a.repairWhy, undefined, "a real one clears it");
  markRepair(a, true, "s03");
  assert.equal(a.repairWhy, undefined, "real then loading: the real evidence stays");
  assert.equal(a.needsRepair, "s03");
});

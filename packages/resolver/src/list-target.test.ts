// Replay-lists: list targets (A2), case-free templates (A1) and WAIT in the AI tier (B1), on hand-made snapshots.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RecipeStep } from "@orchesh/shared";
import { textHash, type SnapEl, type Snapshot } from "@orchesh/snapshot";
import { foldForms, listMatch, listTargetOf, nameMatches, resolve, strictMatch, templateOf, type ParamHashes, type ResolveDeps, type TagOf } from "./index";

const snap = (els: Omit<SnapEl, "id">[], url_path = "/results"): Snapshot =>
  ({ page_sig: "aaaa", url_path, els: els.map((e, id) => ({ id, ...e })), text_hashes: [] });
/** A stand-in for the case-free hash (the app uses bind_hash with the user's salt): lower case, one space. */
const fold = (t: string) => `fold:${t.toLowerCase().replace(/\s+/g, " ").trim()}`;
const values = (v: Record<string, string>): ParamHashes => {
  const h: ParamHashes = (p) => (v[p] === undefined ? undefined : new Set([textHash(v[p]!)]));
  h.fold = (p, text) => v[p] !== undefined && foldForms(text).some((f) => fold(f) === fold(v[p]!));
  return h;
};
const tagsOf = (v: Record<string, string>): TagOf => {
  const exact = new Map(Object.entries(v).map(([tag, text]) => [textHash(text), tag]));
  const folded = new Map(Object.entries(v).map(([tag, text]) => [fold(text), tag]));
  const t: TagOf = (h) => exact.get(h);
  t.fold = (text) => { for (const f of foldForms(text)) { const hit = folded.get(fold(f)); if (hit) return hit; } return undefined; };
  return t;
};

const RES = "ul>li.result";
const AD = "ul>li.ad-slot";
const results = (titles: string[], ads = 0) => snap([
  { role: "textbox", label: "Search", state: "filled" },
  ...Array.from({ length: ads }, (_, i) => ({ role: "link" as const, label: `Ad ${i}`, list: AD, item: i })),
  ...titles.map((t, i) => ({ role: "link" as const, label: t, list: RES, item: i })),
]);
const open = (target: NonNullable<RecipeStep["target"]>): RecipeStep => ({ id: "s02", intent: "open the first search result", page: "p2", op: "CLICK", kind: "open_item", target, expect: {} });

test("learn:case-insensitive-template: a lowercase value inside an UPPERCASE title becomes {param}; marks of the page stay", () => {
  const t = templateOf("JO TUM MERE HO | Anuv Jain (Official Video)", tagsOf({ "session.song": "jo tum mere ho" }));
  assert.deepEqual([t.text, t.params, t.blocked], ["{song} | Anuv Jain (Official Video)", ["song"], false]);
  // Punctuation inside the page's text is read as a space; a Unicode compatibility form folds (full-width letters).
  assert.equal(templateOf("Jo-Tum Mere Ho - Live", tagsOf({ "session.song": "jo tum mere ho" })).text, "{song} - Live");
  assert.equal(templateOf("ＨＵＳＮＡ official", tagsOf({ "session.song": "husna" })).text, "{song} official");
  // Another order's value is still blocked (R2), case or not.
  assert.equal(templateOf("CHINNU group", tagsOf({ "a value of an earlier order": "chinnu" })).blocked, true);
  // Word edges: never inside a word.
  assert.equal(templateOf("husnamatic", tagsOf({ "session.song": "husna" })).text, "husnamatic");
});

test("nameMatches folds case and punctuation for the {param} span only", () => {
  assert.ok(nameMatches("{song} | Full Song", "HUSNA | Full Song", values({ song: "husna" })));
  assert.ok(!nameMatches("{song} | Full Song", "HUSNA2 | Full Song", values({ song: "husna" })));
  assert.ok(!nameMatches("{song}", "HUSNA |", values({ song: "husna" })), "a folded span never swallows the page's marks");
});

test("listTargetOf: an item of a result list (2+ items hold the role); k = its place among the role in its item", () => {
  const s = snap([
    { role: "link", label: "A", list: "tbody>tr.hit", item: 0 }, { role: "link", label: "View", list: "tbody>tr.hit", item: 0 },
    { role: "link", label: "B", list: "tbody>tr.hit", item: 1 }, { role: "link", label: "View", list: "tbody>tr.hit", item: 1 },
    { role: "button", label: "Next", list: "form>div.f", item: 3 },
  ]);
  assert.deepEqual(listTargetOf(s, s.els[0]), { key: "tbody>tr.hit", n: 0 });
  assert.deepEqual(listTargetOf(s, s.els[3]), { key: "tbody>tr.hit", n: 1, k: 1 });
  assert.equal(listTargetOf(s, s.els[4]), undefined, "a lone button in field wrappers is no result list");
  assert.equal(listTargetOf(s, { id: 9, role: "link" }), undefined);
});

test("replay:list target: the learned place among items of the learned shape (ads of another shape never counted)", () => {
  const t = { role: "link", label: ["link 1"], list: { key: RES, n: 0 } };
  const page = results(["Brahmastra Love Anthem", "Arijit Hits"], 2);
  assert.equal(listMatch(t, page)?.label, "Brahmastra Love Anthem");
  assert.equal(strictMatch(open(t), page, values({ song: "kesariya" })).el?.label, "Brahmastra Love Anthem");
  assert.equal(listMatch({ ...t, list: { key: RES, n: 5 } }, page), undefined, "fewer items: no match, never another item");
  const m = strictMatch(open({ ...t, list: { key: RES, n: 5 } }), page, values({}));
  assert.equal(!m.el && m.failure, "no_match");
});

test("replay:list target with a {param} name: the name first, the place when no title holds the value", () => {
  const t = { role: "link", label: ["{song} (official video)"], name: "{song} (official video)", list: { key: RES, n: 0 } };
  const named = results(["kesariya lyrics", "KESARIYA (Official Video)"]);
  assert.equal(strictMatch(open(t), named, values({ song: "kesariya" })).el?.label, "KESARIYA (Official Video)", "the title that holds the value wins");
  const other = results(["Brahmastra Love Anthem", "Arijit Hits"]);
  assert.equal(strictMatch(open(t), other, values({ song: "kesariya" })).el?.label, "Brahmastra Love Anthem");
  // A step with no list keeps the old strict rule: a miss, never the first link.
  const { list: _l, ...plain } = t;
  assert.equal(strictMatch(open(plain), other, values({ song: "kesariya" })).el, undefined);
});

test("replay:list-row-nth-on-table: the k-th link of the n-th row", () => {
  const page = snap([
    { role: "link", label: "ZENTH INFRA", list: "tbody>tr.hit", item: 0 }, { role: "link", label: "View", list: "tbody>tr.hit", item: 0 },
    { role: "link", label: "Zenith Line", list: "tbody>tr.hit", item: 1 }, { role: "link", label: "View", list: "tbody>tr.hit", item: 1 },
  ]);
  assert.equal(listMatch({ role: "link", list: { key: "tbody>tr.hit", n: 1, k: 1 } }, page)?.id, 3);
  assert.equal(listMatch({ role: "link", list: { key: "tbody>tr.hit", n: 0 } }, page)?.id, 0);
  assert.equal(listMatch({ role: "button", list: { key: "tbody>tr.hit", n: 0 } }, page), undefined, "role must match");
});

const noCache = { lookup: async () => undefined, ok: async () => undefined, fail: async () => undefined };

test("heal:wait-looks-again: WAIT is no BLOCKED: the page settles, the model looks again on the new page", async () => {
  const loading = snap([{ role: "textbox", label: "Search", state: "filled" }]);
  const loaded = results(["First", "Second"]);
  const answers: string[] = [];
  let looks = 0;
  const step = open({ role: "link", label: ["Gone title"], name: "Gone title" });
  const deps: ResolveDeps = {
    cache: noCache, binds: new Set(), sessionTags: async () => ({ names: new Map() }),
    strict: (s, sn) => strictMatch(s, sn, values({})),
    look: async () => { looks++; return loaded; },
    execute: async () => snap([{ role: "heading", label: "Now playing First" }], "/watch"),
    aiResolve: async (input) => {
      const first = input.snapshot!.els.find((e) => e.label === "First");
      answers.push(first ? "CLICK" : "WAIT");
      return first ? { op: "CLICK", target_id: first.id, reason: "first result" } : { op: "WAIT", reason: "wait for results load" };
    },
    check: () => ({ ok: true }),
    aiTurnsMax: 1,
  };
  const r = await resolve(step, loading, deps);
  assert.equal(r.ok, true, "the step was done after the wait");
  assert.deepEqual(answers, ["WAIT", "CLICK"], "one WAIT, then the act on the settled page (one try budget)");
  assert.equal(looks, 1);
});

test("WAIT is bounded: a model that only says WAIT ends as a used-up miss, never BLOCKED and never a loop", async () => {
  const page = results(["First"]);
  let asked = 0;
  const deps: ResolveDeps = {
    cache: noCache, binds: new Set(), sessionTags: async () => ({ names: new Map() }),
    strict: () => ({ failure: "no_match", detail: "gone" }),
    look: async () => page,
    execute: async () => page,
    aiResolve: async () => { asked++; return { op: "WAIT", reason: "still loading" }; },
    check: () => ({ ok: true }),
    aiTurnsMax: 1,
  };
  const r = await resolve(open({ role: "link", label: ["x"], name: "x" }), page, deps);
  assert.equal(r.ok, false);
  assert.notEqual(!r.ok && r.failure, "blocked");
  assert.equal(asked, 3, "1 try + 2 settle looks");
});

test("identity rows stay exact: a target whose whole name is the value never matches another case (a chat 'Ravi' for 'ravi')", () => {
  const row: RecipeStep = { id: "s02", intent: "open the chat", page: "p1", op: "CLICK", kind: "open_item", target: { role: "button", label: ["{contact}"], name: "{contact}" }, selectors: [["aria/{contact}"]], expect: {} };
  const page = snap([{ role: "button", label: "Ravi", row: true }, { role: "button", label: "chinnu", row: true }], "/");
  assert.equal(strictMatch(row, page, values({ contact: "ravi" })).el, undefined, "no case-free identity match (not by name, not by selector)");
  assert.equal(strictMatch(row, page, values({ contact: "chinnu" })).el?.label, "chinnu");
});

test("review fix: a place never overrides the name: two rows read as the name and the place is neither -> ambiguous", () => {
  const t = { role: "link", label: ["{contact} (You)"], name: "{contact} (You)", list: { key: RES, n: 0 } };
  const page = results(["Other (You)", "Ravi (You)", "RAVI (You)"]);
  const m = strictMatch(open(t), page, values({ contact: "ravi" }));
  assert.equal(m.el, undefined, "never 'Other (You)', a row the name does not fit");
  assert.equal(!m.el && m.failure, "ambiguous");
  // The place IS one of the rows the name fits: it decides.
  const twice = results(["Ravi (You)", "RAVI (You)"]);
  assert.equal(strictMatch(open(t), twice, values({ contact: "ravi" })).el?.label, "Ravi (You)");
});

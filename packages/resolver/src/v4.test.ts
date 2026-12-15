// CORE2-3 (SPEC-5 §5.2): recipe format 4 helpers on hand-made snapshots: no browser, no DB, no value in clear.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RecipeStep } from "@orchesh/shared";
import { textHash, type SnapEl, type Snapshot } from "@orchesh/snapshot";
import {
  landmarksOf, nameMatches, pageMatches, pagePattern, pagesOf, resolve, stepCacheKey, strictMatch, targetHasParam, templateOf, urlMatches,
  type ParamHashes, type ResolveDeps,
} from "./index";

const snap = (els: Omit<SnapEl, "id">[], url_path = "/"): Snapshot =>
  ({ page_sig: "aaaa", url_path, els: els.map((e, id) => ({ id, ...e })), text_hashes: [] });
const values = (v: Record<string, string>): ParamHashes => (p) => (v[p] === undefined ? undefined : new Set([textHash(v[p]!)]));
const tags = (v: Record<string, string>) => {
  const m = new Map(Object.entries(v).map(([tag, text]) => [textHash(text), tag]));
  return (h: string) => m.get(h);
};

const open: RecipeStep = {
  id: "s02", intent: "open chat {contact}", page: "wa.main", op: "CLICK", kind: "open_item",
  target: { role: "button", label: ["{contact}"], name: "{contact}" }, selectors: [["aria/{contact}"]], expect: {},
};

test("RC-2: a {param} name matches the label whose text hash is the run value's, literals without case", () => {
  assert.ok(nameMatches("{contact}", "chinnu", values({ contact: "chinnu" })));
  assert.ok(!nameMatches("{contact}", "chinnu college", values({ contact: "chinnu" })));
  assert.ok(!nameMatches("{contact}", "chinnuuu", values({ contact: "chinnu" })));
  assert.ok(nameMatches("{q} (official video)", "kesariya  (Official Video)", values({ q: "kesariya" })));
  assert.ok(!nameMatches("{q} (official video)", "kesariya remix (ad)", values({ q: "kesariya" })));
  assert.ok(nameMatches("Search", "search", values({})));
  assert.ok(!nameMatches("{contact}", "chinnu", values({})), "a param with no value never matches");
});

test("RC-6: strict target: one match acts; two equal rows are a miss (never the first); none is a miss", () => {
  const one = snap([{ role: "textbox", label: "Search" }, { role: "button", label: "chinnu college", row: true }, { role: "button", label: "chinnu", row: true }]);
  assert.equal(strictMatch(open, one, values({ contact: "chinnu" })).el?.id, 2);
  const two = snap([{ role: "button", label: "chinnu", row: true }, { role: "button", label: "chinnu", row: true }]);
  const m = strictMatch(open, two, values({ contact: "chinnu" }));
  assert.equal(m.el, undefined);
  assert.equal(!m.el && m.failure, "ambiguous");
  assert.equal(strictMatch(open, one, values({ contact: "husn" })).el, undefined);
});

test("RC-6: selectors are ordered fallbacks under the same strict rule", () => {
  const asLink = snap([{ role: "link", label: "chinnu" }]);
  assert.equal(strictMatch(open, asLink, values({ contact: "chinnu" })).el?.id, 0, "aria/{contact} finds the link");
  const twoRoles = snap([{ role: "link", label: "chinnu" }, { role: "tab", label: "chinnu" }]);
  const m = strictMatch(open, twoRoles, values({ contact: "chinnu" }));
  assert.equal(m.el, undefined, "two fallback hits are a miss too");
});

test("RC-5: page identity = URL pattern + at least half of the landmarks", () => {
  const page = { url_pattern: "https://whatsapp.test/", landmarks: [{ role: "textbox", name: "Search" }, { role: "heading", name: "WhatsApp test" }] };
  const intro = snap([{ role: "textbox", label: "Search" }, { role: "heading", label: "WhatsApp test" }]);
  assert.ok(pageMatches(page, "whatsapp.test", intro));
  assert.ok(pageMatches(page, "whatsapp.test", snap([{ role: "textbox", label: "Search or start a new chat" }, { role: "heading", label: "WhatsApp test" }])), "one renamed landmark still fits");
  assert.ok(!pageMatches(page, "whatsapp.test", snap([{ role: "button", label: "Send" }])));
  assert.ok(!pageMatches(page, "web.whatsapp.test", intro), "another host");
  assert.deepEqual([...pagesOf({ main: page }, "whatsapp.test", intro)], ["main"]);
  assert.ok(urlMatches("https://youtube.test/watch", "youtube.test", "/watch"));
  assert.ok(!urlMatches("https://youtube.test/watch", "youtube.test", "/results"));
  assert.ok(urlMatches("https://portal.test/app/:id/edit", "portal.test", "/app/:id/edit"));
  assert.ok(urlMatches("https://whatsapp.test/*", "whatsapp.test", "/a/b"));
  assert.equal(pagePattern("YouTube.test", "/results"), "https://youtube.test/results");
});

test("RC-3 / RC-10: a label equal to or holding a run value becomes {param}; another value blocks it", () => {
  const tagOf = tags({ "session.contact": "chinnu", "session.search_query": "husn song", "(a value of an earlier order)": "Amma" });
  assert.deepEqual(templateOf("chinnu", tagOf), { text: "{contact}", params: ["contact"], blocked: false });
  assert.deepEqual(templateOf("husn song (official video)", tagOf), { text: "{search_query} (official video)", params: ["search_query"], blocked: false });
  assert.equal(templateOf("open chinnu's chat", tagOf).text, "open {contact}'s chat");
  assert.equal(templateOf("open chinnuuu", tagOf).text, "open chinnuuu", "a word that only starts with a value is not cut");
  assert.deepEqual(templateOf("Best of husn song", tagOf).text, "Best of {search_query}");
  assert.equal(templateOf("Amma", tagOf).blocked, true);
  assert.deepEqual(templateOf("Search", tagOf), { text: "Search", params: [], blocked: false });
});

test("RC-5: landmarks skip rows, values, made-up labels; fields first", () => {
  const tagOf = tags({ "session.contact": "chinnu" });
  const page = snap([
    { role: "heading", label: "chinnu" }, { role: "button", label: "Amma", row: true }, { role: "button", label: "Send" },
    { role: "textbox", label: "Search" }, { role: "textbox", label: "Type a message" }, { role: "button", label: "button 2" },
  ]);
  assert.deepEqual(landmarksOf(page, tagOf), [
    { role: "textbox", name: "Search" }, { role: "textbox", name: "Type a message" }, { role: "button", name: "Send" },
  ]);
});

test("RC-7: the cache key is intent template + page id + param names; a param target is not cached", () => {
  assert.equal(stepCacheKey(open), stepCacheKey({ ...open }));
  assert.notEqual(stepCacheKey(open), stepCacheKey({ ...open, page: "wa.chat" }));
  assert.ok(targetHasParam(open));
  assert.ok(!targetHasParam({ target: { role: "textbox", label: ["Search"], name: "Search" } }));
});

const noCache = { lookup: async () => undefined, ok: async () => { throw new Error("no cache write"); }, fail: async () => undefined };

test("resolve with strict deps: two rows are a miss that goes to the AI (self-heal), never a click on the first", async () => {
  const page = snap([{ role: "button", label: "chinnu", row: true }, { role: "button", label: "chinnu", row: true }]);
  let asked = 0;
  const acts: number[] = [];
  const deps: ResolveDeps = {
    cache: noCache, binds: new Set(), sessionTags: async () => ({ names: new Map() }),
    strict: (s, sn) => strictMatch(s, sn, values({ contact: "chinnu" })),
    execute: async (a) => { acts.push(a.target_id!); return page; },
    aiResolve: async () => { asked++; return { op: "BLOCKED", reason: "two chats match" }; },
    check: () => ({ ok: true }),
  };
  const r = await resolve(open, page, deps);
  assert.equal(r.ok, false);
  assert.equal(asked, 1, "one AI look");
  assert.deepEqual(acts, [], "nothing was clicked");
});

test("resolve with strict deps: the format 4 check replaces the page-left rule (a click that navigates)", async () => {
  const step: RecipeStep = { id: "s02", intent: "start the search", page: "yt.home", op: "CLICK", target: { role: "button", label: ["Search"], name: "Search" }, expect: {} };
  const home = snap([{ role: "textbox", label: "Search" }, { role: "button", label: "Search" }]);
  const results = snap([{ role: "link", label: "x" }], "/results");
  const writes: string[] = [];
  const deps: ResolveDeps = {
    cache: { lookup: async () => undefined, ok: async (p, k) => { writes.push(`${p}|${k}`); }, fail: async () => undefined },
    cacheKey: { page: "yt.home", key: stepCacheKey(step) }, binds: new Set(), sessionTags: async () => ({ names: new Map() }),
    strict: (s, sn) => strictMatch(s, sn, values({})),
    execute: async () => results,
    aiResolve: async () => { throw new Error("no AI"); },
    check: (_s, after) => (after.url_path === "/results" ? { ok: true } : { ok: false, failure: "expect_failed", detail: "no results page" }),
  };
  const r = await resolve(step, home, deps);
  assert.equal(r.ok, true);
  assert.deepEqual(writes, [`yt.home|${stepCacheKey(step)}`], "cached under the page id and the RC-7 key");
});

test("RC-8: aiTurnsMax 1 asks the AI once per step miss, then the user (a wrong look is not asked twice more)", async () => {
  const page = snap([{ role: "textbox", label: "Find a chat" }]);
  const step: RecipeStep = { id: "s01", intent: "search the contact", page: "wa.list", op: "TYPE", target: { role: "textbox", label: ["Search"], name: "Search" }, value: "session.contact", expect: { state: "filled" } };
  const run = async (aiTurnsMax?: number) => {
    let asked = 0;
    const deps: ResolveDeps = {
      cache: noCache, binds: new Set(["session.contact"]), sessionTags: async () => ({ names: new Map() }),
      strict: (s, sn) => strictMatch(s, sn, values({})),
      execute: async () => page,
      // An element that is not on the page: the try fails, the tier would go on.
      aiResolve: async () => { asked++; return { op: "CLICK", target_id: 99, reason: "the box" }; },
      check: () => ({ ok: false, failure: "expect_failed", detail: "not filled" }),
      ...(aiTurnsMax !== undefined ? { aiTurnsMax } : {}),
    };
    const r = await resolve(step, page, deps);
    return { ok: r.ok, asked };
  };
  assert.deepEqual(await run(1), { ok: false, asked: 1 }, "format 4 self-heal: one look");
  assert.deepEqual(await run(), { ok: false, asked: 3 }, "format 3 repair keeps R7's 3 tries");
});

const failOf = (m: ReturnType<typeof strictMatch>) => ("failure" in m ? m.failure : undefined);

test("live run 4: a target saved only as #<key> (a draggable column with no label) is found by its key, never the first of two", () => {
  const drag: RecipeStep = { id: "s1", intent: "drag a onto b", page: "p1", op: "DRAG", target: { role: "text", label: ["#column-a"] }, to: { role: "text", label: ["#column-b"] }, expect: {} };
  const page = snap([{ role: "heading", label: "Drag and Drop" }, { role: "text", key: "column-a", drag: true }, { role: "text", key: "column-b", drag: true }]);
  assert.equal(strictMatch(drag, page, values({})).el?.id, 1);
  assert.equal(failOf(strictMatch(drag, snap([{ role: "text", key: "column-b" }]), values({}))), "no_match");
  assert.equal(failOf(strictMatch(drag, snap([{ role: "text", key: "column-a" }, { role: "text", key: "column-a" }]), values({}))), "ambiguous");
  assert.equal(failOf(strictMatch(drag, snap([{ role: "button", key: "column-a" }]), values({}))), "no_match", "same role only");
});

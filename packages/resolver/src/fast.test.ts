// C1 (fast replay): the page fingerprint gate and a 50-step replay with no model call, on hand-made snapshots (no browser, no DB).
import assert from "node:assert/strict";
import { test } from "node:test";
import { zActOp, type Act, type RecipeStep } from "@orchesh/shared";
import type { SnapEl, Snapshot } from "@orchesh/snapshot";
import { cacheSlot, fastMatch, resolve, type CacheStore, type Fingerprint, type ResolveDeps } from "./index";

const snap = (sig: string, els: Omit<SnapEl, "id">[]): Snapshot => ({ page_sig: sig, url_path: "/p", els: els.map((e, id) => ({ id, ...e })), text_hashes: [] });
const btn = (label: string): Omit<SnapEl, "id"> => ({ role: "button", label });
const step = (i: number): RecipeStep => ({ id: `s${i}`, intent: `press b${i}`, page: "p", op: "CLICK", target: { role: "button", label: [`b${i}`] }, expect: {} });

test("fastMatch: same page, target once, the step rule agrees", () => {
  const s = snap("A", [btn("b1"), btn("b2")]);
  const fp: Fingerprint = { role: "button", label: "b2", sig: "A" };
  assert.deepEqual(fastMatch(s, fp, s.els[1]), { ok: true, el: s.els[1] });
});

test("fastMatch: any drift is a miss (no fingerprint, page_sig, label gone, two matches, rule picks another, secret)", () => {
  const s = snap("A", [btn("b1"), btn("b2")]);
  const fp: Fingerprint = { role: "button", label: "b2", sig: "A" };
  assert.equal(fastMatch(s, undefined, s.els[1]).ok, false, "never verified");
  assert.equal(fastMatch(s, { role: "button", label: "b2" }, s.els[1]).ok, false, "an old row with no page");
  assert.equal(fastMatch(snap("B", [btn("b1"), btn("b2")]), fp, s.els[1]).ok, false, "another page_sig");
  assert.equal(fastMatch(snap("A", [btn("b1"), btn("renamed")]), fp, s.els[1]).ok, false, "the label changed");
  assert.equal(fastMatch(snap("A", [btn("b2"), btn("b2")]), fp, s.els[1]).ok, false, "two matches");
  assert.equal(fastMatch(s, fp, s.els[0]).ok, false, "the step's own rule names another element");
  assert.equal(fastMatch(s, fp, undefined).ok, false, "the step's rule finds nothing");
  const secret = snap("A", [btn("b1"), { role: "button", label: "b2", secret: true }]);
  assert.equal(fastMatch(secret, fp, secret.els[1]).ok, false, "a secret field");
});

test("fastMatch: a param target row holds role + page only and the strict match names the element", () => {
  const s = snap("A", [btn("chinnu"), btn("other")]);
  assert.equal(fastMatch(s, { role: "button", sig: "A" }, s.els[0], { paramTarget: true }).ok, true);
  assert.equal(fastMatch(s, { role: "link", sig: "A" }, s.els[0], { paramTarget: true }).ok, false, "role differs");
  assert.equal(fastMatch(s, { role: "button", sig: "A", label: "chinnu" }, s.els[0], { paramTarget: true }).ok, false, "a row with a label is not a param row");
  assert.equal(fastMatch(s, { role: "button", sig: "Z" }, s.els[0], { paramTarget: true }).ok, false);
  assert.equal(fastMatch(s, { role: "button", sig: "A" }, undefined, { paramTarget: true }).ok, false);
});

function memoryCache(): CacheStore & { rows: Map<string, Fingerprint> } {
  const rows = new Map<string, Fingerprint>();
  return { rows, lookup: async (p, k) => rows.get(`${p}|${k}`), ok: async (p, k, fp) => void rows.set(`${p}|${k}`, fp), fail: async (p, k) => void rows.delete(`${p}|${k}`) };
}

/** A 50-step skill: step i presses b{i} on a page of 50 buttons; every page is its own page_sig. */
function replay50(cache: CacheStore, ai: () => Act) {
  const calls = { ai: 0, execute: 0 };
  const deps = (i: number, page: Snapshot): ResolveDeps => ({
    cache, binds: new Set(), sessionTags: async () => ({ names: new Map() }),
    execute: async () => { calls.execute++; return page; },
    aiResolve: async () => { calls.ai++; return ai(); },
  });
  return { calls, deps };
}

test("a 50-step saved skill replays with 0 model calls when the pages match, and its rows carry the page", async () => {
  const cache = memoryCache();
  const r = replay50(cache, () => ({ op: zActOp.enum.BLOCKED, reason: "never asked" }));
  const pages = Array.from({ length: 50 }, (_, i) => snap(`P${i}`, Array.from({ length: 50 }, (_, j) => btn(`b${j}`))));
  for (let i = 0; i < 50; i++) {
    const out = await resolve(step(i), pages[i]!, r.deps(i, pages[i]!));
    assert.ok(out.ok, `step ${i}`);
    assert.equal(out.ok && out.method, "rule");
  }
  assert.equal(r.calls.ai, 0);
  assert.equal(r.calls.execute, 50);
  // 2nd replay: every step finds a verified fingerprint for ITS page and takes the cache tier.
  for (let i = 0; i < 50; i++) {
    const slot = cacheSlot(step(i), pages[i]!);
    const fp = await cache.lookup(slot.page, slot.key);
    assert.equal(fastMatch(pages[i]!, fp, pages[i]!.els[i]).ok, true, `fast step ${i}`);
    const out = await resolve(step(i), pages[i]!, r.deps(i, pages[i]!));
    assert.ok(out.ok && out.method === "cache", `step ${i} by cache`);
  }
  assert.equal(r.calls.ai, 0, "0 model calls for 50 steps");
});

test("a changed page makes exactly one heal call and the healed element is cached with its page for the next run", async () => {
  const cache = memoryCache();
  let asked = 0;
  const r = replay50(cache, () => { asked++; return { op: zActOp.enum.CLICK, target_id: 1, reason: "renamed" }; });
  const changed = snap("P0x", [btn("b9"), btn("press 0 (new)")]);
  const out = await resolve(step(0), changed, r.deps(0, changed));
  assert.ok(out.ok && out.method === "ai");
  assert.equal(asked, 1, "exactly one heal call");
  const slot = cacheSlot(step(0), changed);
  const fp = await cache.lookup(slot.page, slot.key);
  assert.equal(fp?.label, "press 0 (new)");
  assert.equal(fp?.sig, "P0x");
});

test("a param step (sigOnly) leaves role + page and no label", async () => {
  const cache = memoryCache();
  const page = snap("Q", [btn("chinnu")]);
  const st: RecipeStep = { ...step(0), target: { role: "button", label: ["{contact}"], name: "{contact}" } };
  const d: ResolveDeps = {
    cache, binds: new Set(), sessionTags: async () => ({ names: new Map() }), execute: async () => page,
    aiResolve: async () => ({ op: zActOp.enum.BLOCKED, reason: "x" }),
    strict: (_s, p) => ({ el: p.els[0]!, match: "exact" }), sigOnly: { page: "p", key: "k" },
  };
  assert.ok((await resolve(st, page, d)).ok);
  assert.deepEqual(cache.rows.get("p|k"), { role: "button", sig: "Q" });
  assert.ok([...cache.rows.values()].every((f) => f.label === undefined && f.near === undefined && f.row === undefined), "no label, so no value (R2)");
});

test("a failed param step marks its role + page row stale, so the next replay is confirmed again", async () => {
  const cache = memoryCache();
  const page = snap("Q", [btn("chinnu")]);
  const st: RecipeStep = { ...step(0), target: { role: "button", label: ["{contact}"], name: "{contact}" } };
  const d: ResolveDeps = {
    cache, binds: new Set(), sessionTags: async () => ({ names: new Map() }), execute: async () => page,
    aiResolve: async () => ({ op: zActOp.enum.BLOCKED, reason: "x" }),
    strict: () => ({ failure: "no_match", detail: "none" }), sigOnly: { page: "p", key: "k" },
  };
  cache.rows.set("p|k", { role: "button", sig: "Q" });
  assert.equal((await resolve(st, page, d)).ok, false);
  assert.equal(await cache.lookup("p", "k"), undefined);
});

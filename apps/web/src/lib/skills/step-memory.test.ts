import assert from "node:assert/strict";
import { test } from "node:test";
import type { Tx } from "@orchesh/db";
import { ELEMENT_FAILS, learnPostSafe, learnPre, learnPreSafe, type LearnCtx, type Pre } from "./step-learn";
import { preferFor, preferStep, recordStep, stepKeyOf, targetOnPage, type Prefer } from "./step-memory";

const step = { op: "TYPE", target: { role: "textbox", label: ["Search"] } };
const prefer: Prefer = { role: "textbox", label: "Search or start", score: 1, pageSig: "P1" };
const one = [{ role: "textbox", label: "Search or start" }];

test("step keys: an op and a saved label; params, site keys and positions have none", () => {
  assert.equal(stepKeyOf({ op: "TYPE", target: { label: ["Search"] } }), "type:search");
  assert.equal(stepKeyOf({ op: "CLICK", target: { label: ["{contact}"] } }), undefined);
  assert.equal(stepKeyOf({ op: "CLICK", target: { label: ["#k9"] } }), undefined);
  assert.equal(stepKeyOf({ op: "CLICK", target: { label: ["button 2"] } }), undefined);
});

test("H4: the remembered element replaces the saved one only when the saved one is NOT on the page", () => {
  assert.deepEqual(preferStep(step, prefer, one, "P1").target?.label, ["Search or start"], "saved missing: swapped");
  const both = [...one, { role: "textbox", label: "Search" }];
  assert.equal(preferStep(step, prefer, both, "P1"), step, "saved element present: no swap");
  assert.equal(preferStep(step, prefer, [...one, ...one], "P1"), step, "two matches: not chosen");
  assert.equal(preferStep(step, prefer, [], "P1"), step);
  assert.equal(preferStep({ ...step, gate: "SUBMIT" }, prefer, one, "P1").target?.label[0], "Search", "a gate step never");
  assert.ok(targetOnPage(step, [{ role: "textbox", label: " search " }]));
  assert.ok(!targetOnPage(step, [{ role: "button", label: "Search" }]));
});

test("H4: the stored page signature must equal the page's", () => {
  assert.equal(preferStep(step, prefer, one, "P2"), step, "page_sig differs: no swap");
  assert.equal(preferStep(step, { ...prefer, pageSig: undefined }, one, "P1"), step, "no stored page: no swap");
  assert.equal(preferFor({ candidates: [{ ...prefer, pageSig: "P0" }, prefer] }, "P1"), prefer, "the candidate of this page is taken");
  assert.equal(preferFor({ candidates: [{ ...prefer, pageSig: "P0" }] }, "P1"), undefined);
});

test("LOW: preferFor skips a candidate equal to the saved target and tries the next one", () => {
  const same: Prefer = { role: "textbox", label: " search ", score: 5, pageSig: "P1" };
  assert.equal(preferFor({ candidates: [same, prefer] }, "P1", step.target), prefer);
  assert.equal(preferFor({ candidates: [same] }, "P1", step.target), undefined);
  assert.equal(preferFor({ candidates: [same] }, "P1"), same, "no saved target given: unchanged");
});

test("H4: a secret element is never preferred", () => {
  assert.equal(preferStep(step, prefer, [{ role: "textbox", label: "Search or start", secret: true }], "P1"), step);
});

const snapOf = (els: { id: number; role: string; label?: string }[], sig = "P1") => ({ els, page_sig: sig }) as never;
const mkCtx = (run: LearnCtx["run"], looks: unknown[] = []): LearnCtx => ({
  userId: "u", site: "wa.test", run, look: async () => looks.shift() as never, labelOf: async (l) => l,
});
const pre = (over: Partial<Pre> = {}): Pre => ({ step: step as never, snap: snapOf([]), key: "type:search", missed: false, waited: 0, found: true, learnedWait: 0, ...over });

test("M2: a throwing store never fails the step (learnPre: no swap, no wait; learnPost: nothing recorded)", async () => {
  const boom: LearnCtx["run"] = async () => { throw new Error("db down"); };
  const snap = snapOf([{ id: 1, role: "textbox", label: "Search" }]);
  const p = await learnPreSafe(mkCtx(boom), step as never, snap);
  assert.equal(p.step, step);
  assert.equal(p.found, true);
  await assert.doesNotReject(learnPostSafe(mkCtx(boom), pre(), step as never, { ok: true, targetId: 1, tries: 1, pageSig: "P1" }));
});

test("M1: a pause, halt, gate, missing data or AI cap never counts against the element and never doubles the wait", async () => {
  let calls = 0;
  const run: LearnCtx["run"] = async () => { calls++; throw new Error("must not be touched"); };
  const missed = pre({ missed: true, found: false, waited: 1500 });
  for (const execFailure of ["halt", "gate", "missing_data", "file_unavailable", "exec_error"]) {
    for (let i = 0; i < 3; i++) await learnPostSafe(mkCtx(run), missed, step as never, { ok: false, failure: "no_match", execFailure, pageSig: "P1" });
  }
  for (const failure of ["gate", "portal_down", "expect_failed", "field_error", "page_left", "bad_bind"]) {
    await learnPostSafe(mkCtx(run), missed, step as never, { ok: false, failure, pageSig: "P1" });
  }
  assert.equal(calls, 0, "no row was read or written");
  // An element-class failure with no execFailure does count.
  await learnPostSafe(mkCtx(run), missed, step as never, { ok: false, failure: "no_match", pageSig: "P1" });
  assert.equal(calls, 1);
});

test("LOW: a label that holds personal data is never stored", async () => {
  const tx = new Proxy({}, { get() { throw new Error("the store must not be touched"); } }) as unknown as Tx;
  await recordStep(tx, { userId: "u", site: "wa.test", stepKey: "click:row", role: "row", label: "ravi.kumar@example.com", ok: true });
  await recordStep(tx, { userId: "u", site: "wa.test", stepKey: "click:row", role: "row", label: "Chat", ok: true, healedFrom: "ravi.kumar@example.com" });
});

test("M2: a write is one INSERT ... ON CONFLICT DO UPDATE (no select-then-insert race)", async () => {
  const seen: string[] = [];
  const chain = (rows: unknown[]) => { const c: Record<string, unknown> = {}; for (const k of ["from", "where", "limit"]) c[k] = () => c; c.then = (ok: (v: unknown[]) => unknown) => ok(rows); return c; };
  const tx = {
    select: () => chain([]),
    insert: () => ({ values: () => ({ onConflictDoUpdate: () => { seen.push("upsert"); return Promise.resolve(); } }) }),
  } as unknown as Tx;
  await recordStep(tx, { userId: "u", site: "wa.test", stepKey: "type:search", role: "textbox", label: "Search", ok: true, waitMs: 500 });
  assert.deepEqual(seen, ["upsert", "upsert"], "the wait row and the element row are both upserts");
});

test("MED: a BLOCKED failure (a login, OTP, captcha, payment or submit gate page) is never counted", async () => {
  let calls = 0;
  const run: LearnCtx["run"] = async () => { calls++; throw new Error("must not be touched"); };
  await learnPostSafe(mkCtx(run), pre({ missed: true, found: false, waited: 1500 }), step as never, { ok: false, failure: "blocked", pageSig: "P1" });
  assert.equal(calls, 0, "blocked: no row read or written, no doubled wait");
  assert.ok(!ELEMENT_FAILS.has("blocked"));
  for (const f of ["no_match", "ambiguous", "stale_target"]) assert.ok(ELEMENT_FAILS.has(f));
});

test("R2: a page with a secret field is never swapped on (learnPre waits, no swap)", async () => {
  const els = [{ id: 1, role: "textbox", label: "Search or start" }, { id: 2, role: "textbox", label: "Password", secret: true }];
  const run: LearnCtx["run"] = async (fn) => fn({
    select: () => ({ from: () => ({ where: async () => [{ role: "textbox", label: "Search or start", score: 5, fails: 0, pageSig: "P1", waitMs: 0, lastOkAt: new Date() }] }) }),
  } as never);
  const withSecret = await learnPre(mkCtx(run), step as never, snapOf(els as never));
  assert.equal(withSecret.swapped, undefined, "secret page: no swap");
  const without = await learnPre(mkCtx(run), step as never, snapOf([els[0]!]));
  assert.equal(without.swapped, true, "no secret field: the swap happens");
});

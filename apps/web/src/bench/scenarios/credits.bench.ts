/**
 * Credits plan (D-credits1..6): the run meter, end to end on the real engine with the mocked AI (bench model). With the
 * flag FINORCH_CREDITS on and FINORCH's own key set (a bench-only stand-in, never a real key), a run with no key of the
 * user's own is metered on the platform key (D1):
 *   reserve   at start ceil(1.5 x estimate), at most the user's "stop a task above" setting; a balance below the hold
 *             starts nothing and says so in plain words (NO_CREDITS).
 *   cap       at 90% of the hold the run waits at a SETUP gate (~setup:credits); done sets more aside and the run goes on;
 *             done with too few credits keeps the wait.
 *   charge    at the final status: what it used (never above the hold), the hold released, once (idempotent).
 *   refund    D5: a user stop charges what was used; a failed learning run gets half its AI back.
 * The flag is off by default: the last row shows a run with the flag off writes nothing to the ledger.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { transition, withUser } from "@orchesh/db";
import { browserCredits, fallbackRates, RUN_CREDITS_TERMS, runUse } from "@orchesh/shared";
import { appDb } from "@/lib/db";
import { loadPriceBook } from "@/lib/credits/estimate";
import { settleRun } from "@/lib/credits/meter";
import { q } from "../harness/checks";
import { approveSend, lastRun } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const ORDER = "message chinnu saying hi on whatsapp";

/** The flag on, FINORCH's own key "set" (a bench-only stand-in: only whether it is set is ever read). */
async function metered<T>(fn: () => Promise<T>): Promise<T> {
  process.env.FINORCH_CREDITS = "on";
  process.env.FINORCH_PLATFORM_KEY = "bench-only-not-a-key";
  try { return await fn(); } finally {
    delete process.env.FINORCH_CREDITS;
    delete process.env.FINORCH_PLATFORM_KEY;
  }
}

type Line = { kind: string; amount: number; run_id: string | null; note: string | null };
/** The user's ledger lines, oldest first; lines of one transaction (one created_at) in the order the meter writes them. */
const ledger = (w: World) => q<Line>(w, `select kind, amount, run_id, note from credit_ledger where user_id = '${w.user.id}'
  order by created_at, array_position(array['grant','topup','expire','reserve','release','charge','refund'], kind), id`);
const sum = (rows: readonly Line[]) => rows.reduce((s, r) => s + r.amount, 0);
const runRow = async (w: World, id: string) =>
  (await q<{ status: string; credits_mode: string | null; credits_reserved: number; credits_charged: number | null }>(w,
    `select status, credits_mode, credits_reserved, credits_charged from runs where id = '${id}'`))[0]!;
const openGate = async (w: World, id: string) =>
  (await q<{ kind: string; step_id: string }>(w, `select kind, step_id from gate_events where run_id = '${id}' and closed_at is null`))[0];
/** This month's plan credits written up front (the lazy grant then writes nothing): a small balance for a row. */
const grantOnly = (w: World, credits: number) => q(w,
  `insert into credit_ledger (id, user_id, kind, amount, idempotency_key, note) values (gen_random_uuid(), '${w.user.id}', 'grant', ${credits}, 'grant:${w.user.id}:${new Date().toISOString().slice(0, 7)}', 'bench grant')`);
const stopAbove = (w: World, n: number) => q(w, `update users set settings = settings || '{"creditStopAbove": ${n}}'::jsonb where id = '${w.user.id}'`);

/**
 * What the run's ai_usage rows cost in credits up to its final status, by the shared math (an unknown model = the dearest
 * one). A chat reply about the result after the end is not in the charge (SHORTCUTS: settled at the final status).
 */
async function aiUsed(w: World, runId: string): Promise<number> {
  const usage = await q<{ model: string; input_t: number; output_t: number; cache_read_t: number; cache_write_t: number }>(w,
    `select a.model, a.input_t, a.output_t, a.cache_read_t, a.cache_write_t from ai_usage a join runs r on r.id = a.run_id
     where a.run_id = '${runId}' and (r.ended_at is null or a.created_at <= r.ended_at)`);
  const book = await withUser(appDb(), w.user.id, (tx) => loadPriceBook(tx));
  assert.ok((fallbackRates(book, new Date())?.input ?? 0) > 0, "the price book is seeded");
  return runUse({
    mode: "platform", book, at: new Date(), browser: { live: false, ms: 0, streamBytes: 0 },
    usage: usage.map((u) => ({ model: u.model, inputT: u.input_t, outputT: u.output_t, cacheReadT: u.cache_read_t, cacheWriteT: u.cache_write_t })),
  }).ai;
}

scenario("credits:reserve-at-start-charge-at-done-release-once", {}, (w) => metered(async () => {
  await w.human.say(ORDER);
  const run = (await lastRun(w))!;
  const start = await runRow(w, run.id);
  assert.equal(start.credits_mode, "platform", "no key of the user's own + FINORCH's key set = metered on the platform key (D1)");
  assert.ok(start.credits_reserved > 0, "a hold is set aside at start");
  const before = await ledger(w);
  assert.deepEqual(before.map((r) => r.kind), ["grant", "reserve"], "the month's Free credits, then the hold");
  assert.equal(before[0]!.amount, 500, "Free = 500 credits a month (D3)");
  assert.equal(before[1]!.amount, -start.credits_reserved);
  assert.equal(sum(before), 500 - start.credits_reserved, "the hold is off the balance while the run runs");

  await approveSend(w);
  const end = await runRow(w, run.id);
  assert.equal(end.status, "done");
  const used = await aiUsed(w, run.id);
  assert.ok(used > 0, "the run used some AI");
  assert.equal(end.credits_charged, Math.min(used, end.credits_reserved), "charged what it used, never above the hold");
  const after = await ledger(w);
  assert.deepEqual(after.map((r) => r.kind), ["grant", "reserve", "release", "charge"], "the hold is released and the use charged; no refund for a done run");
  assert.equal(after[2]!.amount, end.credits_reserved, "the whole hold comes back");
  assert.equal(sum(after), 500 - end.credits_charged!, "balance = Free - charged");

  // Idempotent: a second settle (a repeated engine step, the settle-missed sweep) writes nothing.
  assert.equal(await withUser(appDb(), w.user.id, (tx) => settleRun(tx, run.id)), null);
  assert.equal((await ledger(w)).length, after.length, "nothing written twice");
}));

scenario("credits:too-few-credits-start-nothing-in-plain-words", {}, (w) => metered(async () => {
  await grantOnly(w, 20);
  const r = await w.human.say(ORDER);
  assert.equal(await lastRun(w), undefined, "no run starts");
  assert.match(String(r.error ?? ""), /^This task needs about \d+ credits set aside, and you have 20\. It did not start\. See Settings > Credits\.$/);
  assert.deepEqual((await ledger(w)).map((l) => l.kind), ["grant"], "nothing set aside");
}));

scenario("credits:ask-at-90-percent-done-sets-more-aside-and-goes-on", {}, (w) => metered(async () => {
  await stopAbove(w, 10); // "stop a task above 10 credits": the hold is 10, the run uses more
  await w.human.say(ORDER);
  const run = (await lastRun(w))!;
  assert.equal((await runRow(w, run.id)).credits_reserved, 10, "the hold is at most the stop-above setting");
  await approveSend(w);
  assert.deepEqual(await openGate(w, run.id), { kind: "SETUP", step_id: "~setup:credits" }, "at 90% of the hold the run waits for the user");
  assert.equal((await runRow(w, run.id)).status, "waiting_human");
  const card = (await w.human.cards()).filter((c) => c.t === "your_turn" && c.data.runId === run.id).at(-1);
  assert.match(JSON.stringify(card?.data ?? {}), /This task has used \d+ of the 10 credits set aside for it\. It needs about 20 more credits\. Go on\?/);

  await w.human.action({ type: "continue", runId: run.id });
  assert.notEqual((await openGate(w, run.id))?.step_id, "~setup:credits", "done: that wait closes");
  assert.equal((await runRow(w, run.id)).credits_reserved, 30, "20 more set aside (half the hold, at least 20)");
  assert.deepEqual((await ledger(w)).filter((l) => l.kind === "reserve").map((l) => l.amount), [-10, -20]);

  // To the end (another ask is answered the same way): charged at most the hold, the hold released.
  for (let i = 0; i < 6 && (await openGate(w, run.id))?.step_id === "~setup:credits"; i++) await w.human.action({ type: "continue", runId: run.id });
  await approveSend(w);
  const end = await runRow(w, run.id);
  assert.equal(end.status, "done");
  assert.ok(end.credits_charged! <= end.credits_reserved, "never charged above the hold");
  const lines = await ledger(w);
  assert.equal(lines.filter((l) => l.kind === "release").reduce((s, l) => s + l.amount, 0), end.credits_reserved, "every credit set aside is released");
  assert.equal(sum(lines), 500 - end.credits_charged!);
}));

scenario("credits:done-without-credits-keeps-the-wait-a-stop-charges-what-was-used", {}, (w) => metered(async () => {
  await grantOnly(w, 15);
  await stopAbove(w, 10); // hold 10, 5 left: the next 20 are not there
  await w.human.say(ORDER);
  const run = (await lastRun(w))!;
  await approveSend(w);
  assert.deepEqual(await openGate(w, run.id), { kind: "SETUP", step_id: "~setup:credits" });
  const r = await w.human.action({ type: "continue", runId: run.id });
  assert.equal(r.error, RUN_CREDITS_TERMS.noMore(20, 5), "done says why it cannot go on, in plain words");
  assert.deepEqual(await openGate(w, run.id), { kind: "SETUP", step_id: "~setup:credits" }, "the wait stays open");
  assert.equal((await runRow(w, run.id)).credits_reserved, 10, "nothing more set aside");

  await w.human.action({ type: "run_stop", runId: run.id });
  const end = await runRow(w, run.id);
  assert.equal(end.status, "stopped");
  assert.equal(end.credits_charged, Math.min(await aiUsed(w, run.id), 10), "D5 user stopped: charge what was used (capped at the hold)");
  const lines = await ledger(w);
  assert.deepEqual(lines.map((l) => l.kind), ["grant", "reserve", "release", "charge"], "no refund for a user stop");
  assert.equal(sum(lines), 15 - end.credits_charged!);
}));

scenario("credits:failed-learning-run-gets-half-its-ai-back", {}, (w) => metered(async () => {
  await w.human.say(ORDER);
  const run = (await lastRun(w))!;
  assert.equal(run.mode, "training", "a new task (learning run)");
  // The run fails (the agent could not do the new task): the final status through the run state machine.
  await withUser(appDb(), w.user.id, (tx) => transition(tx, run.id, "failed"));
  const end = await runRow(w, run.id);
  const used = Math.min(await aiUsed(w, run.id), end.credits_reserved);
  assert.ok(used > 0);
  const lines = (await ledger(w)).filter((l) => l.run_id === run.id);
  assert.deepEqual(lines.map((l) => [l.kind, l.amount]), [
    ["reserve", -end.credits_reserved], ["release", end.credits_reserved], ["charge", -used], ["refund", Math.floor(used / 2)],
  ], "D5 agent failed a new task: AI charged, half of it refunded (no browser minutes on the user's own Chrome)");
  assert.equal(end.credits_charged, used - Math.floor(used / 2), "credits_charged = the net");
}));

scenario("credits:live-browser-run-pays-the-start-and-its-minutes", {}, (w) => metered(async () => {
  await w.human.say(ORDER);
  const run = (await lastRun(w))!;
  // The run is in the FINORCH live browser and the host has reported 2 min 5 s (the D-cloudrun5 meter columns).
  await q(w, `update runs set "where" = 'server', browser_ms = 125000, stream_bytes = 1000000 where id = '${run.id}'`);
  await approveSend(w);
  const end = await runRow(w, run.id);
  assert.equal(end.status, "done");
  const book = await withUser(appDb(), w.user.id, (tx) => loadPriceBook(tx));
  const browser = browserCredits({ live: true, ms: 125000, streamBytes: 1000000 }, book, new Date());
  assert.equal(browser, 8, "5 to start + 3 started minutes (stream data is free)");
  assert.equal(end.credits_charged, Math.min((await aiUsed(w, run.id)) + browser, end.credits_reserved),
    "a live-browser run is charged its AI and its browser time, never above the hold");
}));

scenario("credits:flag-off-meters-nothing", {}, async (w) => {
  delete process.env.FINORCH_CREDITS;
  await w.human.say(ORDER);
  await approveSend(w);
  const run = (await lastRun(w))!;
  const end = await runRow(w, run.id);
  assert.equal(end.status, "done");
  assert.deepEqual([end.credits_mode, end.credits_reserved, end.credits_charged], [null, 0, null], "not metered");
  assert.deepEqual(await ledger(w), [], "nothing in the ledger");
});

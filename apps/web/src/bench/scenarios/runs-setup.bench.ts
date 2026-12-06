/**
 * D-rev21 (SPEC-5 A1): a run that waits on something only the user can fix (here: the monthly AI token limit) waits as
 * waiting_human with gate SETUP, never "paused". Its chat shows ONE card: pressing done while the cause stays adds no
 * second card. Once the user raised the limit, done lets the run go on. Own file: a fresh world.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { q } from "../harness/checks";
import { approveSend, lastRun } from "../harness/flows";
import type { ExplorerScript } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";
import { withUser } from "@orchesh/db";
import { saveLimit } from "@/app/(app)/settings/keys-actions";
import { appDb } from "@/lib/db";
import { resumeFixed } from "@/lib/engine/setup-fixed";

const setLimit = (w: Parameters<typeof q>[0], n: number) =>
  q(w, `update users set settings = jsonb_set(settings, '{monthlyTokenLimit}', '${n}'::jsonb) where id = '${w.user.id}'`);

scenario("runs:token-cap-is-a-setup-wait", {}, async (w) => {
  // The learning run gets to the Send question; then the month's limit is reached, and the next AI step cannot run.
  await w.human.say("message chinnu saying hi on whatsapp");
  const run = (await lastRun(w))!;
  await setLimit(w, 1);
  await approveSend(w);
  const gate = async () => (await q<{ status: string; kind: string | null }>(w,
    `select r.status, g.kind from runs r left join gate_events g on g.run_id = r.id and g.closed_at is null where r.id = '${run.id}'`))[0]!;
  const cards = async () => (await w.human.cards()).filter((c) => c.t === "your_turn" && c.data.runId === run.id && JSON.stringify(c.data).includes("Waiting for you: fix this"));
  assert.deepEqual(await gate(), { status: "waiting_human", kind: "SETUP" }, "the token limit is a SETUP wait");
  assert.equal((await cards()).length, 1, "one card says what to fix");
  assert.match(JSON.stringify((await cards())[0]!.data), /monthly AI token limit/);
  await w.human.action({ type: "continue", runId: run.id });
  assert.deepEqual(await gate(), { status: "waiting_human", kind: "SETUP" }, "done while the limit is still reached: still waiting");
  assert.equal((await cards()).length, 1, "no second card while the cause stays the same");
  await setLimit(w, 2_000_000);
  await w.human.action({ type: "continue", runId: run.id });
  const now = await gate();
  assert.notEqual(now.kind, "SETUP", `after the fix the run goes on: ${JSON.stringify(now)}`);
  assert.ok(["running", "ready_to_submit", "waiting_human", "done"].includes(now.status), now.status);
});

// The learning run's explorer opens WhatsApp, then wants a second site whose rule is stop.
const toYoutube: ExplorerScript = (v) => (v.noPage
  ? { op: "OPEN", url: "https://whatsapp.test/", reason: "open whatsapp" }
  : { op: "OPEN", url: "https://youtube.test/", reason: "open youtube" }) as ReturnType<ExplorerScript>;

scenario("runs:site-rule-is-a-setup-wait", { world: { explorer: { wa: toYoutube } } }, async (w) => {
  await q(w, `update rules set verdict = 'stop' where domain = 'youtube.test' and user_id = '${w.user.id}'`);
  await w.human.say("message chinnu saying hi on whatsapp");
  const run = (await lastRun(w))!;
  const gate = async () => (await q<{ status: string; kind: string | null }>(w,
    `select r.status, g.kind from runs r left join gate_events g on g.run_id = r.id and g.closed_at is null where r.id = '${run.id}'`))[0]!;
  const cards = async () => (await w.human.cards()).filter((c) => c.t === "your_turn" && c.data.runId === run.id && JSON.stringify(c.data).includes("Waiting for you: fix this"));
  assert.deepEqual(await gate(), { status: "waiting_human", kind: "SETUP" }, "a stop rule on the next site is a SETUP wait, not paused");
  assert.equal((await cards()).length, 1);
  assert.match(JSON.stringify((await cards())[0]!.data), /site rule for youtube\.test is stop/);
  await w.human.action({ type: "continue", runId: run.id });
  assert.deepEqual(await gate(), { status: "waiting_human", kind: "SETUP" }, "done while the rule is still stop: still waiting");
  assert.equal((await cards()).length, 1, "no second card while the cause stays the same");
});

scenario("runs:raised-limit-goes-on-by-itself", {}, async (w) => {
  // D-core2-5g: the run waits for the monthly token limit (gate SETUP, cause marked). Raising the limit in Settings
  // lets it go on by itself, once, with one plain line in its chat. A fix of another cause (a key) leaves it waiting.
  await w.human.say("message chinnu saying hi on whatsapp");
  const run = (await lastRun(w))!;
  await setLimit(w, 1);
  await approveSend(w);
  const gate = async () => (await q<{ status: string; kind: string | null; step_id: string | null }>(w,
    `select r.status, g.kind, g.step_id from runs r left join gate_events g on g.run_id = r.id and g.closed_at is null where r.id = '${run.id}'`))[0]!;
  assert.deepEqual(await gate(), { status: "waiting_human", kind: "SETUP", step_id: "~setup:limit" }, "the wait says its cause");
  const goesOn = async () => (await w.human.cards()).filter((c) => c.t === "text" && /token limit is higher now/.test(String(c.data.markdown)));
  // A key fix is not this cause: the run still waits.
  await w.as(() => withUser(appDb(), w.user.id, (tx) => resumeFixed(tx, w.user.id, "key")));
  await w.idle();
  assert.deepEqual(await gate(), { status: "waiting_human", kind: "SETUP", step_id: "~setup:limit" }, "a key does not end a limit wait");
  assert.equal((await goesOn()).length, 0);
  // The user raises the limit in Settings (the real server action): no continue press.
  const r = await w.as(() => saveLimit({ monthlyTokenLimit: 2_000_000, alertPct: 80 }));
  assert.equal(r.ok, true, r.message);
  await w.idle();
  const now = await gate();
  assert.notEqual(now.kind, "SETUP", `after the fix the run goes on by itself: ${JSON.stringify(now)}`);
  assert.ok(["running", "ready_to_submit", "waiting_human", "done"].includes(now.status), now.status);
  assert.equal((await goesOn()).length, 1, "one plain line says it goes on");
  // Saving the same limit again changes nothing: no second line.
  await w.as(() => saveLimit({ monthlyTokenLimit: 2_000_000, alertPct: 80 }));
  await w.idle();
  assert.equal((await goesOn()).length, 1, "once");
});

scenario("runs:two-limit-saves-at-once-go-on-once", {}, async (w) => {
  // D-rev23: two Settings saves at the same time (two tabs, a double press) end the limit wait once: one "goes on"
  // line, one audit row. The second save finds the gate closed (closeSetupGate under the run lock).
  await w.human.say("message chinnu saying hi on whatsapp");
  const run = (await lastRun(w))!;
  await setLimit(w, 1);
  await approveSend(w);
  const [open] = await q<{ step_id: string | null }>(w, `select step_id from gate_events where run_id = '${run.id}' and closed_at is null`);
  assert.equal(open?.step_id, "~setup:limit");
  const both = await Promise.all([1, 2].map(() => w.as(() => saveLimit({ monthlyTokenLimit: 2_000_000, alertPct: 80 }))));
  assert.ok(both.every((r) => r.ok));
  await w.idle();
  const lines = (await w.human.cards()).filter((c) => c.t === "text" && /token limit is higher now/.test(String(c.data.markdown)));
  assert.equal(lines.length, 1, "one line");
  const [a] = await q<{ n: number }>(w, `select count(*)::int as n from audit_log where target = '${run.id} · setup fixed: limit' and action = 'run.continue'`);
  assert.equal(a!.n, 1, "one audit row");
});

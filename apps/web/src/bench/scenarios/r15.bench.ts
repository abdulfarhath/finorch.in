/**
 * Live run 14 (16 Dec 2026), L1: the Anthropic API answered HTTP 400 invalid_request_error "Your credit balance is too low to
 * access the Anthropic API ...". ai-proxy mapped it to api_rejected and the chat showed "[UNKNOWN] The AI service refused the
 * request. Try again later." (after the brain, the router asked twice more). D-r15: it is its own code (no_credit), never
 * retried; the chat says it in plain words and starts nothing; a running run waits at a SETUP gate (cause ~setup:credit)
 * without spending a try, and goes on after the owner adds credit and presses done.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { APIError } from "@orchesh/ai-proxy";
import { AI_CREDIT_TERMS } from "@orchesh/shared";
import { q } from "../harness/checks";
import { approveSend, lastRun, runById } from "../harness/flows";
import { scenario } from "../harness/scenario";

const CREDIT_MSG = "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.";
const noCredit = () => { throw APIError.generate(400, { type: "error", error: { type: "invalid_request_error", message: CREDIT_MSG } }, CREDIT_MSG, new Headers()); };
const quiet = async <T>(fn: () => Promise<T>): Promise<T> => {
  const err = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = err; }
};

scenario("r15:no-credit-first-order-starts-nothing", {}, async (w) => {
  w.model.use({ brain_reply: noCredit, route_skill: noCredit, show_card: noCredit });
  const before = w.model.log.length;
  await quiet(() => w.human.say("message chinnu saying hi on whatsapp"));
  const calls = w.model.log.slice(before).map((r) => r.tool);
  assert.deepEqual(calls, ["brain_reply"], `one request, no router calls after it (got ${calls.join(", ")})`);
  assert.equal(await lastRun(w), undefined, "no run starts while the AI account has no credit");
  const words = JSON.stringify(await w.human.cards());
  assert.ok(words.includes(AI_CREDIT_TERMS.chat), "the plain no-credit line is the answer");
  assert.doesNotMatch(words, /\[UNKNOWN\]|refused the request|Try again later/);
});

scenario("r15:no-credit-in-a-run-is-a-setup-wait-not-a-try", {}, async (w) => {
  await w.human.say("message chinnu saying hi on whatsapp");
  const run = (await lastRun(w))!;
  const explore = w.model.policy("explore_act")!;
  const tries = async () => ((await runById(w, run.id))!.loopState.training as { tries?: number } | undefined)?.tries ?? 0;
  const t0 = await tries();
  w.model.use({ explore_act: noCredit });
  const before = w.model.log.length;
  await quiet(() => approveSend(w));
  const gate = async () => (await q<{ status: string; kind: string | null; step_id: string | null }>(w,
    `select r.status, g.kind, g.step_id from runs r left join gate_events g on g.run_id = r.id and g.closed_at is null where r.id = '${run.id}'`))[0]!;
  assert.deepEqual(await gate(), { status: "waiting_human", kind: "SETUP", step_id: "~setup:credit" }, "the run waits for credit (not a site error, not a plain pause)");
  assert.equal(w.model.log.slice(before).filter((r) => r.tool === "explore_act").length, 1, "the explorer asked once: no HTTP retry, no further turn");
  assert.equal(await tries(), t0, "no try is spent");
  const card = (await w.human.cards()).filter((c) => c.t === "your_turn" && c.data.runId === run.id && JSON.stringify(c.data).includes("no credit left"));
  assert.equal(card.length, 1, "one card says what to do");
  assert.doesNotMatch(JSON.stringify(card[0]!.data), /\[UNKNOWN\]|Try again later|API key/);
  // The owner adds credit and presses done: the run goes on.
  w.model.use({ explore_act: explore });
  await w.human.action({ type: "continue", runId: run.id });
  const now = await gate();
  assert.notEqual(now.step_id, "~setup:credit", `after credit is added the run goes on: ${JSON.stringify(now)}`);
});

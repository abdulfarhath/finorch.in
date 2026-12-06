/**
 * CORE2-2 phase 2 bench (SPEC-5 §6, D-rev19b, D-core2-2b): the controller in states the words matrix does not reach.
 * - WAIT_GATE at a login (D-rev19b): a code-like reply is never kept, never sent to the model, and closes nothing; a
 *   question gets an answer and the wait stays; "logged in" closes the wait exactly as [done] does.
 * - STARTING (the site question, no run yet): the brain's list is the STARTING row; "stop" drops the start.
 * - NEEDS_REPAIR (replay): the brain's list is the NEEDS_REPAIR row; "try again" is one more try, "stop" stops.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { CONTROL_TERMS } from "@orchesh/shared";
import { SIM } from "../../../../simulator/src/pages";
import { intentReply, intentsOf } from "../harness/brain-policy";
import { q } from "../harness/checks";
import { approveSend, lastRun, runSkill, savedSubagent } from "../harness/flows";
import { scenario } from "../harness/scenario";
import { newCards, textOf, WA } from "../harness/states";
import type { World } from "../harness/world";

const LITE_VALUES = {
  "session.username": { value: SIM.username, label: "Username" },
  "session.legal_name": { value: "Fakecorp Testing", label: "Legal name of the business" },
  "session.pan": { value: "ABCPE1234F", label: "PAN" },
  "session.state": { value: "Karnataka", label: "State" },
  "session.address_line": { value: "1 Test Street", label: "Building and street" },
  "session.city": { value: "Testcity", label: "City" },
  "session.pin": { value: "560001", label: "PIN code" },
  "session.email": { value: "owner@bench.test", label: "Email address" },
  "session.mobile": { value: "9876543210", label: "Mobile number" },
};

/** The intent list of the brain's newest request for a user message. */
const offered = (w: World, from: number) => {
  const req = w.model.log.slice(from).find((r) => r.tool === "brain_reply" && !/<message>\(none\)<\/message>/.test(r.text));
  return req ? intentsOf(req).sort() : [];
};

/** The texts of the assistant cards after message `from`. */
const repliesAfter = async (w: World, from: number) => (await newCards(w, from)).filter((c) => c.t === "text").map(textOf);

async function openGate(w: World, runId: string) {
  return (await q<{ kind: string }>(w, `select kind from gate_events where run_id = '${runId}' and closed_at is null`))[0]?.kind ?? null;
}

scenario("gate:login-code-not-kept-done-words-close-like-done", { world: { values: LITE_VALUES }, invariants: { secrets: [SIM.password, SIM.captcha, "482913"] } }, async (w) => {
  await w.human.say("register my business on the portal");
  const pw = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data" && JSON.stringify(c.data).includes("password"));
  if (pw) await w.human.answer({ [((pw.data.items as { key: string }[])[0]!).key]: SIM.password }, { keep: true });
  const run = (await lastRun(w))!;
  const gate = await openGate(w, run.id);
  assert.ok(gate === "LOGIN" || gate === "CAPTCHA", `the run waits at the login for the captcha (${gate})`);

  // (a) a code-like reply: not stored, not sent to the model, closes nothing; one reply: type it on the page.
  for (const secret of ["482913", SIM.captcha]) {
    const from = (await w.human.cards()).length;
    const asked = w.model.log.length;
    await w.human.say(secret);
    const texts = (await w.human.cards()).map(textOf).join(" ");
    assert.ok(!texts.includes(secret), `"${secret}" is not kept in the chat`);
    assert.ok(!w.model.log.slice(asked).some((r) => r.text.includes(secret)), `"${secret}" never reaches the model`);
    assert.deepEqual(await repliesAfter(w, from), [CONTROL_TERMS.typeOnPage], "one reply: type it on the page, then say done");
    assert.ok(await w.human.button(CONTROL_TERMS.buttons.done), "the reply has [done]");
    assert.equal(await openGate(w, run.id), gate, "the wait stays open");
  }

  // (b) a question: the brain answers, the wait stays open.
  const from = (await w.human.cards()).length;
  const asked = w.model.log.length;
  await w.human.say("where do I type the captcha?");
  assert.equal(offered(w, asked).includes("confirm_done"), true, "the brain gets the WAIT_GATE list");
  assert.equal((await repliesAfter(w, from)).length, 1, "one reply");
  assert.equal(await openGate(w, run.id), gate, "a question closes nothing");

  // (b) "logged in" after the user signs in on the page = [done]: the wait closes and the run goes on.
  await w.human.typeInPage("#f_captcha", SIM.captcha);
  await w.human.pressInPage('button[type="submit"]');
  await w.human.say("logged in");
  assert.notEqual(await openGate(w, run.id), gate, "the login wait is closed");
  assert.ok(!["failed", "stopped"].includes((await lastRun(w))!.status), "the run goes on");
});

scenario("gate:stop-at-login-stops", { world: { values: LITE_VALUES }, invariants: { secrets: [SIM.password, SIM.captcha] } }, async (w) => {
  await w.human.say("register my business on the portal");
  const pw = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data" && JSON.stringify(c.data).includes("password"));
  if (pw) await w.human.answer({ [((pw.data.items as { key: string }[])[0]!).key]: SIM.password }, { keep: true });
  const run = (await lastRun(w))!;
  assert.ok(["LOGIN", "CAPTCHA"].includes((await openGate(w, run.id)) ?? ""));
  await w.human.say("stop");
  assert.equal((await lastRun(w))!.status, "stopped", "stop stops (never by closing the gate)");
});

scenario("starting:site-question-row-and-stop-drops-the-start", { invariants: false }, async (w) => {
  // An order on a site the app cannot place: the start waits for "where should I do this?" (no run yet).
  w.model.use({ brain_reply: (req) => {
    const msg = req.text.slice(req.text.lastIndexOf("<message>"));
    if (/check my invoices/.test(msg)) return intentReply(req, { intent: "new_order", order: "check my invoices" });
    if (/<message>stop/.test(msg)) return intentReply(req, { intent: "stop" });
    return intentReply(req, { intent: "question" });
  } });
  await w.human.newChat();
  await w.human.say("check my invoices");
  assert.equal((await w.allRuns()).length, 0, "no run yet: the start waits for the site");
  const asked = w.model.log.length;
  const from = (await w.human.cards()).length;
  await w.human.say("what happens now?");
  assert.deepEqual(offered(w, asked), ["answer", "new_order", "question", "retry_step", "rule", "side_task", "steer", "stop"], "the STARTING row");
  assert.equal((await repliesAfter(w, from)).length, 1);
  await w.human.say("stop");
  const after = w.model.log.length;
  await w.human.say("what now?");
  assert.deepEqual(offered(w, after), ["new_order", "question", "rule"], "the start is dropped: no task here");
  assert.equal((await w.allRuns()).length, 0);
});

scenario("needs-repair:row-try-again-and-stop", { invariants: false, timeout: 120_000, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  await w.human.say(WA);
  await approveSend(w);
  await w.human.save("message a contact");
  const sub = (await savedSubagent(w)).id;
  await w.human.newChat();
  const run = (await runSkill(w, sub, WA))!;
  // The replay could not do a step on a changed page (its self-heal ran out): the engine's needs_repair (A1).
  await w.db.owner.execute(`update runs set status = 'running' where id = '${run.id}' and status <> 'running'` as never);
  await w.db.owner.execute(`update runs set status = 'needs_repair' where id = '${run.id}'` as never);
  const asked = w.model.log.length;
  const from = (await w.human.cards()).length;
  await w.human.say("what happened?");
  assert.deepEqual(offered(w, asked), ["confirm_done", "new_order", "pause", "question", "retry_step", "rule", "side_task", "steer", "stop"], "the NEEDS_REPAIR row");
  assert.equal((await repliesAfter(w, from)).length, 1);
  await w.human.say("try again");
  assert.notEqual((await w.allRuns()).find((r) => r.id === run.id)!.status, "needs_repair", "one more try: the run goes on");
  await w.human.say("stop");
  assert.ok(["stopped", "done"].includes((await w.allRuns()).find((r) => r.id === run.id)!.status), "stop stops (or the try finished it)");
});

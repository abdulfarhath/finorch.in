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
import { approveSend, lastCard, lastRun, runSkill, savedSubagent } from "../harness/flows";
import { scenario } from "../harness/scenario";
import { runPageAction } from "@/app/(app)/runs/[id]/actions";
import { POST as apiPause } from "@/app/api/runs/[id]/pause/route";
import { POST as devicePause } from "@/app/api/extension/runs/[runId]/pause/route";
import { POST as deviceStop } from "@/app/api/extension/runs/[runId]/stop/route";
import { sha256Hex } from "@/lib/device";
import { extensionSessions, sql, uuidv7 } from "@orchesh/db";
import { enter, newCards, textOf, WA } from "../harness/states";
import { whatsappScript, type ExplorerScript } from "../harness/explorer-policy";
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
  // Again; this time the site card is answered (an address): the controller's `answer` at starting starts the run.
  await w.human.say("check my invoices");
  const claimed = Number((await q<{ n: string }>(w, `select count(*) as n from controller_events`))[0]!.n);
  await w.human.answer({ site_address: "https://whatsapp.test/" });
  assert.equal((await w.allRuns()).length, 1, "the site answer starts the run");
  assert.equal(Number((await q<{ n: string }>(w, `select count(*) as n from controller_events`))[0]!.n), claimed + 1, "one controller event");
  // The card answered once: a second press is refused (the question is closed), and nothing more starts.
  const again = await w.human.action({ type: "missing_data_submit", values: [{ key: "site_address", value: "https://whatsapp.test/" }], fileKeys: [] });
  assert.ok(again.error, "a closed site question is refused");
  assert.equal((await w.allRuns()).length, 1);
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
  // The try stops before the end (the replay waits at "Click Send?" for the user's Yes, D-cc2): the run is open, so
  // "stop" must stop it (done is not accepted).
  assert.ok(!["done", "failed", "stopped"].includes((await w.allRuns()).find((r) => r.id === run.id)!.status), "the try leaves the run open");
  await w.human.say("stop");
  assert.equal((await w.allRuns()).find((r) => r.id === run.id)!.status, "stopped", "stop stops");
});

// D-core2-2b: the run page's buttons are controller events too (one path with the chat): each is claimed once in
// controller_events, the chat gets the one reply, and pause / resume / stop do what the chat's words do.
scenario("run-page:pause-resume-stop-through-the-controller", { invariants: false }, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const claimed = async () => Number((await q<{ n: string }>(w, `select count(*) as n from controller_events`))[0]!.n);
  const status = async () => (await w.allRuns()).find((r) => r.id === run.id)!.status;
  const asUser = <T>(fn: () => Promise<T>) => w.as(fn);
  let before = await claimed();
  assert.deepEqual(await asUser(() => runPageAction({ runId: run.id, action: "pause" })), {});
  assert.equal(await status(), "paused");
  assert.equal(await claimed(), before + 1, "the pause is one controller event");
  before = await claimed();
  assert.deepEqual(await asUser(() => runPageAction({ runId: run.id, action: "resume" })), {});
  assert.notEqual(await status(), "paused");
  assert.equal(await claimed(), before + 1);
  // The web app's /api/runs/:id/pause is the same controller event.
  before = await claimed();
  const res = await asUser(() => apiPause(new Request("http://bench.test/api"), { params: Promise.resolve({ id: run.id }) }));
  assert.deepEqual(await res.json(), { status: "paused" });
  assert.equal(await claimed(), before + 1, "the API pause is one controller event");
  assert.deepEqual(await asUser(() => runPageAction({ runId: run.id, action: "stop" })), {});
  assert.equal(await status(), "stopped");
  // D-rev22 (4): a run that is no longer its chat's task: "I did it" on its page closes nothing (no closeGate path).
  await w.human.say("message ammu saying hello on whatsapp");
  const now = (await lastRun(w))!;
  assert.notEqual(now.id, run.id);
  const gatesBefore = await q(w, `select id, closed_at from gate_events where run_id = '${run.id}' order by id`);
  const old = await asUser(() => runPageAction({ runId: run.id, action: "continue" }));
  assert.match(old.error ?? "", /not the open task of its chat/);
  assert.deepEqual(await q(w, `select id, closed_at from gate_events where run_id = '${run.id}' order by id`), gatesBefore);
});

// D-core2-2d: the side panel's controls, the device routes and take over are controller events of the run's chat, as
// the device's user (RLS): each is claimed once in controller_events and does what the chat's words do.
scenario("panel:controls-device-routes-and-take-over-through-the-controller", { invariants: false, timeout: 120_000 }, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const claimed = async () => Number((await q<{ n: string }>(w, `select count(*) as n from controller_events`))[0]!.n);
  const status = async () => (await w.allRuns()).find((r) => r.id === run.id)!.status;
  // The side panel's pause and resume (control frames on the run socket; no signed-in request).
  let before = await claimed();
  await w.ext.control("pause");
  await w.idle();
  assert.equal(await status(), "paused", "the panel's pause pauses the run");
  assert.equal(await claimed(), before + 1, "the panel's pause is one controller event");
  before = await claimed();
  await w.ext.control("resume");
  await w.idle();
  assert.notEqual(await status(), "paused");
  assert.equal(await claimed(), before + 1, "the panel's resume is one controller event");
  // D-rev24 (1): the socket drops and opens again (its seq starts at 1 again): a new press is a new event, never a
  // duplicate; the outbox sending that press again runs it once.
  await w.ext.reconnect();
  await w.idle();
  before = await claimed();
  await w.ext.control("pause");
  await w.idle();
  assert.equal(await status(), "paused", "a press after a reconnect is not dropped");
  assert.equal(await claimed(), before + 1);
  await w.ext.reconnect();
  await w.idle();
  await w.ext.resendLastPress();
  await w.idle();
  assert.equal(await claimed(), before + 1, "an outbox resend of the same press runs once");
  await w.ext.control("resume");
  await w.idle();
  assert.notEqual(await status(), "paused");
  // The extension's HTTP routes, with the device's token (no session cookie): the device's user is the run owner.
  const token = `bench-device-token-${run.id}`;
  const device = (userId: string, t: string) => w.db.owner.insert(extensionSessions).values({ id: uuidv7(), userId, deviceLabel: "bench", extVersion: "99.0.0", tokenHash: sha256Hex(t) });
  await device(w.user.id, token);
  const req = (press?: string) => new Request(`http://bench.test/api/extension/runs/${run.id}/x`, {
    method: "POST", headers: { origin: process.env.EXTENSION_ORIGIN!, authorization: `Bearer ${token}`, ...(press ? { "x-press-id": press } : {}) },
  });
  const ctx = { params: Promise.resolve({ runId: run.id }) };
  before = await claimed();
  const paused = await devicePause(req("press-pause-0001"), ctx);
  assert.deepEqual(await paused.json(), { status: "paused" });
  assert.equal(await claimed(), before + 1, "the device pause is one controller event");
  // D-rev24 (4): the same press again (same client id): 200, the same answer, no second event (not a 409).
  const again = await devicePause(req("press-pause-0001"), ctx);
  assert.equal(again.status, 200, "a double press with the same id is idempotent");
  assert.deepEqual(await again.json(), { status: "paused" });
  assert.equal(await claimed(), before + 1);
  before = await claimed();
  await w.ext.control("resume");
  await w.idle();
  assert.notEqual(await status(), "paused");
  assert.equal(await claimed(), before + 1);
  // Take over from the chat card: the controller's pause with the reason take_over.
  before = await claimed();
  const took = await w.human.action({ type: "take_over", runId: run.id });
  assert.equal(took.error, undefined);
  assert.equal(await status(), "paused", "take over pauses the run");
  assert.equal(await claimed(), before + 1, "take over is one controller event");
  // D-rev24 (4): take over on a run paused already: no error, the run is still the user's (held = take_over).
  const tookAgain = await w.human.action({ type: "take_over", runId: run.id });
  assert.equal(tookAgain.error, undefined);
  assert.equal(await status(), "paused");
  const [ls] = await q<{ held: string | null }>(w, `select loop_state->'training'->>'held' as held from runs where id = '${run.id}'`);
  assert.equal(ls?.held, "take_over", "the learning run is held for the user (take over)");
  const stopped = await deviceStop(req(), ctx);
  assert.deepEqual(await stopped.json(), { status: "stopped" });
  assert.equal(await status(), "stopped");
  // Another user's token never reaches this run (RLS: the run is not found for that user).
  const other = `bench-other-token-${run.id}`;
  const otherUser = uuidv7();
  await w.db.owner.execute(sql`insert into users (id, email, name, email_verified, settings) values (${otherUser}, ${`other-${otherUser}@bench.test`}, 'Other', true,
    ${JSON.stringify({ monthlyTokenLimit: 5_000_000, alertPct: 80, sessionRetentionDays: 90 })}::jsonb)`);
  await device(otherUser, other);
  const foreign = await devicePause(new Request("http://bench.test/x", { method: "POST", headers: { origin: process.env.EXTENSION_ORIGIN!, authorization: `Bearer ${other}` } }), ctx);
  assert.equal(foreign.status, 404, "another user's device cannot touch the run");
});

// D-core2-2a (aligned): a side task parks the run in the SAME chat; the "Back to …?" [resume] is the controller's
// `resume` at parked; a second side task while a run is parked opens a NEW chat (one parked run per chat, RN-4).
scenario("parked:side-task-resume-and-second-side-task-new-chat", { invariants: false, timeout: 120_000 }, async (w) => {
  await w.human.say(WA);
  const wa = (await lastRun(w))!;
  const chat = w.human.chatId;
  // The side task waits too (at its own Send), so it is still the chat's live task when the next side task comes.
  await w.human.say("meanwhile message ammu saying hello on whatsapp");
  const runs1 = await w.allRuns();
  const yt = runs1.find((r) => r.id !== wa.id)!;
  assert.ok(yt, "the side task started");
  assert.equal(w.human.chatId, chat, "the side task runs in the same chat");
  const parked = async () => (await q<{ parked_run_id: string | null }>(w, `select parked_run_id from chat_task_state where chat_id = '${chat}'`))[0]?.parked_run_id;
  assert.equal(await parked(), wa.id, "the WhatsApp run is parked");
  // A second side task while one run is parked: a new chat, nothing more parked here.
  const before = (await w.allRuns()).length;
  await w.human.say("meanwhile play husn song on youtube");
  assert.notEqual(w.human.chatId, chat, "the second side task opens a new chat");
  assert.equal(await parked(), wa.id, "the parked run stays the one parked run");
  assert.equal((await w.allRuns()).length, before + 1);
  // Back in the first chat: the side task ends; [resume] on "Back to …?" goes back to the parked run.
  await w.human.action({ type: "run_stop", runId: yt.id }, chat);
  const back = await w.human.button(/^resume$/i, chat);
  assert.ok(back, "the side task ended with a [resume] for the parked run");
  await w.human.click(back.label, { chatId: chat });
  assert.equal(await parked(), null, "the run is not parked any more");
  assert.ok(!["stopped", "failed", "paused"].includes((await w.allRuns()).find((r) => r.id === wa.id)!.status), "the WhatsApp run goes on");
});

// D-core2-2a (aligned, D-119): at a stuck step (wait:stuck) the user's guidance is a hint AND a new try: the run goes
// on with it, never "hint kept" while it waits. While the run works (WORKING), guidance is a hint for the next step.
const stuckUntilHint: ExplorerScript = (v) =>
  v.noPage || /search for chinnu/i.test(v.guide ?? "") ? whatsappScript()(v) : { op: "STUCK", reason: "I cannot find the chat" };
const steerWords = (msg: string, _state: string, req: Parameters<typeof intentReply>[0]) =>
  /^search for/i.test(msg) ? intentReply(req, { intent: "steer", hint: msg }) : null;

scenario("stuck:steer-is-a-hint-and-a-new-try", { invariants: false, world: { explorer: { wa: stuckUntilHint }, brainWords: steerWords } }, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const stuck = await q<{ phase: string }>(w, `select loop_state->'training'->>'phase' as phase from runs where id = '${run.id}'`);
  assert.equal(stuck[0]?.phase, "stuck", "the run waits for the user at a stuck step");
  const asked = w.model.log.length;
  const from = (await w.human.cards()).length;
  await w.human.say("search for chinnu in the search box first");
  assert.ok(offered(w, asked).includes("steer"), "steer is allowed at wait:stuck");
  // One reply to the message; the run's own cards ("Used …" lines, a run event's sentence) are not replies (I8).
  const events = w.model.log.slice(asked).filter((r) => r.tool === "brain_reply" && /<message>\(none\)<\/message>/.test(r.text)).length;
  const own = (await repliesAfter(w, from)).filter((t) => !/^Used “/.test(t) && !/Click \*\*Send\*\*/.test(t));
  assert.equal(own.length - events, 1, `one reply: ${JSON.stringify(own)}`);
  const now = (await w.allRuns()).find((r) => r.id === run.id)!;
  assert.equal(now.status, "ready_to_submit", "the run tried again with the hint and reached Send");
  assert.ok(await lastCard(w, "field_review"), "it stops before Send with the values to check (D-152)");
  await approveSend(w);
  assert.deepEqual(w.sent().map((s) => [s.contact, s.text]), [["chinnu", "hi"]]);
});

// The demo and prepare modes (D-rev19 4, MODE_CELLS): the same words, the mode's own action. The run's mode is set
// in the database (a demo records with no socket; a prepare run is a government copy sheet, R12), so the facts
// loader, the brain's list and the action are the live ones.
async function workingAs(w: World, mode: "demo" | "prepare") {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  await w.db.owner.execute(`update gate_events set closed_at = now() where run_id = '${run.id}' and closed_at is null` as never);
  await w.db.owner.execute(`update runs set mode = '${mode}', status = 'running', loop_state = loop_state - 'training' where id = '${run.id}'` as never);
  return run;
}

scenario("mode:demo-done-ends-the-recording", { invariants: false }, async (w) => {
  const run = await workingAs(w, "demo");
  const asked = w.model.log.length;
  await w.human.say("its done");
  const list = offered(w, asked);
  assert.ok(list.includes("confirm_done") && !list.includes("approve"), `the demo list: ${list.join(",")}`);
  assert.ok(["done", "stopped"].includes((await w.allRuns()).find((r) => r.id === run.id)!.status), "done = end the recording");
});

scenario("mode:prepare-done-is-the-users-step-and-never-a-click", { invariants: false }, async (w) => {
  const run = await workingAs(w, "prepare");
  const asked = w.model.log.length;
  const from = (await w.human.cards()).length;
  await w.human.say("its done");
  const list = offered(w, asked);
  assert.ok(list.includes("confirm_done") && !list.includes("approve") && !list.includes("decline"), `the prepare list: ${list.join(",")}`);
  assert.ok((await repliesAfter(w, from)).length >= 1, "a reply");
  assert.equal(w.sent().length, 0, "nothing is clicked or sent in prepare mode");
  assert.notEqual((await w.allRuns()).find((r) => r.id === run.id)!.status, "failed");
  // What prepare gives the user: the copy sheet. "type it again" shows it (show_copy_card): the run's card with its
  // values to copy, and code types nothing on the page (the user does every step, R12).
  const acts = w.ext.acts.length;
  const before = (await w.human.cards()).length;
  await w.human.say("type it again");
  const sheet = (await newCards(w, before)).filter((c) => c.t === "run_progress" && c.data.runId === run.id);
  assert.equal(sheet.length, 1, "the copy sheet of this run is shown once");
  assert.deepEqual(w.ext.acts.slice(acts).filter((a) => a.op !== "SNAPSHOT"), [], "no act on the page in prepare mode");
});

// WORKING (running): the brain's list is the running row; "wait" pauses with one reply and a [stop] under it.
scenario("working:row-and-pause-keeps-stop", { invariants: false }, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  await w.db.owner.execute(`update gate_events set closed_at = now() where run_id = '${run.id}' and closed_at is null` as never);
  await w.db.owner.execute(`update runs set status = 'running', loop_state = jsonb_set(loop_state, '{training,phase}', '"explore"') where id = '${run.id}'` as never);
  const asked = w.model.log.length;
  await w.human.say("what are you doing?");
  assert.deepEqual(offered(w, asked), ["confirm_done", "new_order", "pause", "question", "retry_step", "rule", "side_task", "steer", "stop"], "the WORKING row");
  const from = (await w.human.cards()).length;
  await w.human.say("wait");
  assert.equal((await w.allRuns()).find((r) => r.id === run.id)!.status, "paused");
  assert.equal((await repliesAfter(w, from)).length, 1, "one reply");
  assert.ok(await w.human.button(CONTROL_TERMS.buttons.stop), "the reply keeps [stop]");
});

// D-rev22 (1): "type it again" at a replay's "Click Send?" types the text again and asks again. The redo cancels the
// SUBMIT wait; a closed wait is never the send: only [Yes] (the extension clicks) or a send seen on the page is.
scenario("replay:redo-at-submit-gate-asks-again-then-yes-sends", { invariants: false, timeout: 120_000, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  const run = (await enter(w, "WAIT_APPROVE_REPLAY"))!;
  const sent = w.sent().length;
  await w.human.say("type it again");
  const now = (await w.allRuns()).find((r) => r.id === run.id)!;
  assert.equal(w.sent().length, sent, "nothing is sent by a redo");
  assert.ok(!["done", "stopped", "failed"].includes(now.status), `the run still waits (${now.status})`);
  assert.equal(w.probe(w.ext.tab)?.composerText, "hi", "the box holds the text once");
  assert.ok(await w.human.button("Yes"), "\"Click Send?\" is asked again");
  await w.human.yes();
  assert.deepEqual(w.sent().slice(sent).map((s) => [s.contact, s.text]), [["chinnu", "hi"]], "[Yes] sends it once");
  assert.equal((await w.allRuns()).find((r) => r.id === run.id)!.status, "done");
});

// D-rev29: at "Click Send?" the user sends it by hand in the tab and says "its done": the wait closes and the run goes on
// (the engine saw the send). Nothing sent: the wait stays, one reply that fits the wait, [Yes] still asked, nothing is sent.
scenario("replay:approve-done-after-hand-send-goes-on", { invariants: false, timeout: 120_000, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  const run = (await enter(w, "WAIT_APPROVE_REPLAY"))!;
  const sent = w.sent().length;
  await w.human.pressInPage('button[aria-label="Send"]');
  assert.equal(w.sent().length, sent + 1, "the user sent it by hand");
  await w.human.say("its done");
  assert.equal(w.sent().length, sent + 1, "nothing is sent twice");
  assert.equal((await w.allRuns()).find((r) => r.id === run.id)!.status, "done", "the run goes on");
});

scenario("replay:approve-done-with-nothing-sent-keeps-the-wait", { invariants: false, timeout: 120_000, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  const run = (await enter(w, "WAIT_APPROVE_REPLAY"))!;
  const sent = w.sent().length;
  const from = (await w.human.cards()).length;
  await w.human.say("its done");
  assert.equal(w.sent().length, sent, "nothing is sent: only [Yes] clicks Send (D-cc2)");
  const now = (await w.allRuns()).find((r) => r.id === run.id)!;
  assert.ok(!["done", "stopped", "failed"].includes(now.status), `the wait stays (${now.status})`);
  const texts = (await w.human.cards()).slice(from).map(textOf).join(" ");
  assert.match(texts, /not see|no sent/i, "one reply says it is not sent");
  assert.ok(await w.human.button("Yes"), "[Yes] is still asked");
  await w.human.yes();
  assert.equal(w.sent().length, sent + 1, "[Yes] sends it once");
});

// D-rev30: a learning run at "Click Send?" whose message was typed by hand (no value of the run before Send: no send
// postcondition). "its done" with NOTHING sent never closes the gate or saves the step: [Yes] is asked again, once.
scenario("training:approve-hand-typed-nothing-sent-done-keeps-the-wait", { invariants: false, timeout: 120_000, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  const run = (await enter(w, "WAIT_APPROVE"))!;
  // The run's typed values are made a hand-typed text: no send postcondition (no TYPE with a session value is left).
  const [row] = await q<{ ls: { training: { steps: { op: string; value?: string }[] } } }>(w, `select loop_state as ls from runs where id = '${run.id}'`);
  for (const st of row!.ls.training.steps) if (st.op === "TYPE" && st.value?.startsWith("session.")) st.value = "hand.text";
  await q(w, `update runs set loop_state = '${JSON.stringify(row!.ls).replaceAll("'", "''")}'::jsonb where id = '${run.id}'`);
  const [chk] = await q<{ ls: { training: { steps: { op: string; value?: string }[] } } }>(w, `select loop_state as ls from runs where id = '${run.id}'`);
  assert.ok(!chk!.ls.training.steps.some((x) => x.op === "TYPE" && x.value?.startsWith("session.")), "no session TYPE value is left");
  const sent = w.sent().length;
  const from = (await w.human.cards()).length;
  await w.human.say("its done");
  assert.equal(w.sent().length, sent, "nothing is sent");
  const now = (await w.allRuns()).find((r) => r.id === run.id)!;
  assert.ok(!["done", "stopped", "failed"].includes(now.status), `the wait stays (${now.status})`);
  const steps = ((now.loopState as { training?: { steps: { gate?: string; post?: unknown }[] } }).training?.steps ?? []);
  assert.ok(!steps.some((x) => x.gate === "SUBMIT"), "no SUBMIT step is saved on words");
  assert.match((await w.human.cards()).slice(from).map(textOf).join(" "), /cannot see from the page whether it was sent/i, "one reply says the page cannot show it");
  assert.ok(await w.human.button("Yes"), "[Yes] is asked again");
  await w.human.yes();
  assert.equal(w.sent().length, sent + 1, "[Yes] sends it once");
});

// D-rev33: at the same hand-typed gate a changed page signature alone (a list reorder, a notification) is no proof of a
// send: nothing is sent, "its done" -> the wait stays and no SUBMIT step is saved.
scenario("training:approve-hand-typed-page-changed-nothing-sent-keeps-the-wait", { invariants: false, timeout: 120_000, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  const run = (await enter(w, "WAIT_APPROVE"))!;
  const [row] = await q<{ ls: { training: { steps: { op: string; value?: string }[] } } }>(w, `select loop_state as ls from runs where id = '${run.id}'`);
  for (const st of row!.ls.training.steps) if (st.op === "TYPE" && st.value?.startsWith("session.")) st.value = "hand.text";
  await q(w, `update runs set loop_state = '${JSON.stringify(row!.ls).replaceAll("'", "''")}'::jsonb where id = '${run.id}'`);
  const sent = w.sent().length;
  // The page changes (the user types in the chat search box) but nothing is sent.
  await w.human.typeInPage('input[type="text"]', "zz");
  const from = (await w.human.cards()).length;
  await w.human.say("its done");
  assert.equal(w.sent().length, sent, "nothing is sent");
  const now = (await w.allRuns()).find((r) => r.id === run.id)!;
  assert.ok(!["done", "stopped", "failed"].includes(now.status), `the wait stays (${now.status})`);
  const steps = ((now.loopState as { training?: { steps: { gate?: string }[] } }).training?.steps ?? []);
  assert.ok(!steps.some((x) => x.gate === "SUBMIT"), "no SUBMIT step is saved on a changed page signature");
  assert.match((await w.human.cards()).slice(from).map(textOf).join(" "), /cannot see from the page whether it was sent/i);
  assert.ok(await w.human.button("Yes"), "[Yes] is asked again");
});

// D-rev35: the same hand-typed gate (no `post`), the user sends by hand in the tab, then "its done": the page proves it
// value-blind (the box was filled at the gate and is empty now, and one more outgoing bubble sits on the right). The
// SUBMIT step is saved and the message was sent once: no [Yes], no second click by the agent.
type W = Parameters<Parameters<typeof scenario>[2]>[0];
const HIST = { wa: { rotate: false, newOnTop: false, history: [["in", "hello there my friend"], ["out", "earlier message of mine"]] as const } };
async function handTyped(w: Parameters<Parameters<typeof scenario>[2]>[0]) {
  const run = (await enter(w, "WAIT_APPROVE"))!;
  const [row] = await q<{ ls: { training: { steps: { op: string; value?: string }[] } } }>(w, `select loop_state as ls from runs where id = '${run.id}'`);
  for (const st of row!.ls.training.steps) if (st.op === "TYPE" && st.value?.startsWith("session.")) st.value = "hand.text";
  await q(w, `update runs set loop_state = '${JSON.stringify(row!.ls).replaceAll("'", "''")}'::jsonb where id = '${run.id}'`);
  return run;
}
const submitSaved = async (w: Parameters<Parameters<typeof scenario>[2]>[0], id: string) =>
  ((await w.allRuns()).find((r) => r.id === id)!.loopState as { training?: { steps: { gate?: string }[] } }).training?.steps.some((x) => x.gate === "SUBMIT") ?? false;

scenario("training:approve-hand-send-then-done-saves-the-submit-step", { invariants: false, timeout: 120_000, world: HIST }, async (w) => {
  const run = await handTyped(w);
  const sent = w.sent().length;
  await w.human.pressInPage('button[aria-label="Send"]'); // the user sends it by hand
  const from = (await w.human.cards()).length;
  assert.equal(w.sent().length, sent + 1, "the user's own press sent it");
  await w.human.say("its done");
  assert.equal(w.sent().length, sent + 1, "sent exactly once: the agent never clicks again");
  assert.equal(w.browser.events.filter((e) => e.kind === "send_empty").length, 0, "no second click on the (hidden) Send of an empty box");
  assert.ok(await submitSaved(w, run.id), "the SUBMIT step is saved on the page proof");
  assert.doesNotMatch((await w.human.cards()).slice(from).map(textOf).join(" "), /cannot see from the page/i, "no 'not sent' line");
});

// D-rev35/36 negative rows. At the hand-typed gate the user CLEARS the box without sending. The page then changes in a
// way that is no send: the proof wants new items at the END of the message list and the LAST one on the right.
const clearBox = (w: W) => {
  const tab = w.ext.tab!;
  const box = tab.document.querySelector('[aria-label="Type a message"]')!;
  for (let i = (box.textContent ?? "").length; i > 0; i--) box.dispatchEvent(new tab.window.InputEvent("beforeinput", { inputType: "deleteContentBackward", cancelable: true, bubbles: true }));
  assert.equal((box.textContent ?? "").trim(), "", "the box is empty");
  return tab;
};
async function keepsTheWait(w: W, change: (tab: NonNullable<W["ext"]["tab"]>) => void) {
  const run = await handTyped(w);
  const sent = w.sent().length;
  change(clearBox(w));
  const from = (await w.human.cards()).length;
  await w.human.say("its done");
  assert.equal(w.sent().length, sent, "nothing is sent");
  assert.ok(!(await submitSaved(w, run.id)), "no SUBMIT step is saved");
  const now = (await w.allRuns()).find((r) => r.id === run.id)!;
  assert.ok(!["done", "stopped", "failed"].includes(now.status), `the wait stays (${now.status})`);
  // The box is empty, so Send is hidden: the reply says to send it in the tab (a [Yes] could not click it).
  assert.match((await w.human.cards()).slice(from).map(textOf).join(" "), /Send it in the tab, then say done/i);
}
const addMsg = (tab: NonNullable<W["ext"]["tab"]>, cls: string, text: string, top = false) =>
  (tab.window as unknown as { __bubble(c: string, t: string, top: boolean): HTMLElement }).__bubble(cls, text, top);

scenario("training:approve-box-cleared-incoming-message-done-keeps-the-wait", { invariants: false, timeout: 120_000, world: HIST }, (w) =>
  keepsTheWait(w, (tab) => (tab.window as unknown as { __receive(t: string): void }).__receive("hello from the other side")));

scenario("training:approve-box-cleared-older-own-bubble-on-top-keeps-the-wait", { invariants: false, timeout: 120_000, world: HIST }, (w) =>
  keepsTheWait(w, (tab) => addMsg(tab, "out", "an older own message loaded by scrolling up", true)));

scenario("training:approve-box-cleared-incoming-with-right-timestamp-keeps-the-wait", { invariants: false, timeout: 120_000, world: HIST }, (w) =>
  keepsTheWait(w, (tab) => {
    const b = addMsg(tab, "in", "a long incoming message with a time");
    const t = tab.document.createElement("span");
    t.style.marginLeft = "auto";
    t.textContent = "10:32";
    b.appendChild(t);
  }));

// A right-aligned "3" (an unread badge / a count) INSIDE the message list, and one in the chat list: number-only text is no message.
scenario("training:approve-box-cleared-unread-badge-keeps-the-wait", { invariants: false, timeout: 120_000, world: HIST }, (w) =>
  keepsTheWait(w, (tab) => {
    addMsg(tab, "out", "3");
    const badge = tab.document.createElement("span");
    badge.style.marginLeft = "auto";
    badge.textContent = "3";
    tab.document.querySelector(".row")!.appendChild(badge);
  }));

// The user sends by hand and the other side replies before "its done": the step is still saved (one new item is out).
scenario("training:approve-hand-send-reply-before-done-saves-the-submit-step", { invariants: false, timeout: 120_000, world: HIST }, async (w) => {
  const run = await handTyped(w);
  const sent = w.sent().length;
  await w.human.pressInPage('button[aria-label="Send"]');
  (w.ext.tab!.window as unknown as { __receive(t: string): void }).__receive("sure, see you then");
  await w.human.say("its done");
  assert.equal(w.sent().length, sent + 1, "sent exactly once");
  assert.ok(await submitSaved(w, run.id), "the SUBMIT step is saved");
});

// D-rev31 (D-rev35: the page must not show the send): the same hand-typed gate, the user DID send it by hand, but the
// page shows no new outgoing bubble (the chat list scrolled it away): nothing on the page can prove it here, so the reply
// offers only [Yes] (never "do it yourself": that could not pass) and the wait stays.
scenario("training:approve-no-check-hand-send-done-offers-only-yes", { invariants: false, timeout: 120_000, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  const run = (await enter(w, "WAIT_APPROVE"))!;
  const [row] = await q<{ ls: { training: { steps: { op: string; value?: string }[] } } }>(w, `select loop_state as ls from runs where id = '${run.id}'`);
  for (const st of row!.ls.training.steps) if (st.op === "TYPE" && st.value?.startsWith("session.")) st.value = "hand.text";
  await q(w, `update runs set loop_state = '${JSON.stringify(row!.ls).replaceAll("'", "''")}'::jsonb where id = '${run.id}'`);
  const sent = w.sent().length;
  await w.human.pressInPage('button[aria-label="Send"]');
  assert.equal(w.sent().length, sent + 1, "the user sent it by hand");
  w.ext.tab!.document.querySelectorAll("[data-out]").forEach((b) => b.remove()); // the page no longer shows the bubble
  const from = (await w.human.cards()).length;
  await w.human.say("its done");
  assert.equal(w.browser.events.filter((e) => e.kind === "send_empty").length, 0, "no click on the hidden Send");
  const texts = (await w.human.cards()).slice(from).map(textOf).join(" ");
  // The box is empty after the send, so Send is hidden: the line says to send it in the tab (D-rev36), not [Yes].
  assert.match(texts, /Send it in the tab, then say done/i);
  assert.doesNotMatch(texts, /yourself/i, "no \"do it yourself\" where it can never pass");
  assert.ok(await w.human.button("Yes"), "[Yes] is asked again");
});

// D-rev22 (5): a card press is one event (its card's message id + the action): a double click runs it once.
scenario("press:double-click-continue-and-stop-run-once", { world: { values: LITE_VALUES }, invariants: { secrets: [SIM.password, SIM.captcha] } }, async (w) => {
  await w.human.say("register my business on the portal");
  const pw = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data" && JSON.stringify(c.data).includes("password"));
  if (pw) await w.human.answer({ [((pw.data.items as { key: string }[])[0]!).key]: SIM.password }, { keep: true });
  const run = (await lastRun(w))!;
  await w.human.typeInPage("#f_captcha", SIM.captcha);
  await w.human.pressInPage('button[type="submit"]');
  const events = async () => (await q<{ event_id: string }>(w, `select event_id from controller_events`)).map((r) => r.event_id);
  const gates = async () => Number((await q<{ n: string }>(w, `select count(*) as n from gate_events where run_id = '${run.id}'`))[0]!.n);
  const before = await events();
  const gatesBefore = await gates();
  // The login card's main button (`continue`: "signed in").
  const label = /signed in/i;
  await Promise.all([w.human.click(label), w.human.click(label)]);
  const added = (await events()).filter((e) => !before.includes(e));
  assert.equal(added.length, 1, `one event for two clicks: ${JSON.stringify(added)}`);
  assert.match(added[0]!, /^c:/, "the event id is the card's message id + the action");
  assert.ok((await gates()) >= gatesBefore, "no gate row is lost");
  // [stop] under a pause reply, clicked twice: one stop.
  await w.human.say("wait");
  const s0 = await events();
  await Promise.all([w.human.click(CONTROL_TERMS.buttons.stop), w.human.click(CONTROL_TERMS.buttons.stop)]);
  assert.equal((await events()).filter((e) => !s0.includes(e)).length, 1, "one stop event");
  assert.equal((await w.allRuns()).find((r) => r.id === run.id)!.status, "stopped");
});

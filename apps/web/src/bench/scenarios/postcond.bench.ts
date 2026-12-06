/**
 * CORE2-0 bench, postcondition rows: "opened chat ✓" when it never opened, "typed ✓" with an empty box, checklist
 * ticks on the model's claim, "sent" with no bubble. SPEC-5 §7.2 postcond:*. Turned green by CORE2-4.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { checkWaitPostcondition } from "@/lib/engine/wait-post";
import { POST as createRunRoute } from "@/app/api/runs/route";
import { q } from "../harness/checks";
import { loadVerifiedSkill } from "@orchesh/db";
import { lastRun, pressSendAndConfirm, runSkill, savedSubagent, waOrder } from "../harness/flows";
import { whatsappScript } from "../harness/explorer-policy";
import { i3, stepHolds } from "../harness/invariants";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const VALUES = { contact: "chinnu", message: "hi" };

scenario("postcond:opened-chat-tick-only-when-open", { invariants: false, world: { wa: { deadRows: true } } }, async (w) => {
  // The row click only highlights the row (the page reacts) and the chat does not open.
  await w.human.say(WA);
  assert.ok(!w.opened().includes("chinnu"), "the fixture never opened the chat");
  const ticked = w.ext.progress.some((p) => p.frame.steps.some((s) => /open the chat/.test(s.intent) && (s.state === "saved" || s.state === "done")));
  assert.ok(!ticked, "\"open the chat\" is not ticked while the chat is not open");
  const run = await lastRun(w);
  const plan = (run?.loopState as { plan?: string[]; planDone?: number }) ?? {};
  assert.ok((plan.planDone ?? 0) < 3, `the checklist does not tick "Open the chat" (planDone ${plan.planDone})`);
});

scenario("postcond:typed-tick-only-when-box-holds-text", { invariants: false, world: { wa: { ignoreInput: true } } }, async (w) => {
  // The message box takes nothing (a broken editor): read-back fails, no tick (D-147, root fix).
  await w.human.say(WA);
  const ticked = w.ext.progress.some((p) => p.frame.steps.some((s) => s.intent === "type the message" && (s.state === "saved" || s.state === "done")));
  assert.ok(!ticked, "no \"typed\" tick while the box is empty");
  assert.deepEqual(i3(w, await w.allRuns()), []);
});

scenario("postcond:checklist-ticks-from-postcondition-not-model-claim", { world: { explorer: { wa: whatsappScript({ planAhead: true, claimDoneAfterType: true }) } } }, async (w) => {
  // The model names a LATER plan item for each act (a claim) and claims DONE right after typing ("message sent", SPEC-5
  // §7.2: "the model claims DONE early"); the checklist must tick only what the page shows (nothing was sent).
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const ls = run.loopState as { plan?: string[]; planDone?: number };
  assert.ok(ls.plan?.length, "the brain's plan is the run's checklist");
  const page = w.probe(w.ext.tab);
  const holds = (item: string) => {
    if (/open whatsapp/i.test(item)) return !!page;
    if (/search/i.test(item)) return String(page?.search ?? "").toLowerCase() === "chinnu";
    const h = stepHolds(/open the chat/i.test(item) ? "open the chat" : /type/i.test(item) ? "type the message" : /send/i.test(item) ? "send the message" : item, page, VALUES);
    return h?.ok ?? false;
  };
  const shown = ls.plan!.slice(0, ls.planDone ?? 0);
  assert.deepEqual(shown.filter((i) => !holds(i)), [], `ticked items the page does not show (planDone ${ls.planDone})`);
});

scenario("postcond:sent-tick-only-when-bubble-shows", { invariants: { skip: ["I6"] }, world: { wa: { deadSend: true } } }, async (w) => {
  // The Send click does nothing on the page; "I pressed Send" must not tick "sent".
  await w.human.say(WA);
  await pressSendAndConfirm(w);
  assert.equal(w.sent().length, 0, "nothing was sent");
  const run = (await lastRun(w))!;
  const steps = (run.loopState as { training?: { steps: { intent: string }[] } }).training?.steps ?? [];
  assert.ok(!steps.some((s) => /send/i.test(s.intent)), `no saved "sent" step: ${JSON.stringify(steps.map((s) => s.intent))}`);
  assert.notEqual(run.status, "done", "the run does not end as done with nothing sent");
});

// ── CORE2-4: the wait check the controller's check_wait calls ([done] / typed done), and the replay modes ─────────

scenario("postcond:check-wait-fails-while-send-not-shown", { invariants: false, world: { wa: { deadSend: true } } }, async (w) => {
  // The learning run waits at Send (field review); the user presses Send in the site but the page does not send.
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "ready_to_submit", "the run waits at Send");
  await w.human.pressInPage('button[aria-label="Send"]');
  const v = await checkWaitPostcondition(run.id);
  assert.equal(v.state, "fail", `a done here does not close the wait: ${JSON.stringify(v)}`);
  assert.ok(v.state === "fail" && !/chinnu|\bhi\b/.test(v.reason), "R2: the reason names no value");
});

scenario("postcond:check-wait-passes-when-message-sent", { invariants: false }, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "ready_to_submit", "the run waits at Send");
  assert.equal((await checkWaitPostcondition(run.id)).state, "fail", "before Send: the box still holds the message");
  await w.human.pressInPage('button[aria-label="Send"]');
  assert.deepEqual(await checkWaitPostcondition(run.id), { state: "pass" }, "after Send: the message shows and the box is empty");
});

scenario("postcond:replay-send-not-done-when-bubble-missing", { invariants: false }, async (w) => {
  // Replay v4: the user's [Yes] lets the extension click Send, but the page does not send: the run is not done.
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  (w.wa.opts as { deadSend: boolean }).deadSend = true;
  const sentBefore = w.sent().length;
  const run = await runSkill(w, sub.id, WA, { approve: true });
  const end = (await w.allRuns()).find((r) => r.id === run!.id)!;
  assert.equal(w.sent().length, sentBefore, "nothing was sent");
  assert.notEqual(end.status, "done", "the replay does not end as done with nothing sent");
  const ls = end.loopState as { plan?: string[]; planDone?: number };
  if (ls.plan?.length) assert.ok((ls.planDone ?? 0) < ls.plan.length, `the checklist does not tick Send (planDone ${ls.planDone})`);
});

/** A Prepare + check run watches the page every few seconds (never idle): let it look for a while. */
async function watching(w: World, ms = 8_000): Promise<void> {
  try { await w.idle(ms); } catch (e) { if (!/not idle/.test(String(e))) throw e; }
}

scenario("postcond:prepare-wrong-chat-not-ticked", { invariants: false, timeout: 120_000, world: { wa: { newOnTop: false, rotate: false } } }, async (w) => {
  // Review (CORE2-4): Prepare + check, the user searches the contact, then opens ANOTHER chat of the results by hand
  // ("chinnuuu"). The chat page shows, but "open the chat" is not done: its postcondition (the header is the contact)
  // does not hold. The search step the user did is done (its row of the value shows).
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const res = await w.as(() => createRunRoute(new Request("http://app.bench.test/api/runs", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ subagentId: sub.id, values: { "session.contact": "chinnu", "session.message": "hello" } }),
  })));
  assert.equal(res.status, 201, `POST /api/runs: ${res.status}`);
  const { run } = (await res.json()) as { run: { id: string } };
  await q(w, `update runs set mode = 'prepare' where id = '${run.id}'`);
  // Prepare does not reload the start page: the tab is loaded fresh by hand (the learning run left chinnu's chat open).
  await w.browser.load(w.ext.tab!, "https://whatsapp.test/", "GET", new URLSearchParams());
  await w.ext.start({ run_id: run.id, mode: "prepare" });
  await watching(w);
  await w.human.typeInPage('input[aria-label="Search"]', "chinnu");
  await watching(w);
  await w.human.pressInPage('.cell [title="chinnuuu"]');
  await watching(w);
  assert.deepEqual(w.opened().slice(-1), ["chinnuuu"], "the user opened another chat");
  const [r] = await q<{ c: string | null; skill: string }>(w, `select confirmed_step_id as c, skill_id as skill from runs where id = '${run.id}'`);
  const steps = (await w.db.owner.transaction((t) => loadVerifiedSkill(t as never, r!.skill))).recipe.steps as { id: string; post?: { kind?: string } }[];
  const open = steps.findIndex((s) => s.post?.kind === "open_item");
  assert.ok(open >= 0, `the saved recipe has an open_item step: ${JSON.stringify(steps.map((s) => s.post?.kind))}`);
  const at = r!.c ? steps.findIndex((s) => s.id === r!.c) : -1;
  await w.human.action({ type: "run_stop", runId: run.id }); // the watch would go on forever
  assert.equal(at, open - 1, `the search the user did is confirmed (confirmed ${at})`);
  assert.ok(at < open, `"open the chat" is not confirmed while another chat is open (confirmed ${at}, open_item ${open}) ${JSON.stringify(steps.map((s) => ({ id: s.id, page: (s as { page?: string }).page, post: s.post })))} rows ${JSON.stringify(await q(w, `select step_id, method, ok, page_sig from run_steps where run_id = '${run.id}'`))}`);
});

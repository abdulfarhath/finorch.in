/**
 * CORE2-0 bench, postcondition rows: "opened chat ✓" when it never opened, "typed ✓" with an empty box, checklist
 * ticks on the model's claim, "sent" with no bubble. SPEC-5 §7.2 postcond:*. Turned green by CORE2-4.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { lastRun, pressSendAndConfirm } from "../harness/flows";
import { whatsappScript } from "../harness/explorer-policy";
import { i3, stepHolds } from "../harness/invariants";
import { scenario } from "../harness/scenario";

const WA = "message chinnu saying hi on whatsapp";
const VALUES = { contact: "chinnu", message: "hi" };

scenario("postcond:opened-chat-tick-only-when-open", { knownRed: "CORE2-4", invariants: false, world: { wa: { deadRows: true } } }, async (w) => {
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

scenario("postcond:checklist-ticks-from-postcondition-not-model-claim", { knownRed: "CORE2-4", world: { explorer: { wa: whatsappScript({ planAhead: true, claimDoneAfterType: true }) } } }, async (w) => {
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

scenario("postcond:sent-tick-only-when-bubble-shows", { knownRed: "CORE2-4", invariants: { skip: ["I6"] }, world: { wa: { deadSend: true } } }, async (w) => {
  // The Send click does nothing on the page; "I pressed Send" must not tick "sent".
  await w.human.say(WA);
  await pressSendAndConfirm(w);
  assert.equal(w.sent().length, 0, "nothing was sent");
  const run = (await lastRun(w))!;
  const steps = (run.loopState as { training?: { steps: { intent: string }[] } }).training?.steps ?? [];
  assert.ok(!steps.some((s) => /send/i.test(s.intent)), `no saved "sent" step: ${JSON.stringify(steps.map((s) => s.intent))}`);
  assert.notEqual(run.status, "done", "the run does not end as done with nothing sent");
});

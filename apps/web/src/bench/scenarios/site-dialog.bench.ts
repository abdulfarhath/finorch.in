/**
 * D-dialog1 (owner 16 Dec 2026, his words: "Finorca presses OK"). Live test: a test shop's contact form called
 * confirm("Press OK to proceed!") right after the Submit press; nobody accepted it and the form was never sent.
 * The fake extension runs the worker's REAL decision (apps/extension/src/site-dialog.ts) on the jsdom page.
 *   - a confirm right after FINORCH's own click: OK is pressed, the form goes, the run's step log (run_trail) has a
 *     DIALOG row (kind + length, never the box's text) and the next explorer turn is told once;
 *   - a confirm after the approved Submit press (the user's Yes covers it): the same;
 *   - a prompt (it asks for typed text): FINORCH never answers it; the user gets the one step, in plain words.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { eq, rules, runTrail, sql, withUser, workSessions } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { putTaskState } from "@orchesh/db";
import { PROMPT_INTENT, PROMPT_LINES } from "@/lib/engine/site-dialog";
import { runById } from "../harness/flows";
import { leave } from "../harness/states";
import { viewOf, type ExplorerView } from "../harness/explorer-policy";
import { scenario, benchStopList, shippedStopList } from "../harness/scenario";
import type { World } from "../harness/world";

const ROW = { invariants: false as const };
const HOST = "shop.test";
const BOX_TEXT = "Press OK to proceed!";

const page = (button: string, onclick: string) => `<!doctype html><html><head><title>Contact us</title></head><body><main><h1>Contact us</h1>
<form onsubmit="return false"><button type="button" onclick="${onclick}">${button}</button></form></main></body></html>`;
/** The shop's own handler: the form goes only when its confirm box gets OK. */
const CONFIRM = `if (confirm('${BOX_TEXT}')) { window.__fixture.log('sent', {}); document.body.innerHTML = '<main><h1>Success! Your details have been submitted</h1><a href=&quot;/&quot;>Back to home</a></main>'; } else { window.__fixture.log('cancelled', {}); }`;
const PROMPT = `var a = prompt('Your order code?'); window.__fixture.log(a ? 'answered' : 'no answer', {});`;

async function startOn(w: World, goal: string): Promise<string> {
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: HOST, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  await w.human.newChat().catch(() => undefined);
  const chatId = w.human.chatId!;
  const runId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
    const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal, startUrl: `https://${HOST}/` });
    await putTaskState(tx, { userId: w.user.id, chatId, runId, goal, site: HOST, status: "open" });
    return runId;
  }));
  await w.ext.start({ run_id: runId, mode: "training", title: goal, start_url: `https://${HOST}/` } as never);
  await w.idle(6000).catch(() => undefined);
  return runId;
}

/** A scripted explorer: press the named button once, then DONE. Every request's text is kept (the note check). */
function script(w: World, button: RegExp): string[] {
  const asked: string[] = [];
  w.model.use({ explore_act: (req) => {
    const v: ExplorerView = viewOf(req);
    asked.push(v.req.text);
    if (v.noPage) return { op: "OPEN", url: `https://${HOST}/`, reason: "open the page" };
    const b = v.rows.find((r) => r.role === "button" && button.test(r.label ?? ""));
    if (b && !v.done.length) return { op: "CLICK", target_id: b.id, reason: `press ${b.label}`.slice(0, 80) };
    return { op: "DONE", reason: "done" };
  } });
  return asked;
}

const trail = (w: World, runId: string) => w.db.owner.select({ action: runTrail.action, outcome: runTrail.outcome, note: runTrail.repairNote }).from(runTrail).where(eq(runTrail.runId, runId));
const events = (w: World, kind: string) => w.browser.events.filter((e) => e.kind === kind).length;
const resultsWithBoxes = (w: World) => w.ext.framesOut.filter((f) => (f.frame.t === "result" || f.frame.t === "approved") && "dialogs" in f.frame && f.frame.dialogs);

scenario("site-confirm-after-finorca-click-is-ok-and-logged", ROW, async (w) => {
  benchStopList();
  w.browser.serve(HOST, () => ({ html: page("Proceed", CONFIRM) }));
  const asked = script(w, /^proceed$/i);
  const id = await startOn(w, "send the contact form on shop.test");
  assert.equal(events(w, "sent"), 1, `FINORCH pressed OK on the shop's confirm box: the form went (cancelled ${events(w, "cancelled")}, boxes ${JSON.stringify(w.ext.boxLog)})`);
  assert.equal(events(w, "cancelled"), 0);
  const boxed = resultsWithBoxes(w);
  assert.equal(boxed.length, 1, "the act's result told the server about the box");
  assert.ok(!JSON.stringify(w.ext.framesOut.map((f) => f.frame)).includes(BOX_TEXT), "the box's text never left the page");
  const rows = (await trail(w, id)).filter((r) => r.action === "DIALOG");
  assert.equal(rows.length, 1, "one step-log row for the box");
  assert.equal(rows[0]!.outcome, "ok");
  assert.match(rows[0]!.note ?? "", /FINORCH pressed OK on the site's confirm box \(confirm, message 20 chars\)/);
  assert.ok(asked.some((t) => /FINORCH already pressed OK/.test(t)), `the next explorer turn was told once (${asked.length} turns; run ${JSON.stringify((await runById(w, id))?.status)} ${JSON.stringify((await runById(w, id))?.loopState.training?.phase)}; acts ${JSON.stringify(w.ext.acts.map((a) => `${a.op}:${a.label ?? ""}:${a.reply}`))}; in ${JSON.stringify(w.ext.framesIn.filter((f) => f.frame.t === "stuck").map((f) => f.raw)).slice(0, 600)})`);
  assert.equal(asked.filter((t) => /FINORCH already pressed OK/.test(t)).length, 1, "only once");
  await leave(w, (await runById(w, id)) as never);
});

scenario("site-confirm-after-approved-submit-is-ok-and-logged", ROW, async (w) => {
  // Free mode on the shipped stop list: shop.test is an ordinary site, so code presses Submit (the approved click path).
  shippedStopList();
  await w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: true })}::jsonb where id = ${w.user.id}`);
  w.browser.serve(HOST, () => ({ html: page("Submit", CONFIRM) }));
  script(w, /^submit$/i);
  const id = await startOn(w, "send the contact form on shop.test");
  const pressed = w.ext.acts.filter((a) => a.op === "APPROVED_CLICK" || (a.op === "CLICK" && /submit/i.test(a.label ?? "")));
  assert.ok(pressed.length >= 1, `Submit was pressed (acts ${JSON.stringify(w.ext.acts.map((a) => `${a.op}:${a.label ?? ""}:${a.reply}`))})`);
  assert.equal(events(w, "sent"), 1, `the confirm box after Submit got OK (boxes ${JSON.stringify(w.ext.boxLog)})`);
  assert.equal(events(w, "cancelled"), 0);
  const rows = (await trail(w, id)).filter((r) => r.action === "DIALOG");
  assert.equal(rows.length, 1, "the step log says FINORCH pressed OK on the site's box");
  assert.equal(rows[0]!.outcome, "ok");
  await leave(w, (await runById(w, id)) as never);
});

scenario("site-prompt-is-the-users-step-in-plain-words", ROW, async (w) => {
  benchStopList();
  w.browser.serve(HOST, () => ({ html: page("Check order", PROMPT) }));
  script(w, /^check order$/i);
  const id = await startOn(w, "check my order on shop.test");
  assert.ok(w.ext.boxLog.some((b) => b.kind === "prompt" && b.verdict === "user"), "the prompt was left for the user");
  assert.equal(events(w, "answered"), 0, "FINORCH typed nothing into it");
  const res = w.ext.framesOut.find((f) => f.frame.t === "result" && f.frame.failure === "dialog");
  assert.ok(res, "the act answered `dialog`");
  const run = await runById(w, id);
  assert.equal(run?.status, "waiting_human", "the run waits for the user");
  assert.equal(run?.loopState.training?.phase, "stuck", "one hand-off step");
  const card = (await w.human.cards()).find((c) => c.t === "your_turn");
  assert.ok(card && JSON.stringify(card.data).includes(PROMPT_LINES[0]), `the your-turn card says it in plain words (${JSON.stringify(card?.data).slice(0, 300)})`);
  assert.ok(w.ext.framesIn.some((f) => f.frame.t === "stuck" && f.raw.intent === PROMPT_INTENT), "the side panel shows the step too");
  const rows = (await trail(w, id)).filter((r) => r.action === "DIALOG");
  assert.equal(rows[0]?.outcome, "human", "the step log says it was left for the user");
  await leave(w, run as never);
});

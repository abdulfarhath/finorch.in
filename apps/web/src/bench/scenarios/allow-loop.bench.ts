/**
 * Fix allow-loop (live run 01a25c98, "text chandu priya hi on teams", free mode ON): the extension caches its allow-list; a rule
 * written mid-run never reached it, so every OPEN was refused (open_not_allowed) and the server re-sent it for ever (acts 6698,
 * no step, status "waiting for you to allow"). Rows: (1) the server allows a host the extension keeps refusing: stops at
 * MAX_TRIES with the reload card, far below MAX_ACTS; (2) the hard act cap holds on a path that skips advance().
 */
import "../harness/env";
import assert from "node:assert/strict";
import { eq, rules, sql, withUser, workSessions } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { putTaskState } from "@orchesh/db";
import { runById } from "../harness/flows";
import { viewOf } from "../harness/explorer-policy";
import { scenario, benchStopList, shippedStopList } from "../harness/scenario";
import { SKILL_MSG_TERMS } from "@orchesh/shared";
import type { World } from "../harness/world";

const ROW = { invariants: false as const };
const CHAT_HTML = `<!doctype html><html><head><title>Chat</title></head><body><main><h1>Chats</h1>
<button onclick="window.__fixture.log('clicked', {}); document.body.innerHTML = '<main><h1>Chat open</h1></main>'">Open chat</button></main></body></html>`;
// D-stop: free mode no longer decides a Send / Submit (the fixed stop list does). A row that turns free mode ON tests a send with no
// question, so it also runs on the SHIPPED stop list, where whatsapp.test is an ordinary site (harness/scenario.ts shippedStopList).
const setFree = (w: World, on: boolean) => {
  if (on) shippedStopList();
  else benchStopList();
  return w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: on })}::jsonb where id = ${w.user.id}`);
};

async function start(w: World, host: string, goal: string, o: { stale?: boolean } = {}): Promise<string> {
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: host, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  await w.human.newChat().catch(() => undefined);
  const chatId = w.human.chatId!;
  const runId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
    const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal, startUrl: `https://${host}/` });
    await putTaskState(tx, { userId: w.user.id, chatId, runId, goal, site: host, status: "open" });
    return runId;
  }));
  if (o.stale) w.ext.stale = true; // the list is read once at this start, then never again
  await w.ext.start({ run_id: runId, mode: "training", title: goal, start_url: `https://${host}/` } as never);
  await w.idle(4000).catch(() => undefined);
  return runId;
}

scenario("server-allows-host-extension-keeps-refusing-stops-with-reload-card", ROW, async (w) => {
  await setFree(w, true);
  w.browser.serve("start.test", () => ({ html: CHAT_HTML }));
  w.browser.serve("new.test", () => ({ html: CHAT_HTML }));
  // The explorer wants a second site. The extension (stale build) never re-reads its list, so it refuses new.test for good.
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    return v.noPage ? { op: "OPEN", url: "https://start.test/", reason: "open start" } : { op: "OPEN", url: "https://new.test/", reason: "open the other site" };
  } });
  const id = await start(w, "start.test", "do a thing on new.test", { stale: true });
  await w.idle(30000).catch(() => undefined);
  const run = await runById(w, id);
  const tr = run?.loopState.training;
  const [rule] = await w.db.owner.select({ v: rules.verdict }).from(rules).where(eq(rules.domain, "new.test"));
  assert.equal(rule?.v, "allow", "free mode allowed the second site (the app allows it)");
  assert.ok(w.ext.doOpens <= 12, `bounded: ${w.ext.doOpens} OPEN frames, not a loop`);
  assert.ok((tr?.acts ?? 99) < 20, `acts far below the cap (${tr?.acts})`);
  const text = JSON.stringify(await w.human.cards());
  assert.ok(text.includes(SKILL_MSG_TERMS.extensionCouldNotOpen("new.test")), `the reload card names the host (status ${run?.status}, phase ${tr?.phase}, tries ${tr?.tries}, acts ${tr?.acts}, opens ${w.ext.doOpens}, err ${tr?.lastError}, cards ${text.slice(-600)})`);
  assert.equal(run?.status, "waiting_human", "the run waits for the owner");
});

// send()'s own cap: free mode OFF, the run waits on a rule card holding an OPEN; the counter reaches the cap meanwhile; the
// owner's Allow runs onRunning -> sendWake -> send() (advance() is skipped). Without the cap in send() that OPEN goes out.
scenario("send-stops-the-run-at-max-acts-on-any-path", ROW, async (w) => {
  await setFree(w, false);
  w.browser.serve("cap.test", () => ({ html: CHAT_HTML }));
  w.browser.serve("other.test", () => ({ html: CHAT_HTML }));
  w.model.use({ explore_act: (req) => viewOf(req).noPage
    ? { op: "OPEN", url: "https://cap.test/", reason: "open the page" }
    : { op: "OPEN", url: "https://other.test/", reason: "open the other site" } });
  const id = await start(w, "cap.test", "do a thing on other.test");
  const [rule] = await w.db.owner.select({ id: rules.id }).from(rules).where(eq(rules.domain, "other.test"));
  assert.ok(rule, `the run waits on a rule card for other.test (phase ${(await runById(w, id))?.loopState.training?.phase})`);
  await w.db.owner.execute(sql`update runs set loop_state = jsonb_set(loop_state, '{training,acts}', '60'::jsonb) where id = ${id}`);
  const before = w.ext.doOpens;
  await w.human.action({ type: "confirm_rule", ruleId: rule.id, verdict: "allow" });
  await w.idle(8000).catch(() => undefined);
  const run = await runById(w, id);
  assert.equal(w.ext.doOpens, before, "the held OPEN past the cap was never sent");
  assert.equal(run?.loopState.training?.acts, 60, "acts did not pass the cap");
  assert.ok(["done", "failed", "stopped"].includes(run!.status) || ["finishing", "review"].includes(run?.loopState.training?.phase ?? ""), `the run stopped (status ${run?.status}, phase ${run?.loopState.training?.phase})`);
});

// Reviewer MED-2: the live path: a start-page redirect to a host the app allows, an extension that never learns it: tries, then the card.
scenario("stale-extension-redirect-ends-with-the-reload-card", ROW, async (w) => {
  await setFree(w, true);
  w.browser.serve("old.test", () => ({ go: "https://new.test/" }));
  w.browser.serve("new.test", () => ({ html: CHAT_HTML }));
  w.model.use({ explore_act: (req) => viewOf(req).noPage ? { op: "OPEN", url: "https://old.test/", reason: "open the page" } : { op: "WAIT", reason: "wait" } });
  const id = await start(w, "old.test", "do a thing on old.test", { stale: true });
  await w.idle(30000).catch(() => undefined);
  const run = await runById(w, id);
  const text = JSON.stringify(await w.human.cards());
  assert.ok(text.includes(SKILL_MSG_TERMS.extensionCouldNotOpen("new.test")), `the reload card (phase ${run?.loopState.training?.phase}, tries ${run?.loopState.training?.tries}, acts ${run?.loopState.training?.acts})`);
  assert.ok(!text.includes("sign-in or an outside page"), "no false away card");
});

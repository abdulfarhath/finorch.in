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
import { scenario } from "../harness/scenario";
import { SKILL_MSG_TERMS } from "@orchesh/shared";
import type { World } from "../harness/world";

const ROW = { invariants: false as const };
const CHAT_HTML = `<!doctype html><html><head><title>Chat</title></head><body><main><h1>Chats</h1>
<button onclick="window.__fixture.log('clicked', {}); document.body.innerHTML = '<main><h1>Chat open</h1></main>'">Open chat</button></main></body></html>`;
const setFree = (w: World, on: boolean) =>
  w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: on })}::jsonb where id = ${w.user.id}`);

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

scenario("send-stops-the-run-at-max-acts-on-any-path", ROW, async (w) => {
  w.browser.serve("cap.test", () => ({ html: CHAT_HTML }));
  let n = 0;
  w.model.use({ explore_act: async (req) => {
    const v = viewOf(req);
    if (v.noPage) return { op: "OPEN", url: "https://cap.test/", reason: "open the page" };
    if (++n === 1) {
      // The counter reaches the cap behind the loop's back (advance() already looked): only send() can stop this act.
      await w.db.owner.execute(sql`update runs set loop_state = jsonb_set(loop_state, '{training,acts}', '60'::jsonb) where mode = 'training'`).catch((e: unknown) => { console.log("CAUSE", (e as { cause?: unknown }).cause); throw e; });
    }
    const b = v.rows.find((r) => r.role === "button");
    return { op: "CLICK", target_id: b!.id, reason: "press the button" };
  } });
  const id = await start(w, "cap.test", "press the button on cap.test");
  await w.idle(8000).catch(() => undefined);
  const run = await runById(w, id);
  assert.equal(w.browser.events.filter((e) => e.kind === "clicked").length, 0, "the act past the cap was never sent");
  assert.equal(run?.loopState.training?.acts, 60, "acts did not pass the cap");
  assert.ok(["done", "failed", "stopped"].includes(run!.status) || run?.loopState.training?.phase === "finishing" || run?.loopState.training?.phase === "review", `the run stopped (status ${run?.status}, phase ${run?.loopState.training?.phase})`);
});

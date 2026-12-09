/**
 * 9 Dec (owner test 2, run 01a25a9e, "text farhath hi on teams"): the site's own redirect to another host (Microsoft:
 * teams.microsoft.com -> teams.cloud.microsoft) is the same task's site: code adds the host and the rule, the run goes on, no
 * your-turn card. A real sign-in host keeps the away wait. The owner's [done] while away on a non-sign-in page adopts that host.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { eq, rules, sql, withUser, workSessions } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { putTaskState } from "@orchesh/db";
import { runById } from "../harness/flows";
import { leave } from "../harness/states";
import { viewOf, type ExplorerView } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const setFree = (w: World, on: boolean) =>
  w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: on })}::jsonb where id = ${w.user.id}`);
const cards = async (w: World) => w.human.cards();

/** A training run on a custom page (its own host, allowed) driven by `script`: the engine path of a chat start. */
async function startOn(w: World, host: string, goal: string, o: { allow?: boolean } = {}): Promise<string> {
  if (o.allow !== false) await w.db.owner.insert(rules).values({ userId: w.user.id, domain: host, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  await w.human.newChat().catch(() => undefined);
  const chatId = w.human.chatId!;
  const runId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
    const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal, startUrl: `https://${host}/` });
    await putTaskState(tx, { userId: w.user.id, chatId, runId, goal, site: host, status: "open" });
    return runId;
  }));
  await w.ext.start({ run_id: runId, mode: "training", title: goal, start_url: `https://${host}/` } as never);
  await w.idle(4000).catch(() => undefined); // an away run polls every few seconds: never fully idle
  return runId;
}

/** A scripted explorer for a one-button page: click the named button once, then done. */
const clickOnce = (button: RegExp) => (v: ExplorerView) => {
  if (v.noPage) return { op: "OPEN", url: v.req.text.match(/https:\/\/[a-z.]+\//)?.[0] ?? "", reason: "open the page" };
  const b = v.rows.find((r) => r.role === "button" && button.test(r.label ?? ""));
  if (b && !v.done.length) return { op: "CLICK", target_id: b.id, reason: `press ${b.label}`.slice(0, 80) };
  return { op: "DONE", reason: "done" };
};
const script = (w: World, button: RegExp) => w.model.use({ explore_act: (req) => clickOnce(button)(viewOf(req)) });


const CHAT_HTML = `<!doctype html><html><head><title>Chat</title></head><body><main><h1>Chats</h1>
<button onclick="window.__fixture.log('clicked', {}); document.body.innerHTML = '<main><h1>Chat open</h1></main>'">Open chat</button></main></body></html>`;
const SIGN_IN_HTML = `<!doctype html><html><head><title>Sign in</title></head><body><main><h1>Sign in</h1><p>Use your work account.</p></main></body></html>`;
const hostsOf = async (w: World) => (await w.db.owner.select({ d: rules.domain, v: rules.verdict }).from(rules).where(eq(rules.userId, w.user.id)));
const ROW = { invariants: false as const };

scenario("start-url-redirect-to-new-host-continues", ROW, async (w) => {
  await setFree(w, true);
  w.browser.serve("teams.microsoft.com", () => ({ go: "https://teams.cloud.microsoft/" }));
  w.browser.serve("teams.cloud.microsoft", () => ({ html: CHAT_HTML }));
  script(w, /^open chat$/i);
  const id = await startOn(w, "teams.microsoft.com", "text farhath hi on teams");
  await w.idle(4000).catch(() => undefined);
  const tr0 = (await runById(w, id))?.loopState.training;
  assert.ok(!(await cards(w)).some((c) => c.t === "your_turn"), `no your-turn card for the site's own redirect (phase ${tr0?.phase}, domains ${tr0?.domains}, cards ${JSON.stringify((await cards(w)).filter((c) => c.t === "your_turn").map((c) => c.data)).slice(0, 400)})`);
  const tr = (await runById(w, id))?.loopState.training;
  assert.notEqual(tr?.phase, "away", "the run is not away");
  assert.ok(tr?.domains.includes("teams.cloud.microsoft"), "the new host is the run's site");
  assert.ok((await hostsOf(w)).some((r) => r.d === "teams.cloud.microsoft" && r.v === "allow"), "the allow rule was written (free mode: by code)");
  assert.equal(w.browser.events.filter((e) => e.kind === "clicked").length, 1, "the run did its work on the new host");
});

scenario("real-sign-in-redirect-still-waits", ROW, async (w) => {
  await setFree(w, true);
  w.browser.serve("teams.microsoft.com", () => ({ go: "https://login.microsoftonline.com/common" }));
  w.browser.serve("login.microsoftonline.com", () => ({ html: SIGN_IN_HTML }));
  script(w, /^open chat$/i);
  const id = await startOn(w, "teams.microsoft.com", "text farhath hi on teams");
  await w.idle(4000).catch(() => undefined);
  const run = await runById(w, id);
  assert.equal(run?.loopState.training?.phase, "away", "a sign-in page keeps the away wait");
  assert.equal(run?.status, "waiting_human");
  assert.ok((await cards(w)).some((c) => c.t === "your_turn"), "the your-turn card says what to do");
  assert.ok(!(await hostsOf(w)).some((r) => r.d === "login.microsoftonline.com"), "no rule for the sign-in host");
  await leave(w, run as never);
});

// owner-ok-while-away-adopts-host: not covered here (the fake browser cannot make an agent click that leaves the site; see the report).

// Fix 7: code's own "I am on this step now" was said while the run waited on the sign-in page (owner test 2).
scenario("brain-never-claims-working-while-waiting", ROW, async (w) => {
  await setFree(w, true);
  w.browser.serve("teams.microsoft.com", () => ({ go: "https://login.microsoftonline.com/common" }));
  w.browser.serve("login.microsoftonline.com", () => ({ html: SIGN_IN_HTML }));
  script(w, /^open chat$/i);
  const id = await startOn(w, "teams.microsoft.com", "text farhath hi on teams");
  assert.equal((await runById(w, id))?.status, "waiting_human");
  const before = (await w.human.cards()).length;
  await w.human.say("it is done, go on").catch(() => undefined); // an away run polls: never idle
  await w.idle(4000).catch(() => undefined);
  const said = JSON.stringify((await w.human.cards()).slice(before - 1).map((c) => c.data));
  assert.ok(!/I am on this step now/.test(said), `the run is waiting: no claim of working (${said.slice(0, 300)})`);
  await leave(w, (await runById(w, id)) as never);
});

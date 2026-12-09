/**
 * Never-stuck chaos bench (D-never-stuck, owner 10 Dec 2026: "It must not get stuck on the GST portal, MCA, or any other
 * site"). The main flows (a learning run and a replay of the saved skill) run with one injected fault each: a stale copy
 * of a fact in the extension, a socket that drops, a reply that never comes, a restart that loses memory, a session that
 * times out, a site that sends the tab to another host, a captcha, access revoked mid-run. Every run is then held to the
 * same invariants (`neverStuck`):
 *   N1 acts bounded: at most ACTS_MAX `do` frames per run (the live bug: 6,698);
 *   N2 no identical act (same op + target + address on the same page) sent more than the guard's REPEAT_CAP + 1 times;
 *   N3 no silent wait: after the watchdog's time (w.watchdog), the run has ended or waits for the owner, never "running"
 *      with nothing scheduled (the chat would say "working on it" for ever);
 *   N4 every hold has a card: a run that waits for the owner has a hold card in its chat (your_turn, error, field_review,
 *      missing_data, rule_confirm), and the rows that name a blocker check its words.
 * Rows marked (fails before) failed on the code before this lane (proof: docs/review/never-stuck.md, by reverting the fix);
 * rows marked (guard) were already safe and keep the mechanisms that make them safe from regressing.
 * No real site, no paid model: the scripted model and the bench pages only.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { eq, rules, sql, withUser, workSessions } from "@orchesh/db";
import { putTaskState } from "@orchesh/db";
import { NEVER_STUCK_TERMS, SKILL_MSG_TERMS } from "@orchesh/shared";
import { appDb } from "@/lib/db";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { GUARD, sweep } from "@/lib/ws/act-guard";
import { lastRun, runById, runSkill, savedSubagent, waOrder } from "../harness/flows";
import { viewOf } from "../harness/explorer-policy";
import { leave } from "../harness/states";
import { scenario, type ScenarioOptions } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const NO_ROTATE = { wa: { rotate: false, newOnTop: false } };
const ROW: ScenarioOptions = { invariants: false, world: NO_ROTATE, timeout: 90_000 };
const ACTS_MAX = 60;
const HOLD_CARDS = new Set(["your_turn", "error", "field_review", "missing_data", "rule_confirm"]);
const WAITING = new Set(["waiting_human", "paused", "needs_repair", "ready_to_submit"]);
const ENDED = new Set(["done", "failed", "stopped"]);

type Card = { t: string; data: Record<string, unknown> };
const textOf = (cards: Card[]) => JSON.stringify(cards);

/** N1-N4 for one run. Returns its final row and the chat's cards (a row checks its own words on them). */
async function neverStuck(w: World, runId: string, o: { words?: string[] } = {}): Promise<{ status: string; cards: Card[] }> {
  await w.idle(60_000).catch(() => undefined); // under a loaded machine a healthy run may take longer than the default
  await w.watchdog(GUARD.STALL_MS + 1); // N3: as if the watchdog's time went by with nothing new
  const frames = w.ext.doFrames.filter((d) => d.runId === runId);
  // N1
  assert.ok(frames.length <= ACTS_MAX, `N1: ${frames.length} do frames (bound ${ACTS_MAX})`);
  // N2
  const same = new Map<string, number>();
  for (const f of frames) if (f.op !== "WAIT") same.set(`${f.key}@${f.page}`, (same.get(`${f.key}@${f.page}`) ?? 0) + 1);
  const worst = [...same.entries()].sort((a, b) => b[1] - a[1])[0];
  assert.ok(!worst || worst[1] <= GUARD.REPEAT_CAP + 1, `N2: the same act ${worst?.[0]} was sent ${worst?.[1]} times`);
  const run = await runById(w, runId);
  const status = run?.status ?? "missing";
  const cards = await w.human.cards();
  // N3
  assert.ok(ENDED.has(status) || WAITING.has(status), `N3: the run is "${status}" with nothing scheduled (a silent wait); phase ${run?.loopState.training?.phase}, last error ${run?.loopState.training?.lastError}`);
  // N4
  if (WAITING.has(status)) {
    const own = cards.filter((c) => c.data.runId === runId || HOLD_CARDS.has(c.t));
    assert.ok(own.some((c) => HOLD_CARDS.has(c.t)), `N4: the run waits ("${status}") with no hold card in its chat: ${textOf(cards).slice(-400)}`);
  }
  for (const word of o.words ?? []) assert.ok(textOf(cards).includes(word), `N4: the card names what blocked it: "${word}" not in ${textOf(cards).slice(-600)}`);
  await leave(w, run); // the owner stops a run that waits (an away wait polls its tab: the world would never be idle)
  return { status, cards };
}

/** A learned and saved WhatsApp skill (the replay rows start from it). */
async function saved(w: World): Promise<string> {
  await waOrder(w, WA, { save: "message a contact" });
  return (await savedSubagent(w)).id;
}

// ── stale copies of a fact in the extension ──────────────────────────────────────────────────────────────────

scenario("never-stuck:stale-paused-copy-learning (fails before)", ROW, async (w) => {
  // The owner paused in the side panel and went on in the chat; the extension missed it: every act is refused "paused".
  w.ext.beforeDo = (op, n) => { if (n === 3) w.ext.phase = "paused"; };
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const r = await neverStuck(w, run.id);
  assert.notEqual(r.status, "failed", "the run went on once the extension's copy was refreshed");
  assert.equal(w.ext.phase, "running", "the server's state_changed dropped the old copy");
});

scenario("never-stuck:stale-paused-copy-that-never-refreshes-reaches-owner (fails before)", ROW, async (w) => {
  w.ext.ignorePhase = true; // a worker that never takes the server's phase: retrying cannot help
  w.ext.beforeDo = (op, n) => { if (n === 3) w.ext.phase = "paused"; };
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  // The words of the training's own repair (stalePhase) or of the guard's refusal cap: both name the paused copy.
  const r = await neverStuck(w, run.id, { words: ["paused"] });
  assert.ok(WAITING.has(r.status), `it waits for the owner (${r.status})`);
});

scenario("never-stuck:stale-paused-copy-replay (fails before)", ROW, async (w) => {
  const sub = await saved(w);
  w.ext.beforeDo = (op, n) => { if (n === 2) w.ext.phase = "paused"; };
  await runSkill(w, sub, WA);
  const run = (await lastRun(w))!;
  await neverStuck(w, run.id);
  assert.equal(w.ext.phase, "running", "the server's state_changed dropped the old copy");
});

scenario("never-stuck:stale-gate-copy-replay (guard)", ROW, async (w) => {
  // The extension holds a gate the server closed (its gate_closed was lost): it refuses every act with "gate".
  const sub = await saved(w);
  w.ext.beforeDo = (op, n) => { if (n === 2) w.ext.gate = "LOGIN"; };
  await runSkill(w, sub, WA);
  const run = (await lastRun(w))!;
  await neverStuck(w, run.id);
  assert.equal(w.ext.gate === "LOGIN" && (await runById(w, run.id))?.status === "running", false, "the old gate copy was closed or the owner was asked");
});

scenario("never-stuck:stale-allow-copy-free-mode (incident 01a25c98)", ROW, async (w) => {
  await w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: true })}::jsonb where id = ${w.user.id}`);
  w.browser.serve("start.test", () => ({ html: PAGE }));
  w.browser.serve("new.test", () => ({ html: PAGE }));
  w.model.use({ explore_act: (req) => (viewOf(req).noPage ? { op: "OPEN", url: "https://start.test/", reason: "open start" } : { op: "OPEN", url: "https://new.test/", reason: "open the other site" }) });
  const id = await startRaw(w, "start.test", "do a thing on new.test");
  w.ext.stale = true;
  await w.idle(30_000).catch(() => undefined);
  await neverStuck(w, id, { words: [SKILL_MSG_TERMS.extensionCouldNotOpen("new.test")] });
});

// ── after a stop: the owner's done must start the run again (review HIGH 1: the loop acted before the stop was lifted) ──

for (const kind of ["learning", "replay"] as const) {
  scenario(`never-stuck:owner-done-after-a-stop-goes-on-${kind} (review)`, ROW, async (w) => {
    const sub = kind === "replay" ? await saved(w) : undefined;
    let fired = false;
    w.ext.beforeDo = (op, n) => { if (n === 3 && !fired) { fired = true; sweep(Date.now() + GUARD.SILENT_MS + 1); } };
    if (sub) await runSkill(w, sub, WA); else await w.human.say(WA);
    const run = (await lastRun(w))!;
    await w.idle(30_000).catch(() => undefined);
    assert.ok(fired, "the watchdog stopped the run once");
    assert.equal((await runById(w, run.id))?.status, "waiting_human", "the stop posted its card and waits");
    assert.ok(textOf(await w.human.cards()).includes("Nothing happened for"), "the card says what happened");
    const before = w.ext.doFrames.filter((d) => d.runId === run.id).length;
    await w.human.action({ type: "continue", runId: run.id });
    await w.idle(30_000).catch(() => undefined);
    const after = w.ext.doFrames.filter((d) => d.runId === run.id).length;
    assert.ok(after > before, `the owner's done sent acts again (${before} -> ${after}, status ${(await runById(w, run.id))?.status})`);
    await neverStuck(w, run.id);
  });
}

// ── unbounded paths: drops, lost replies, restarts ───────────────────────────────────────────────────────────

scenario("never-stuck:socket-drops-on-every-click-learning (guard)", ROW, async (w) => {
  w.ext.dropOnDo = /^CLICK$/;
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const r = await neverStuck(w, run.id);
  assert.ok(w.ext.doFrames.filter((d) => d.runId === run.id && d.op === "CLICK").length <= GUARD.REPEAT_CAP + 1, "the dropped click is not sent again and again");
  assert.ok(WAITING.has(r.status) || r.status === "failed", `the owner is asked (${r.status})`);
});

scenario("never-stuck:socket-drops-on-every-act-replay (guard)", ROW, async (w) => {
  const sub = await saved(w);
  w.ext.beforeDo = (op, n) => { if (n === 2) w.ext.dropOnDo = /^(CLICK|TYPE)$/; };
  await runSkill(w, sub, WA);
  await neverStuck(w, (await lastRun(w))!.id);
});

scenario("never-stuck:reply-never-comes-learning (fails before)", ROW, async (w) => {
  w.ext.beforeDo = (op, n) => { if (n === 3) w.ext.muteDo = /^CLICK$/; };
  await w.human.say(WA);
  await neverStuck(w, (await lastRun(w))!.id, { words: [NEVER_STUCK_TERMS.silent(Math.round(GUARD.STALL_MS / 60_000)).split(":")[0]!.slice(0, 20)] });
});

scenario("never-stuck:slow-page-never-answers-a-look-replay (fails before)", ROW, async (w) => {
  const sub = await saved(w);
  w.ext.beforeDo = (op, n) => { if (n === 2) w.ext.muteDo = /^WAIT$/; };
  await runSkill(w, sub, WA);
  await neverStuck(w, (await lastRun(w))!.id);
});

scenario("never-stuck:extension-restart-loses-memory-learning (guard)", ROW, async (w) => {
  w.ext.beforeDo = (op, n) => { if (n === 4) void w.ext.restart({ browser: true }); };
  await w.human.say(WA);
  await neverStuck(w, (await lastRun(w))!.id);
});

scenario("never-stuck:worker-restart-mid-replay (guard)", ROW, async (w) => {
  const sub = await saved(w);
  w.ext.beforeDo = (op, n) => { if (n === 3) void w.ext.restart(); };
  await runSkill(w, sub, WA);
  await neverStuck(w, (await lastRun(w))!.id);
});

scenario("never-stuck:replay-tab-falls-back-before-a-gate-step (review round 2)", ROW, async (w) => {
  // The portal's session resets the tab to its first page just before the replay reaches its Send gate: the gate's page
  // never comes up. The replay looks a few times, then the gate is the owner's, with its card.
  const sub = await saved(w);
  let typed = 0;
  w.ext.beforeDo = (op) => {
    if (op === "TYPE" && ++typed === 2) setTimeout(() => { const t = w.ext.tab; if (t) void w.browser.load(t, "https://whatsapp.test/", "GET", new URLSearchParams()); }, 0);
  };
  await runSkill(w, sub, WA);
  await neverStuck(w, (await lastRun(w))!.id);
});

// ── portal-shaped hazards ────────────────────────────────────────────────────────────────────────────────────

const PAGE = `<!doctype html><html><head><title>Home</title></head><body><main><h1>Home</h1>
<button onclick="document.querySelector('h1').textContent='Done'">Go</button></main></body></html>`;
const LOGIN = `<!doctype html><html><head><title>Sign in</title></head><body><main><h1>Session expired. Sign in again</h1>
<form><label>User name <input name="user"></label><label>Password <input type="password" name="pw"></label>
<label>Enter the captcha <input name="captcha"></label><button type="submit">Login</button></form></main></body></html>`;

async function startRaw(w: World, host: string, goal: string): Promise<string> {
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: host, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() }).onConflictDoNothing();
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
  return runId;
}

scenario("never-stuck:session-timeout-redirects-to-login-mid-run (guard)", ROW, async (w) => {
  let expired = false;
  w.browser.serve("portal2.test", () => ({ html: expired ? LOGIN : PAGE }));
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    if (v.noPage) return { op: "OPEN", url: "https://portal2.test/", reason: "open the portal" };
    expired = true; // the portal's session ends while the run works
    const b = v.rows.find((r) => r.role === "button");
    return b ? { op: "CLICK", target_id: b.id, reason: "press go" } : { op: "DONE", reason: "done" };
  } });
  const id = await startRaw(w, "portal2.test", "press go on portal2.test");
  await neverStuck(w, id);
});

scenario("never-stuck:portal-sends-the-tab-to-another-host (fails before)", ROW, async (w) => {
  w.browser.serve("portal3.test", ({ url }) => (url.pathname === "/next" ? { go: "https://sso.other.test/login" } : { html: `<!doctype html><html><head><title>P</title></head><body><main><h1>Portal</h1><a href="/next">Continue to filing</a></main></body></html>` }));
  w.browser.serve("sso.other.test", () => ({ html: LOGIN }));
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    if (v.noPage) return { op: "OPEN", url: "https://portal3.test/", reason: "open the portal" };
    const a = v.rows.find((r) => r.role === "link");
    return a ? { op: "CLICK", target_id: a.id, reason: "continue to filing" } : { op: "DONE", reason: "done" };
  } });
  const id = await startRaw(w, "portal3.test", "continue to filing on portal3.test");
  await neverStuck(w, id);
});

scenario("never-stuck:page-reloads-itself-every-act (guard)", ROW, async (w) => {
  let n = 0;
  w.browser.serve("loop.test", () => ({ html: `<!doctype html><html><head><title>L</title></head><body><main><h1>Loading ${++n}</h1><button>Go</button></main></body></html>` }));
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    if (v.noPage) return { op: "OPEN", url: "https://loop.test/", reason: "open the page" };
    const b = v.rows.find((r) => r.role === "button");
    return b ? { op: "CLICK", target_id: b.id, reason: "press go" } : { op: "WAIT", reason: "wait" };
  } });
  const id = await startRaw(w, "loop.test", "press go on loop.test");
  await neverStuck(w, id);
});

scenario("never-stuck:captcha-page-is-the-owners (guard)", ROW, async (w) => {
  w.browser.serve("cap2.test", () => ({ html: LOGIN }));
  w.model.use({ explore_act: (req) => (viewOf(req).noPage ? { op: "OPEN", url: "https://cap2.test/", reason: "open the portal" } : { op: "DONE", reason: "done" }) });
  const id = await startRaw(w, "cap2.test", "sign in on cap2.test");
  const r = await neverStuck(w, id);
  assert.ok(!w.ext.acts.some((a) => a.runId === id && a.op === "CLICK" && /login/i.test(a.label ?? "")), "the run never pressed Login itself (D-cc1)");
  assert.notEqual(r.status, "done");
});

scenario("never-stuck:owner-revokes-site-access-mid-run (guard)", ROW, async (w) => {
  w.browser.serve("rev.test", () => ({ html: PAGE }));
  let n = 0;
  w.model.use({ explore_act: async (req) => {
    const v = viewOf(req);
    if (v.noPage) return { op: "OPEN", url: "https://rev.test/", reason: "open the site" };
    if (++n === 1) await w.db.owner.update(rules).set({ verdict: "stop" }).where(eq(rules.domain, "rev.test")); // the owner says stop for this site
    return { op: "OPEN", url: "https://rev.test/again", reason: "open the page again" };
  } });
  const id = await startRaw(w, "rev.test", "open rev.test twice");
  await neverStuck(w, id);
});

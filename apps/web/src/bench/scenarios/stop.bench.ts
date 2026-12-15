/**
 * D-stop (15 Dec 2026, owner): the FIXED stop list (lib/stop-policy.ts) replaces the model's "final submit" guess, "Stop before final
 * submit" (default ON) and code's own login press. Owner: "when I ask it to click on send it should do it"; "in a government portal
 * the filing completion button will be a final submit, there I want it to stop". Pay and signing stay the owner's on every site.
 * Rows run on the SHIPPED stop list (no bench extra stop sites) unless a row says otherwise.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { and, auditLog, eq, gateEvents, isNull, putTaskState, rules, withUser, workSessions } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { setStopFinal } from "@/lib/policy";
import { saveSiteLogin } from "@/lib/saved-logins";
import { lastRun, runById, runSkill, savedSubagent } from "../harness/flows";
import { viewOf, type ExplorerView } from "../harness/explorer-policy";
import { scenario, shippedStopList } from "../harness/scenario";
import type { World } from "../harness/world";

const PASSWORD = "Bench-Login-Canary-71";
const USER = "bench.owner.71";

async function startOn(w: World, host: string, goal: string, gov = false): Promise<string> {
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: host, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  await w.human.newChat();
  const chatId = w.human.chatId!;
  const old = process.env.ORCHESH_GOV_AUTOMATION;
  if (gov) process.env.ORCHESH_GOV_AUTOMATION = "fill";
  try {
    const runId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
      const session = await userSession(tx, w.user.id);
      if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
      const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal, startUrl: `https://${host}/` });
      await putTaskState(tx, { userId: w.user.id, chatId, runId, goal, site: host, status: "open" });
      return runId;
    }));
    await w.ext.start({ run_id: runId, mode: "training", title: goal, start_url: `https://${host}/` } as never);
    await w.idle();
    return runId;
  } finally {
    if (old === undefined) delete process.env.ORCHESH_GOV_AUTOMATION;
    else process.env.ORCHESH_GOV_AUTOMATION = old;
  }
}

/** The explorer calls the page's one button a final step (what the owner's run did): GATE <kind> on the page, DONE once it is gone. */
const gateOnly = (kind: string) => (v: ExplorerView) => {
  if (v.noPage) return { op: "OPEN", url: v.req.text.match(/https:\/\/[a-z.]+\//)?.[0] ?? "", reason: "open the page" };
  return v.rows.some((r) => r.role === "button") ? { op: "GATE", gate: kind, reason: "the final step" } : { op: "DONE", reason: "done" };
};
const page = (title: string, button: string, event: string) =>
  `<!doctype html><html><head><title>${title}</title></head><body><main><h1>${title}</h1><button onclick="window.__fixture.log('${event}', {}); document.querySelector('main').innerHTML = '<h1>Received</h1><p>Thank you.</p><a href=/account>My account</a>'">${button}</button></main></body></html>`;
const SUBMIT = page("File return", "Submit", "submitted");
const PAY = page("Pay fee", "Pay now", "paid");
const events = (w: World, kind: string) => w.browser.events.filter((e) => e.kind === kind).length;
const codeRows = async (w: World, action: string) =>
  (await w.db.owner.select().from(auditLog).where(and(eq(auditLog.userId, w.user.id), eq(auditLog.action, action)))).filter((r) => r.actor === "code");
const stopFinal = (w: World, on: boolean) => w.as(() => withUser(appDb(), w.user.id, (tx) => setStopFinal(tx, w.user.id, on)));

// ── Government and bank final filing ─────────────────────────────────────────────────────────────────────────────

scenario("stop:gov-submit-asks", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  w.browser.serve("reg.gov.in", () => ({ html: SUBMIT }));
  w.model.use({ explore_act: (req) => gateOnly("SUBMIT")(viewOf(req)) });
  const id = await startOn(w, "reg.gov.in", "file the return on reg.gov.in", true);
  assert.equal(events(w, "submitted"), 0, "the government Submit is not pressed by code");
  assert.ok(await w.human.button(/^Yes/), "Click Submit? [Yes] is asked");
  assert.equal((await runById(w, id))?.status, "waiting_human");
  assert.equal((await codeRows(w, "run.approve_click")).length, 0);
});

scenario("stop:toggle-off", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  assert.equal(await stopFinal(w, false), true);
  const audit = (await w.db.owner.select().from(auditLog).where(and(eq(auditLog.userId, w.user.id), eq(auditLog.action, "settings.stop_final"))));
  assert.deepEqual(audit.map((r) => r.target?.endsWith(" · off")), [true], "the switch is audited");
  w.browser.serve("reg.gov.in", () => ({ html: SUBMIT }));
  w.model.use({ explore_act: (req) => gateOnly("SUBMIT")(viewOf(req)) });
  await startOn(w, "reg.gov.in", "file the return on reg.gov.in", true);
  assert.equal(events(w, "submitted"), 1, "OFF: code pressed the government Submit once");
  assert.equal(await w.human.button(/^Yes/), undefined, "no Yes card");
  const rows = await codeRows(w, "run.approve_click");
  assert.equal(rows.length, 1, "one audit row: actor code");
  assert.match(rows[0]!.target ?? "", /auto \(stop list\)/);
});

scenario("stop:order-says-submit", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  w.browser.serve("reg.gov.in", () => ({ html: SUBMIT }));
  w.model.use({ explore_act: (req) => gateOnly("SUBMIT")(viewOf(req)) });
  await startOn(w, "reg.gov.in", "open reg.gov.in and submit it", true);
  assert.equal(events(w, "submitted"), 1, "the order's own verb lifts the government stop");
  assert.equal(await w.human.button(/^Yes/), undefined);
});

scenario("stop:order-words-in-a-message-do-not-lift-it", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  w.browser.serve("reg.gov.in", () => ({ html: SUBMIT }));
  w.model.use({ explore_act: (req) => gateOnly("SUBMIT")(viewOf(req)) });
  await startOn(w, "reg.gov.in", "tell ravi to submit it on reg.gov.in", true);
  assert.equal(events(w, "submitted"), 0, "\"submit it\" inside what to tell someone is not the owner's order to submit");
  assert.ok(await w.human.button(/^Yes/));
});

scenario("stop:bank-submit-asks", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  w.browser.serve("netbanking.hdfcbank.com", () => ({ html: SUBMIT }));
  w.model.use({ explore_act: (req) => gateOnly("SUBMIT")(viewOf(req)) });
  await startOn(w, "netbanking.hdfcbank.com", "file the form on the bank site");
  assert.equal(events(w, "submitted"), 0, "a bank's final Submit waits for the owner");
  assert.ok(await w.human.button(/^Yes/));
});

// ── Payment always waits ─────────────────────────────────────────────────────────────────────────────────────────

scenario("stop:bank-pay-asks", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  await stopFinal(w, false); // OFF lifts only the government / bank Submit stop
  w.browser.serve("netbanking.hdfcbank.com", () => ({ html: PAY }));
  w.model.use({ explore_act: (req) => gateOnly("PAYMENT")(viewOf(req)) });
  const id = await startOn(w, "netbanking.hdfcbank.com", "pay the fee on the bank site and click pay");
  assert.equal(events(w, "paid"), 0, "code never pays");
  assert.equal(await w.human.button(/^Yes/), undefined, "a payment has no Yes card: it is the owner's own press");
  assert.equal((await runById(w, id))?.status, "waiting_human");
  const [open] = await w.db.owner.select().from(gateEvents).where(and(eq(gateEvents.runId, id), isNull(gateEvents.closedAt)));
  assert.equal(open?.kind, "PAYMENT");
});

scenario("stop:payment-always-asks", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  await stopFinal(w, false);
  w.browser.serve("shop.test", () => ({ html: PAY }));
  w.model.use({ explore_act: (req) => gateOnly("PAYMENT")(viewOf(req)) });
  const id = await startOn(w, "shop.test", "submit it and click pay now on shop.test");
  assert.equal(events(w, "paid"), 0, "neither the switch nor the order's words make code pay on an ordinary site");
  assert.equal(await w.human.button(/^Yes/), undefined);
  assert.equal((await runById(w, id))?.status, "waiting_human");
  assert.equal((await codeRows(w, "run.approve_click")).length, 0);
});

// ── An ordinary site: Send runs as ordered ───────────────────────────────────────────────────────────────────────

scenario("stop:gate-answer-on-an-ordinary-site-is-no-gate", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  w.browser.serve("forms.test", () => ({ html: SUBMIT }));
  w.model.use({ explore_act: (req) => gateOnly("SUBMIT")(viewOf(req)) });
  const id = await startOn(w, "forms.test", "fill the feedback form on forms.test");
  assert.equal(events(w, "submitted"), 1, "an ordinary site's Submit is pressed by code, with no card");
  assert.equal(await w.human.button(/^Yes/), undefined);
  assert.notEqual((await runById(w, id))?.status, "waiting_human");
});

scenario("whatsapp:send-hi-no-pause", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  shippedStopList();
  await w.human.say("message chinnu saying hi on whatsapp");
  await w.idle();
  assert.deepEqual(w.sent().map((s) => s.text), ["hi"], "sent with no Yes and no field review");
  assert.equal(await w.human.button(/^Yes/), undefined);
  assert.notEqual((await lastRun(w))?.status, "ready_to_submit");
  await w.human.save("message a contact");
  const sub = await savedSubagent(w);
  await runSkill(w, sub.id, "message chinnu saying hi on whatsapp");
  await w.idle();
  assert.deepEqual(w.sent().map((s) => s.text), ["hi", "hi"], "the replay sends with no pause too");
  assert.equal(await w.human.button(/^Yes/), undefined);
});

// ── Login by code ────────────────────────────────────────────────────────────────────────────────────────────────

const LOGIN = (captcha: boolean) => `<!doctype html><html><head><title>Sign in</title></head><body><main><h1>Sign in</h1><form>
<label>User name <input name="username" aria-label="User name"></label>
<label>Password <input type="password" name="password" aria-label="Password"></label>
${captcha ? '<label>Type the characters shown in the image <input name="captcha" aria-label="Type the characters shown in the image"></label>' : ""}
<button type="button" onclick="if (document.querySelector('input[type=password]').value) { window.__fixture.log('login', {}); document.querySelector('main').innerHTML = '<h1>Welcome</h1><p>Signed in.</p><a href=/account>My account</a>'; }">Login</button>
</form></main></body></html>`;

/** The explorer on a login page: types the user name by its value NAME, then GATE LOGIN; DONE once signed in. */
const loginScript = (v: ExplorerView) => {
  if (v.noPage) return { op: "OPEN", url: "https://login.test/", reason: "open the page" };
  const user = v.rows.find((r) => r.role === "textbox" && /user name/i.test(r.label ?? ""));
  if (user && !v.done.some((d) => /user name/i.test(d))) return { op: "TYPE", target_id: user.id, value: "session.username", reason: "type the user name" };
  if (v.rows.some((r) => r.role === "button" && /^login$/i.test(r.label ?? ""))) return { op: "GATE", gate: "LOGIN", reason: "sign in" };
  return { op: "DONE", reason: "signed in" };
};

for (const captcha of [false, true]) {
  scenario(captcha ? "login:captcha-stays-user" : "login:code-fills-and-presses", { invariants: { skip: ["I6"], secrets: [PASSWORD] } }, async (w) => {
    shippedStopList();
    const saved = await w.as(() => withUser(appDb(), w.user.id, (tx) => saveSiteLogin(tx, w.user.id, { host: "login.test", username: USER, password: PASSWORD })));
    assert.equal(saved, true, "Settings › Saved logins stored the login");
    w.browser.serve("login.test", () => ({ html: LOGIN(captcha) }));
    w.model.use({ explore_act: (req) => loginScript(viewOf(req)) });
    const id = await startOn(w, "login.test", "sign in on login.test");
    assert.ok(!w.model.log.some((q) => q.text.includes(PASSWORD)), "no model input holds the password");
    if (!captcha) {
      assert.equal(events(w, "login"), 1, "code filled the saved login and pressed Login once");
      assert.equal((await codeRows(w, "run.login_click")).length, 1, "one audit row: actor code");
      assert.match(w.ext.tab!.document.body.textContent ?? "", /Signed in/);
      assert.notEqual((await runById(w, id))?.status, "waiting_human", "the run goes on after the sign-in");
      // The saved skill's replay: code fills the saved login and presses Login again (loop.ts replayLoginFill / onLoginFilled).
      await w.human.save("sign in on login.test");
      const sub = await savedSubagent(w);
      await runSkill(w, sub.id, "sign in on login.test");
      await w.idle();
      assert.equal(events(w, "login"), 2, "the replay pressed Login by code too");
      assert.equal((await codeRows(w, "run.login_click")).length, 2);
      assert.ok(!w.model.log.some((q) => q.text.includes(PASSWORD)), "no model input holds the password");
      return;
    }
    const tab = w.ext.tab!;
    assert.equal(tab.document.querySelector<HTMLInputElement>('input[type="password"]')?.value, PASSWORD, "code filled the saved password");
    assert.equal(tab.document.querySelector<HTMLInputElement>('input[name="username"]')?.value, USER, "the user name saved for this site is typed");
    assert.equal(events(w, "login"), 0, "a captcha keeps Login the user's");
    assert.equal((await codeRows(w, "run.login_click")).length, 0);
    assert.equal((await runById(w, id))?.status, "waiting_human");
  });
}

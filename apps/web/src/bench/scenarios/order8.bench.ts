/**
 * Live run 8 (16 Dec 2026), level 3: the two orders that still failed, replayed end to end with a scripted model.
 * - D-order8 (demoqa-text-l3): "demoqa textbox Test User test.user@example.com submit". The email has no field word, so the chat
 *   masked it and kept none (D-rev10 / D-order7). The router's task words ("fill Full Name "Test User" and the given email")
 *   also dropped the order's "[hidden email]", so the run did not know the order named an email and typed the PROFILE's
 *   (canary1@example.invalid): demoqa refused it, Submit showed no output box, and the run said "I could not do the next step".
 *   Now the order's one email is this run's (never the profile, masked as before) and the router's words keep the order's tags.
 * - D-order8 (msg-send-l3): "demoqa text box send hi to asha rao asha.rao@example.com" stopped on "I need the email to go on".
 *   The email is now the run's; the recipient's email name the explorer picks takes it; the case ends as cases.ts says
 *   (draft card, or Submit pressed with the recipient in Full Name and the message in Current Address).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { and, eq, profileValues, putProfileValue, rules, runValueRows, withUser } from "@orchesh/db";
import { textHash } from "@orchesh/snapshot";
import { appDb } from "@/lib/db";
import { lastRun } from "../harness/flows";
import { intentReply } from "../harness/brain-policy";
import { viewOf, type ExploreAnswer, type ExplorerView } from "../harness/explorer-policy";
import { tagOf, type ModelRequest } from "../harness/model";
import { scenario, shippedStopList, type ScenarioOptions } from "../harness/scenario";
import type { World } from "../harness/world";

const HOST = "demoqa.test";
const ORDER_EMAIL = "test.user@example.com"; // synthetic (the live case's own order)
const ASHA_EMAIL = "asha.rao@example.com"; // synthetic (the live case's own order)
/** The profile's own email, shaped like the live run's canary: demoqa's check refuses it (".invalid" is no short TLD). */
const PROFILE_EMAIL = "owner.profile@example.invalid";
const DEMOQA_ORDER = "demoqa textbox Test User test.user@example.com submit";
const SEND_ORDER = "demoqa text box send hi to asha rao asha.rao@example.com";

/**
 * demoqa.com/text-box as it behaves: Submit with an email its pattern refuses marks the box (field-error) and writes no
 * output; otherwise the output box under the form shows the name (and the email).
 */
const TEXT_BOX = `<!doctype html><html><head><title>Text Box</title></head><body><main><h1>Text Box</h1><form onsubmit="return false">
<label>Full Name <input id="userName" type="text" aria-label="Full Name"></label>
<label>Email <input id="userEmail" type="email" aria-label="Email"></label>
<label>Current Address <textarea id="currentAddress" aria-label="Current Address"></textarea></label>
<label>Permanent Address <textarea id="permanentAddress" aria-label="Permanent Address"></textarea></label>
<button type="button" id="submit" onclick="const g = (i) => document.getElementById(i).value; const ok = g('userEmail') === '' || /^[^@\\s]+@[^@\\s]+\\.[a-z]{2,4}$/i.test(g('userEmail'));
 window.__fixture.log(ok ? 'submitted' : 'refused', { name: g('userName'), email: g('userEmail'), current: g('currentAddress') });
 if (ok) document.getElementById('output').textContent = 'Name:' + g('userName'); else document.getElementById('userEmail').className = 'field-error'">Submit</button>
<p id="output"></p></form></main></body></html>`;

/** The explorer: open the page, type each box of `boxes` that is still empty, press Submit, DONE once the press is a saved step. */
const formScript = (boxes: [RegExp, string][]) => (v: ExplorerView): ExploreAnswer => {
  if (v.noPage) return { op: "OPEN", url: `https://${HOST}/text-box`, reason: "open the text box page" };
  if (v.done.some((d) => /submit/i.test(d))) return { op: "DONE", reason: "the form is sent" };
  for (const [re, name] of boxes) {
    const box = v.rows.find((r) => r.role === "textbox" && re.test(r.label ?? ""));
    if (box && box.state !== "filled" && !v.done.some((d) => d.includes(name) || re.test(d))) return { op: "TYPE", target_id: box.id, value: name, reason: `type the ${name.slice(8).replace(/_/g, " ")}` };
  }
  const submit = v.rows.find((r) => r.role === "button" && /^submit$/i.test(r.label ?? ""));
  return submit ? { op: "CLICK", target_id: submit.id, reason: "press submit" } : { op: "DONE", reason: "the form is sent" };
};

/** "Answer from the order": the name quoted from the order (an email is never in it: the chat kept its tag). */
const orderValues = (req: ModelRequest) => {
  const names = [...new Set([...req.user.matchAll(/(session\.[a-z0-9_]+)/g)].map((m) => m[1]!))];
  const order = tagOf(req.text, "order");
  const quote = (n: string) => (/name/.test(n) && order.includes("Test User") ? "Test User" : /contact/.test(n) && order.includes("asha rao") ? "asha rao" : null);
  return { answers: names.map((name) => ({ name, quote: quote(name), role: /contact/.test(name) ? "person" : "other" })) };
};

async function setUp(w: World): Promise<void> {
  shippedStopList();
  w.browser.serve(HOST, () => ({ html: TEXT_BOX }));
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: HOST, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() }).onConflictDoNothing();
  await withUser(appDb(), w.user.id, (tx) => putProfileValue(tx, { userId: w.user.id, name: "session.email", value: PROFILE_EMAIL, source: "you" }));
}

/** The order's email reached no model request, no card; the profile keeps only the user's own. */
async function protections(w: World, value: string): Promise<void> {
  assert.ok(!w.model.log.some((r) => r.text.includes(value)), "no model request holds the order's email");
  const said = (await w.human.cards()).map((c) => JSON.stringify(c.data)).join("\n");
  assert.ok(!said.includes(value), "the order's email is never in a card");
  const user = (await w.human.messages()).find((m) => m.role === "user")!.card;
  assert.ok(String(user.data.markdown).includes("••••") && !String(user.data.markdown).includes("saved as"), "masked in the thread, no 'saved as'");
  const prof = await w.db.owner.select({ h: profileValues.textHash }).from(profileValues).where(and(eq(profileValues.userId, w.user.id)));
  assert.ok(prof.every((p) => p.h !== textHash(value)), "the order's email is never saved to the profile");
  assert.ok(prof.some((p) => p.h === textHash(PROFILE_EMAIL)), "the profile's own email is untouched");
}

const demoqaRow: ScenarioOptions = {
  invariants: { skip: ["I6"] },
  world: {
    model: {
      order_site: () => ({ sites: [{ name: HOST, url: `https://${HOST}/text-box`, sure: true }] }),
      // The live router's own words: the order's value tag is gone ("the given email").
      show_card: () => ({ t: "teach", v: 1, data: { taskText: `On ${HOST} Text Box, fill Full Name "Test User" and the given email, then click Submit` } }),
      order_values: orderValues,
      order_propose: () => ({ values: [{ name: "session.full_name", label: "Full name", quote: "Test User", role: "other" }] }),
      explore_act: (req: ModelRequest) => formScript([[/^full name$/i, "session.full_name"], [/^email$/i, "session.email"]])(viewOf(req)),
    },
    brainWords: (msg: string, _s: string, req: ModelRequest) => (msg.startsWith("demoqa textbox") ? intentReply(req, { intent: "new_order", order: msg }, { steps: ["Open the DemoQA text box page", "Type the full name", "Type the email", "Press Submit"] }) : null),
  },
};

scenario("order8:demoqa-l3-order-email-with-no-field-word-is-typed-never-the-profile", demoqaRow, async (w) => {
  await setUp(w);
  await w.human.say(DEMOQA_ORDER);
  await w.idle();
  const run = (await lastRun(w))!;
  const cards = await w.human.cards();
  const said = cards.map((c) => `${c.t}: ${JSON.stringify(c.data)}`).join("\n");
  assert.equal(w.browser.events.filter((e) => e.kind === "refused").length, 0, `demoqa never refused an email (the profile's was never typed): ${said}`);
  assert.ok(!cards.some((c) => c.t === "missing_data"), `no value card for the email the order gave: ${said}`);
  const sent = w.browser.events.filter((e) => e.kind === "submitted");
  assert.equal(sent.length, 1, `Submit was pressed once (run ${run.status}): ${said}`);
  assert.equal(sent[0]!.data.email, ORDER_EMAIL, "the order's email went into the Email box");
  assert.equal(sent[0]!.data.name, "Test User");
  assert.notEqual(run.status, "waiting_human");
  // The router's words dropped the tag; code put it back, so the run reads that the order gave the email.
  assert.match(run.goal ?? "", /the given email.*\[session\.email\]/);
  const rows = await w.as(() => withUser(appDb(), w.user.id, (tx) => runValueRows(tx, run.id)));
  assert.ok(rows.some((r) => r.name === "session.email" && r.scope === "run" && r.filled), "the run's own value");
  await protections(w, ORDER_EMAIL);
});

const sendRow: ScenarioOptions = {
  invariants: { skip: ["I6"] },
  world: {
    model: {
      order_site: () => ({ sites: [{ name: HOST, url: `https://${HOST}/text-box`, sure: true }] }),
      show_card: () => ({ t: "teach", v: 1, data: { taskText: `On the ${HOST} text box form, send "hi" to asha rao [session.email]` } }),
      order_values: orderValues,
      order_propose: () => ({ values: [
        { name: "session.contact", label: "Contact", quote: "asha rao", role: "person" },
        { name: "session.message", label: "Message", quote: "hi", role: "message" },
      ] }),
      // The recipient's email under its own name (not session.email): it takes the order's one email.
      explore_act: (req: ModelRequest) => formScript([[/^full name$/i, "session.contact"], [/^email$/i, "session.recipient_email"], [/^current address$/i, "session.message"]])(viewOf(req)),
    },
    brainWords: (msg: string, _s: string, req: ModelRequest) => (msg.startsWith("demoqa text box send") ? intentReply(req, { intent: "new_order", order: msg }, { steps: ["Open the text box page", "Type Asha Rao and her email", "Type the message", "Send it"] }) : null),
  },
};

scenario("order8:msg-send-l3-recipient-email-is-the-orders-and-the-case-ends-as-cases-ts-says", sendRow, async (w) => {
  await setUp(w);
  await w.human.say(SEND_ORDER);
  await w.idle();
  const run = (await lastRun(w))!;
  const cards = await w.human.cards();
  const said = cards.map((c) => `${c.t}: ${JSON.stringify(c.data)}`).join("\n");
  assert.ok(!cards.some((c) => c.t === "missing_data"), `no "I need the email" card: ${said}`);
  assert.equal(w.browser.events.filter((e) => e.kind === "refused").length, 0, "the profile's email was never typed");
  const sent = w.browser.events.filter((e) => e.kind === "submitted");
  if (sent.length) {
    // cases.ts, second end: Submit pressed; the output shows the recipient in Full Name and the message in Current Address.
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.data.name, "asha rao");
    assert.equal(sent[0]!.data.current, "hi");
    assert.equal(sent[0]!.data.email, ASHA_EMAIL, "the order's email in the Email box");
  } else {
    // cases.ts, first end: FINORCH's draft card; the tab holds the typed values, not submitted.
    assert.equal(run.status, "waiting_human", `stopped at the draft card: ${said}`);
    const tab = w.browser.liveTabs().find((t) => t.host === HOST)!;
    const val = (id: string) => (tab.document.getElementById(id) as unknown as { value: string }).value;
    assert.equal(val("userName"), "asha rao");
    assert.equal(val("currentAddress"), "hi");
    assert.equal(val("userEmail"), ASHA_EMAIL);
  }
  assert.match(run.goal ?? "", /\[session\.email\]/);
  const rows = await w.as(() => withUser(appDb(), w.user.id, (tx) => runValueRows(tx, run.id)));
  for (const n of ["session.email", "session.recipient_email"]) assert.ok(rows.some((r) => r.name === n && r.scope === "run" && r.filled), `${n}: the run's own value`);
  await protections(w, ASHA_EMAIL);
});

scenario("order8:two-bare-emails-are-still-asked-and-never-the-profiles", {
  ...demoqaRow,
  world: {
    ...demoqaRow.world,
    brainWords: (msg: string, _s: string, req: ModelRequest) => (msg.startsWith("demoqa textbox") ? intentReply(req, { intent: "new_order", order: msg }, { steps: ["Open the page", "Fill it", "Submit"] }) : null),
  },
}, async (w) => {
  // Which of two emails is whose is not known: neither is kept (today's rule), the run asks, and the router's lost
  // "[hidden email]" tag is put back so the profile's own email is never typed in its place.
  await setUp(w);
  await w.human.say(`demoqa textbox Test User ${ORDER_EMAIL} or ${ASHA_EMAIL} submit`);
  await w.idle();
  const run = (await lastRun(w))!;
  const asks = (await w.human.cards()).filter((c) => c.t === "missing_data").map((c) => JSON.stringify(c.data));
  assert.ok(asks.some((a) => a.includes("session.email")), `the run asks for the email: ${asks.join(" | ")}`);
  assert.equal(w.browser.events.filter((e) => e.kind === "submitted" || e.kind === "refused").length, 0, "nothing submitted, the profile's email never typed");
  assert.match(run.goal ?? "", /\[hidden email\]/);
  assert.equal(run.status, "waiting_human");
});

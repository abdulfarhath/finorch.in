/**
 * D-stop5 (15 Dec 2026, live run 4): on an ordinary site (not a government portal, not a bank) Finorca presses Send / Submit
 * itself, never asks. Live run 4 still asked "Click Submit on demoqa.com?" (the gate detector opened a SUBMIT gate the moment
 * the page showed a Submit button, code pressed it before the form was filled, the page looked the same, and the gate was asked
 * again) and "Click the submit button on automationexercise.com?" for a product SEARCH (an icon-only search button next to a
 * filled box read as a Send). "I clicked Submit." was said before the ask. Each row here fails without its fix.
 * Rows run on the SHIPPED stop list (harness/scenario.ts shippedStopList).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { and, eq, gateEvents, putTaskState, rules, withUser, workSessions } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { runById, runSkill, savedSubagent } from "../harness/flows";
import { viewOf, type ExplorerView } from "../harness/explorer-policy";
import { scenario, shippedStopList } from "../harness/scenario";
import { brainPolicy, intentReply } from "../harness/brain-policy";
import type { World } from "../harness/world";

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

const events = (w: World, kind: string) => w.browser.events.filter((e) => e.kind === kind);
const texts = async (w: World) => (await w.human.cards()).filter((c) => c.t === "text").map((c) => String(c.data.markdown ?? ""));
const gateKinds = async (w: World, runId: string) => (await w.db.owner.select({ kind: gateEvents.kind }).from(gateEvents).where(and(eq(gateEvents.runId, runId)))).map((g) => g.kind);

/**
 * A demoqa-like form: a Rating to choose, then Submit. Submit writes the answer under the form as plain text: no new control, so
 * the page signature stays the same after the press (as demoqa's output box).
 */
const FORM = `<!doctype html><html><head><title>Feedback</title></head><body><main><h1>Feedback</h1><form onsubmit="return false">
<label>Rating <select aria-label="Rating"><option value="">Choose</option><option>Good</option><option>Bad</option></select></label>
<button type="button" onclick="const v = document.querySelector('select').value; window.__fixture.log('submitted', { rating: v }); document.getElementById('out').textContent = 'Thanks for the rating ' + v">Submit</button>
<p id="out"></p></form></main></body></html>`;

/** The explorer: choose the rating, then press Submit, then DONE once the press is a saved step. */
const formScript = (v: ExplorerView) => {
  if (v.noPage) return { op: "OPEN", url: v.req.text.match(/https:\/\/[a-z.]+\//)?.[0] ?? "", reason: "open the page" };
  if (v.done.some((d) => /submit/i.test(d))) return { op: "DONE", reason: "the form is sent" }; // the press is a saved step
  const rating = v.rows.find((r) => r.role === "combobox");
  if (rating && !v.done.some((d) => /rating/i.test(d))) return { op: "SELECT", target_id: rating.id, option: "Good", reason: "choose the rating" };
  const submit = v.rows.find((r) => r.role === "button" && /^submit$/i.test(r.label ?? ""));
  return submit ? { op: "CLICK", target_id: submit.id, reason: "press submit" } : { op: "DONE", reason: "the form is sent" };
};

scenario("stop5:ordinary-form-submit-no-ask", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  w.browser.serve("forms.test", () => ({ html: FORM }));
  w.model.use({ explore_act: (req) => formScript(viewOf(req)) });
  const id = await startOn(w, "forms.test", "on forms.test choose the rating Good and press Submit");
  const sent = events(w, "submitted");
  assert.equal(sent.length, 1, "Submit is pressed once");
  assert.deepEqual(sent[0]!.data, { rating: "Good" }, "Submit is pressed after the form is filled, never as soon as the button shows");
  assert.equal(await w.human.approveAsk(), undefined, "no Yes card on an ordinary site");
  const said = await texts(w);
  assert.ok(!said.some((t) => /^Click \*\*/.test(t)), `no "Click Submit?" question: ${JSON.stringify(said)}`);
  assert.ok(!said.some((t) => /Press Yes/.test(t)), "no \"Press Yes\" line");
  assert.notEqual((await runById(w, id))?.status, "waiting_human", "the run goes on after the press");
});

scenario("stop5:clicked-line-only-after-the-press", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  w.browser.serve("forms.test", () => ({ html: FORM }));
  w.model.use({ explore_act: (req) => formScript(viewOf(req)) });
  await startOn(w, "forms.test", "on forms.test choose the rating Good and press Submit");
  const said = await texts(w);
  const clicked = said.findIndex((t) => /^I clicked Submit\.$/.test(t));
  assert.ok(clicked >= 0, `"I clicked Submit." is said once the press is done: ${JSON.stringify(said)}`);
  assert.equal(said.filter((t) => /^I clicked/.test(t)).length, 1, "said once");
  assert.ok(!said.slice(clicked).some((t) => /^Click \*\*|Press Yes|did not click/.test(t)), "nothing after it says the press did not happen");
});

/**
 * The same form whose Submit shows only once a rating is chosen (as WhatsApp's Send): a replay's page with a visible Submit before
 * its fields are filled is still the extension's gate (it cannot know the stop list; see D-stop5 in DECISIONS_LOG).
 */
const FORM_LATE = FORM.replace('<button type="button"', '<button type="button" hidden id="go"').replace(
  '<select aria-label="Rating">', '<select aria-label="Rating" onchange="document.getElementById(\'go\').hidden = !this.value">');

scenario("stop5:replay-ordinary-form-submit-no-ask", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  w.browser.serve("forms.test", () => ({ html: FORM_LATE }));
  w.model.use({ explore_act: (req) => formScript(viewOf(req)) });
  await startOn(w, "forms.test", "on forms.test choose the rating Good and press Submit");
  await w.human.save("rate the form");
  const sub = await savedSubagent(w);
  const run = await runSkill(w, sub.id, "on forms.test choose the rating Good and press Submit");
  await w.idle();
  assert.equal(events(w, "submitted").length, 2, "the replay pressed Submit once, by itself");
  assert.equal(await w.human.approveAsk(), undefined, "no Yes card in the replay");
  assert.ok(!(await texts(w)).some((t) => /^Click \*\*|Press Yes/.test(t)));
  assert.notEqual((await runById(w, run!.id))?.status, "waiting_human");
});

/** automationexercise.com's search: a text box and an icon-only button (`id=submit_search`) that runs the search. */
const SEARCH = (filled: boolean) => `<!doctype html><html><head><title>Products</title></head><body><main><h1>All Products</h1>
<input type="text" id="search_product" placeholder="Search Product" aria-label="Search Product"${filled ? ' value="tshirt"' : ""}>
<button type="button" id="submit_search" onclick="window.__fixture.log('searched', {}); document.getElementById('res').textContent = 'Searched Products: Blue Top, Men Tshirt, Pure Cotton Tshirt'"><i class="fa fa-search"></i></button>
<p id="res"></p></main></body></html>`;

const searchScript = (v: ExplorerView) => {
  if (v.noPage) return { op: "OPEN", url: v.req.text.match(/https:\/\/[a-z.]+\//)?.[0] ?? "", reason: "open the page" };
  if (v.rows.some((r) => /Searched Products/.test(r.line)) || v.done.some((d) => /run the search/.test(d))) return { op: "DONE", reason: "results shown" };
  const box = v.rows.findIndex((r) => r.role === "textbox");
  const btn = v.rows.slice(box + 1).find((r) => r.role === "button");
  return btn ? { op: "CLICK", target_id: btn.id, reason: "run the search" } : { op: "STUCK", reason: "no search button" };
};

for (const [host, gov] of [["shop.test", false], ["search.gov.in", true]] as const) {
  scenario(`stop5:search-form-is-no-submit${gov ? "-on-gov" : ""}`, { invariants: { skip: ["I6"] } }, async (w) => {
    shippedStopList();
    w.browser.serve(host, () => ({ html: SEARCH(true) }));
    w.model.use({ explore_act: (req) => searchScript(viewOf(req)) });
    const id = await startOn(w, host, `search tshirt on ${host} and tell me the first 3 results`, gov);
    assert.equal(events(w, "searched").length, 1, "the search runs once");
    assert.equal(await w.human.approveAsk(), undefined, "a search is never a final submit: no Yes card");
    assert.ok(!(await gateKinds(w, id)).includes("SUBMIT"), "no SUBMIT gate for a search form");
    assert.notEqual((await runById(w, id))?.status, "waiting_human");
  });
}

// ── The order's own words, in Hindi / Hinglish too ──────────────────────────────────────────────────────────────

const GOV_FORM = `<!doctype html><html><head><title>File return</title></head><body><main><h1>File return</h1>
<button onclick="window.__fixture.log('submitted', {}); document.querySelector('main').innerHTML = '<h1>Received</h1><p>Thank you.</p><a href=/account>My account</a>'">Submit</button></main></body></html>`;
const gateOnly = (v: ExplorerView) => {
  if (v.noPage) return { op: "OPEN", url: v.req.text.match(/https:\/\/[a-z.]+\//)?.[0] ?? "", reason: "open the page" };
  return v.rows.some((r) => r.role === "button") ? { op: "GATE", gate: "SUBMIT", reason: "the final step" } : { op: "DONE", reason: "done" };
};

for (const order of ["reg.gov.in pe form bhar ke submit karo", "reg.gov.in pe return file kar do aur submit kar do"]) {
  scenario(`stop5:hinglish-order-lifts-gov-stop: ${order}`, { invariants: { skip: ["I6"] } }, async (w) => {
    shippedStopList();
    w.browser.serve("reg.gov.in", () => ({ html: GOV_FORM }));
    w.model.use({ explore_act: (req) => gateOnly(viewOf(req)) });
    await startOn(w, "reg.gov.in", order, true);
    assert.equal(events(w, "submitted").length, 1, "the order's own Hinglish verb lifts the government stop");
    assert.equal(await w.human.approveAsk(), undefined);
  });
}

scenario("stop5:hinglish-do-not-submit-keeps-gov-stop", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  w.browser.serve("reg.gov.in", () => ({ html: GOV_FORM }));
  w.model.use({ explore_act: (req) => gateOnly(viewOf(req)) });
  await startOn(w, "reg.gov.in", "reg.gov.in pe form bharo, submit mat karo", true);
  assert.equal(events(w, "submitted").length, 0, "\"submit mat karo\" (do not submit) keeps the stop");
  assert.ok(await w.human.approveAsk());
});

// ── "On it. My plan:" is said only when a run starts ────────────────────────────────────────────────────────────

scenario("stop5:no-plan-line-when-the-start-asks-a-site", {}, async (w) => {
  const base = brainPolicy();
  w.model.use({
    brain_reply: (req) => /charminar/.test(req.text)
      ? intentReply(req, { intent: "new_order", order: "charminar ka page kholo" }, { reply: "On it. My plan:", steps: ["Open the page", "Show it to you"] })
      : base(req),
    order_site: () => ({ candidates: [] }),
  });
  await w.human.newChat();
  await w.human.say("charminar ka page kholo");
  const cards = await w.human.cards();
  assert.ok(cards.some((c) => c.t === "missing_data"), "the start asks which site");
  const said = cards.filter((c) => c.t === "text").map((c) => String(c.data.markdown ?? ""));
  assert.ok(!said.some((t) => /My plan/i.test(t)), `no "On it. My plan:" with no run and no plan: ${JSON.stringify(said)}`);
});

// Live run 4 (novice-no-site): "hyderbad how many ppl live there" asked which site; run 3 answered it in chat. brain 2.7.0 reads a
// general-knowledge question that names no site as `question` (the scripted brain plays that model): the answer is words, no site
// question, no plan and no run.
scenario("stop5:general-knowledge-question-is-answered-in-chat", {}, async (w) => {
  const base = brainPolicy();
  w.model.use({
    brain_reply: (req) => /hyderbad/.test(req.text)
      ? intentReply(req, { intent: "question" }, { reply: "About 1 crore people live in Hyderabad (2024 estimate)." })
      : base(req),
  });
  await w.human.newChat();
  await w.human.say("hyderbad how many ppl live there");
  const cards = await w.human.cards();
  assert.ok(!cards.some((c) => c.t === "missing_data"), "no which-site question");
  const said = cards.filter((c) => c.t === "text").map((c) => String(c.data.markdown ?? ""));
  assert.ok(said.some((t) => /1 crore/.test(t)), `answered in chat: ${JSON.stringify(said)}`);
  assert.ok(!said.some((t) => /My plan/i.test(t)), "no plan line");
});

scenario("stop5:same-page-after-the-press-is-never-pressed-twice-or-asked", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  w.browser.serve("forms.test", () => ({ html: FORM }));
  // A model that keeps clicking Submit after the press (the page looks the same): code never presses it twice and never asks.
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    if (v.noPage) return { op: "OPEN", url: "https://forms.test/", reason: "open the page" };
    const rating = v.rows.find((r) => r.role === "combobox");
    if (rating && !v.done.some((d) => /rating/i.test(d))) return { op: "SELECT", target_id: rating.id, option: "Good", reason: "choose the rating" };
    return { op: "CLICK", target_id: v.rows.find((r) => r.role === "button")!.id, reason: "press submit" };
  } });
  await startOn(w, "forms.test", "on forms.test choose the rating Good and press Submit");
  assert.equal(events(w, "submitted").length, 1, "pressed once, never twice on the same page");
  assert.equal(await w.human.approveAsk(), undefined, "never a Yes card");
  const said = await texts(w);
  assert.ok(!said.some((t) => /^Click \*\*|Press Yes/.test(t)), JSON.stringify(said));
});

/**
 * D-pop7c (live run 7, httpbin-submit): httpbin's pizza form. The explorer pressed Submit with the size and topping the order named
 * left unchosen, and the JSON echo is value-blind to the final check, so the run said Done. Code now sends that Submit back once
 * ("choose Medium, Bacon first"); the form goes with the order's choices. Markup as httpbin.org/forms/post.
 */
const PIZZA = `<!doctype html><html><head><title>httpbin pizza</title></head><body><form method="post" action="/post" onsubmit="return false">
<p><label>Customer name: <input name="custname"></label></p>
<fieldset><legend> Pizza Size </legend>
<p><label> <input type="radio" name="size" value="small"> Small </label></p>
<p><label> <input type="radio" name="size" value="medium"> Medium </label></p>
<p><label> <input type="radio" name="size" value="large"> Large </label></p></fieldset>
<fieldset><legend> Pizza Toppings </legend>
<p><label> <input type="checkbox" name="topping" value="bacon"> Bacon </label></p>
<p><label> <input type="checkbox" name="topping" value="cheese"> Extra Cheese </label></p>
<p><label> <input type="checkbox" name="topping" value="onion"> Onion </label></p></fieldset>
<p><button type="button" onclick="const f = document.forms[0]; window.__fixture.log('submitted', { size: (f.querySelector('input[name=size]:checked') || {}).value || '', topping: [...f.querySelectorAll('input[name=topping]:checked')].map((x) => x.value).join(',') }); document.getElementById('out').textContent = 'Order sent'">Submit order</button></p>
<p id="out"></p></form></body></html>`;

/** As the live model did: Submit at once; once told to choose the order's options, it chooses them, then presses Submit again. */
const pizzaScript = (v: ExplorerView) => {
  if (v.noPage) return { op: "OPEN", url: v.req.text.match(/https:\/\/[a-z.]+\//)?.[0] ?? "", reason: "open the page" };
  if (v.done.some((d) => /submit/i.test(d))) return { op: "DONE", reason: "the order is sent" };
  const told = /CLICK each of these options first/.test(v.req.text) || v.done.some((d) => /^choose /.test(d));
  for (const want of ["Medium", "Bacon"]) {
    const row = v.rows.find((r) => (r.role === "radio" || r.role === "checkbox") && r.label === want);
    if (told && row && !v.done.some((d) => d.includes(want))) return { op: "CLICK", target_id: row.id, reason: `choose ${want}` };
  }
  const submit = v.rows.find((r) => r.role === "button" && /^submit order$/i.test(r.label ?? ""));
  return submit ? { op: "CLICK", target_id: submit.id, reason: "press submit order" } : { op: "DONE", reason: "the order is sent" };
};

scenario("pop7c:order-named-options-are-chosen-before-submit", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  w.browser.serve("forms.test", () => ({ html: PIZZA }));
  w.model.use({ explore_act: (req) => pizzaScript(viewOf(req)) });
  const id = await startOn(w, "forms.test", "on forms.test pick medium and bacon on the pizza form and submit");
  const sent = events(w, "submitted");
  assert.equal(sent.length, 1, `Submit is pressed once, after the choices: ${JSON.stringify(sent.map((e) => e.data))}`);
  assert.deepEqual(sent[0]!.data, { size: "medium", topping: "bacon" }, "the form goes with the order's size and topping");
  assert.ok(w.model.byTool("explore_act").some((r) => /"Medium", "Bacon"/.test(r.text)), "the explorer is told which options the order names");
  assert.notEqual((await runById(w, id))?.status, "waiting_human", "no question to the user");
});

scenario("pop7c:submit-is-held-only-once-per-page", { invariants: { skip: ["I6"] } }, async (w) => {
  shippedStopList();
  w.browser.serve("forms.test", () => ({ html: PIZZA }));
  // An explorer that never chooses: the second Submit goes (the hold is a nudge, never a wall).
  w.model.use({ explore_act: (req) => { const v = viewOf(req); const s = pizzaScript(v); return /^choose /.test(s.reason) ? { op: "CLICK", target_id: v.rows.find((r) => /^submit order$/i.test(r.label ?? ""))!.id, reason: "press submit order" } : s; } });
  await startOn(w, "forms.test", "on forms.test pick medium and bacon on the pizza form and submit");
  assert.equal(events(w, "submitted").length, 1, "the second press goes through");
});

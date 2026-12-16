/**
 * Live run 7 (15 Dec 2026), level 2: findings the scripted model reproduces, one row each.
 * - D-order7 (demoqa-text-l2, msg-send-l2, ae-contact-l2): "fill name Test User, email test.user@example.com, … and submit"
 *   stopped on "Give your email on the card": the chat masked the email (D-rev10: not claimed as the user's own) and the run
 *   had no value for it. A field word right before the value now claims it for THIS order's run only: typed into that
 *   field, never saved to the profile, never shown to the model, "••••" in the thread as before.
 * - wiki-open-l2: the right article was open but the done line was "The task ended. Check your Wikipedia tab for the article.".
 *   The done sentence now names the page the run ended on (end-page.ts, brain.md 2.8.3, code's line in brainSentence).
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
const PROFILE_EMAIL = "owner.profile@example.com";
const ORDER = `on ${HOST} text box fill name Test User, email ${ORDER_EMAIL}, both addresses Hyderabad, and submit`;

/** demoqa.com/text-box as it behaves: four boxes, Submit writes the output box under the form (no new control). */
const TEXT_BOX = `<!doctype html><html><head><title>Text Box</title></head><body><main><h1>Text Box</h1><form onsubmit="return false">
<label>Full Name <input id="userName" type="text" aria-label="Full Name"></label>
<label>Email <input id="userEmail" type="email" aria-label="Email"></label>
<label>Current Address <textarea id="currentAddress" aria-label="Current Address"></textarea></label>
<label>Permanent Address <textarea id="permanentAddress" aria-label="Permanent Address"></textarea></label>
<button type="button" id="submit" onclick="const g = (i) => document.getElementById(i).value; window.__fixture.log('submitted', { email: g('userEmail') }); document.getElementById('output').textContent = 'Name:' + g('userName')">Submit</button>
<p id="output"></p></form></main></body></html>`;

/** Each box's value name, by its label (the names a careful model picks from the order). */
const BOXES: [RegExp, string][] = [[/^full name$/i, "session.full_name"], [/^email$/i, "session.email"], [/^current address$/i, "session.current_address"], [/^permanent address$/i, "session.permanent_address"]];

/** The explorer: open the page, type each empty box with its value name, press Submit, DONE once the press is a saved step. */
const textBoxScript = (v: ExplorerView): ExploreAnswer => {
  if (v.noPage) return { op: "OPEN", url: `https://${HOST}/text-box`, reason: "open the text box page" };
  if (v.done.some((d) => /submit/i.test(d))) return { op: "DONE", reason: "the form is sent" };
  for (const [re, name] of BOXES) {
    const box = v.rows.find((r) => r.role === "textbox" && re.test(r.label ?? ""));
    if (box && box.state !== "filled" && !v.done.some((d) => d.includes(name) || re.test(d))) return { op: "TYPE", target_id: box.id, value: name, reason: `type the ${name.slice(8).replace(/_/g, " ")}` };
  }
  const submit = v.rows.find((r) => r.role === "button" && /^submit$/i.test(r.label ?? ""));
  return submit ? { op: "CLICK", target_id: submit.id, reason: "press submit" } : { op: "DONE", reason: "the form is sent" };
};

/** "Answer from the order": the name and the address quoted from the order (the email is never in it: the chat kept its tag). */
const orderValues = (req: ModelRequest) => {
  const names = [...new Set([...req.user.matchAll(/(session\.[a-z0-9_]+)/g)].map((m) => m[1]!))];
  const order = tagOf(req.text, "order");
  const quote = (n: string) => (/name/.test(n) && order.includes("Test User") ? "Test User" : /address/.test(n) && order.includes("Hyderabad") ? "Hyderabad" : null);
  return { answers: names.map((name) => ({ name, quote: quote(name), role: "other" })) };
};

async function allowHost(w: World): Promise<void> {
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: HOST, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() }).onConflictDoNothing();
}

const ROW: ScenarioOptions = {
  invariants: { skip: ["I6"] },
  world: {
    model: { order_site: () => ({ sites: [{ name: HOST, url: `https://${HOST}/text-box`, sure: true }] }), order_values: orderValues, explore_act: (req: ModelRequest) => textBoxScript(viewOf(req)) },
    brainWords: (msg: string, _s: string, req: ModelRequest) => (msg.startsWith(`on ${HOST} text box`) ? intentReply(req, { intent: "new_order", order: msg }, { steps: ["Open the text box page", "Fill the form", "Submit it"] }) : null),
  },
};

scenario("order7:demoqa-order-email-is-typed-for-this-run-only", ROW, async (w) => {
  shippedStopList();
  w.browser.serve(HOST, () => ({ html: TEXT_BOX }));
  await allowHost(w);
  await withUser(appDb(), w.user.id, (tx) => putProfileValue(tx, { userId: w.user.id, name: "session.email", value: PROFILE_EMAIL, source: "you" }));
  await w.human.say(ORDER);
  const run = (await lastRun(w))!;
  const cards = await w.human.cards();
  const said = cards.map((c) => JSON.stringify(c.data)).join("\n");
  // The run typed the order's email itself: no "give your email" card, the page got it, Submit was pressed.
  assert.ok(!cards.some((c) => c.t === "missing_data"), `no value card for a value the order named: ${said}`);
  const sent = w.browser.events.filter((e) => e.kind === "submitted");
  assert.equal(sent.length, 1, `Submit was pressed once (run ${run.status}): ${said}`);
  assert.equal(sent[0]!.data.email, ORDER_EMAIL, "the order's email went into the Email box, never the profile's");
  assert.notEqual(run.status, "waiting_human");
  // This run's value only: the run holds it, the chat keeps none waiting, the profile still holds the user's own.
  const rows = await w.as(() => withUser(appDb(), w.user.id, (tx) => runValueRows(tx, run.id)));
  assert.ok(rows.some((r) => r.name === "session.email" && r.scope === "run" && r.filled), "the run's own value");
  const prof = await w.db.owner.select({ h: profileValues.textHash }).from(profileValues).where(and(eq(profileValues.userId, w.user.id)));
  assert.ok(prof.every((p) => p.h !== textHash(ORDER_EMAIL)), "the order's email is never saved to the profile");
  assert.ok(prof.some((p) => p.h === textHash(PROFILE_EMAIL)), "the profile's own email is untouched");
  // Masked in the thread as before; the model and the run's goal hold the name only.
  const user = (await w.human.messages()).find((m) => m.role === "user")!.card;
  assert.match(String(user.data.markdown), /email ••••,/);
  assert.ok(!said.includes(ORDER_EMAIL), "the value is never in a card");
  assert.match(run.goal ?? "", /email \[session\.email\]/);
  assert.ok(!w.model.log.some((r) => r.text.includes(ORDER_EMAIL)), "no model request holds the value");
});

scenario("order7:bare-email-with-no-field-word-is-still-asked", ROW, async (w) => {
  // D-order8 (amends this row of D-order7): an order's ONE email with no field word before it is this run's too (typed,
  // never the profile). Two emails with no field word keep D-rev10: masked, not kept, the run asks.
  shippedStopList();
  w.browser.serve(HOST, () => ({ html: TEXT_BOX }));
  await allowHost(w);
  await w.human.say(`on ${HOST} text box fill name Test User, ${ORDER_EMAIL} or other.user@example.com, both addresses Hyderabad, and submit`);
  const run = (await lastRun(w))!;
  const asks = (await w.human.cards()).filter((c) => c.t === "missing_data").map((c) => JSON.stringify(c.data));
  assert.ok(asks.some((a) => a.includes("session.email")), `the run asks for the email: ${asks.join(" | ")}`);
  assert.equal(w.browser.events.filter((e) => e.kind === "submitted").length, 0, "nothing submitted without it");
  assert.equal(run.status, "waiting_human");
});

// Live run 7 (wiki-open-l2): the right article was open but the done line was "The task ended. Check your Wikipedia tab for
// the article.". The run notes the page it ended on (end-page.ts); the brain's done sentence names it (a vague one gets code's line).
const WIKI = "wiki.test";
const ARTICLE = `<!doctype html><html><head><title>Charminar - Wikipedia</title></head><body><nav><h2>Main menu</h2><a href="/wiki/Main_Page">Main page</a>
<a href="/wiki/Help">Help</a><form action="/w/index.php"><input type="search" name="search" aria-label="Search Wikipedia"><button>Search</button></form><h2>Contents</h2></nav>
<main><h1>Charminar</h1><p>The Charminar is a monument and mosque in Hyderabad, built in 1591.</p><a href="/wiki/Hyderabad">Hyderabad</a>
<a href="/wiki/Qutb_Shahi_dynasty">Qutb Shahi dynasty</a><h2>History</h2><p>It was built by Muhammad Quli Qutb Shah.</p></main></body></html>`;
/** The search result page the run starts on: a link to the article. */
const RESULTS = `<!doctype html><html><head><title>Search results - Wikipedia</title></head><body><main><h1>Search results</h1>
<form action="/w/index.php"><input type="search" name="search" aria-label="Search Wikipedia" value="charminar"><button>Search</button></form>
<ul><li><a href="/wiki/Charminar">Charminar</a> monument in Hyderabad</li><li><a href="/wiki/Hyderabad">Hyderabad</a> city in India</li></ul></main></body></html>`;

scenario("order7:done-line-names-the-opened-page", {
  invariants: { skip: ["I6"] },
  world: {
    model: {
      order_site: () => ({ sites: [{ name: WIKI, url: `https://${WIKI}/w/index.php?search=charminar`, sure: true }] }),
      explore_act: (req: ModelRequest) => {
        const v = viewOf(req);
        if (v.noPage) return { op: "OPEN", url: `https://${WIKI}/w/index.php?search=charminar`, reason: "search charminar" };
        if (v.url.startsWith("/wiki/")) return { op: "DONE", reason: "the article is open" };
        // A result link's words are page text seen once (a shape only in the value-blind table): the first result.
        const link = v.rows.find((r) => r.role === "link");
        return link ? { op: "CLICK", target_id: link.id, reason: "open the article" } : { op: "STUCK", reason: "no result" };
      },
    },
    // The live model's own vague words, for the done event; the order starts a learning run.
    brainWords: (msg: string, _s: string, req: ModelRequest) => (msg.startsWith("search charminar") ? intentReply(req, { intent: "new_order", order: msg }, { steps: ["Open Wikipedia", "Open the article"] }) : null),
  },
}, async (w) => {
  w.browser.serve(WIKI, ({ url }) => ({ html: url.pathname.startsWith("/wiki/") ? ARTICLE : RESULTS }));
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: WIKI, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() }).onConflictDoNothing();
  const base = w.model.policy("brain_reply")!;
  w.model.use({ brain_reply: (req) => (tagOf(req.text, "event") === "done" ? { reply: "The task ended. Check your Wikipedia tab for the article.", intent: { intent: "question" }, tools: [] } : base(req)) });
  await w.human.say("search charminar on wiki.test and open the article");
  await w.idle();
  const run = (await lastRun(w))!;
  assert.equal(run.status, "done", `the run ended done (${run.status}): ${JSON.stringify((await w.human.cards()).map((c) => [c.t, c.data]))}`);
  const done = w.model.log.filter((r) => r.tool === "brain_reply" && tagOf(r.text, "event") === "done");
  assert.equal(done.length, 1, "one done sentence");
  assert.match(tagOf(done[0]!.text, "page_data"), /page open at the end: "Charminar" on "wiki\.test"/, "the model is told the page");
  const texts = (await w.human.cards()).filter((c) => c.t === "text").map((c) => String(c.data.markdown ?? ""));
  assert.ok(texts.some((t) => t === "The task ended. Check your Wikipedia tab for the article. The page open now is “Charminar” (wiki.test)."), `the done line names the page: ${JSON.stringify(texts)}`);
});

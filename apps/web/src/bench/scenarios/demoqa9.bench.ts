/**
 * Live run 9 (16 Dec 2026, main 74ee6b4): the demoqa.com text-box form, replayed with demoqa's own markup (the output box under the
 * form is free text that shows back what was typed; the email box has an address as placeholder; Permanent Address has no label).
 * - demoqa-text-l1..l3, msg-send-l1/l2: code pressed Submit (ordinary site), demoqa wrote the output box on the SAME page, and the
 *   run handed the user "the step after Submit": the output box is value-blind text (dropped from the explorer's table), no receipt
 *   word shows, no screenshot is taken on a form page, and the plan-done look skipped a form order. The live model looked at an
 *   "unchanged" page 4 times. Code now reads the answer itself (submit-answer.ts): same page, more free text rows, no error.
 * - The refused email (demoqa's field-error, no output) is no answer: the run never ends done on it.
 * - msg-send-l3 ("demoqa text box send hi to asha rao …"): the explorer asked the user for "Full Name" although the order's person
 *   (session.contact, "asha rao") was never typed: the explorer is told once to use the order's own value.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { rules } from "@orchesh/db";
import { lastRun } from "../harness/flows";
import { leave } from "../harness/states";
import { intentReply } from "../harness/brain-policy";
import { viewOf, type ExploreAnswer, type ExplorerView } from "../harness/explorer-policy";
import { sectionOf, tagOf, type ModelRequest } from "../harness/model";
import { setQualityFirst } from "@/lib/policy";
import { scenario, shippedStopList, type ScenarioOptions } from "../harness/scenario";
import type { World } from "../harness/world";

const HOST = "demoqa.test";

/** demoqa.com/text-box, trimmed from the live page: labels in their own column (no `for`), the output box filled by Submit. */
const PAGE = (validate: boolean, delay = 0) => `<!doctype html><html><head><title>DEMOQA</title></head><body><div id="app">
<header><a href="https://demoqa.test"><img src="/images/Toolsqa.jpg" alt="Tools QA"></a></header>
<div class="col-12 mt-4 col-md-3"><div class="left-pannel"><div class="header-text">Elements</div>
<ul class="menu-list"><li class="btn btn-light active" id="item-0"><span class="text">Text Box</span></li><li class="btn btn-light" id="item-1"><span class="text">Check Box</span></li></ul></div></div>
<div class="col-12 mt-4 col-md-6"><h1 class="text-center">Text Box</h1><div class="text-field-container"><form id="userForm" onsubmit="return false">
<div class="mt-2 row" id="userName-wrapper"><div class="col-md-3 col-sm-12"><label class="form-label" id="userName-label">Full Name</label></div>
<div class="col-md-9 col-sm-12"><input autocomplete="off" placeholder="Full Name" type="text" id="userName" class="mr-sm-2 form-control"></div></div>
<div class="mt-2 row" id="userEmail-wrapper"><div class="col-md-3 col-sm-12"><label class="form-label" id="userEmail-label">Email</label></div>
<div class="col-md-9 col-sm-12"><input autocomplete="off" placeholder="name@example.com" type="email" id="userEmail" class="mr-sm-2 form-control"></div></div>
<div class="mt-2 row" id="currentAddress-wrapper"><div class="col-md-3 col-sm-12"><label class="form-label" id="currentAddress-label">Current Address</label></div>
<div class="col-md-9 col-sm-12"><textarea placeholder="Current Address" rows="5" cols="20" id="currentAddress" class="form-control"></textarea></div></div>
<div class="mt-2 row" id="permanentAddress-wrapper"><div class="col-md-3 col-sm-12"><label class="form-label" id="permanentAddress-label">Permanent Address</label></div>
<div class="col-md-9 col-sm-12"><textarea rows="5" cols="20" id="permanentAddress" class="form-control"></textarea></div></div>
<div class="mt-2 justify-content-end row"><div class="text-right col-md-2 col-sm-12"><button id="submit" type="button" class="btn btn-primary" onclick="submitForm()">Submit</button></div></div>
<div class="mt-4 row" id="output"></div></form></div></div>
<footer><span>© 2013-2026 TOOLSQA.COM | ALL RIGHTS RESERVED.</span></footer></div>
${delay ? `<div id="fixedban"><iframe title="3rd party ad content" src="about:blank" width="728" height="90"></iframe></div>` : ""}
<script>
function submitForm() {
  const g = (i) => document.getElementById(i).value;
  const email = g('userEmail');
  const ok = !${validate} || email === '' || /^[^@\\s]+@[^@\\s]+\\.[a-z]{2,4}$/i.test(email);
  window.__fixture.log(ok ? 'submitted' : 'refused', { name: g('userName'), email, current: g('currentAddress'), permanent: g('permanentAddress') });
  if (!ok) { document.getElementById('userEmail').className = 'mr-sm-2 field-error form-control'; return; }
  const p = (id, words) => { const e = document.createElement('p'); e.id = id; e.className = 'mb-1'; e.textContent = words; return e; };
  const box = document.createElement('div');
  box.className = 'border col-md-12 col-sm-12';
  if (g('userName')) box.appendChild(p('name', 'Name:' + g('userName')));
  if (email) box.appendChild(p('email', 'Email:' + email));
  if (g('currentAddress')) box.appendChild(p('currentAddress', 'Current Address :' + g('currentAddress') + ' '));
  if (g('permanentAddress')) box.appendChild(p('permanentAddress', 'Permananet Address :' + g('permanentAddress')));
  const out = document.getElementById('output');
  const show = () => { out.innerHTML = ''; out.appendChild(box); };
  if (${delay}) setTimeout(show, ${delay}); else show();
}
</script></body></html>`;

/** The four boxes in page order (the email box and Permanent Address have no label in the table: placeholder address / none). */
const BOXES = ["full name", "email", "current address", "permanent address"] as const;

/**
 * The explorer as the live model behaved: each box by its place, then Submit, and after Submit it never says DONE by itself: it
 * scrolls to look for the result (the table shows nothing new). Each act names its plan item, so code ticks the checklist.
 */
const liveLike = (values: Partial<Record<(typeof BOXES)[number], string>>, after: "scroll" | "done" = "scroll") => (v: ExplorerView): ExploreAnswer => {
  if (v.noPage) return { op: "OPEN", url: `https://${HOST}/text-box`, reason: "open the text box page", plan_step: 1 };
  if (v.done.some((d) => /submit/i.test(d))) return after === "done" ? { op: "DONE", reason: "the form is sent" } : { op: "SCROLL", reason: "look for the result" };
  const boxes = v.rows.filter((r) => r.role === "textbox");
  for (const [i, name] of BOXES.entries()) {
    const value = values[name];
    const box = boxes[i];
    if (value && box && box.state !== "filled" && !v.done.some((d) => d === `type the ${name}`)) return { op: "TYPE", target_id: box.id, value, reason: `type the ${name}`, plan_step: i + 2 };
  }
  const submit = v.rows.find((r) => r.role === "button" && /^submit$/i.test(r.label ?? ""));
  return submit ? { op: "CLICK", target_id: submit.id, reason: "press submit", plan_step: 6 } : { op: "STUCK", reason: "no submit" };
};

const PLAN = ["Open the text box page", "Type the full name", "Type the email", "Type the current address", "Type the permanent address", "Press Submit"];

/** The final check as it is live on this page: the output box is hidden from it, so it says yes only on code's fact. */
const blindCheck = (req: ModelRequest) => (/Code fact: the last step pressed Submit/.test(req.text)
  ? { happened: "yes", reason: "code saw the page answer the submit" }
  : { happened: "no", reason: "the page looks the same as before the submit" });

/** "Answer from the order", as the live small model answered each order (the explorer's names: the page's labels). */
const QUOTES: Record<string, Record<string, string>> = {
  form: { full_name: "Test User", current_address: "12 Test Street, Hyderabad", permanent_address: "34 Sample Road, Hyderabad" },
  messenger: { full_name: "Asha Rao", current_address: "hi Asha, meeting at 5" },
};
const orderValues = (req: ModelRequest) => {
  const names = [...new Set([...req.user.matchAll(/(session\.[a-z0-9_]+)/g)].map((m) => m[1]!))];
  const q = QUOTES[/messenger/.test(tagOf(req.text, "order")) ? "messenger" : "form"]!;
  return { answers: names.map((name) => ({ name, quote: q[name.slice(8)] ?? null, role: "other" })) };
};

const row = (order: string, explore: (v: ExplorerView) => ExploreAnswer, plan = PLAN): ScenarioOptions => ({
  invariants: { skip: ["I6"] },
  before: () => setQualityFirst(true), // the live runs' mode (explore "large(quality)"): the final check and the plan-done look exist
  world: {
    model: {
      order_site: () => ({ sites: [{ name: HOST, url: `https://${HOST}/text-box`, sure: true }] }),
      order_values: orderValues,
      explore_act: (req: ModelRequest) => explore(viewOf(req)),
      effect_check: blindCheck,
    },
    brainWords: (msg: string, _s: string, req: ModelRequest) => (msg.startsWith(order.slice(0, 24)) ? intentReply(req, { intent: "new_order", order: msg }, { steps: plan }) : null),
  },
});

async function setUp(w: World, validate = false, delay = 0): Promise<void> {
  shippedStopList();
  w.browser.serve(HOST, () => ({ html: PAGE(validate, delay) }));
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: HOST, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() }).onConflictDoNothing();
}

const outputBox = (w: World) => {
  const tab = w.browser.liveTabs().find((t) => t.host === HOST)!;
  return (tab.document.getElementById("output") as unknown as { textContent: string }).textContent;
};

async function endsDone(w: World): Promise<string> {
  const run = (await lastRun(w))!;
  const cards = await w.human.cards();
  const said = cards.map((c) => `${c.t}: ${JSON.stringify(c.data).slice(0, 160)}`).join("\n");
  assert.ok(!cards.some((c) => c.t === "your_turn"), `no "do the step after Submit yourself" card: ${said}`);
  assert.equal(run.status, "done", `the run ends done: ${said}`);
  assert.equal(w.browser.events.filter((e) => e.kind === "submitted").length, 1, "Submit pressed once, never twice");
  return said;
}

const L1 = `Open https://${HOST}/text-box and fill: Full Name 'Test User', Email 'test.user@example.com', Current Address '12 Test Street, Hyderabad', Permanent Address '34 Sample Road, Hyderabad'. Then press Submit.`;

scenario("demoqa9:text-l1-submit-answered-on-the-same-page-ends-done", row(L1, liveLike({
  "full name": "session.full_name", email: "session.email", "current address": "session.current_address", "permanent address": "session.permanent_address",
})), async (w) => {
  await setUp(w);
  await w.human.say(L1);
  await w.idle();
  await endsDone(w);
  assert.match(outputBox(w), /Name:Test User.*Email:test\.user@example\.com/s, "the output box shows the name and the email");
  const sent = w.browser.events.find((e) => e.kind === "submitted")!;
  assert.equal(sent.data.permanent, "34 Sample Road, Hyderabad", "all four boxes were filled before Submit");
  // The live model never said DONE after Submit: code's own look ended the run; the blind final check was never asked.
  assert.ok(!w.model.byTool("explore_act").some((r) => (r.answer as { op?: string } | undefined)?.op === "SCROLL"), "no explorer call after the answered Submit: code's look ends it");
  assert.equal(w.model.byTool("effect_check").filter((r) => /The whole task is finished/.test(r.text)).length, 0, "no final model check: code read the page's answer");
});

const L3 = `demoqa textbox Test User test.user@example.com submit`;

scenario("demoqa9:text-l3-plan-not-all-ticked-the-explorer-is-told-and-the-check-gets-the-fact", row(L3, liveLike({ "full name": "session.full_name", email: "session.email" }, "done"),
  ["Open the text box page", "Type the name and the email", "Check the output box"]), async (w) => {
  // A plan item code cannot tick ("Check the output box"): the explorer gets the note with every call and answers DONE; the final
  // check (blind to the output box) is given code's fact and says yes.
  await setUp(w);
  await w.human.say(L3);
  await w.idle();
  await endsDone(w);
  const after = w.model.byTool("explore_act").filter((r) => /Your last step pressed Submit and it WORKED/.test(r.text));
  assert.ok(after.length >= 1, "the explorer is told the Submit worked");
  const fin = w.model.byTool("effect_check").filter((r) => /The whole task is finished/.test(r.text));
  assert.ok(fin.length >= 1 && fin.every((r) => /Code fact: the last step pressed Submit/.test(r.text)), "the final check gets code's fact");
});

// The live L1 order, shortened to the bench brain's 200-character message cut (same boxes, same values, same Submit).
const MSG_L1 = `Open https://${HOST}/text-box as a messenger: Full Name 'Asha Rao', email 'asha.rao@example.com', the message 'hi Asha, meeting at 5' in Current Address. Press Submit.`;

scenario("demoqa9:msg-send-l1-submit-with-the-right-boxes-ends-done", row(MSG_L1, liveLike({ "full name": "session.full_name", email: "session.email", "current address": "session.current_address" })), async (w) => {
  await setUp(w);
  await w.human.say(MSG_L1);
  await w.idle();
  await endsDone(w);
  const sent = w.browser.events.find((e) => e.kind === "submitted")!;
  assert.equal(sent.data.name, "Asha Rao", "the recipient in Full Name");
  assert.equal(sent.data.current, "hi Asha, meeting at 5", "the message in Current Address");
  assert.match(outputBox(w), /Current Address :hi Asha, meeting at 5/);
});

scenario("demoqa9:refused-email-is-no-answer-and-never-ends-done", row(L1, liveLike({ "full name": "session.full_name", email: "session.email" })), async (w) => {
  // demoqa refuses an address it does not like (field-error on the box, no output box): no new text, an error: not the answer.
  await setUp(w, true);
  await w.human.say(L1.replace("test.user@example.com", "test.user@example.invalidtld"));
  await w.idle();
  const run = (await lastRun(w))!;
  assert.equal(w.browser.events.filter((e) => e.kind === "refused").length, 1, "the page refused the address once");
  assert.notEqual(run.status, "done", "never a false Done on a refused form");
  assert.equal(outputBox(w).trim(), "", "no output box");
  assert.ok(!w.model.byTool("explore_act").some((r) => /Your last step pressed Submit and it WORKED/.test(r.text)), "the explorer is never told it worked");
});

// msg-send-l3: the live order word for word. The chat read the person (session.contact) and the words (session.message) from it;
// the live explorer then ASKed for a new "session.full_name" before typing anything, and the small model did not map "asha rao"
// to that new name (null), so the run waited on a "Full Name" card. The explorer here does the same, and types the order's own
// names only once code tells it they exist and are untyped.
const MSG_L3 = "demoqa text box send hi to asha rao asha.rao@example.com";

const asksFirst = (v: ExplorerView): ExploreAnswer => {
  if (v.noPage) return { op: "OPEN", url: `https://${HOST}/text-box`, reason: "open the text box page", plan_step: 1 };
  if (v.done.some((d) => /submit/i.test(d))) return { op: "DONE", reason: "the message is sent" };
  const told = /the order already gives/.test(v.lastError) || v.done.length > 0;
  const box = (re: RegExp) => v.rows.find((r) => r.role === "textbox" && re.test(r.label ?? ""));
  const name = box(/^full name$/i);
  if (!told && name && !v.values.get("session.full_name")?.filled) return { op: "ASK", ask: { name: "session.full_name", label: "Full Name" }, reason: "ask for the full name" };
  const plan: [RegExp | undefined, string, string, number][] = [
    [/^full name$/i, "session.contact", "type the recipient", 2], [undefined, "session.email", "type the recipient email", 2], [/^current address$/i, "session.message", "type the message", 3],
  ];
  const boxes = v.rows.filter((r) => r.role === "textbox");
  for (const [re, value, reason, step] of plan) {
    const b = re ? box(re) : boxes[1];
    if (b && b.state !== "filled" && !v.done.some((d) => d === reason)) return { op: "TYPE", target_id: b.id, value, reason, plan_step: step };
  }
  const submit = v.rows.find((r) => r.role === "button" && /^submit$/i.test(r.label ?? ""));
  return submit ? { op: "CLICK", target_id: submit.id, reason: "press submit", plan_step: 4 } : { op: "STUCK", reason: "no submit" };
};

scenario("demoqa9:msg-send-l3-an-ask-for-a-name-the-order-gives-goes-back-once-and-the-run-sends", {
  invariants: { skip: ["I6"] },
  before: () => setQualityFirst(true),
  world: {
    model: {
      order_site: () => ({ sites: [{ name: HOST, url: `https://${HOST}/text-box`, sure: true }] }),
      order_propose: () => ({ values: [
        { name: "session.contact", label: "Contact", quote: "asha rao", role: "person" },
        { name: "session.message", label: "Message", quote: "hi", role: "message" },
      ] }),
      // Live: the small model gave nothing for the new name "session.full_name".
      order_values: (req: ModelRequest) => ({ answers: [...new Set([...req.user.matchAll(/(session\.[a-z0-9_]+)/g)].map((m) => m[1]!))].map((name) => ({ name, quote: null, role: "other" })) }),
      explore_act: (req: ModelRequest) => asksFirst(viewOf(req)),
      effect_check: blindCheck,
    },
    brainWords: (msg: string, _s: string, req: ModelRequest) => (msg.startsWith("demoqa text box send") ? intentReply(req, { intent: "new_order", order: msg }, { steps: ["Open the text box page", "Type Asha Rao and her email", "Type the message", "Send it"] }) : null),
  },
}, async (w) => {
  await setUp(w);
  await w.human.say(MSG_L3);
  await w.idle();
  const run = (await lastRun(w))!;
  const cards = await w.human.cards();
  const said = cards.map((c) => `${c.t}: ${JSON.stringify(c.data).slice(0, 160)}`).join("\n");
  assert.ok(!cards.some((c) => c.t === "missing_data" && JSON.stringify(c.data).includes("session.full_name")), `no "I need the full name" card: ${said}`);
  assert.equal(w.model.byTool("explore_act").filter((r) => /You asked for session\.full_name, but the order already gives session\.contact \(the person\)/.test(r.text)).length >= 1, true, "the explorer is told the order's names");
  const sent = w.browser.events.filter((e) => e.kind === "submitted");
  if (sent.length) {
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.data.name, "asha rao", "the recipient in Full Name");
    assert.equal(sent[0]!.data.current, "hi", "the message in Current Address");
    assert.equal(run.status, "done", `the run ends done: ${said}`);
  } else {
    assert.equal(run.status, "waiting_human", `stopped at the draft card: ${said}`);
    assert.ok(cards.some((c) => c.t === "your_turn" || c.t === "ready_to_submit"), `a draft card: ${said}`);
  }
});

// ── Live run 11 (main acd0292, which held the rows above): code read the answer ("Submit answered on the same page (4 new
// text row(s), no error)") and the explorer said DONE at once, but the brain's plan ended with a look at the answer ("Check the
// result below the form", 6 of 7 ticked on the panel). No step ever ticks a look, so the plan stayed open: no plan-done look,
// and the final check ran. Live, that check refused even with code's fact ("The step says output text appeared, but the page
// shows only the filled form") 3 times, and the user was handed "check submitted result". demoqa's ad frame is in the page and
// the output box comes a moment after the press here, as a slow page would write it.

const LIVE_PLAN = ["Open the Text Box page", "Type the full name", "Type the email", "Type the current address", "Type the permanent address", "Press Submit", "Check the result below the form"];

/** The final check as live run 11 met it: it never trusts the hidden output box, with or without code's fact. */
const refusingCheck = () => ({ happened: "no", reason: "The fields are still filled, but no output section shows the submitted details below the Submit button." });

const liveRow = (order: string, explore: (v: ExplorerView) => ExploreAnswer, plan: string[]): ScenarioOptions => {
  const r = row(order, explore, plan);
  return { ...r, world: { ...r.world, model: { ...r.world!.model, effect_check: refusingCheck } } };
};

for (const [name, delay] of [["at-once", 0], ["after-a-delay-with-an-ad-frame", 600]] as const) {
  scenario(`demoqa11:text-l1-plan-ends-with-a-look-at-the-result-${name}-ends-done`, liveRow(L1, liveLike({
    "full name": "session.full_name", email: "session.email", "current address": "session.current_address", "permanent address": "session.permanent_address",
  }, "done"), LIVE_PLAN), async (w) => {
    await setUp(w, false, delay);
    await w.human.say(L1);
    await w.idle();
    await endsDone(w);
    assert.match(outputBox(w), /Name:Test User.*Email:test\.user@example\.com/s, "the output box shows the name and the email");
    assert.equal(w.model.byTool("effect_check").filter((r) => /The whole task is finished/.test(r.text)).length, 0, "no blind final check: code read the answer the plan's last item looks at");
  });
}

const MSG_L2_PLAN = ["Open the text box page", "Type Asha Rao in Full Name", "Type the email", "Type the message in Current Address", "Press Submit", "Confirm the message was sent"];

scenario("demoqa11:msg-send-l2-plan-ends-with-a-confirm-ends-done", liveRow(MSG_L1, liveLike({ "full name": "session.full_name", email: "session.email", "current address": "session.current_address" }, "done"), MSG_L2_PLAN), async (w) => {
  await setUp(w, false, 600);
  await w.human.say(MSG_L1);
  await w.idle();
  await endsDone(w);
  assert.match(outputBox(w), /Current Address :hi Asha, meeting at 5/);
});

scenario("demoqa11:a-later-act-after-the-submit-keeps-the-plan-open", liveRow(L1, liveLike({ "full name": "session.full_name", email: "session.email" }, "done"),
  ["Open the text box page", "Type the name and the email", "Press Submit", "Open the Check Box page"]), async (w) => {
  // An act after the Submit ("Open the Check Box page") is no look at its answer: code never ticks it, and the explorer's early
  // DONE goes to the final check (which refuses here), never a false done.
  await setUp(w);
  await w.human.say(L1);
  await w.idle();
  const run = (await lastRun(w))!;
  assert.notEqual(run.status, "done", "no done while the plan still has an act after the Submit");
  assert.ok(w.model.byTool("effect_check").some((r) => /The whole task is finished/.test(r.text)), "the explorer's DONE went to the final check");
});

// ── Live run 11 (msg-send-l1, the case's order word for word): the order's words to send were saved under the page's own name
// (session.current_address, role message; "Used … from your order as Current address"). The live explorer then ASKed for a new
// "session.message" for the Current Address box, was told once that the order gives session.current_address, and ASKed again:
// the user got a "Message" card for words the order gave. The explorer here asks for session.message until it holds a value.
const MSG_L1_LIVE = `Open https://${HOST}/text-box and use it like a messenger: the recipient goes in Full Name ('Asha Rao', email 'asha.rao@example.com') and the message goes in the Current Address box. Send the message 'hi Asha, meeting at 5' by pressing Submit.`;

const asksMessage = (v: ExplorerView): ExploreAnswer => {
  if (v.noPage) return { op: "OPEN", url: `https://${HOST}/text-box`, reason: "open the text box page", plan_step: 1 };
  if (v.done.some((d) => /submit/i.test(d))) return { op: "DONE", reason: "the message is sent" };
  const boxes = v.rows.filter((r) => r.role === "textbox");
  const steps: [number, string, string, number][] = [[0, "session.full_name", "type the recipient", 2], [1, "session.email", "type the email", 3], [2, "session.message", "type the message", 4]];
  for (const [i, value, reason, step] of steps) {
    const b = boxes[i];
    if (!b || b.state === "filled" || v.done.some((d) => d === reason)) continue;
    if (value === "session.message" && !v.values.get(value)?.filled) return { op: "ASK", ask: { name: value, label: "Message" }, reason: "ask for the message" };
    return { op: "TYPE", target_id: b.id, value, reason, plan_step: step };
  }
  const submit = v.rows.find((r) => r.role === "button" && /^submit$/i.test(r.label ?? ""));
  return submit ? { op: "CLICK", target_id: submit.id, reason: "press submit", plan_step: 5 } : { op: "STUCK", reason: "no submit" };
};

scenario("r13:msg-send-l1-an-ask-for-the-message-takes-the-orders-message-value", {
  invariants: { skip: ["I6"] },
  before: () => setQualityFirst(true),
  world: {
    model: {
      order_site: () => ({ sites: [{ name: HOST, url: `https://${HOST}/text-box`, sure: true }] }),
      // The live router's task words (run 11's run card), the email as its tag.
      show_card: () => ({ t: "teach", v: 1, data: { taskText: `Open https://${HOST}/text-box, fill Full Name 'Asha Rao', Email '[session.email]', Current Address 'hi Asha, meeting at 5', then press Submit.` } }),
      order_propose: () => ({ values: [
        { name: "session.full_name", label: "Full name", quote: "Asha Rao", role: "person" },
        { name: "session.current_address", label: "Current address", quote: "hi Asha, meeting at 5", role: "message" },
      ] }),
      // Live: the small model gave nothing for the new name "session.message".
      order_values: (req: ModelRequest) => ({ answers: [...new Set([...req.user.matchAll(/(session\.[a-z0-9_]+)/g)].map((m) => m[1]!))].map((name) => ({ name, quote: null, role: "other" })) }),
      explore_act: (req: ModelRequest) => asksMessage(viewOf(req)),
      effect_check: blindCheck,
    },
    brainWords: (msg: string, _s: string, req: ModelRequest) => (msg.startsWith("Open https://") ? intentReply(req, { intent: "new_order", order: msg }, { steps: ["Open the text box page", "Type Asha Rao in Full Name", "Type the email", "Type the message in Current Address", "Press Submit"] }) : null),
  },
}, async (w) => {
  await setUp(w);
  await w.human.say(MSG_L1_LIVE);
  await w.idle();
  const cards = await w.human.cards();
  const said = cards.map((c) => `${c.t}: ${JSON.stringify(c.data).slice(0, 160)}`).join("\n");
  assert.ok(!cards.some((c) => c.t === "missing_data"), `no "Message" card for words the order gave: ${said}`);
  assert.ok(w.model.byTool("explore_act").some((r) => /session\.message now holds the order's words to send \(code copied session\.current_address/.test(r.text)), "the explorer is told by name");
  assert.ok(!w.model.byTool("explore_act").some((r) => /meeting at 5/.test(sectionOf(r.text, "Last error (empty if none)"))), "the note names the values, never the words");
  await endsDone(w);
  const sent = w.browser.events.find((e) => e.kind === "submitted")!;
  assert.equal(sent.data.name, "Asha Rao", "the recipient in Full Name");
  assert.equal(sent.data.current, "hi Asha, meeting at 5", "the order's message in Current Address");
});

// Live run 12 (msg-send-l3, build 7ba7363): the plan's last look read "read result below form"; with a refusing check the user was
// handed it. Reading the result itself is a look at the Submit's answer (submit-answer.ts READ_RESULT).
scenario("r13:msg-send-l3-plan-ends-with-read-the-result-ends-done", liveRow(MSG_L1, liveLike({ "full name": "session.full_name", email: "session.email", "current address": "session.current_address" }, "done"),
  ["Open the text box page", "Type Asha Rao in Full Name", "Type the email", "Type the message in Current Address", "Press Submit", "Read the result below the form"]), async (w) => {
  await setUp(w, false, 600);
  await w.human.say(MSG_L1);
  await w.idle();
  await endsDone(w);
  assert.match(outputBox(w), /Current Address :hi Asha, meeting at 5/);
});

// Live run 13 (msg-send-l1, a FALSE DONE): the live order word for word (241 characters with the email masked). The router's task
// words were that order cut at 200 ("... Send the message '…"), so the words to send were not in the run's goal; the small model
// quoted the cut mark "…" as the message, the run typed "…" into Current Address, pressed Submit, and code's reading said done.
const MSG_LIVE = `Open https://${HOST}/text-box and use it like a messenger: the recipient goes in Full Name ('Asha Rao', email 'asha.rao@example.com') and the message goes in the Current Address box. Send the message 'hi Asha, meeting at 5' by pressing Submit.`;
/** The live small model: the quote when the order holds it; else (the words were cut away) the cut mark itself. */
const liveOrderValues = (req: ModelRequest) => {
  const order = tagOf(req.text, "order");
  const q = QUOTES.messenger!;
  const names = [...new Set([...req.user.matchAll(/(session\.[a-z0-9_]+)/g)].map((m) => m[1]!))];
  return { answers: names.map((name) => {
    const want = q[name.slice(8)];
    return { name, quote: want ? (order.includes(want) ? want : "…") : null, role: name.endsWith("current_address") ? "message" : "other" };
  }) };
};
const liveRouter = (req: ModelRequest) => {
  const order = tagOf(req.text, "user");
  return { t: "teach", v: 1, data: { taskText: order.length > 200 ? `${order.slice(0, 199)}…` : order } };
};

scenario("r14:msg-send-l1-live-order-word-for-word-types-the-message-not-the-cut-mark", {
  ...row(MSG_LIVE, liveLike({ "full name": "session.full_name", email: "session.email", "current address": "session.current_address" })),
  world: {
    model: {
      order_site: () => ({ sites: [{ name: HOST, url: `https://${HOST}/text-box`, sure: true }] }),
      order_values: liveOrderValues,
      show_card: liveRouter,
      explore_act: (req: ModelRequest) => liveLike({ "full name": "session.full_name", email: "session.email", "current address": "session.current_address" })(viewOf(req)),
      effect_check: blindCheck,
    },
    brainWords: (msg: string, _s: string, req: ModelRequest) => (msg.startsWith(MSG_LIVE.slice(0, 24)) ? intentReply(req, { intent: "new_order", order: msg }, { steps: PLAN }) : null),
  },
}, async (w) => {
  await setUp(w);
  await w.human.say(MSG_LIVE);
  await w.idle();
  const run = (await lastRun(w))!;
  assert.match(run.goal ?? "", /'hi Asha, meeting at 5' by pressing Submit\.$/, `the run's goal is the whole order: ${run.goal}`);
  const said = JSON.stringify((await w.human.cards()).map((c) => c.data));
  assert.doesNotMatch(said, /Used “…”/, "the cut mark is never a value");
  const sent = w.browser.events.find((e) => e.kind === "submitted");
  assert.ok(sent, `Submit was pressed: ${said.slice(0, 400)}`);
  assert.equal(sent.data.current, "hi Asha, meeting at 5", "the message in Current Address");
  assert.equal(run.status, "done");
});

// The guard behind it: whatever the goal, a run whose order gives words to send never ends done while none of them was typed.
const namesOnly = (v: ExplorerView): ExploreAnswer => {
  if (v.noPage) return { op: "OPEN", url: `https://${HOST}/text-box`, reason: "open the text box page", plan_step: 1 };
  if (v.done.some((d) => /submit/i.test(d))) return { op: "DONE", reason: "the message is sent" };
  return liveLike({ "full name": "session.full_name", email: "session.email" })(v);
};

scenario("r14:an-order-message-never-typed-is-never-done", {
  ...row(MSG_LIVE, namesOnly),
  world: {
    model: {
      order_site: () => ({ sites: [{ name: HOST, url: `https://${HOST}/text-box`, sure: true }] }),
      order_values: orderValues,
      order_propose: () => ({ values: [{ name: "session.message", label: "Message", quote: "hi Asha, meeting at 5", role: "message" }] }),
      explore_act: (req: ModelRequest) => namesOnly(viewOf(req)),
      effect_check: () => ({ happened: "yes", reason: "the page shows what was submitted" }),
    },
    brainWords: (msg: string, _s: string, req: ModelRequest) => (msg.startsWith(MSG_LIVE.slice(0, 24)) ? intentReply(req, { intent: "new_order", order: msg }, { steps: PLAN }) : null),
  },
}, async (w) => {
  await setUp(w);
  await w.human.say(MSG_LIVE);
  await w.idle();
  const run = (await lastRun(w))!;
  assert.notEqual(run.status, "done", "never done while the order's words to send were never typed");
  const notes = w.model.byTool("explore_act").map((r) => r.text).join("\n");
  assert.match(notes, /the order's words to send \(session\.message\) were never typed/, "the explorer is told why");
  await leave(w, run as never);
});

// Live run 13 (demoqa-text-l3, build ad43b82: 287d8ec in, ecfea58 not): code read demoqa's answer, but the brain's plan ended with
// "Read the result below the form" (seen on the run card), the refusing final check said no 3 times, and the user was handed
// "confirm form submitted". ecfea58 (READ_RESULT) ticks that look: this row is the live plan word for word.
scenario("r14:text-l3-live-plan-ends-with-read-the-result-below-the-form-ends-done", liveRow(L3, liveLike({ "full name": "session.full_name", email: "session.email" }, "done"),
  ["Open the Text Box page on demoqa", "Type the full name", "Type your email", "Press Submit", "Read the result below the form"]), async (w) => {
  await setUp(w);
  await w.human.say(L3);
  await w.idle();
  await endsDone(w);
  assert.match(outputBox(w), /Name:Test User.*Email:test\.user@example\.com/s, "the output box shows the name and the email");
});

/**
 * Live run 12 (16 Dec 2026, build 7ba7363 + sub12), items of r13, replayed with a scripted model.
 * - httpbin-submit-l1 (fail, no run): the order "Open https://httpbin.org/forms/post, fill ... then press 'Submit order'" came after
 *   a saved "Pizza order entry" skill (fills the form, no Submit). route_skill picked no skill; the orchestrator's model answered
 *   with a `text` card that only talked about that skill ("... would be a new step added at the end"), and nothing started.
 *   Now a text card for an order to do work (it names a site, or route_skill read a work action) is a learning start.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { rules } from "@orchesh/db";
import { lastRun } from "../harness/flows";
import { intentReply } from "../harness/brain-policy";
import { viewOf } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";

const HB = "httpbin.test";
const FORM = `<!doctype html><html><head><title>httpbin</title></head><body><form method="post" action="/post">
<p><label>Customer name: <input name="custname"></label></p>
<fieldset><legend>Pizza Size</legend><label><input type="radio" name="size" value="medium"> Medium</label></fieldset>
<fieldset><legend>Pizza Toppings</legend><label><input type="checkbox" name="topping" value="bacon"> Bacon</label></fieldset>
<p><button>Submit order</button></p></form></body></html>`;
const ORDER = `Open https://${HB}/forms/post, fill Customer name 'Test User', pick size Medium and topping Bacon, then press 'Submit order'.`;
const TALK = "The \"Pizza order entry\" subagent fills this form but doesn't submit it. Pressing 'Submit order' would be a new step added at the end.";

scenario("r12:router-talk-for-a-work-order-starts-learning-httpbin-submit-l1", {
  invariants: { skip: ["I6"] },
  world: {
    model: {
      // The live route_skill: the order's site and a form action, no skill picked (the saved one fills without Submit).
      route_skill: () => ({ skill_id: "none", site: HB, order_action: "fill_form", skill_action: "other", fit: "unrelated", confidence: "high" }),
      // The live orchestrator: a text card about the saved skill instead of a learning start.
      show_card: () => ({ t: "text", v: 1, data: { markdown: TALK } }),
      explore_act: (req) => (viewOf(req).noPage ? { op: "STUCK", reason: "no page" } : { op: "DONE", reason: "the form page is open" }),
    },
    brainWords: (msg, _s, req) => (msg.startsWith("Open https://") ? intentReply(req, { intent: "new_order", order: msg }) : null),
  },
}, async (w) => {
  w.browser.serve(HB, () => ({ html: FORM }));
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: HB, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() }).onConflictDoNothing();
  await w.human.say(ORDER);
  await w.idle();
  const said = JSON.stringify((await w.human.cards()).map((c) => [c.t, c.data]));
  assert.ok(!said.includes("would be a new step"), `the router's talk is never the answer: ${said}`);
  const run = await lastRun(w);
  assert.ok(run, `a learning run started: ${said}`);
  assert.ok((run.loopState?.training?.startUrl ?? "").includes(HB), `on the order's own site (${run.loopState?.training?.startUrl})`);
});

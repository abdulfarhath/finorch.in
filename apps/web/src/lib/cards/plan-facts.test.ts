// CORE2-4 (SPEC-5 §5.3 PC-1): the run card's checklist ticks only what a passed postcondition ticked (`planDone`); a
// run the model ended early never shows a tick for what the page does not show. The tick rule itself: planDoneAfter.
import assert from "node:assert/strict";
import { test } from "node:test";
import { planDoneAfter, planDoneAfterAct } from "../brain/plan";
import { planFacts } from "./plan-facts";

const plan = ["Open WhatsApp", "Search the contact", "Open the chat", "Type the message", "Send it"];

test("PC-1: a done run with planDone 4 shows 4 ticks, not 5 (the model said DONE, nothing was sent)", () => {
  const facts = planFacts({ plan, planDone: 4 }, "done");
  assert.deepEqual(facts.map((f) => f.state), ["done", "done", "done", "done", "todo"]);
  assert.deepEqual(planFacts({ plan, planDone: 5 }, "done").map((f) => f.state), ["done", "done", "done", "done", "done"]);
  assert.deepEqual(planFacts({ plan, planDone: 2 }, "running").map((f) => f.state), ["done", "done", "now", "todo", "todo"]);
});

test("PC-1: an AI step whose check passed ticks only the item its words match, never the user's next item", () => {
  const mine = ["Open WhatsApp", "Search chinnu", "Type hi", "You press Send"];
  assert.equal(planDoneAfter(mine, 3, "you: other"), 4, "a user's step still ticks the user's item (J2)");
  assert.equal(planDoneAfter(mine, 3, "click something", { aiStep: true }), 3, "an AI step with no word match ticks nothing");
  assert.equal(planDoneAfter(plan, 1, "search the contact", { aiStep: true }), 2);
  assert.equal(planDoneAfter(plan, 2, "open the chat", { aiStep: true }), 3);
});

test("PC-1 (review): a learning CLICK with no postcondition ticks nothing, whatever its words say", () => {
  assert.equal(planDoneAfterAct(plan, 2, { op: "CLICK", intent: "open the chat" }), 2, "a click on a non-row control named 'open the chat'");
  assert.equal(planDoneAfterAct(plan, 2, { op: "CLICK", intent: "open the chat", kind: "open_item" }), 3, "a checked open_item ticks");
  assert.equal(planDoneAfterAct(plan, 3, { op: "TYPE", intent: "type the message", kind: "type" }), 4);
  assert.equal(planDoneAfterAct(plan, 0, { op: "OPEN", intent: "go to the site", kind: "open_url" }), 1, "no word match: the kind's word");
});

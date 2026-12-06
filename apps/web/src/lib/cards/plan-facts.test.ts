// CORE2-4 (SPEC-5 §5.3 PC-1): the run card's checklist ticks only what a passed postcondition ticked (`planDone`); a
// run the model ended early never shows a tick for what the page does not show. The tick rule itself: planDoneAfter.
import assert from "node:assert/strict";
import { test } from "node:test";
import { planDoneAfter } from "../brain/plan";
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

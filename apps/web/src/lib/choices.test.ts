// D-choices (incident 01a25e4a): the pure parts of the choices fix.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CHOICE_TERMS } from "@orchesh/shared";
import { optionOf } from "./chat-answer";
import { questionWords } from "./open-question";
import { sameTaskAtWait } from "./route-skill-check";
import { hintHasValue, hintWithNames } from "./engine/hints";
import { chooseAsSelect, zExploreAct } from "./engine/explore-schema";

test("R1: the brain's and the explorer's labels for one value are one question", () => {
  assert.equal(questionWords("Repository name: to name it"), questionWords("Repository name. The AI needs this to go on. Saved in this session only."));
  assert.notEqual(questionWords("Repository visibility. The AI needs this"), questionWords("Repository name. The AI needs this"));
});

test("R2: ASK may carry the page's options; CHOOSE needs a value name and goes as a SELECT by value", () => {
  assert.ok(zExploreAct.safeParse({ op: "ASK", ask: { name: "session.visibility", label: "Visibility", choices: ["Public", "Private"] }, reason: "ask" }).success);
  assert.ok(!zExploreAct.safeParse({ op: "ASK", ask: { name: "session.visibility", label: "Visibility", choices: ["Public"] }, reason: "ask" }).success, "one option is no choice");
  assert.ok(!zExploreAct.safeParse({ op: "CHOOSE", target_id: 3, reason: "choose" }).success, "CHOOSE needs value");
  assert.ok(!zExploreAct.safeParse({ op: "CHOOSE", target_id: 3, value: "Private", reason: "choose" }).success, "never a real value (R2)");
  const a = zExploreAct.parse({ op: "CHOOSE", target_id: 3, value: "session.visibility", option: "Private", reason: "choose" });
  assert.deepEqual(chooseAsSelect(a), { op: "SELECT", target_id: 3, value: "session.visibility", reason: "choose" });
});

test("R2: a typed reply to a choice card is an option by its exact label, any case; anything else is none", () => {
  assert.equal(optionOf("private", ["Public", "Private"]), "Private");
  assert.equal(optionOf("  GSTR-3B ", ["GSTR-1", "GSTR-3B"]), "GSTR-3B");
  assert.equal(optionOf("priv", ["Public", "Private"]), null);
  assert.equal(optionOf("make it private", ["Public", "Private"]), null, "no guessing inside a sentence");
  assert.match(CHOICE_TERMS.notAnOption(["Public", "Private"]), /Public, Private/);
});

test("R4: at an owner wait, words naming no other task are the run's; another task or site never is", () => {
  assert.equal(sameTaskAtWait("unknown", "other", { waiting: true, siteNamed: false }), "same_task");
  assert.equal(sameTaskAtWait("unknown", null, { waiting: true, siteNamed: false }), "same_task");
  assert.equal(sameTaskAtWait("unknown", "send_message", { waiting: true, siteNamed: false }), "unknown", "a task of its own is still asked about");
  assert.equal(sameTaskAtWait("unknown", "other", { waiting: false, siteNamed: false }), "unknown", "a running run keeps the question");
  assert.equal(sameTaskAtWait("unknown", "other", { waiting: true, siteNamed: true }), "unknown");
  assert.equal(sameTaskAtWait("order", "other", { waiting: true, siteNamed: false }), "order");
});

test("R4: a hint holding a saved value gets the value's name, never the value; the order's own words stay", () => {
  const isValue = (w: string) => w.toLowerCase() === "private" || w.toLowerCase() === "ravi kumar";
  const nameOf = (w: string) => (w.toLowerCase() === "private" ? "session.visibility" : undefined);
  const h = hintWithNames("click on Private, then save", isValue, nameOf);
  assert.equal(h, "click on session.visibility, then save");
  assert.equal(hintHasValue(h, isValue), false);
  assert.equal(hintWithNames("send it to Ravi Kumar now", isValue, nameOf), "send it to [a saved value] now", "a value with no name of this run");
  assert.equal(hintWithNames("make it private", isValue, nameOf, "make the repository private"), "make it private", "words of the order stay");
});

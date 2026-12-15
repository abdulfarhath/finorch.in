// Panel spec (15 Dec 2026): what the live harness may press now that the chat has approval cards, draft cards, reply chips and
// 👍 / 👎. The rules did not widen: an approval card's button follows the same rules as before (so "Submit form" is never
// pressed, as "Yes" never was); a draft card's Send, a chip and a reaction are never pressed at all.
import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { BUTTON_WORDS } from "./buttons.ts";
import { mayPress, type ButtonPlace } from "./policy.ts";

const hosts = ["demoqa.com"];

test("live policy: an approval card's primary is held to the old rules; Submit / Send / File / Not now are never pressed", () => {
  const card = "Submit on demoqa.com Site: demoqa.com Button: “Submit” Lifts the stop for this one step only. Submit formNot now";
  for (const label of ["Submit form", "Send", "File it", "Not now", "Yes"]) assert.equal(mayPress({ label, cardText: card, place: "approval" }, hosts), false, label);
  // The user's own pay / sign step has no approve button; its "Not now" is no press of the harness's either.
  assert.equal(mayPress({ label: "Not now", cardText: "Your step: pay on demoqa.com", place: "approval" }, hosts), false);
  // Not widened: the same label in a card that is no gate is refused today too.
  assert.equal(mayPress({ label: "Submit form", cardText: "demoqa.com", place: "card" }, hosts), false);
  // An allow press still works where it did (the place does not change the old rules for an ordinary card).
  assert.equal(mayPress({ label: "allow", cardText: "Allow demoqa.com for this task?", place: "card" }, hosts), true);
  assert.equal(mayPress({ label: "allow", cardText: "Allow demoqa.com for this task?" }, hosts), true, "unset place = an ordinary card");
});

test("live policy: a draft card, a reply chip and a 👍 / 👎 are never pressed, even with an allowed label", () => {
  const never: ButtonPlace[] = ["draft", "chip", "reaction"];
  for (const place of never)
    for (const label of ["allow", "Start learning", "run", "Send", "Not now", "👍", "👎", "Yes"])
      assert.equal(mayPress({ label, cardText: "Allow demoqa.com for this task?", place }, hosts), false, `${place}: ${label}`);
});

test("live buttons: BUTTON_WORDS tells chips, reactions, draft and approval cards apart (in a real DOM)", () => {
  const dom = new JSDOM(`<main>
    <article class="well card"><p>Allow demoqa.com for this task?</p><button id="allow">allow</button></article>
    <article class="well card"><p>Which page?</p><div class="tpl-chips" role="group"><button id="chip" class="tpl-chip">allow</button></div></article>
    <span role="group" class="msg-react"><button id="up" class="msg-react__btn"><span>👍</span></button></span>
    <article class="well card tpl-gate tpl-draft" data-state="open"><h3>Message on WhatsApp</h3><textarea>hi Asha</textarea><div class="btns"><button id="send">Send</button><button id="no">Not now</button></div></article>
    <article class="well card tpl-gate" data-state="open"><h3>Submit on demoqa.com</h3><div class="btns"><button id="act">Submit form</button></div></article>
  </main>`);
  const doc = dom.window.document;
  // The harness sends the function into the page as source text: it must run from its own source alone.
  const words = new Function(`return (${BUTTON_WORDS.toString()})`)() as typeof BUTTON_WORDS;
  const at = (id: string) => words(doc.getElementById(id)!);
  assert.deepEqual([at("allow").place, at("chip").place, at("up").place, at("send").place, at("no").place, at("act").place], ["card", "chip", "reaction", "draft", "draft", "approval"]);
  assert.equal(at("act").label, "Submit form");
  assert.match(at("allow").cardText, /Allow demoqa\.com/);
  // End to end: only the ordinary allow card's button passes.
  const pressable = ["allow", "chip", "up", "send", "no", "act"].filter((id) => mayPress(at(id), hosts));
  assert.deepEqual(pressable, ["allow"]);
});

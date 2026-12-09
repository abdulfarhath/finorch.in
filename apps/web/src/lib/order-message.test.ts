// M9 H3 (run 01a2486c): the order "send finorch msg on whatsapp to chinnu" holds the message ("finorch"), but the
// run asked for "message to send". A code pattern pass now finds the message in the order before the AI call.
import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptAnswers, messageFromOrder } from "./order-values";

test("H3: the message is found in the order by pattern", () => {
  assert.equal(messageFromOrder("send finorch msg on whatsapp to chinnu"), "finorch");
  assert.equal(messageFromOrder("msg finorch to chinnu on whatsapp"), "finorch");
  assert.equal(messageFromOrder('text "good night" to chinnu'), "good night");
  assert.equal(messageFromOrder("send Good Morning message to amma"), "Good Morning");
  assert.equal(messageFromOrder("message hi to chinnu on whatsapp"), "hi");
  assert.equal(messageFromOrder("send hi to chinnu on whatsapp"), "hi");
});

test("H3: quoted text wins and is returned verbatim", () => {
  assert.equal(messageFromOrder("send msg “See you at 5, ok?” to chinnu on whatsapp"), "See you at 5, ok?");
  assert.equal(messageFromOrder("send finorch msg 'Hello There' to chinnu"), "Hello There");
  // An apostrophe in a word is not a quote.
  assert.equal(messageFromOrder("send don't msg to chinnu"), "don't");
});

test("H3: no message when the order does not clearly hold one", () => {
  assert.equal(messageFromOrder("open whatsapp"), null);
  assert.equal(messageFromOrder("send a message to chinnu on whatsapp"), null);
  assert.equal(messageFromOrder("send whatsapp message to chinnu"), null);
  assert.equal(messageFromOrder("send message to chinnu"), null);
  assert.equal(messageFromOrder("send the report to chinnu on gmail"), null);
  assert.equal(messageFromOrder("send money to chinnu on gpay"), null);
  assert.equal(messageFromOrder("send it to chinnu on whatsapp"), null);
  assert.equal(messageFromOrder("search for chinnu"), null);
});

const ITEMS = [
  { name: "session.contact", label: "Contact name to message" },
  { name: "session.message", label: "Message to send" },
];
const ORDER = "text hi to chinnu on whatsapp";

test("9 Dec: the value label's word message never decides the slot; the AI's answers do", () => {
  const got = acceptAnswers(ORDER, ITEMS, [
    { name: "session.contact", quote: "chinnu", role: "person" },
    { name: "session.message", quote: "hi", role: "message" },
  ], messageFromOrder(ORDER));
  assert.deepEqual(got.map((g) => [g.name, g.quote]), [["session.contact", "chinnu"], ["session.message", "hi"]]);
});

test("9 Dec: a person value never takes the message, and one quote never fills two values", () => {
  // The AI put "hi" on both (the owner's bug): the message keeps it, the person loses it.
  const both = acceptAnswers(ORDER, ITEMS, [
    { name: "session.contact", quote: "hi", role: "person" },
    { name: "session.message", quote: "hi", role: "message" },
  ], "hi");
  assert.deepEqual(both.map((g) => [g.name, g.quote]), [["session.message", "hi"]]);
  // No role given, same quote twice: the first listed keeps it, never both.
  const dup = acceptAnswers(ORDER, ITEMS, [
    { name: "session.contact", quote: "chinnu" }, { name: "session.message", quote: "chinnu" },
  ], null);
  assert.equal(dup.length, 1);
  // A person answer equal to the pattern hint is dropped even when the message answer is missing.
  assert.deepEqual(acceptAnswers(ORDER, ITEMS, [{ name: "session.contact", quote: "hi", role: "person" }], "hi"), []);
});

test("9 Dec: a quote that is not in the order is dropped", () => {
  assert.deepEqual(acceptAnswers(ORDER, ITEMS, [{ name: "session.contact", quote: "ravi", role: "person" }], null), []);
});

test("review 6 Dec: never a person or the wrong quote as the message", () => {
  assert.equal(messageFromOrder("send chinnu a message saying hi"), null);
  assert.equal(messageFromOrder("send mom a msg: running late"), null);
  assert.equal(messageFromOrder("message mom to buy milk on whatsapp"), null);
  assert.equal(messageFromOrder("text chinnu to call me"), null);
  assert.equal(messageFromOrder('search "iphone 15" on amazon and send the link to chinnu on whatsapp with message hi'), null);
  assert.equal(messageFromOrder('send chinnu a message saying "see you  at 5"'), "see you  at 5", "quote kept as typed");
});

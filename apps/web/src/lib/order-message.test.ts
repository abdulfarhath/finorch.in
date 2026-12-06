// M9 H3 (run 01a2486c): the order "send finorch msg on whatsapp to chinnu" holds the message ("finorch"), but the
// run asked for "message to send". A code pattern pass now finds the message in the order before the AI call.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isMessageValue, messageFromOrder } from "./order-values";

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

test("H3: only message-like value names or labels take the pattern answer", () => {
  assert.ok(isMessageValue("session.message", "Message"));
  assert.ok(isMessageValue("session.msg", "x"));
  assert.ok(isMessageValue("session.body", "Text to send"));
  assert.ok(!isMessageValue("session.search_query", "Search"));
  assert.ok(!isMessageValue("session.search_text", "Search text"));
  assert.ok(!isMessageValue("session.contact_name", "Contact"));
});

test("review 6 Dec: never a person or the wrong quote as the message", () => {
  assert.equal(messageFromOrder("send chinnu a message saying hi"), null);
  assert.equal(messageFromOrder("send mom a msg: running late"), null);
  assert.equal(messageFromOrder("message mom to buy milk on whatsapp"), null);
  assert.equal(messageFromOrder("text chinnu to call me"), null);
  assert.equal(messageFromOrder('search "iphone 15" on amazon and send the link to chinnu on whatsapp with message hi'), null);
  assert.equal(messageFromOrder('send chinnu a message saying "see you  at 5"'), "see you  at 5", "quote kept as typed");
});

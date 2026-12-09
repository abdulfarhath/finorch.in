// 9 Dec (owner live test, order "text hi to chinnu on whatsapp"): the AI's answers are checked by code; no word list
// picks which value takes which piece of the order. (messageFromOrder and its word sets are gone.)
import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptAnswers } from "./order-values";

const ITEMS = [
  { name: "session.contact", label: "Contact name to message" },
  { name: "session.message", label: "Message to send" },
];
const ORDER = "text hi to chinnu on whatsapp";
const pairs = (r: { name: string; quote: string }[]) => r.map((g) => [g.name, g.quote]);

test("the value label's word message never decides the slot; the AI's answers do", () => {
  const got = acceptAnswers(ORDER, ITEMS, [
    { name: "session.contact", quote: "chinnu", role: "person" },
    { name: "session.message", quote: "hi", role: "message" },
  ]);
  assert.deepEqual(pairs(got), [["session.contact", "chinnu"], ["session.message", "hi"]]);
});

test("a person value never takes the message's place, whatever role the AI gave it", () => {
  for (const role of ["person", "other"] as const) {
    const got = acceptAnswers(ORDER, ITEMS, [
      { name: "session.contact", quote: "hi", role },
      { name: "session.message", quote: "hi", role: "message" },
    ]);
    assert.deepEqual(pairs(got), [["session.message", "hi"]], `contact dropped (role ${role})`);
  }
  // The AI says only the wrong thing: the contact is "hi" and nothing says message: still the one place is not given twice.
  assert.deepEqual(pairs(acceptAnswers(ORDER, ITEMS, [{ name: "session.contact", quote: "hi", role: "person" }])), [["session.contact", "hi"]]);
});

test("one piece of the order never fills two values, but the same word at two places can", () => {
  const dup = acceptAnswers(ORDER, ITEMS, [{ name: "session.contact", quote: "chinnu", role: "person" }, { name: "session.message", quote: "chinnu", role: "other" }]);
  assert.equal(dup.length, 1);
  const two = acceptAnswers("text hi to hi on whatsapp", ITEMS, [
    { name: "session.contact", quote: "hi", role: "person" }, { name: "session.message", quote: "hi", role: "message" },
  ]);
  assert.deepEqual(pairs(two), [["session.contact", "hi"], ["session.message", "hi"]]);
  const mail = acceptAnswers("email ravi subject hi body hi", [{ name: "session.subject", label: "Subject" }, { name: "session.body", label: "Body" }], [
    { name: "session.subject", quote: "hi", role: "other" }, { name: "session.body", quote: "hi", role: "message" },
  ]);
  assert.equal(mail.length, 2);
});

test("a person answer that is also the pattern's guess is kept: 'send ravi message hi on whatsapp'", () => {
  const got = acceptAnswers("send ravi message hi on whatsapp", ITEMS, [
    { name: "session.contact", quote: "ravi", role: "person" }, { name: "session.message", quote: "hi", role: "message" },
  ]);
  assert.deepEqual(pairs(got), [["session.contact", "ravi"], ["session.message", "hi"]]);
});

test("a quote that is not in the order is dropped", () => {
  assert.deepEqual(acceptAnswers(ORDER, ITEMS, [{ name: "session.contact", quote: "ravi", role: "person" }]), []);
});

test("regression: the same word at two places fills both values (the old equal-text dedupe dropped the second)", () => {
  const order = "text hi to hi on whatsapp";
  const got = acceptAnswers(order, ITEMS, [{ name: "session.contact", quote: "hi", role: "person" }, { name: "session.message", quote: "hi", role: "message" }]);
  assert.deepEqual(pairs(got), [["session.contact", "hi"], ["session.message", "hi"]], "two places, two values");
  const mail = acceptAnswers("email ravi subject hi body hi", [{ name: "session.subject", label: "Subject" }, { name: "session.body", label: "Body" }], [
    { name: "session.subject", quote: "hi", role: "other" }, { name: "session.body", quote: "hi", role: "message" },
  ]);
  assert.equal(mail.length, 2, "subject and body both fill");
});

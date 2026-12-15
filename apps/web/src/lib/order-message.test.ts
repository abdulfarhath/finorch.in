// 9 Dec (owner live test, order "text hi to chinnu on whatsapp"): the AI's answers are checked by code; no word list
// picks which value takes which piece of the order. (messageFromOrder and its word sets are gone.)
import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptAnswers, keepProposals } from "./order-values";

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

// Owner 15 Dec ("send hi to <person> on whatsapp" typed "hi" into the contact search): the values proposed up front
// follow the same rule. keepProposals returns the indexes kept.
test("a proposed contact on the message's one place is dropped; the message keeps it", () => {
  const order = "send hi to chinnu on whatsapp";
  assert.deepEqual([...keepProposals(order, [{ quote: "hi", role: "person" }, { quote: "hi", role: "message" }])], [1]);
  assert.deepEqual([...keepProposals(order, [{ quote: "hi", role: "other" }, { quote: "hi", role: "message" }])], [1]);
  assert.deepEqual([...keepProposals(order, [{ quote: "chinnu", role: "person" }, { quote: "hi", role: "message" }])].sort(), [0, 1]);
});

test("proposals: the same word at two places fills both; one role may share a place; a lone person stays", () => {
  assert.equal(keepProposals("send hi to hi on whatsapp", [{ quote: "hi", role: "person" }, { quote: "hi", role: "message" }]).size, 2);
  assert.equal(keepProposals("play despacito on youtube", [{ quote: "despacito", role: "other" }, { quote: "despacito", role: "other" }]).size, 2);
  // Code cannot tell that "hi" is no person when nothing else claims it (the AI's role decides; the correction path fixes it).
  assert.deepEqual([...keepProposals("message chinnu saying hi", [{ quote: "hi", role: "person" }])], [0]);
  // "hi" inside "chinnu" is not a place of its own: the whole word wins.
  assert.deepEqual([...keepProposals("text chinnu hi", [{ quote: "hi", role: "person" }, { quote: "hi", role: "message" }])], [1]);
});

test("R2: a value name that is its own value is never filled; a kind word that is part of the value is", async () => {
  const { nameIsValue } = await import("./order-values");
  assert.equal(nameIsValue("session.chinnu", "chinnu"), true, "from a plan item 'Search chinnu'");
  assert.equal(nameIsValue("session.chinnu_kumar", "Chinnu Kumar"), true);
  assert.equal(nameIsValue("session.song", "husn song"), false, "the kind, not the value");
  assert.equal(nameIsValue("session.contact", "chinnu"), false);
});

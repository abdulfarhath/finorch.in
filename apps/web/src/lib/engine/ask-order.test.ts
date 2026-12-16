import { test } from "node:test";
import assert from "node:assert/strict";
import { MESSAGE_NEVER_TYPED_NOTE, messageNeverTyped, ORDER_MESSAGE_COPIED_NOTE, ORDER_VALUES_UNTYPED_NOTE, orderMessageFor, untypedOrderValues } from "./ask-order";

const roles = { "session.contact": "person", "session.message": "message", "session.city": "other" } as const;

test("live run 9 msg-send-l3: the order's person and message, untyped, are named for an ASK of a new name", () => {
  const left = untypedOrderValues(roles, [], "session.full_name");
  assert.deepEqual(left, [{ name: "session.contact", role: "person" }, { name: "session.message", role: "message" }]);
  const note = ORDER_VALUES_UNTYPED_NOTE("session.full_name", left);
  assert.match(note, /session\.contact \(the person\), session\.message \(the words to send\)/);
  assert.ok(note.length <= 300);
  assert.ok(!/asha/i.test(note), "names only, never a value");
});

test("a value a step typed, an 'other' value and the asked name itself are not named", () => {
  assert.deepEqual(untypedOrderValues(roles, [{ op: "TYPE", value: "session.contact" }], "session.full_name"), [{ name: "session.message", role: "message" }]);
  assert.deepEqual(untypedOrderValues(roles, [{ op: "TYPE", value: "session.contact" }, { op: "TYPE", value: "session.message" }], "session.x"), []);
  assert.deepEqual(untypedOrderValues(roles, [], "session.contact"), [{ name: "session.message", role: "message" }]);
  assert.deepEqual(untypedOrderValues(undefined, [], "session.full_name"), []);
});

test("live run 11 msg-send-l1: an ASK for 'the message' takes the order's one untyped message value", () => {
  const r = { "session.full_name": "person", "session.current_address": "message" } as const;
  assert.equal(orderMessageFor(r, [], "session.message"), "session.current_address");
  for (const n of ["session.msg", "session.text", "session.note", "session.message_text", "session.chat_message"]) assert.equal(orderMessageFor(r, [], n), "session.current_address", n);
  const note = ORDER_MESSAGE_COPIED_NOTE("session.message", "session.current_address");
  assert.ok(note.length <= 300 && !/asha|hi /i.test(note), "names only");
});

test("not 'the message': another name, a typed message, two message values, or the order's own name", () => {
  const r = { "session.full_name": "person", "session.current_address": "message" } as const;
  for (const n of ["session.search_text", "session.subject", "session.full_name", "session.message_subject", "session.notes_count"]) assert.equal(orderMessageFor(r, [], n), undefined, n);
  assert.equal(orderMessageFor(r, [{ op: "TYPE", value: "session.current_address" }], "session.message"), undefined);
  assert.equal(orderMessageFor({ ...r, "session.body": "message" }, [], "session.message"), undefined);
  assert.equal(orderMessageFor({ "session.message": "message" }, [], "session.message"), undefined);
  assert.equal(orderMessageFor(undefined, [], "session.message"), undefined);
});

// Live run 13 (msg-send-l1, false done): the order's words to send never reached the message box and the run said done.
test("live run 13: done waits until one of the order's message values was typed", () => {
  const roles = { "session.contact": "person", "session.message": "message" } as const;
  assert.deepEqual(messageNeverTyped(roles, [{ op: "TYPE", value: "session.contact" }, { op: "CLICK" }]), ["session.message"]);
  assert.deepEqual(messageNeverTyped(roles, [{ op: "TYPE", value: "session.message" }]), []);
  // A code copy (orderMessageFor) that was typed counts for the order's message.
  assert.deepEqual(messageNeverTyped({ ...roles, "session.current_address": "message" }, [{ op: "TYPE", value: "session.current_address" }]), []);
  assert.deepEqual(messageNeverTyped({ "session.contact": "person" }, []), [], "no message in the order: nothing to wait for");
  assert.deepEqual(messageNeverTyped(undefined, []), []);
  assert.match(MESSAGE_NEVER_TYPED_NOTE("send it", ["session.message"]), /DONE refused, the order's words to send \(session\.message\) were never typed/);
});

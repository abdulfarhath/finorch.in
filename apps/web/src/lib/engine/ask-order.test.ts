import { test } from "node:test";
import assert from "node:assert/strict";
import { ORDER_VALUES_UNTYPED_NOTE, untypedOrderValues } from "./ask-order";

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

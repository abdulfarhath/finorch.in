/**
 * SPEC-3 M11.2: `session.*aadhaar` names are checked with zAadhaar (Verhoeff). A wrong Aadhaar typed by the user is
 * refused with a plain message; spaces and hyphens are allowed; the synthetic demo values pass. No database.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CANARY, validatorOfName } from "@orchesh/shared";
import { checkValue } from "./sessions";

test("M11.2: aadhaar names map to the aadhaar validator by their last word", () => {
  assert.equal(validatorOfName("session.aadhaar"), "aadhaar");
  assert.equal(validatorOfName("session.client_aadhaar"), "aadhaar");
  assert.equal(validatorOfName("session.promoter_aadhaar_2"), "aadhaar");
  assert.equal(validatorOfName("session.aadhaar_note"), undefined);
});

test("M11.2: a good Aadhaar passes (spaces and hyphens removed), a bad check digit is refused in plain words", () => {
  const good = CANARY.CANARY_AADHAAR_1;
  assert.deepEqual(checkValue("session.client_aadhaar", good), { value: good });
  assert.deepEqual(checkValue("session.client_aadhaar", `${good.slice(0, 4)} ${good.slice(4, 8)}-${good.slice(8)}`), { value: good });
  const bad = good.slice(0, 11) + String((Number(good[11]) + 1) % 10);
  assert.deepEqual(checkValue("session.client_aadhaar", bad), { error: "This is not a valid Aadhaar number." });
  assert.deepEqual(checkValue("session.client_aadhaar", "12345"), { error: "This is not a valid Aadhaar number." });
});

test("M11.2: other validators keep their messages", () => {
  assert.deepEqual(checkValue("session.pin", "12"), { error: "This is not a valid PIN code." });
  assert.deepEqual(checkValue("session.pan", "nope"), { error: "This is not a valid PAN." });
  assert.deepEqual(checkValue("session.note", "anything"), { value: "anything" });
});

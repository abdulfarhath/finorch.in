/**
 * CORE2-1b (D-core2-1b1): the profile-fact rule. A value with no run goes to the profile only when its name is a
 * long-lived fact of the user (PAN, GSTIN, name, address); every other name is a task input of an order.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isProfileFact, isProfileFactName, mergeFactFlags, textHoldsValue } from "./value-names.ts";

test("ids, contact details and identity words of the user are profile facts", () => {
  for (const n of [
    "session.pan", "profile.pan", "session.gstin", "session.pan_2", "session.promoter1_pan", "session.tan", "session.cin",
    "session.din", "session.aadhaar", "session.email", "session.mobile", "session.phone", "session.bank_ifsc",
    "session.address_pin", "session.pincode", "session.dob", "session.date_of_birth", "session.name", "session.first_name",
    "session.signatory_last_name", "session.company_name", "session.legal_name", "session.trade_name", "session.father_name",
    "session.gender", "session.designation", "session.address", "session.address_line1", "session.promoter2_address_city",
    "session.user_name", "session.username", "session.account_number", "session.incorporation_date", "session.city", "session.state",
  ]) assert.ok(isProfileFactName(n), n);
});

test("task inputs are not profile facts (they belong to the order)", () => {
  for (const n of [
    "session.song_name", "session.song", "session.contact", "session.contact_name", "session.contact_mobile",
    "session.recipient_email", "session.message", "session.message_text", "session.search_query", "session.subject",
    "session.send_to", "session.video_name", "session.file_name", "session.amount", "session.due_date", "session.from_date",
    "session.invoice_number", "session.period", "session.notes", "session.director_name", "session.company",
    "session.chat_name", "session.reply_text", "session.x", "session.", "pan", "session.PAN",
  ]) assert.ok(!isProfileFactName(n), n);
});

test("shortcut 288: a flag a recipe declares decides first; the word list only for names no recipe declares", () => {
  const declared = new Map<string, boolean>();
  mergeFactFlags(declared, [{ name: "director_name", fact: true }, { name: "contact_mobile", fact: false }, { name: "legacy" }]);
  assert.ok(!isProfileFactName("session.director_name"), "the word list alone misses it (the bug)");
  assert.ok(isProfileFact("session.director_name", declared), "a recipe says it is a fact about the user");
  assert.ok(isProfileFact("profile.director_name", declared));
  assert.ok(isProfileFact("session.director_name_2", declared), "a second one found in a file follows its base");
  assert.ok(isProfileFactName("session.contact_mobile") === false && !isProfileFact("session.contact_mobile", declared));
  declared.set("pan", false);
  assert.ok(!isProfileFact("session.pan", declared), "a recipe that says task input wins over the word list");
  assert.equal(isProfileFact("session.gstin", declared), true, "no recipe declares it: the word list");
  assert.equal(isProfileFact("session.song_name", declared), false);
  assert.equal(isProfileFact("session.legacy", declared), false, "a param with no flag is not in the map: word list");
  assert.equal(isProfileFact("session.pan"), true, "no recipes at all: the word list");
});

test("shortcut 288: two recipes that disagree on a param: the task input wins (asked per order is the safe side)", () => {
  const m = new Map<string, boolean>();
  mergeFactFlags(m, [{ name: "x", fact: true }]);
  mergeFactFlags(m, [{ name: "x", fact: false }]);
  mergeFactFlags(m, [{ name: "x", fact: true }]);
  assert.equal(m.get("x"), false);
});

test("review: a recipe flag never makes a password a profile fact", () => {
  const m = new Map<string, boolean>();
  mergeFactFlags(m, [{ name: "password", fact: true }, { name: "password_services_gst_gov_in", fact: true }]);
  assert.equal(isProfileFact("session.password", m), false);
  assert.equal(isProfileFact("profile.password", m), false);
  assert.equal(isProfileFact("session.password_services_gst_gov_in", m), false);
});

test("R2: a label holding one word of a multi-word value holds the value (review of core3-vals)", () => {
  assert.equal(textHoldsValue("session.chinnu", "chinnu kumar"), true);
  assert.equal(textHoldsValue("Chinnu", "Chinnu Kumar"), true);
  assert.equal(textHoldsValue("Contact", "chinnu kumar"), false);
  assert.equal(textHoldsValue("Message", "hi"), false);
  assert.equal(textHoldsValue("A to Z", "a b"), false, "short words alone never match");
});

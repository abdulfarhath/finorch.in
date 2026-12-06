/**
 * CORE2-1b (D-core2-1b1): the profile-fact rule. A value with no run goes to the profile only when its name is a
 * long-lived fact of the user (PAN, GSTIN, name, address); every other name is a task input of an order.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isProfileFactName } from "./value-names.ts";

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

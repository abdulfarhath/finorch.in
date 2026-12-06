/**
 * D-172: the Indian tax id pickers copied from vcfo-suite (zoho/ids.ts had no test there). Synthetic ids only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanId, isGstin, isPan, panOfGstin, pickGstin, pickPan } from "./ids";

test("D-172: GSTIN and PAN shapes, spaces and case cleaned", () => {
  assert.equal(cleanId(" 27aaaca 1234a1z5 "), "27AAACA1234A1Z5");
  assert.equal(isGstin("27AAACA1234A1Z5"), true);
  assert.equal(isGstin("27AAACA1234A1X5"), false, "the 14th character is Z");
  assert.equal(isPan("AAACA1234A"), true);
  assert.equal(isPan("AAACA12345"), false);
  assert.equal(panOfGstin("27AAACA1234A1Z5"), "AAACA1234A");
  assert.equal(panOfGstin("not a gstin"), null);
});

test("D-172: pickGstin / pickPan read any GST, tax or PAN key of a Zoho record, else the PAN inside the GSTIN", () => {
  assert.equal(pickGstin({ gst_no: "27AAACA1234A1Z5" }), "27AAACA1234A1Z5");
  assert.equal(pickGstin({ GSTIN_Number: "29aabcb5678b1z2" }), "29AABCB5678B1Z2", "a CRM custom field");
  assert.equal(pickGstin({ name: "27AAACA1234A1Z5" }), null, "a key that does not say gst / tax is not read");
  assert.equal(pickPan({ PAN: "AAACA1234A" }), "AAACA1234A");
  assert.equal(pickPan({ gst_no: "27AAACA1234A1Z5" }), "AAACA1234A");
  assert.equal(pickPan(null), null);
});

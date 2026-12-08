import { test } from "node:test";
import assert from "node:assert/strict";
import { textHash } from "@orchesh/snapshot";
import { fileSlotFromLabel, slotHoldsValue, valueFreeWords } from "./file-slot-name";

const held = new Set([textHash("Fakecorp Testing"), textHash("ABCPE1234F")]);

test("valueFreeWords: drops run values (also several words) and every word with 3+ digits; a form name stays", () => {
  assert.deepEqual(valueFreeWords("Download Fakecorp Testing 27ABCDE1234F1Z5 GSTR-2B return", held), ["Download", "GSTR-2B", "return"]);
  assert.deepEqual(valueFreeWords("Form 26AS for 2026-27 ref 99123", new Set()), ["Form", "26AS", "for", "ref"], "dates and numbers with 3+ digits go");
  assert.equal(fileSlotFromLabel("Download GSTR-2B", new Set(), 3), "file.download_gstr_2b");
  assert.deepEqual(valueFreeWords("Get challan (ABCPE1234F)", held), ["Get", "challan"]);
});

test("fileSlotFromLabel: safe words, else file.download_<n>", () => {
  assert.equal(fileSlotFromLabel("Download ABCPE1234F statement", held, 4), "file.download_statement");
  assert.equal(fileSlotFromLabel("ABCPE1234F 27ABCDE1234F1Z5", held, 4), "file.download_4");
  assert.equal(fileSlotFromLabel(undefined, held, 7), "file.download_7");
  assert.equal(fileSlotFromLabel("2026", held, 0), "file.download_1", "bad position: 1");
});

test("slotHoldsValue: identifier-like parts and held values are refused; plain slots pass", () => {
  assert.equal(slotHoldsValue("file.gstr2b", held), false);
  assert.equal(slotHoldsValue("file.download_3", held), false);
  assert.equal(slotHoldsValue("file.download_27abcde1234f1z5", held), true);
  assert.equal(slotHoldsValue("file.fakecorp_testing", held), true);
  assert.equal(slotHoldsValue("file.abcpe1234f", held), true);
  assert.equal(slotHoldsValue("Bad", held), true);
});

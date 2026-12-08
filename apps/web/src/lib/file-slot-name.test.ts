import { test } from "node:test";
import assert from "node:assert/strict";
import { fileSlotFromLabel, slotHoldsValue, valueFreeWords } from "./file-slot-name";

// The real check (anyValueCheck) ignores case and runs of spaces: this stand-in does the same over plain values.
const norm = (w: string) => w.toLowerCase().replace(/\s+/g, " ").trim();
const checkOf = (...values: string[]) => { const set = new Set(values.map(norm)); return (w: string) => set.has(norm(w)); };
const held = checkOf("Fakecorp Testing", "ABCPE1234F");

test("valueFreeWords: drops run values (also several words) and every word with 3+ digits; a form name stays", () => {
  assert.deepEqual(valueFreeWords("Download Fakecorp Testing 27ABCDE1234F1Z5 GSTR-2B return", held), ["Download", "GSTR-2B", "return"]);
  assert.deepEqual(valueFreeWords("Form 26AS for 2026-27 ref 99123", checkOf()), ["Form", "26AS", "for", "ref"], "dates and numbers with 3+ digits go");
  assert.equal(fileSlotFromLabel("Download GSTR-2B", checkOf(), 3), "file.download_gstr_2b");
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

// fix3 H-A: the probe labels that leaked with the exact, space-split, current-run-only check.
test("H-A probe labels: case, punctuation, possessives, double spaces and short ids no longer leak", () => {
  const user = checkOf("Fakecorp Testing", "Ramesh Kumar", "Pune", "AB12");
  const slot = (label: string) => fileSlotFromLabel(label, user, 2);
  assert.equal(slot("Download statement of FAKECORP TESTING"), "file.download_statement_of");
  assert.ok(!/ramesh|kumar/.test(slot("Download Ramesh Kumar's return")), slot("Download Ramesh Kumar's return"));
  assert.equal(slot("Get challan ab12"), "file.get_challan");
  assert.ok(!/ramesh|kumar|pune/.test(slot("Return of Ramesh  Kumar,Pune")), slot("Return of Ramesh  Kumar,Pune"));
  assert.equal(slot("Return of Ramesh  Kumar,Pune"), "file.return_of");
  assert.equal(slotHoldsValue("file.download_statement_of_fakecorp_testing", user), true, "an old slot with the value is refused");
  assert.equal(slotHoldsValue("file.get_challan_ab12", user), true);
  assert.equal(slotHoldsValue("file.download_statement_of", user), false, "creation and check agree: a made slot passes");
  assert.equal(slotHoldsValue("file.get_challan", user), false);
});

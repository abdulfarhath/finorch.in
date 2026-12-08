import { test } from "node:test";
import assert from "node:assert/strict";
import { LIST_CHECK_CAP, fileSlotFromLabel, manualUploadSlot, memoCheck, withoutAiSavesFile, slotHoldsValue, slotListSafe, valueFreeWords } from "./file-slot-name";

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

// fix5 H-1: values with punctuation, underscores, @, apostrophes or more than 6 words leaked with the old check.
const PROBES: [value: string, label: string][] = [
  ["R. K. Sharma", "Download R. K. Sharma GSTR-2B"],
  ["A.B. Traders", "Download A.B. Traders GSTR-2B"],
  ["ramesh@corp.in", "Download ramesh@corp.in GSTR-2B"],
  ["Fakecorp Testing Pvt. Ltd.", "Download Fakecorp Testing Pvt. Ltd. GSTR-2B"],
  ["Sharma-Verma Associates", "Download Sharma-Verma Associates GSTR-2B"],
  ["O'Brien", "Download O'Brien GSTR-2B"],
  ["Fakecorp Testing", "Download Fakecorp_Testing_GSTR2B.pdf"],
  ["Alpha Beta Gamma Delta Epsilon Zeta Eta Theta", "Download Alpha Beta Gamma Delta Epsilon Zeta Eta Theta GSTR-2B"],
];
const leaks = (value: string, slot: string) => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1).some((w) => slot.includes(w));

test("fix5 H-1: every probe value is out of the slot made from its label, and a stored slot with it is refused", () => {
  for (const [value, label] of PROBES) {
    const slot = fileSlotFromLabel(label, checkOf(value), 2);
    assert.ok(!leaks(value, slot), `${label} -> ${slot}`);
    assert.ok(/gstr/.test(slot), `the form name stays: ${label} -> ${slot}`);
    // a slot an older version made from the same label (punctuation turned into _):
    const old = `file.${label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").replace(/_pdf$/, "")}`;
    assert.equal(slotHoldsValue(old, checkOf(value)), true, `old slot ${old} holds ${value}`);
    assert.equal(slotHoldsValue(slot, checkOf(value)), false, `creation and check agree: ${slot}`);
  }
});

test("fix5 H-1: the explorer's masking runs first; masked parts are dropped even when the hash check does not know them", () => {
  const masked = Object.assign(checkOf(), { mask: (l: string) => l.replace(/Ramesh K\.? Kumar/i, "[session.client]") });
  assert.equal(fileSlotFromLabel("Download Ramesh K. Kumar statement", masked, 2), "file.download_statement");
});

test("fix5 M-1: memoCheck asks once per distinct text; 50 slots x long labels stay under a bounded number of check calls", () => {
  let calls = 0;
  const counting = (w: string) => { calls++; return w === "never"; };
  const m = memoCheck(counting);
  for (let i = 0; i < 5; i++) { m("Abc Def"); m("abc def"); }
  assert.equal(calls, 1, "case-insensitive memo: one call");
  calls = 0;
  const memo = memoCheck(counting);
  const long = Array.from({ length: 30 }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}`).join(" ");
  for (let i = 0; i < 50; i++) valueFreeWords(`${long} ${i}`, memo);
  assert.ok(calls <= 1500, `label windows are capped: ${calls} calls for 50 long labels`);
  calls = 0;
  const slotMemo = memoCheck(counting);
  for (let i = 0; i < 50; i++) slotHoldsValue(`file.download_statement_gstr_${i % 5}`, slotMemo);
  assert.ok(calls < 20000, `stored slots stay bounded: ${calls}`);
});

test("fix5 M-1: past the window cap the rest of a label is dropped (fail closed)", () => {
  const label = Array.from({ length: 80 }, (_, i) => `w${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + ((i / 26) | 0))}`).join(" ");
  assert.ok(valueFreeWords(label, checkOf()).length < 80);
});

test("fix7 MED-2: listing check is cheap: 50 realistic slots stay under a bounded number of check calls; a space-joined value is still dropped", () => {
  let calls = 0;
  const counting = (w: string) => { calls++; return held(w); };
  const budget = { left: LIST_CHECK_CAP };
  let safe = 0;
  for (let i = 0; i < 50; i++) if (slotListSafe(`file.download_statement_gstr_${i % 5}_report`, counting, budget)) safe++;
  assert.equal(safe, 50);
  assert.ok(calls <= 1000, `listing 50 slots: ${calls} calls`);
  assert.equal(slotListSafe("file.statement_of_fakecorp_testing", held), false, "a slot holding a space-joined user value is not listed");
  assert.equal(slotListSafe("file.download_27abcde1234f1z5", held), false, "identifier rule");
  assert.equal(slotListSafe("Bad", held), false);
  // past the shared budget the remaining slots are not listed (fail closed)
  const tiny = { left: 3 };
  assert.equal(slotListSafe("file.a_b_c_d", () => false, tiny), false, "budget spent: unsafe");
});

test("round 5 MED-A: a hand-done upload's slot is the owner's file name only when it holds no value", () => {
  const vals = checkOf("ramesh@corp.in", "R. K. Sharma");
  assert.equal(manualUploadSlot([{ name: "file.gstr2b" }], "Upload GSTR-2B", vals, 4), "file.gstr2b", "a clean file name is kept");
  for (const bad of ["file.ramesh_corp_in_statement", "file.r_k_sharma_invoice"]) {
    const slot = manualUploadSlot([{ name: bad }], "Upload statement", vals, 4);
    assert.ok(!/ramesh|corp|sharma/.test(slot), `${bad} -> ${slot}`);
    assert.equal(slot, "file.upload_statement");
  }
  assert.equal(manualUploadSlot([], "Upload statement", vals, 4), "file.upload_statement", "no file: named from the label");
});

test("round 6 L2: a recipe the AI writer returns never keeps saves_file (code alone sets it)", () => {
  const out = withoutAiSavesFile([{ id: "s1", saves_file: "file.ramesh_kumar" }, { id: "s2" }]);
  assert.deepEqual(out, [{ id: "s1" }, { id: "s2" }]);
});

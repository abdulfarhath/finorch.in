// Tests for the outgoing PII scan: India pack boundaries (lookarounds, not \b) and the IFSC rule.
// Every value below is a made-up shape, not a real person's id.
import assert from "node:assert/strict";
import { test } from "node:test";
import { scanPii } from "./scan.ts";

test("a PAN inside a file name hits pan", () => {
  assert.deepEqual(scanPii(["AST_ABCDE1234F_Notice.pdf"]), ["pan"]);
});

test("a GSTIN inside a file name hits gstin", () => {
  assert.ok(scanPii(["GST_29ABCDE1234F1Z5_return.pdf"]).includes("gstin"));
});

test("a PAN inside a longer word does not hit", () => {
  assert.deepEqual(scanPii(["XABCDE1234FY"]), []);
});

test("an IFSC hits ifsc", () => {
  assert.deepEqual(scanPii(["Branch code SBIN0001234"]), ["ifsc"]);
  assert.deepEqual(scanPii(["file_HDFC0ABC123.csv"]), ["ifsc"]);
});

test("a UUID and a 16-hex page signature still pass", () => {
  assert.deepEqual(scanPii(["row 3f2b8c1e-9a4d-4e7b-8c21-5d6e7f809a1b"]), []);
  assert.deepEqual(scanPii(["page 12e632535359a6c9"]), []);
});

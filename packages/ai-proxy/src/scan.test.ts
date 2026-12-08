// Tests for the outgoing PII scan: India pack boundaries (lookarounds, not \b), the IFSC rule and the G4 checks
// (PAN entity character, GSTIN check character, Aadhaar Verhoeff, context words).
// Every value below is a made-up shape, not a real person's id. Check characters are computed here.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CANARY, gstinCheckChar, verhoeffCheckDigit } from "@orchesh/shared";
import { findPii, maskPii, maskRequest, scanPii, strings } from "./scan.ts";

/** Synthetic PAN with a valid entity character (4th = P) and one with an invalid one (4th = D). */
const PAN_OK = "ABCPE1234F";
const PAN_BAD_ENTITY = "ABCDE1234F";
/** Synthetic GSTIN with a correct check character, and the same with a wrong one. */
const GST14 = `29${PAN_OK}1Z`;
const GSTIN_OK = GST14 + gstinCheckChar(GST14);
const GSTIN_BAD = GST14 + (gstinCheckChar(GST14) === "5" ? "6" : "5");
/** Same, but its PAN part has an invalid entity character too. */
const GST14_BAD_PAN = `29${PAN_BAD_ENTITY}1Z`;
const GSTIN_BAD_ALL = GST14_BAD_PAN + (gstinCheckChar(GST14_BAD_PAN) === "5" ? "6" : "5");
/** Synthetic 12-digit numbers: one passing Verhoeff, one failing it. */
const AADHAAR_OK = "23456789012" + verhoeffCheckDigit("23456789012");
const AADHAAR_BAD = "23456789012" + String((Number(verhoeffCheckDigit("23456789012")) + 1) % 10);
const spaced = (n: string) => `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`;

test("a PAN inside a file name hits pan", () => {
  assert.deepEqual(scanPii([`AST_${PAN_OK}_Notice.pdf`]), ["pan"]);
});

test("a GSTIN inside a file name hits gstin", () => {
  assert.ok(scanPii([`GST_${GSTIN_OK}_return.pdf`]).includes("gstin"));
});

test("a PAN inside a longer word does not hit", () => {
  assert.deepEqual(scanPii([`X${PAN_OK}Y`]), []);
});

test("an IFSC hits ifsc", () => {
  assert.deepEqual(scanPii(["Branch code SBIN0001234"]), ["ifsc"]);
  assert.deepEqual(scanPii(["file_HDFC0ABC123.csv"]), ["ifsc"]);
});

test("a UUID and a 16-hex page signature still pass", () => {
  assert.deepEqual(scanPii(["row 3f2b8c1e-9a4d-4e7b-8c21-5d6e7f809a1b"]), []);
  assert.deepEqual(scanPii(["page 12e632535359a6c9"]), []);
});

// ── G4: PAN entity character ──

test("G4 pan: a PAN shape whose 4th character is not an entity type passes when no context word is near", () => {
  assert.deepEqual(scanPii([`ref ${PAN_BAD_ENTITY} done`]), []);
  assert.deepEqual(scanPii(["code ABCDX9999Z in the build"]), []);
});

test("G4 pan: every entity character hits", () => {
  for (const c of "PCHFATBLJG") assert.deepEqual(scanPii([`ref ABC${c}E1234F`]), ["pan"], c);
});

test("G4 pan: a bad entity character next to a PAN context word still hits (fail closed)", () => {
  assert.deepEqual(scanPii([`my PAN is ${PAN_BAD_ENTITY}`]), ["pan"]);
  assert.deepEqual(scanPii([`permanent account number: ${PAN_BAD_ENTITY}`]), ["pan"]);
  assert.deepEqual(scanPii([`pan_no=${PAN_BAD_ENTITY.toLowerCase()}`]), ["pan"]);
});

test("G4 pan: a context word further than 30 characters away does not count", () => {
  assert.deepEqual(scanPii([`pan ${"x".repeat(40)} ${PAN_BAD_ENTITY}`]), []);
});

test("G4 pan: 'pan' inside another word is not a context word", () => {
  assert.deepEqual(scanPii([`company ${PAN_BAD_ENTITY}`]), []);
});

// ── G4: GSTIN check character ──

test("G4 gstin: a correct check character hits without context", () => {
  assert.deepEqual(scanPii([`ref ${GSTIN_OK}`]), ["gstin"]);
  assert.deepEqual(scanPii([`ref ${GSTIN_OK.toLowerCase()}`]), ["gstin"]);
});

test("G4 gstin: a wrong check character with a GST context word still hits", () => {
  assert.deepEqual(scanPii([`GSTIN ${GSTIN_BAD}`]), ["gstin"]);
  assert.deepEqual(scanPii([`gst no: ${GSTIN_BAD}`]), ["gstin"]);
});

test("G4 gstin: a wrong check character, no context: the PAN inside it is judged as a PAN", () => {
  assert.deepEqual(scanPii([`ref ${GSTIN_BAD}`]), ["pan"]);
  assert.deepEqual(scanPii([`ref ${GSTIN_BAD_ALL}`]), []);
  assert.deepEqual(scanPii([`PAN inside ${GSTIN_BAD_ALL}`]), ["pan"]);
});

// ── G4: Aadhaar Verhoeff ──

test("G4 aadhaar: a 12-digit run passing Verhoeff is aadhaar (and still account)", () => {
  const hits = scanPii([`id ${AADHAAR_OK}`]);
  assert.ok(hits.includes("aadhaar"));
  assert.ok(hits.includes("account"));
  assert.deepEqual(scanPii([`id ${spaced(AADHAAR_OK)}`]), ["aadhaar"]);
});

test("G4 aadhaar: a 12-digit run failing Verhoeff, no context, is not aadhaar but still blocks as account", () => {
  assert.deepEqual(scanPii([`ref ${AADHAAR_BAD}`]), ["account"]);
});

test("G4 aadhaar: a grouped run failing Verhoeff, no context, still blocks as account (fail closed)", () => {
  assert.deepEqual(scanPii([`type ${spaced(AADHAAR_BAD)}`]), ["account"]);
  assert.deepEqual(scanPii([`type ${spaced(AADHAAR_BAD).replace(/ /g, "-")}`]), ["account"]);
});

test("G4 aadhaar: a context word makes a failing run aadhaar", () => {
  for (const w of ["aadhaar", "Aadhar", "UID", "uidai"]) {
    assert.ok(scanPii([`${w}: ${spaced(AADHAAR_BAD)}`]).includes("aadhaar"), w);
  }
  assert.ok(!scanPii([`fluid ${spaced(AADHAAR_BAD)}`]).includes("aadhaar"), "uid inside a word is not context");
});

test("G4 aadhaar: a number starting with 0 or 1 is never aadhaar", () => {
  assert.ok(!scanPii(["aadhaar 1234 5678 9012"]).includes("aadhaar"));
});

// ── unchanged checks ──

test("mobile, email and account checks are unchanged", () => {
  assert.ok(scanPii(["call 9876543210"]).includes("mobile"));
  assert.deepEqual(scanPii(["mail someone@example.invalid"]), ["email"]);
  assert.deepEqual(scanPii(["acct 123456789"]), ["account"]);
});

test("a canary value hits canary even when its shape check fails", () => {
  // M11.1: canary Aadhaars now pass Verhoeff, so the shape check is made to fail by a 13th digit around the canary.
  const hits = scanPii([`value ${CANARY.CANARY_AADHAAR_1}7`]);
  assert.ok(hits.includes("canary"));
  assert.ok(!hits.includes("aadhaar"), "the aadhaar shape check failed");
});

// ── findPii / maskPii use the same judges ──

test("findPii: kinds follow the checks; a gstin with a bad check and a good PAN part is masked as pan", () => {
  assert.deepEqual(findPii(`a ${GSTIN_OK} b`).map((f) => f.kind), ["gstin"]);
  assert.deepEqual(findPii(`a ${GSTIN_BAD} b`).map((f) => f.kind), ["pan"]);
  assert.deepEqual(findPii(`ref ${AADHAAR_BAD}`).map((f) => f.kind), ["account"]);
  assert.deepEqual(findPii(`my aadhaar is ${spaced(AADHAAR_BAD)}`).map((f) => f.kind), ["aadhaar"]);
  assert.equal(maskPii(`x ${PAN_BAD_ENTITY} y`, (k) => `[${k}]`), `x ${PAN_BAD_ENTITY} y`);
  assert.equal(maskPii(`my PAN is ${PAN_BAD_ENTITY}`, (k) => `[${k}]`), "my PAN is [pan]");
});

test("context words keep their distance when a machine id sits between", () => {
  const uuid = "3f2b8c1e-9a4d-4e7b-8c21-5d6e7f809a1b";
  assert.deepEqual(scanPii([`pan ${uuid} ${PAN_BAD_ENTITY}`]), []);
});

// CORE3-A2 (plan row 9): an outgoing request is masked, not refused.
test("maskRequest masks a long number and an email in system and user text; assistant turns stay", () => {
  const { params, masked } = maskRequest({
    system: "rules",
    messages: [
      { role: "user", content: "order 482190635712 mail a.b@example.com" },
      { role: "assistant", content: [{ type: "thinking", signature: "123456789012345" }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ref 9876543210123" }] },
    ],
  });
  const text = JSON.stringify(params.messages);
  assert.ok(masked >= 3);
  assert.ok(text.includes("[number]") && text.includes("[email]"));
  assert.ok(!text.includes("482190635712") && !text.includes("9876543210123"));
  assert.ok(text.includes("123456789012345"), "the signature in an assistant turn is untouched");
  assert.deepEqual(scanPii([text.replace("123456789012345", "x")]), [], "nothing left to block");
});

test("a canary is never sent: masked when it has a PII shape, else the scan still refuses it", () => {
  for (const c of [CANARY.CANARY_NAME_1, CANARY.CANARY_PAN_1, CANARY.CANARY_ACCOUNT_1]) {
    const text = JSON.stringify(maskRequest({ messages: [{ role: "user", content: `value ${c}` }] }).params);
    assert.ok(!text.includes(c) || scanPii([text]).includes("canary"), c);
  }
  const name = JSON.stringify(maskRequest({ messages: [{ role: "user", content: CANARY.CANARY_NAME_1 }] }).params);
  assert.ok(scanPii([name]).includes("canary"), "a name canary has no PII shape: it stays and the scan refuses");
});

test("L6: only an image block of messages[].content is skipped; type:image elsewhere is still scanned", () => {
  const secret = "ABCPE1234F is the PAN";
  const img = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo" } };
  const ok = [...strings({ system: "s", messages: [{ role: "user", content: [{ type: "text", text: "hi" }, img] }] })];
  assert.ok(!ok.some((x) => x.includes("iVBOR")), "a message image block is skipped");
  assert.ok(ok.includes("hi"));
  for (const bad of [
    { system: [{ type: "image", text: secret }], messages: [] },
    { messages: [{ role: "user", content: [{ type: "tool_result", content: [{ type: "text", text: "x" }], extra: { type: "image", text: secret } }] }] },
    { messages: [{ role: "user", content: [{ type: "image", text: "ok" }, { type: "text", text: secret }] }] },
    { tools: [{ type: "image", description: secret }], messages: [{ role: "user", content: "x" }] },
    { type: "image", text: secret },
  ]) assert.ok([...strings(bad)].some((x) => x.includes(secret)), JSON.stringify(bad).slice(0, 60));
});

// Tests for the India id validators (G4): PAN entity character, GSTIN check character, Aadhaar Verhoeff.
// Every value is a made-up shape, not a real person's id. Check characters are computed here.
import assert from "node:assert/strict";
import { test } from "node:test";
import { gstinCheckChar, PAN_ENTITY_CHARS, panEntityValid, zAadhaar, zGstin, zPan } from "./validators.ts";
import { verhoeffCheckDigit, verhoeffValid } from "./verhoeff.ts";

const ok = (s: { safeParse: (v: unknown) => { success: boolean } }, v: string) => s.safeParse(v).success;

test("zPan: the 4th character must be an entity type", () => {
  for (const c of PAN_ENTITY_CHARS) assert.ok(ok(zPan, `ABC${c}E1234F`), c);
  for (const c of "DEIKMNOQRSUVWXYZ") assert.equal(ok(zPan, `ABC${c}E1234F`), false, c);
});

test("zPan: shape still checked", () => {
  assert.equal(ok(zPan, "ABCPE1234"), false);
  assert.equal(ok(zPan, "abcpe1234f"), false);
  assert.equal(ok(zPan, "ABCP11234F"), false);
});

test("panEntityValid reads the 4th character in any case", () => {
  assert.ok(panEntityValid("abcpe1234f"));
  assert.equal(panEntityValid("abcde1234f"), false);
});

test("zGstin: correct check character passes, a wrong one fails", () => {
  const first14 = "29ABCPE1234F1Z";
  const good = first14 + gstinCheckChar(first14);
  assert.ok(ok(zGstin, good));
  const wrong = first14 + (good.endsWith("5") ? "6" : "5");
  assert.equal(ok(zGstin, wrong), false);
});

test("verhoeff: known test vector 236 -> 3", () => {
  assert.equal(verhoeffCheckDigit("236"), "3");
  assert.ok(verhoeffValid("2363"));
  assert.equal(verhoeffValid("2364"), false);
  assert.equal(verhoeffValid(""), false);
  assert.equal(verhoeffValid("23a3"), false);
});

test("verhoeff: a computed check digit always validates, any other digit never does", () => {
  for (const base of ["23456789012", "98765432101", "50000000000", "71717171717"]) {
    const d = verhoeffCheckDigit(base);
    assert.ok(verhoeffValid(base + d), base);
    for (let x = 0; x < 10; x++) if (String(x) !== d) assert.equal(verhoeffValid(base + x), false, `${base}${x}`);
  }
});

test("zAadhaar: 12 digits, first 2-9, Verhoeff check digit last", () => {
  const good = "23456789012" + verhoeffCheckDigit("23456789012");
  assert.ok(ok(zAadhaar, good));
  const bad = "23456789012" + String((Number(good.at(-1)) + 1) % 10);
  assert.equal(ok(zAadhaar, bad), false, "checksum");
  const one = "12345678901" + verhoeffCheckDigit("12345678901");
  assert.equal(ok(zAadhaar, one), false, "first digit 1");
  const zero = "02345678901" + verhoeffCheckDigit("02345678901");
  assert.equal(ok(zAadhaar, zero), false, "first digit 0");
  assert.equal(ok(zAadhaar, `${good.slice(0, 4)} ${good.slice(4, 8)} ${good.slice(8)}`), false, "spaces");
  assert.equal(ok(zAadhaar, good.slice(0, 11)), false, "11 digits");
});

test("M11.1: every synthetic Aadhaar (canary, promoters, signatory, simulator clients 6-20) passes zAadhaar", async () => {
  const { CANARY, CANARY_CLIENTS, CANARY_SIM_CLIENTS } = await import("./canary.ts");
  const all = [
    ...Object.entries(CANARY).filter(([k]) => k.startsWith("CANARY_AADHAAR_")).map(([, v]) => v),
    ...[...CANARY_CLIENTS, ...CANARY_SIM_CLIENTS].flatMap((c) =>
      Object.entries(c).filter(([k]) => /(^|\.)aadhaar$/.test(k)).map(([, v]) => v as string)),
  ];
  assert.ok(all.length >= 20 + 5, `found ${all.length}`);
  for (const v of all) assert.ok(ok(zAadhaar, v), v);
});

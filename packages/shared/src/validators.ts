/** Format validators for Indian identifiers. Shape checks only; no lookups. */
import { z } from "zod";
import { verhoeffValid } from "./verhoeff.ts";

const B36 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** GSTIN check character: mod-36 over the first 14 chars, weights 1,2,1,2,... */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = B36.indexOf(first14[i]!) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return B36[(36 - (sum % 36)) % 36]!;
}

/**
 * PAN 4th character: the holder's entity type (P person, C company, H HUF, F firm / LLP, A AOP, T trust,
 * B BOI, L local authority, J artificial juridical person, G government).
 */
export const PAN_ENTITY_CHARS = "PCHFATBLJG";
export const panEntityValid = (pan: string): boolean => PAN_ENTITY_CHARS.includes(pan.charAt(3).toUpperCase());
export const zPan = z
  .string()
  .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "invalid PAN")
  .refine(panEntityValid, "PAN 4th character is not an entity type");
export const zGstin = z
  .string()
  .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "invalid GSTIN")
  .refine((g) => gstinCheckChar(g.slice(0, 14)) === g[14], "GSTIN checksum mismatch");
/** Aadhaar: 12 digits, the first 2-9, the last the Verhoeff check digit. Digits only (no spaces). */
export const zAadhaar = z
  .string()
  .regex(/^[2-9][0-9]{11}$/, "invalid Aadhaar")
  .refine(verhoeffValid, "Aadhaar checksum mismatch");
export const zIfsc = z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "invalid IFSC");
export const zPin = z.string().regex(/^[1-9][0-9]{5}$/, "invalid PIN");
export const zMobile = z.string().regex(/^[6-9][0-9]{9}$/, "invalid mobile");
export const zEmail = z.email("invalid email");
/** TAN: 4 letters, 5 digits, 1 letter (FX4.5). */
export const zTan = z.string().regex(/^[A-Z]{4}[0-9]{5}[A-Z]$/, "invalid TAN");
/** CIN: listed/unlisted, industry code, state, year, company type, number (21 chars). */
export const zCin = z.string().regex(/^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/, "invalid CIN");
/** DIN: 8 digits. */
export const zDin = z.string().regex(/^[0-9]{8}$/, "invalid DIN");

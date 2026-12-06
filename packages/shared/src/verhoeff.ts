/**
 * Verhoeff check digit (used by Aadhaar: the 12th digit is the Verhoeff check of the first 11).
 * Shared by validators.ts (zAadhaar), the outgoing PII scan (packages/ai-proxy scan.ts) and tests.
 */

/** d(j, k): multiplication table of the dihedral group D5. */
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
] as const;

/** p(i, n): permutation applied to the digit at position i (counted from the right). */
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 0, 7, 8, 6],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
] as const;

/** Inverse in D5, for computing a check digit. */
const INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9] as const;

const digitsOnly = (s: string) => /^[0-9]+$/.test(s);

/** True when a digit string (check digit last) passes Verhoeff. Not digits or empty: false. */
export function verhoeffValid(num: string): boolean {
  if (!digitsOnly(num)) return false;
  let c = 0;
  for (let i = 0; i < num.length; i++) c = D[c]![P[i % 8]![Number(num[num.length - 1 - i])]!]!;
  return c === 0;
}

/** The Verhoeff check digit to append to a digit string. Throws on a non-digit input. */
export function verhoeffCheckDigit(num: string): string {
  if (!digitsOnly(num)) throw new Error("verhoeffCheckDigit: digits only");
  let c = 0;
  for (let i = 0; i < num.length; i++) c = D[c]![P[(i + 1) % 8]![Number(num[num.length - 1 - i])]!]!;
  return String(INV[c]);
}

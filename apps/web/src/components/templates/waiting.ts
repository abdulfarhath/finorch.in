/**
 * M9 H5: words for a run that waits for the user. A separate file: handoff.ts is copied as is into the extension
 * (apps/extension/src/handoff-words.ts, checked equal by a test). M12 J5: the hand-off card says one full sentence
 * ("Type the captcha in the GST portal."), so this short "waiting for you: …" form has its own small table.
 */
import { isSendSite, siteName } from "./handoff";

const WAIT: Record<string, (s: string) => string> = {
  LOGIN: (s) => `sign in to ${s}`,
  OTP: (s) => `enter the code on ${s}`,
  AADHAAR: (s) => `enter the Aadhaar OTP on ${s}`,
  AADHAAR_OTP: (s) => `enter the Aadhaar OTP on ${s}`,
  CAPTCHA: (s) => `fill the captcha on ${s}`,
  PAYMENT: (s) => `pay on ${s}`,
  DSC: (s) => `sign with your DSC on ${s}`,
  EVC: (s) => `verify with EVC on ${s}`,
  GSK: () => "finish the GSK visit step",
  GSK_VISIT: () => "finish the GSK visit step",
  REVIEW: (s) => `check the fields on ${s}`,
};

/**
 * M9 H5 (owner, 6 Dec: the panel said "Step 3 of about 10" while the run waited for a value): what a waiting run
 * waits for, from the same words as the hand-off card: "a value" (the order box answers it), the gate's action
 * ("press Send on WhatsApp", "sign in to WhatsApp"), "check the fields" (field review), else "a step". Never a value.
 */
export function waitingWhat(p: { ask?: boolean; gate?: string | null; site?: string | null; review?: boolean }): string {
  if (p.ask) return "a value";
  if (p.review) return "check the fields";
  if (!p.gate || p.gate === "OTHER") return "a step";
  const s = siteName(p.site);
  if (p.gate === "SUBMIT") return isSendSite(p.site) ? `press Send on ${s}` : `submit on ${s}`;
  return WAIT[p.gate]?.(s) ?? "a step";
}

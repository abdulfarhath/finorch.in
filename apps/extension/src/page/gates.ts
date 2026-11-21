// B5.5 gate detector (R1). Pure TS over the value-blind snapshot (labels, roles, states, secret flag,
// static text): no DOM, no chrome.*, so the service worker or the server can call it.
// Every gate it finds is done by the human, at every autonomy level.
import { type GateKind, zGateKind } from "@orchesh/shared";
import type { SnapEl, Snapshot } from "@orchesh/snapshot";

export interface DetectedGate {
  kind: GateKind;
  /** Snapshot ids of the elements that show the gate (controls first, then matching headings and text). */
  elementIds: number[];
}

const K = zGateKind.enum;

// Most specific first: an element belongs to the first rule its label matches
// ("Submit with DSC" is DSC, "Aadhaar OTP" is AADHAAR, "Sign In" is LOGIN, a bare "Submit" is SUBMIT).
// English + common Indian portal wording (GST, income tax, MCA).
// shortcut: keyword rules on labels only — upgrade: per-site gate rules learned from Teach recordings (skill `gates` file)
const RULES: readonly { kind: GateKind; re: RegExp }[] = [
  { kind: K.AADHAAR, re: /\b(aadhaa?r|uidai|e-?kyc|e-?sign(ature)?)\b/i },
  { kind: K.GSK, re: /\b(gsk|gst suvidha kendra|suvidha kendra|biometric)\b/i },
  { kind: K.EVC, re: /\b(evc|electronic verification code|e-?verify|e-?verification)\b/i },
  { kind: K.DSC, re: /\b(dsc|digital signature|class [23] certificate|em-?signer|sign(?![ -]?(in|up|out|ed)\b))\b/i },
  { kind: K.OTP, re: /\b(otp|one[- ]time (password|passcode|pin)|verification code)\b/i },
  { kind: K.CAPTCHA, re: /(captcha|characters (shown|in the (image|picture))|security code|type the (text|code) (shown|in))/i },
  { kind: K.PAYMENT, re: /\b(pay|pay now|make payment|proceed to pay(ment)?|e-?payment|net ?banking|upi|debit card|credit card|payment gateway)\b/i },
  { kind: K.LOGIN, re: /\b(log ?in|sign[ -]?in)\b/i },
  { kind: K.SUBMIT, re: /\b(submit|final submission|file (now|return|form)|proceed to file)\b/i },
];

// A control on the page opens a gate; headings and static text only add context to a gate already open
// (a portal shows "Login" or "Payment" in its menu text on every page).
const CONTROLS = new Set<SnapEl["role"]>(["button", "link", "checkbox", "radio", "tab", "textbox"]);
const CONTEXT = new Set<SnapEl["role"]>(["heading", "text", "error"]);
// A non-secret textbox opens only a login, captcha or OTP gate; other textboxes are normal fields the resolver fills.
const TEXTBOX_KINDS = new Set<GateKind>([K.LOGIN, K.CAPTCHA, K.OTP]);
// Login fields (textbox only: a "Change password" link on a signed-in page is not a gate).
const LOGIN_FIELD = /\b(user ?name|user ?id|login id|password|passcode)\b/i;

const kindOf = (label: string) => RULES.find((r) => r.re.test(label))?.kind;

function controlKind(el: SnapEl): GateKind | undefined {
  if (el.state === "disabled") return undefined; // not actionable yet; it opens when the page enables it
  const kind = kindOf(el.label ?? "");
  if (el.secret) return kind ?? K.LOGIN; // password / OTP / captcha input (V6); unnamed secret = password
  if (el.role === "textbox") return kind && TEXTBOX_KINDS.has(kind) ? kind : LOGIN_FIELD.test(el.label ?? "") ? K.LOGIN : undefined;
  return kind;
}

/** Gates shown on this page, in rule order. Empty = no gate. */
export function detectGates(snapshot: Snapshot): DetectedGate[] {
  const found = new Map<GateKind, number[]>();
  for (const el of snapshot.els) {
    if (!CONTROLS.has(el.role)) continue;
    const kind = controlKind(el);
    if (kind) found.set(kind, [...(found.get(kind) ?? []), el.id]);
  }
  for (const el of snapshot.els) {
    if (!CONTEXT.has(el.role) || !el.label) continue;
    const kind = kindOf(el.label);
    if (kind && found.has(kind)) found.get(kind)!.push(el.id);
  }
  return RULES.filter((r) => found.has(r.kind)).map((r) => ({ kind: r.kind, elementIds: found.get(r.kind)! }));
}

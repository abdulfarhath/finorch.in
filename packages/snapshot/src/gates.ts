// Gate rules (R1): the one rule set for "this control is part of a gate". Used by the extension gate detector
// (background.ts), the executor click/type guard (page/execute.ts), the Teach recorder and the resolver's act
// vetting (packages/resolver), so the three places cannot drift. Pure TS over the value-blind snapshot
// (roles, labels, states, secret flag): no DOM, no chrome.*. Every gate is done by the human, always (R4).
import { type GateKind, zGateKind } from "@orchesh/shared";
import type { Role, SnapEl, Snapshot } from "./core.ts";

export interface DetectedGate {
  kind: GateKind;
  /** Snapshot ids of the elements that show the gate (controls first, then matching headings and text). */
  elementIds: number[];
}

export interface GateScan {
  /** Gates shown on this page, in rule order. Empty = no gate. */
  gates: DetectedGate[];
  /** Gate controls: snapshot id -> gate kind. Code never clicks, types into, selects or uploads to one of these. */
  controls: ReadonlyMap<number, GateKind>;
  /**
   * Captcha is the only gate and the page also has ordinary fields: code may fill those first, then the human
   * does the captcha and submits the form. The gate controls stay refused the whole time. M10 I5: also a login page
   * with an empty user name (or other ordinary text box): code fills it, then the human signs in.
   */
  fillFirst: boolean;
}

const K = zGateKind.enum;

// Most specific first: a label belongs to the first rule it matches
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
const kindOf = (label: string) => RULES.find((r) => r.re.test(label))?.kind;

// A non-secret textbox is a gate box only for these kinds; "Aadhaar Number" and the like are normal fields.
const TEXTBOX_KINDS = new Set<GateKind>([K.CAPTCHA, K.OTP, K.EVC]);
// Links and tabs never open a gate (a portal header shows "Login" / "Payment" on every page). Code still never
// clicks one that names an act of signing, paying or filing: old portals use <a> as the submit button.
const NAV_GUARDED = new Set<GateKind>([K.AADHAAR, K.GSK, K.EVC, K.DSC, K.PAYMENT, K.SUBMIT]);
const PASSWORD = /\b(password|passcode)\b/i;
const USERNAME = /\b(user ?name|user ?id|login id)\b/i;
// "Send" on a mail / message form is the final submit of that task (R4): code never clicks it. It guards only (no
// gate opens while the form is still being filled); a click on it by the AI or a recipe becomes the user's turn.
const SEND = /^\s*send\b/i;
/** Longer checkbox / radio labels are content rows, not gate controls. */
const CHOICE_LABEL_MAX = 60;
const DECLARATION = /\b(hereby|solemnly|declare|declaration|undertake|undertaking)\b/i;
const CERTIFICATE = /\bcertificate\b/i;
const FIELDS = new Set<Role>(["textbox", "combobox", "checkbox", "radio", "file"]);
const CONTEXT = new Set<Role>(["heading", "text", "error"]);

/**
 * The gate kind of one control from its own role and label, without the page. `opens` = it is a gate signal:
 * the page has a gate when it is there. Not `opens` = guarded only (code does not act on it, no gate opens).
 */
export function gateOfControl(role: Role, label: string, secret = false): { kind: GateKind; opens: boolean } | undefined {
  const kind = kindOf(label);
  if (secret) return { kind: kind ?? K.LOGIN, opens: true }; // password / OTP / captcha input (V6); unnamed secret = password
  if (role === "textbox") {
    if (kind && TEXTBOX_KINDS.has(kind)) return { kind, opens: true };
    return PASSWORD.test(label) ? { kind: K.LOGIN, opens: true } : undefined;
  }
  // A checkbox / radio with a long label is a row of content (Gmail names each inbox row's checkbox with the mail's
  // sender and subject: "… Submit your talk …"). A gate word in such a label is content, not a gate.
  if ((role === "checkbox" || role === "radio") && label.length > CHOICE_LABEL_MAX && !DECLARATION.test(label)) return undefined;
  if (role === "button" || role === "checkbox" || role === "radio") {
    // A "Login" button alone is not a gate: a login gate needs a login field (see scanGates).
    if (kind && kind !== K.LOGIN) return { kind, opens: true };
    if (!kind && role === "button" && SEND.test(label)) return { kind: K.SUBMIT, opens: false };
    // The declaration before filing is the human's to tick; it guards the page's buttons but opens no gate.
    return role === "checkbox" && DECLARATION.test(label) ? { kind: K.SUBMIT, opens: false } : undefined;
  }
  if (role === "link" || role === "tab") return kind && NAV_GUARDED.has(kind) ? { kind, opens: false } : undefined;
  return undefined;
}

/** Gates and gate controls of one page. */
export function scanGates(snapshot: Snapshot): GateScan {
  const controls = new Map<number, GateKind>();
  const found = new Map<GateKind, number[]>();
  const open = (kind: GateKind, el: SnapEl) => {
    controls.set(el.id, kind);
    found.set(kind, [...(found.get(kind) ?? []), el.id]);
  };
  // Disabled controls are not actionable yet; they count when the page enables them.
  const live = snapshot.els.filter((e) => e.state !== "disabled");
  let declaration = false;

  for (const el of live) {
    const g = gateOfControl(el.role, el.label ?? "", el.secret);
    // An icon-only control named by an inner icon's alt / title guards only (R4 still: code never acts on it; a
    // click on it by the AI opens the gate). Gmail and other apps carry such tooltips on plain pages. A list row
    // (a WhatsApp chat "Amazon Pay") is named by user content: it guards only too.
    if (g?.opens && !el.icon && !el.row) open(g.kind, el);
    else if (g) {
      controls.set(el.id, g.kind);
      declaration ||= el.role === "checkbox" && !g.opens;
    }
  }
  // Login: a password field (above), or a user name field together with a login button. A link is never enough.
  const users = live.filter((e) => e.role === "textbox" && !e.secret && USERNAME.test(e.label ?? ""));
  const logins = live.filter((e) => e.role === "button" && !e.row && kindOf(e.label ?? "") === K.LOGIN);
  if (found.has(K.LOGIN) || (users.length > 0 && logins.length > 0)) for (const el of [...users, ...logins]) open(K.LOGIN, el);

  // On a page with a gate signal the rest of the gate is the human's too: every button ("Proceed", "Verify",
  // "Save & Continue" submit the gate form), every link or tab with a gate word, and the DSC certificate list.
  // On a page without one, "Proceed" and "Save & Continue" are ordinary buttons.
  if (found.size > 0 || declaration) {
    const first = RULES.find((r) => found.has(r.kind))?.kind ?? K.SUBMIT;
    for (const el of live) {
      if (controls.has(el.id)) continue;
      const kind = kindOf(el.label ?? "");
      const gate = el.role === "button" ? kind ?? first
        : el.role === "link" || el.role === "tab" ? kind
        : el.role === "combobox" && found.has(K.DSC) && CERTIFICATE.test(el.label ?? "") ? K.DSC
        : undefined;
      if (!gate) continue;
      if (found.has(gate)) open(gate, el);
      else controls.set(el.id, gate);
    }
  }
  // Headings and static text only add context to a gate already open.
  for (const el of snapshot.els) {
    if (!CONTEXT.has(el.role) || !el.label) continue;
    const kind = kindOf(el.label);
    if (kind && found.has(kind)) found.get(kind)!.push(el.id);
  }

  const gates = RULES.filter((r) => found.has(r.kind)).map((r) => ({ kind: r.kind, elementIds: found.get(r.kind)! }));
  const captchaFill = gates.length > 0 && gates.every((g) => g.kind === K.CAPTCHA) &&
    live.some((e) => FIELDS.has(e.role) && !e.secret && !controls.has(e.id));
  // M10 I5 (D-hands2): a login page (LOGIN, maybe with a captcha) whose user name or another ordinary text box is still
  // empty is filled first: the AI types the user name from a session value, then the gate opens (the password, the
  // captcha and every button stay the user's). Once nothing like that is empty, the gate opens as before.
  const typable = (e: SnapEl) => (e.role === "textbox" || e.role === "combobox") && !e.secret && e.state === "empty";
  const loginFill = found.has(K.LOGIN) && gates.every((g) => g.kind === K.LOGIN || g.kind === K.CAPTCHA) &&
    live.some((e) => typable(e) && (!controls.has(e.id) || users.includes(e)));
  if (loginFill) for (const u of users) if (typable(u)) controls.delete(u.id);
  return { gates, controls, fillFirst: captchaFill || loginFill };
}

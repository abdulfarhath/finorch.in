/**
 * Panel spec 3 + 4 (owner, 15 Dec 2026): the approval card (a stop-list step: header, 2-4 facts, [<act>] [Not now]) and the draft
 * card (a message to another person: To, subject, the full editable body, [Send] [Not now]). Code-built `text` cards (T6): the
 * words and the buttons come from code, never from the AI. Pure: no DB, no React (unit-tested in gate-cards.test.ts).
 *
 * Rules the cards carry:
 * - ONLY a press of the card's own button approves, and only the ONE step its gate id and page signature name. A typed "yes", a
 *   chip or a reaction never does (lib/controller/handle.ts refuses words; chat/actions.ts checks the page signature).
 * - PAYMENT, DSC and EVC are always the user's step: their card has no approve button (`act` absent, no approve_click). Owner
 *   15 Dec 2026 ("Switch it on"): its primary button is [Take control] (the tab is handed to the user, the agent's hands are off:
 *   apps/extension/src/control.ts) and [Not now]; once taken, [Hand back] asks the agent to read the tab again and check the step on
 *   the page before it is ticked (the user's own pay / sign / verify is never pressed by FINORCH).
 * - The card's state changes in place (lib/cards/gate-card-state.ts); its words per state are here (`stateLine`).
 */
import type { TemplateCardValue } from "../../components/templates/parse";
import type { ApprovalPart, DraftPart, GateCardState } from "../../components/templates/gate-card-schemas";
import type { TemplateAction } from "../../components/templates/actions";
import { isSendSite, siteName } from "../../components/templates/handoff"; // relative: node:test has no "@/" alias

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const one = (s: string) => s.replace(/\s+/g, " ").trim();

/** Plain words of both cards (short, one main button: TASTE.md). */
export const GATE_CARD_TERMS = {
  notNow: "Not now",
  send: "Send",
  /** A typed "yes" (or a chip) at an approval or draft card: words never press it. */
  pressCard: "To go ahead, press the button on the card. Typed words never press it.",
  /** The panel's [Yes] or the approval button at a draft card: only the draft card's Send sends a message. */
  draftOnly: "Press Send on the message card in the chat. Only that button sends it, with your edits.",
  /** The card was made for another page. */
  pageChanged: "The page changed since this card was made. Use the newest card.",
  onlyThis: "Lifts the stop for this one step only.",
  userStep: "This step is yours. FINORCH never pays or signs.",
  /** The user-step card's primary button (PAYMENT / DSC / EVC): the tab is the user's until Hand back. */
  takeControl: "Take control",
  handBack: "Hand back",
  /** D-cloudrun7: a DSC step met in the FINORCH live browser. */
  dscLive: "Your DSC token is on your own computer, so this step goes on in your Chrome.",
  useMyChrome: "Continue in my Chrome",
  dscLiveMoved: "Paused and moved to your Chrome. Open the task there and press Resume. FINORCH never signs.",
  /** A typed word, a chip or a reaction at a user-step card: only its own buttons act. */
  pressUserStep: "Press Take control on the card. Typed words never act on it.",
  draftEmpty: "The message is empty. Write it on the card, then press Send.",
} as const;

/** The primary button's words for a Send / Submit / File control (its own label decides). */
export function actWords(label: string | undefined): string {
  const l = one(label ?? "").toLowerCase();
  if (/\bsend\b/.test(l)) return "Send";
  if (/\b(e-?file|file|filing)\b/.test(l)) return "File it";
  return "Submit form";
}

/** The control's own words, clipped: "Submit", or "the submit button" for a control known by its key only. */
const buttonWords = (label: string | undefined) => clip(one(label ?? ""), 40) || "the submit button";

/** The gate kinds that are always the user's own step on the page (never approved, never pressed by FINORCH). */
export const USER_STEP_KINDS = ["PAYMENT", "DSC", "EVC"] as const;
export type UserStepKind = (typeof USER_STEP_KINDS)[number];
export const isUserStepKind = (k: string | null | undefined): k is UserStepKind => (USER_STEP_KINDS as readonly string[]).includes(k ?? "");

/** The act in the user's words, per kind ("pay", "sign", "verify"). */
const USER_ACT: Record<UserStepKind, { verb: string; none: string }> = {
  PAYMENT: { verb: "Pay", none: "Nothing was paid." },
  DSC: { verb: "Sign with your DSC", none: "Nothing was signed." },
  EVC: { verb: "Verify with EVC", none: "Nothing was verified." },
};

const USER_STEP: Record<UserStepKind, (site: string) => string> = {
  PAYMENT: (s) => `Your step: pay on ${s}`,
  DSC: (s) => `Your step: sign with your DSC on ${s}`,
  EVC: (s) => `Your step: verify with EVC on ${s}`,
};

export type ApprovalInput = {
  runId: string; gateId: string; pageSig: string;
  kind: ApprovalPart["kind"];
  /** The control a press clicks (interface text, never a value). */
  target?: { label?: string };
  site: string | null | undefined;
  /** The step number in the run (1-based), when known. */
  stepNo?: number;
  /** PAYMENT / DSC / EVC: what the page itself shows (kept interface text only, `userStepFacts`): amount, payee, document. */
  facts?: UserStepFacts;
  /** D-cloudrun7: the run is in the FINORCH live browser (a DSC card then offers the user's own Chrome). */
  live?: boolean;
};

/**
 * The approval card. SUBMIT: "Submit on <site>", facts, [<act>] (approve_click bound to this gate and page) and [Not now]
 * (reject_click). PAYMENT / DSC / EVC: "Your step: …", no approve button at all: FINORCH never pays or signs (R4).
 */
export function approvalCard(i: ApprovalInput): TemplateCardValue {
  const site = siteName(i.site);
  if (i.kind !== "SUBMIT") {
    const head = USER_STEP[i.kind](site);
    const f = i.facts ?? {};
    // 2-4 facts: the site, up to two the page shows (amount and payee; the document for DSC / EVC), and whose step it is.
    const shown = [
      f.amount ? `Amount: ${clip(f.amount, 40)}` : undefined,
      f.payee ? `To: ${clip(f.payee, 60)}` : undefined,
      f.document ? `Document: ${clip(f.document, 60)}` : undefined,
    ].filter((x): x is string => !!x).slice(0, 2);
    const live = i.live === true && i.kind === "DSC";
    const approval: ApprovalPart = {
      runId: i.runId, gateId: i.gateId, pageSig: i.pageSig, kind: i.kind, head: clip(head, 100),
      facts: [`Site: ${clip(site, 60)}`, ...shown, live ? GATE_CARD_TERMS.dscLive : GATE_CARD_TERMS.userStep].slice(0, 4), state: "open",
      ...(live ? { live: true as const } : {}),
    };
    return { t: "text", v: 1, data: { markdown: clip(head, 1200), approval, buttons: userStepButtons(approval, "open")! } };
  }
  const button = buttonWords(i.target?.label);
  const act = actWords(i.target?.label);
  const head = clip(`${act === "Submit form" ? "Submit" : act} on ${site}`, 100);
  const facts = [`Site: ${clip(site, 60)}`, clip(`Button: “${button}”`, 100)];
  if (i.stepNo && i.stepNo > 0) facts.push(`Step ${i.stepNo} of this task`);
  facts.push(GATE_CARD_TERMS.onlyThis);
  const approval: ApprovalPart = { runId: i.runId, gateId: i.gateId, pageSig: i.pageSig, kind: "SUBMIT", head, facts, act, state: "open" };
  return {
    t: "text", v: 1,
    data: {
      markdown: `${head}?`,
      approval,
      buttons: [
        { label: act, action: { type: "approve_click", runId: i.runId, gateId: i.gateId, pageSig: i.pageSig } },
        { label: GATE_CARD_TERMS.notNow, action: { type: "reject_click", runId: i.runId, gateId: i.gateId } },
      ],
    },
  };
}

export type DraftInput = {
  runId: string; gateId: string; pageSig: string;
  site: string | null | undefined;
  to: string; subject?: string; body: string;
  names: DraftPart["names"];
};

/**
 * The draft card: To, subject (mail), the full body, [Send] [Not now]. The buttons carry ids only: the Send press carries the
 * edited words and a press id (the renderer adds them); the markdown names no value (the brain reads only it).
 */
export function draftCard(i: DraftInput): TemplateCardValue {
  const app = siteName(i.site);
  const draft: DraftPart = {
    runId: i.runId, gateId: i.gateId, pageSig: i.pageSig, app: clip(app, 60), to: clip(one(i.to), 200),
    ...(i.subject !== undefined ? { subject: clip(i.subject, 300) } : {}), body: i.body.slice(0, 4096), names: i.names, state: "open",
  };
  return {
    t: "text", v: 1,
    data: {
      markdown: clip(`Send this message on ${app}?`, 1200),
      draft,
      buttons: [
        { label: GATE_CARD_TERMS.send, action: { type: "draft_send", runId: i.runId, gateId: i.gateId, pageSig: i.pageSig } },
        { label: GATE_CARD_TERMS.notNow, action: { type: "reject_click", runId: i.runId, gateId: i.gateId } },
      ],
    },
  };
}

/** Does this gate get a draft card (a Send on a mail or chat app) rather than an approval card? */
export const isDraftGate = (kind: string, host: string | null | undefined, target?: { label?: string }) =>
  kind === "SUBMIT" && isSendSite(host) && /\bsend\b/i.test(target?.label ?? "Send");

/** The one line a card shows in a state other than open (the card updates in place; no buttons then). */
export function stateLine(card: { approval?: ApprovalPart; draft?: DraftPart }, state: GateCardState, note?: string): string {
  if (card.draft) {
    const to = card.draft.to ? ` to ${card.draft.to}` : "";
    switch (state) {
      case "pressed": return `Sending${to}…`;
      case "done": return `Sent${to}.`;
      case "declined": return "Not now. Nothing was sent.";
      case "cancelled": return "The page changed. A new card is below.";
      case "failed": return note ?? "Not sent. Your draft is kept.";
      case "handed": return "";
      default: return "";
    }
  }
  const a = card.approval;
  if (a && isUserStepKind(a.kind)) {
    const u = USER_ACT[a.kind];
    if (a.live && state === "pressed") return GATE_CARD_TERMS.dscLiveMoved;
    switch (state) {
      case "pressed": return `The tab is yours. ${u.verb} there, then press ${GATE_CARD_TERMS.handBack}. FINORCH does nothing in the tab until then.`;
      case "handed": return "Handed back. I am reading the page to check it.";
      case "done": return "Done. I checked it on the page.";
      case "declined": return `Not now. ${u.none} The task waits for you.`;
      case "cancelled": return "The page changed. A new card is below.";
      case "failed": return note ?? "Not done yet: the page still asks for it.";
      default: return "";
    }
  }
  const verb = a?.act === "Send" ? "Sent" : a?.act === "File it" ? "Filed" : "Submitted";
  switch (state) {
    case "pressed": return a?.act === "Send" ? "Sending…" : "Pressing it now…";
    case "done": return a?.kind === "SUBMIT" ? `${verb}.` : "Done.";
    case "declined": return "Not now. Nothing was pressed.";
    case "cancelled": return "The page changed. A new card is below.";
    case "failed": return note ?? "Not done. Nothing was pressed.";
    default: return "";
  }
}

type StepLike = { op?: string; value?: string; target?: { role: string; label: readonly string[] } };
const SEARCH = /\b(search|find)\b/i;
const searchBox = (t: { role: string; label: readonly string[] }) => (t.role === "textbox" || t.role === "combobox") && SEARCH.test(t.label[0] ?? "");

/**
 * The value names a draft card shows, from the steps done before the Send (names only): the body = the last value typed outside a
 * search box (the same rule as the send postcondition, training sendPost); the subject = a typed box named "subject"; To = the
 * value the order gave as the person (`roles`), else the value typed into the search box (the contact searched).
 */
export function draftNames(steps: readonly StepLike[], roles?: Readonly<Record<string, string>>): DraftPart["names"] | undefined {
  const typed = steps.filter((s): s is StepLike & { value: string; target: NonNullable<StepLike["target"]> } =>
    s.op === "TYPE" && !!s.value?.startsWith("session.") && !!s.target);
  const subject = [...typed].reverse().find((s) => /\bsubject\b/i.test(s.target.label[0] ?? ""));
  const body = [...typed].reverse().find((s) => !searchBox(s.target) && s !== subject && !/\b(to|recipients?|cc|bcc)\b/i.test(s.target.label[0] ?? ""));
  if (!body) return undefined;
  const person = Object.entries(roles ?? {}).find(([, r]) => r === "person")?.[0];
  const to = person ?? typed.find((s) => searchBox(s.target) || /\b(to|recipients?)\b/i.test(s.target.label[0] ?? ""))?.value;
  return { body: body.value, ...(subject ? { subject: subject.value } : {}), ...(to && to !== body.value ? { to } : {}) };
}

/**
 * Owner 15 Dec 2026 ("Switch it on"): the buttons of a PAYMENT / DSC / EVC card per state. open: [Take control] (hands the tab to
 * the user for THIS gate on THIS page) and [Not now]; pressed (the user has the tab): [Hand back] (the agent reads the tab again and
 * checks the step on the page before it ticks it). Any other state: none. There is never an approve_click: FINORCH never pays or signs.
 */
export function userStepButtons(a: Pick<ApprovalPart, "runId" | "gateId" | "pageSig" | "kind" | "live">, state: GateCardState): { label: string; action: TemplateAction }[] | undefined {
  if (!isUserStepKind(a.kind)) return undefined;
  // D-cloudrun7: a DSC step in the live browser: Take control there would not help (the token is on the user's computer).
  if (a.live && a.kind === "DSC") {
    return state === "open"
      ? [
        { label: GATE_CARD_TERMS.useMyChrome, action: { type: "gate_use_my_chrome", runId: a.runId, gateId: a.gateId } },
        { label: GATE_CARD_TERMS.notNow, action: { type: "reject_click", runId: a.runId, gateId: a.gateId } },
      ]
      : undefined;
  }
  if (state === "open") {
    return [
      { label: GATE_CARD_TERMS.takeControl, action: { type: "gate_take_control", runId: a.runId, gateId: a.gateId, pageSig: a.pageSig } },
      { label: GATE_CARD_TERMS.notNow, action: { type: "reject_click", runId: a.runId, gateId: a.gateId } },
    ];
  }
  if (state === "pressed") return [{ label: GATE_CARD_TERMS.handBack, action: { type: "gate_hand_back", runId: a.runId, gateId: a.gateId, pageSig: a.pageSig } }];
  return undefined;
}

/** What a PAYMENT / DSC / EVC page itself shows: the amount, who is paid, the document signed or verified. Kept page text only. */
export type UserStepFacts = { amount?: string; payee?: string; document?: string };

type FactEl = { id: number; role: string; label?: string; secret?: true; state?: string };
/** A currency amount: a sign or Rs / INR beside the digits ("₹1,500.00", "Rs. 250", "$12.50", "1,500 INR"). */
const AMOUNT = /(?:\p{Sc}\s?\d[\d,]*(?:\.\d{1,2})?|\b(?:rs\.?|inr)\s?\d[\d,]*(?:\.\d{1,2})?|\d[\d,]*(?:\.\d{1,2})?\s?(?:\p{Sc}|\binr\b))/iu;
/** "Pay to: Acme Ltd", "Payee Acme Ltd", "Beneficiary: …", "Merchant: …" (the name after the word). */
const PAYEE = /^(?:pay(?:ing|ment)?\s+to|paid\s+to|payee(?:\s+name)?|beneficiary(?:\s+name)?|merchant(?:\s+name)?)\s*[:\-–]?\s*(.{2,60})$/iu;
/** "Pay ₹500 to Acme Ltd" on the pay control itself. */
const PAY_TO = /\bto\s+([\p{L}][\p{L}\p{N} .&'()-]{1,58})$/u;
/** A heading or label that names the document of a DSC / EVC step (a form, a return, a challan, an application). */
const DOCUMENT = /\b(?:form\s+[\p{L}\p{N}-]+|gstr-?\s?[\p{N}\p{L}]+|itr-?\s?\p{N}+|return|challan|application|document|declaration|statement)\b/iu;
const TEXT_ROLES = new Set(["heading", "text", "button", "link", "cell", "label", "listitem", "status"]);
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * The facts a user-step card shows (owner 15 Dec 2026: "amount and payee where the page shows them, document name for DSC / EVC").
 * Read ONLY from the snapshot's kept interface text (`label`: headings, static text, control names; the snapshot already drops any
 * text that looks like a value, and a secret box holds no text). Never a field's value, never a secret box. The gate's own controls
 * (`gateIds`, from scanGates) are read first. A fact the page does not show is left out (the card then shows fewer facts).
 */
export function userStepFacts(snap: { els: readonly FactEl[] } | undefined, kind: string, gateIds: readonly number[] = []): UserStepFacts {
  if (!snap || !isUserStepKind(kind)) return {};
  const usable = snap.els.filter((e) => !e.secret && e.role !== "textbox" && e.role !== "combobox" && TEXT_ROLES.has(e.role) && !!e.label?.trim());
  const own = gateIds.map((id) => usable.find((e) => e.id === id)).filter((e): e is FactEl => !!e);
  const order = [...own, ...usable.filter((e) => !own.includes(e))];
  const out: UserStepFacts = {};
  if (kind === "PAYMENT") {
    const amt = order.map((e) => tidy(e.label!).match(AMOUNT)?.[0]).find(Boolean);
    if (amt) out.amount = tidy(amt);
    for (const e of order) {
      const l = tidy(e.label!);
      const m = l.match(PAYEE) ?? (own.includes(e) ? l.match(PAY_TO) : null);
      const name = m?.[1] ? tidy(m[1]).replace(/[.:,;]+$/, "") : "";
      if (name && !AMOUNT.test(name)) { out.payee = name; break; }
    }
  } else {
    const heads = [...usable.filter((e) => e.role === "heading"), ...order];
    const doc = heads.map((e) => tidy(e.label!)).find((l) => DOCUMENT.test(l) && !AMOUNT.test(l));
    if (doc) out.document = doc;
  }
  return out;
}

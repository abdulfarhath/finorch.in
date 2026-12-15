/**
 * Panel spec 3 + 4 (owner, 15 Dec 2026): the approval card (a stop-list step: header, 2-4 facts, [<act>] [Not now]) and the draft
 * card (a message to another person: To, subject, the full editable body, [Send] [Not now]). Code-built `text` cards (T6): the
 * words and the buttons come from code, never from the AI. Pure: no DB, no React (unit-tested in gate-cards.test.ts).
 *
 * Rules the cards carry:
 * - ONLY a press of the card's own button approves, and only the ONE step its gate id and page signature name. A typed "yes", a
 *   chip or a reaction never does (lib/controller/handle.ts refuses words; chat/actions.ts checks the page signature).
 * - PAYMENT, DSC and EVC are always the user's step: their card has no approve button (`act` absent, no approve_click).
 * - The card's state changes in place (lib/cards/gate-card-state.ts); its words per state are here (`stateLine`).
 */
import type { TemplateCardValue } from "../../components/templates/parse";
import type { ApprovalPart, DraftPart, GateCardState } from "../../components/templates/gate-card-schemas";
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

const USER_STEP: Record<"PAYMENT" | "DSC" | "EVC", (site: string) => string> = {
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
};

/**
 * The approval card. SUBMIT: "Submit on <site>", facts, [<act>] (approve_click bound to this gate and page) and [Not now]
 * (reject_click). PAYMENT / DSC / EVC: "Your step: …", no approve button at all: FINORCH never pays or signs (R4).
 */
export function approvalCard(i: ApprovalInput): TemplateCardValue {
  const site = siteName(i.site);
  if (i.kind !== "SUBMIT") {
    const head = USER_STEP[i.kind](site);
    const approval: ApprovalPart = {
      runId: i.runId, gateId: i.gateId, pageSig: i.pageSig, kind: i.kind, head: clip(head, 100),
      facts: [`Site: ${clip(site, 60)}`, GATE_CARD_TERMS.userStep], state: "open",
    };
    return { t: "text", v: 1, data: { markdown: clip(head, 1200), approval } };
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
      default: return "";
    }
  }
  const a = card.approval;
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

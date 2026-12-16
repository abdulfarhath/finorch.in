/**
 * Panel spec 3 + 4 (owner, 15 Dec 2026): the approval card and the draft card. Both ride on the `text` template as code-only
 * parts (`data.approval`, `data.draft`, like `known` or `extendResult`): the AI never makes one (the `ai` schema has neither),
 * the brain reads only the card's markdown line (brain/context.ts cardLine), never the draft's To, subject or body.
 *
 * The card's `state` is changed IN PLACE by code (lib/cards/gate-card-state.ts) after a press, a page change or the send check.
 */
import { z } from "zod";

const Id = z.string().min(1).max(128);
/** A page signature (snapshot page_sig): the page the card was made for. */
const zValueName = z.string().regex(/^session\.[a-z][a-z0-9_]{0,59}$/);
export const zPageSig = z.string().regex(/^[0-9a-f]{16}$/);

/**
 * open: waits for a press. pressed: the press is taken, the act runs (a PAYMENT / DSC / EVC card: the user has the tab). handed: a
 * user-step card's [Hand back] was pressed; the agent reads the tab and checks the step on the page. done: the page shows it done.
 * declined: "Not now". cancelled: the page changed (a new card follows). failed: not done (the draft is kept).
 */
export const GATE_CARD_STATES = ["open", "pressed", "handed", "done", "declined", "cancelled", "failed"] as const;
export const zGateCardState = z.enum(GATE_CARD_STATES);
export type GateCardState = z.infer<typeof zGateCardState>;

/** Kinds an approval card is made for: SUBMIT may be approved; PAYMENT / DSC / EVC are always the user's step (no approve button). */
export const zApprovalKind = z.enum(["SUBMIT", "PAYMENT", "DSC", "EVC"]);

export const zApprovalPart = z.strictObject({
  runId: Id,
  gateId: Id,
  pageSig: zPageSig,
  kind: zApprovalKind,
  /** The header: the act and its target ("Submit on forms.example.test"). */
  head: z.string().min(1).max(100),
  /** 2 to 4 short facts (site, button, step, what the press does). */
  facts: z.array(z.string().min(1).max(100)).min(2).max(4),
  /** The primary button's words: the act ("Submit form"). Absent for PAYMENT / DSC / EVC (the user's step). */
  act: z.string().min(1).max(30).optional(),
  state: zGateCardState,
  /** D-cloudrun7: a DSC step met in the FINORCH live browser: the token is on the user's own computer, so the card offers their Chrome. */
  live: z.literal(true).optional(),
});
export type ApprovalPart = z.infer<typeof zApprovalPart>;

export const zDraftPart = z.strictObject({
  runId: Id,
  gateId: Id,
  pageSig: zPageSig,
  /** The app by its name ("ChatApp", "Gmail"). */
  app: z.string().min(1).max(60),
  /** Who gets it, as the user gave it (for the user's card only). */
  to: z.string().max(200),
  subject: z.string().max(300).optional(),
  /** The full message, as it will be sent. */
  body: z.string().min(1).max(4096),
  state: zGateCardState,
  /** The value NAMES the card shows (an edit is saved to `body` / `subject` and typed again before the send). Names only. */
  names: z.strictObject({ body: zValueName, subject: zValueName.optional(), to: zValueName.optional() }),
  /** The words of the last failure ("Not sent: ..."), shown with the kept draft. */
  note: z.string().max(200).optional(),
});
export type DraftPart = z.infer<typeof zDraftPart>;

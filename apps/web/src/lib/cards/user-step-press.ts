/**
 * Owner 15 Dec 2026 ("Switch it on"): the press rules of a PAYMENT / DSC / EVC card (panel spec 3 + 6). Pure: no DB, no socket
 * (unit-tested in user-step-press.test.ts); chat/actions.ts reads the facts and acts on the verdict.
 *
 * - Only a press of the card's OWN button acts, and only for the ONE gate and the ONE page the card was made for.
 * - [Take control]: the card is open, its gate is the run's open gate (same id, same kind), and the page the server last read is the
 *   card's page. Another page: the card is cancelled and a new card is shown for the page as it is now. No page read (no live engine):
 *   nothing is taken ("away").
 * - [Hand back]: only after [Take control] on this card (state pressed) while its gate is still open. The agent then reads the tab and
 *   ticks the step only when the page shows it done (training gateChecked / replay gatePost).
 * - [Not now]: only while the card is open; the gate stays open (the step is still the user's), nothing is pressed.
 * - Nothing here ever makes FINORCH press Pay, sign with a DSC or verify with EVC: there is no such verdict.
 */
import type { ApprovalPart } from "../../components/templates/gate-card-schemas";
import { isUserStepKind, type UserStepKind } from "../engine/gate-cards";

export type UserStepPress =
  | { type: "gate_take_control"; gateId: string; pageSig: string }
  | { type: "gate_hand_back"; gateId: string; pageSig: string }
  | { type: "reject_click"; gateId: string }
  | { type: "gate_use_my_chrome"; gateId: string };

export type UserStepFactsNow = {
  /** The run's open gate row now (closed_at null), or null. */
  gate: { id: string; kind: string } | null | undefined;
  /** The page signature of the newest page the server read of the run's tab (undefined: no live engine holds the run). */
  pageSig: string | undefined;
};

/** ok: the press may act. old: an old or closed card (nothing runs). changed: another page (cancel; a new card). away: no page read. */
export type UserStepVerdict = { ok: true } | { ok: false; why: "old" | "changed" | "away" };

/** Is `card` a PAYMENT / DSC / EVC card (the only cards these rules are for)? */
export const isUserStepCard = (card: Pick<ApprovalPart, "kind"> | undefined): card is ApprovalPart & { kind: UserStepKind } => !!card && isUserStepKind(card.kind);

export function userStepVerdict(card: ApprovalPart | undefined, press: UserStepPress, now: UserStepFactsNow): UserStepVerdict {
  if (!isUserStepCard(card) || card.gateId !== press.gateId) return { ok: false, why: "old" };
  // The gate the card names must be the run's open gate, of the card's kind.
  if (!now.gate || now.gate.id !== card.gateId || now.gate.kind !== card.kind) return { ok: false, why: "old" };
  if (press.type === "reject_click") return card.state === "open" ? { ok: true } : { ok: false, why: "old" };
  // D-cloudrun7: only a DSC card made in the live browser offers the user's Chrome, while it is open (the page needs no read: nothing is pressed).
  if (press.type === "gate_use_my_chrome") return card.live && card.kind === "DSC" && card.state === "open" ? { ok: true } : { ok: false, why: "old" };
  if (press.pageSig !== card.pageSig) return { ok: false, why: "changed" };
  if (press.type === "gate_hand_back") return card.state === "pressed" ? { ok: true } : { ok: false, why: "old" };
  if (card.state !== "open") return { ok: false, why: "old" };
  if (now.pageSig === undefined) return { ok: false, why: "away" };
  return now.pageSig === card.pageSig ? { ok: true } : { ok: false, why: "changed" };
}

/**
 * Panel spec 3 + 4: the ONE place both loops (training.ts, loop.ts) post the card of a Send / Submit gate that waits for the owner.
 * An older open card of the run is cancelled first (the page or the gate changed: "A new card is below"). A Send on a mail / chat
 * app gets the draft card (To, subject, the full body read from the run's values for the user's card only); any other Submit, or a
 * Send whose body the run cannot show, gets the approval card. A draft whose words are exactly the ones the user pressed Send on
 * (an edit, typed again first: draft-press.ts) posts NO new card: the pressed card (already showing those words, "Sending to X…")
 * stays, and the caller sends that press ONCE.
 *
 * Runs inside the caller's tx (RLS). Values are read only to show them on the user's own card; never logged, never in the markdown.
 */
import { runWhereOf, type Tx } from "@orchesh/db";
import type { TemplateCardValue } from "../../components/templates/parse";
import type { DraftPart } from "../../components/templates/gate-card-schemas";
import { gateCardOf, settleGateCards } from "../cards/gate-card-state";
import { approvalCard, draftCard, isDraftGate, type UserStepFacts, type UserStepKind } from "./gate-cards";
import { takeDraftPress } from "./draft-press";
import { isSecretName, isSessionValueName } from "@orchesh/shared";
import { valueToType, type ValueScope } from "./swapin";

export type GateCardArgs = {
  runId: string; gateId: string; pageSig: string;
  kind: "SUBMIT";
  target: { label?: string };
  /** The site's name source (the run's site), and the live page host (decides draft vs approval). */
  site: string | null | undefined;
  host: string | null | undefined;
  stepNo?: number;
  names?: DraftPart["names"];
  scope: ValueScope;
  write: (card: TemplateCardValue) => Promise<void>;
};

/** Posts the card. `pressed`: a held draft press covers it (the caller sends the click now, as the user's press). */
export async function writeGateCard(t: Tx, a: GateCardArgs): Promise<{ draft: boolean; pressed: boolean }> {
  const draft = isDraftGate(a.kind, a.host ?? a.site, a.target) && a.names ? await draftOf(t, a, a.names) : undefined;
  if (draft && takeDraftPress(a.runId, a.names!.body, draft.body)) {
    await settleGateCards(t, a.runId, "cancelled", { from: ["open"] }); // the pressed draft stays: it is this send
    return { draft: true, pressed: true };
  }
  await settleGateCards(t, a.runId, "cancelled");
  if (!draft) {
    await a.write(approvalCard({ runId: a.runId, gateId: a.gateId, pageSig: a.pageSig, kind: "SUBMIT", target: a.target, site: a.site, ...(a.stepNo ? { stepNo: a.stepNo } : {}) }));
    return { draft: false, pressed: false };
  }
  await a.write(draftCard({ runId: a.runId, gateId: a.gateId, pageSig: a.pageSig, site: a.host ?? a.site, ...draft, names: a.names! }));
  return { draft: true, pressed: false };
}

async function draftOf(t: Tx, a: GateCardArgs, n: DraftPart["names"]): Promise<{ to: string; subject?: string; body: string } | undefined> {
  const body = await cardValue(t, a.scope, n.body);
  if (!body?.trim()) return undefined;
  const to = n.to ? await cardValue(t, a.scope, n.to) : null;
  const subject = n.subject ? await cardValue(t, a.scope, n.subject) : null;
  return { to: to ?? "", body, ...(subject !== null ? { subject } : {}) };
}

/** M12 J4: a draft card shows the user's own message values, never a secret (a password name reads as nothing here). */
async function cardValue(t: Tx, scope: ValueScope, name: string): Promise<string | null> {
  if (!isSessionValueName(name) || isSecretName(name)) return null;
  return valueToType(t, scope, name);
}

export type UserStepCardArgs = {
  runId: string; gateId: string; pageSig: string;
  kind: UserStepKind;
  site: string | null | undefined;
  facts?: UserStepFacts;
  write: (card: TemplateCardValue) => Promise<void>;
};

/**
 * Owner 15 Dec 2026 ("Switch it on"): the card of a PAYMENT / DSC / EVC gate in place of the older your-turn card: "Your step: …", the
 * facts the page shows, [Take control] [Not now] (gate-cards.ts approvalCard). Bound to this gate AND this page: an older card of the run
 * is cancelled first ("A new card is below"; one that was handed back reads "Not done yet": the page check did not pass). The same gate on the same page that already has its card (open, the user has the tab, or
 * handed back) gets no second one. Runs inside the caller's tx (RLS).
 */
export async function writeUserStepCard(t: Tx, a: UserStepCardArgs): Promise<boolean> {
  const have = (await gateCardOf(t, a.runId, a.gateId))?.approval;
  // D-cloudrun7: where the run is decides the DSC card (the live browser offers the user's Chrome); a run moved to the user's Chrome
  // gets its own card there, even on the same page.
  const live = (await runWhereOf(t, a.runId)) === "server";
  if (have && have.kind === a.kind && have.pageSig === a.pageSig && !have.live === !(live && a.kind === "DSC") && (have.state === "open" || have.state === "pressed" || have.state === "handed")) return false;
  // A card that was handed back and whose step the page still asks for: "Not done yet" (the check failed); any other: cancelled.
  await settleGateCards(t, a.runId, "failed", { from: ["handed"] });
  await settleGateCards(t, a.runId, "cancelled");
  await a.write(approvalCard({ runId: a.runId, gateId: a.gateId, pageSig: a.pageSig, kind: a.kind, site: a.site, ...(a.facts ? { facts: a.facts } : {}), ...(live ? { live } : {}) }));
  return true;
}

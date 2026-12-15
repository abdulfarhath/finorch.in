/**
 * Panel feature 1 (owner spec, 15 Dec 2026): a reply chip's tap arrives as the user's own words, marked as chip words
 * (`UserEvent.chip`). The server never reads chip words as an approval: no `approve` (the approve card's Yes, a final
 * submit), no "/" command, no D-stop verb rule; and at a stop-list or secret wait (payment, DSC / EVC, a final submit,
 * a login / code) no `confirm_done` either. Only the card's own button approves. Pure (tests run it with no DB).
 */
import { chipsAllowedAt, cleanChips } from "@orchesh/shared";
import type { IntentName } from "./intent";
import type { ControllerState } from "./state";

/** The intents chip words may pick in this state: the allowed list without approve (and without done at a stop step). */
export function chipIntents(s: Pick<ControllerState, "gateKind" | "wait">, allowed: readonly IntentName[]): IntentName[] {
  const stopStep = !chipsAllowedAt(s);
  return allowed.filter((i) => i !== "approve" && !(stopStep && i === "confirm_done"));
}

/**
 * The chips a reply may carry: the brain's own (checked again by code), only after an act that worked, only when the
 * reply has no buttons of its own and no stop-list or secret step waits. [] = none.
 */
export function replyChips(raw: unknown, o: { ok: boolean; state: Pick<ControllerState, "gateKind" | "wait">; buttons?: readonly unknown[] }): string[] {
  if (!o.ok || (o.buttons?.length ?? 0) > 0 || !chipsAllowedAt(o.state)) return [];
  return cleanChips(raw);
}

/**
 * EXT (lane X), D-cc2 (7 Dec): the loop card's [Yes, N] is the normal approve_click with `cover: true`. This is the adapter to
 * the engine as it is today (lane Y's `approveCheck` reads the cover from a gate id marked with COVER_MARK, engine/cover.ts).
 * The count is never read from the click: it is the run's own (engine/approve.ts).
 *
 * shortcut: the boolean is turned into the engine's `~all` gate-id mark here — upgrade: approveCheck(tx, runId, gateId, { cover }) takes the flag itself and hands-cards.ts sends `cover: true` (then delete this file).
 */
import { COVER_MARK } from "../engine/cover";

/** The gate id for `approveCheck`: marked when the owner pressed [Yes, N]. */
export const gateWithCover = (gateId: string, cover: boolean | undefined): string =>
  cover === true && !gateId.endsWith(COVER_MARK) ? `${gateId}${COVER_MARK}` : gateId;

/**
 * A click from the page: its plain gate id and the flag as a boolean (an old card's marked gate id still means `cover`).
 * A marked gate id with `cover: false` says two things at once: refused (null), never turned into a cover.
 */
export function splitCover(raw: string, cover: boolean | undefined): { gateId: string; cover: boolean } | null {
  const marked = raw.endsWith(COVER_MARK);
  if (marked && cover === false) return null;
  return { gateId: marked ? raw.slice(0, -COVER_MARK.length) : raw, cover: cover === true || marked };
}

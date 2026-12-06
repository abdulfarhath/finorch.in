/**
 * Enums the v2.1 build still uses but the v3 `enums.ts` dropped (fix kit FX0.2).
 * Each one goes away with the item that deletes its last use (pre-cleanup-2026-12-06:archive/history/AUDIT.md X3). Do not add new uses.
 */
import { z } from "zod";
import { ENUMS } from "./enums.ts";

// shortcut: removed v2.1 card list kept here so the old card renderers still typecheck — upgrade: delete with the old cards (FX4.2), then delete this file
const LEGACY_ENUMS = {
  /** The 8 v2.1 cards (FX4.1 replaces them with `template`). */
  card: [
    "your_turn", "field_review", "missing_data", "result", "error",
    "rule_confirm", "agent_suggest", "text",
  ] as const,
} as const;

export type Card = (typeof LEGACY_ENUMS.card)[number];
/** Not legacy: the v3 enums.ts keeps `fieldState` but has no type alias for it. */
export type FieldState = (typeof ENUMS.fieldState)[number];

/**
 * Gate kinds plus the three v2.1 hand-over kinds (resolver failure, missing value, portal down) that the v3
 * `gateKind` dropped. The replay loop still hands those to the user; gate_events.kind still stores them.
 */
// shortcut: BLOCKED / MISSING_DATA / PORTAL_DOWN hand-overs kept beside the 9 real gates — upgrade: FX5.5 / FX6.1 / FX7.1 turn them into the stuck step, missing_data card and a plain error, then drop this list
// D-rev20 (CORE2-5 A1): SETUP = the run waits for its browser or its tab (socket lost, pinned tab gone); no SQL needed.
const HANDOVER_KINDS = [...ENUMS.gateKind, "BLOCKED", "MISSING_DATA", "PORTAL_DOWN", "SETUP"] as const;
export type HandoverKind = (typeof HANDOVER_KINDS)[number];
export const zHandoverKind = z.enum(HANDOVER_KINDS);

export const zCard = z.enum(LEGACY_ENUMS.card);

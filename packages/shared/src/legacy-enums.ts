/**
 * Enums the v2.1 build still uses but the v3 `enums.ts` dropped (fix kit FX0.2).
 * Each one goes away with the item that deletes its last use (AUDIT.md X3). Do not add new uses.
 */
import { z } from "zod";
import { ENUMS } from "./enums.ts";

// shortcut: removed v2.1 enums kept here so the old tables and pages still typecheck — upgrade: delete each with FX1.1 (columns), FX2.1/FX2.2 (pages, logic), FX4.1 (cards), then delete this file
export const LEGACY_ENUMS = {
  /** F-09 removes the slider (FX1.1, FX2.1). */
  autonomy: ["suggest", "fill_pause_page", "fill_all_review"] as const,
  /** F-05 removes tasks (FX1.1, FX2.1). */
  taskStatus: ["todo", "needs_you", "running", "done", "blocked"] as const,
  /** F-17 removes retention classes (FX1.1). */
  retentionClass: [
    "account", "client_profile", "documents", "evidence_tax", "run_logs",
    "ai_usage", "audit", "security_logs", "eval_data",
  ] as const,
  /** client_fields.source (FX1.1). Session values use `sessionValueSource`. */
  valueSource: ["manual", "upload", "you"] as const,
  /** run_steps.tier (FX1.1); `stepMethod` says the same. */
  tier: ["T0_api", "T1_cache", "T2_rule", "T3_ai", "H_human"] as const,
  /** extension_sessions.status: the table stays for auth (DATA_MODEL §1); FX1.1 moves this into enums.ts or a text column. */
  extensionSessionStatus: ["active", "revoked", "expired"] as const,
  /** The 8 v2.1 cards (FX4.1 replaces them with `template`). */
  card: [
    "your_turn", "field_review", "missing_data", "result", "error",
    "rule_confirm", "agent_suggest", "text",
  ] as const,
} as const;

export type Autonomy = (typeof LEGACY_ENUMS.autonomy)[number];
export type TaskStatus = (typeof LEGACY_ENUMS.taskStatus)[number];
export type RetentionClass = (typeof LEGACY_ENUMS.retentionClass)[number];
export type Tier = (typeof LEGACY_ENUMS.tier)[number];
export type Card = (typeof LEGACY_ENUMS.card)[number];
/** Not legacy: the v3 enums.ts keeps `fieldState` but has no type alias for it. */
export type FieldState = (typeof ENUMS.fieldState)[number];

/**
 * Gate kinds plus the three v2.1 hand-over kinds (resolver failure, missing value, portal down) that the v3
 * `gateKind` dropped. The replay loop still hands those to the user; gate_events.kind still stores them.
 */
// shortcut: BLOCKED / MISSING_DATA / PORTAL_DOWN hand-overs kept beside the 9 real gates — upgrade: FX5.5 / FX6.1 / FX7.1 turn them into the stuck step, missing_data card and a plain error, then drop this list
export const HANDOVER_KINDS = [...ENUMS.gateKind, "BLOCKED", "MISSING_DATA", "PORTAL_DOWN"] as const;
export type HandoverKind = (typeof HANDOVER_KINDS)[number];
export const zHandoverKind = z.enum(HANDOVER_KINDS);

export const zAutonomy = z.enum(LEGACY_ENUMS.autonomy);
export const zTaskStatus = z.enum(LEGACY_ENUMS.taskStatus);
export const zRetentionClass = z.enum(LEGACY_ENUMS.retentionClass);
export const zValueSource = z.enum(LEGACY_ENUMS.valueSource);
export const zTier = z.enum(LEGACY_ENUMS.tier);
export const zExtensionSessionStatus = z.enum(LEGACY_ENUMS.extensionSessionStatus);
export const zCard = z.enum(LEGACY_ENUMS.card);

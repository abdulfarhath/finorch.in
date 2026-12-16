/**
 * CORE2-5 phase 2, SPEC-5 A1: the state of a run that cannot go on by itself, by cause. Pure (no `@/` imports).
 * - setup: the user fixes something outside the run (token cap / no API key, a site rule, a page FINORCH could not
 *   open): waiting_human with gate SETUP; the your-turn card's continue goes on.
 * - needs_repair: the portal changed the page (PAGE_CHANGED): the skill needs a repair.
 * - paused: anything else (user pause, take over and side task are paused elsewhere).
 */
export type PauseCode = "PAGE_CHANGED" | "LIMIT_REACHED" | "KEY_FAILED" | "RULE_STOP" | "OPEN_FAILED" | "UNKNOWN";

export function waitKind(code: PauseCode): "setup" | "needs_repair" | "paused" {
  if (code === "PAGE_CHANGED") return "needs_repair";
  if (code === "LIMIT_REACHED" || code === "KEY_FAILED" || code === "RULE_STOP" || code === "OPEN_FAILED") return "setup";
  return "paused";
}

/** The SETUP card's lines: the lead, then the reason in lines of at most 120 characters (split at spaces; max 6). */
export function setupLines(reason: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of reason.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length > 120 && cur) { out.push(cur); cur = w.slice(0, 120); } else cur = next.slice(0, 120);
  }
  if (cur) out.push(cur);
  return ["Waiting for you: fix this, then press done.", ...out].slice(0, 6);
}

/**
 * `runCap`: the run's own token cap (not the monthly limit). `credit` (D-r15): the AI account has no credit left.
 * `credits` (credits plan): the run used 90% of the FINORCH credits set aside for it (done sets more aside).
 */
export type SetupOpts = { runCap?: boolean; credit?: boolean; credits?: boolean };

/** Credits plan: the cause marker of the 90% ask. Done on it sets more credits aside (apps/web lib/credits/meter.ts). */
export const CREDITS_SETUP_STEP = "~setup:credits";

/**
 * D-core2-5g: the cause of a SETUP wait, kept in its gate's step id (no recipe step has it, like `~hold:`; a marker is
 * read as "no step" by the replay's continue). null: not a SETUP wait.
 */
export function setupStep(code: PauseCode, o: SetupOpts = {}): string | null {
  // D-r15: the AI account has no credit (the key itself works): its own cause, so a key test in Settings does not end it.
  if (code === "KEY_FAILED") return o.credit ? "~setup:credit" : "~setup:key";
  if (code === "LIMIT_REACHED") return o.credits ? CREDITS_SETUP_STEP : o.runCap ? "~setup:cap" : "~setup:limit";
  if (code === "RULE_STOP") return "~setup:rule";
  if (code === "OPEN_FAILED") return "~setup:open";
  return null;
}

export const isSetupStep = (stepId: string | null | undefined): boolean => !!stepId && stepId.startsWith("~setup:");

/** D-core2-5g: what the user fixed in Settings: an API key (added or tested valid) or a higher monthly limit. */
export type SetupFix = "key" | "limit";

/** True when fixing `fix` ends this open gate: a SETUP wait with exactly that cause (never a hold, never a run cap). */
export const fixedBy = (fix: SetupFix, kind: string | null | undefined, stepId: string | null | undefined): boolean =>
  kind === "SETUP" && stepId === `~setup:${fix}`;

/** D-rev23: true when the new monthly limit is above the tokens used this month (only then a limit wait goes on). */
export const limitFixes = (limit: number, used: number): boolean => limit > used;

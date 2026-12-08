/**
 * Lane rules (#10): the owner's check rules ("at the end, confirm <text> appears") decide whether a run may say Done.
 * Code reads the last page (R3: kept labels, roles and states only, never a value) and compares it with the rules of
 * the verified skill version (rules.json, R8). The page can still be loading right after the last step, so a missing
 * item is looked for a few more times (bounded, kept in RunState memory) before the run is judged.
 * Pure functions here; loop.ts only calls them in its end branch. No AI, no word list.
 */
import type { CheckRule, SkillRules } from "@orchesh/shared";
import { matchWords, missingChecks, type RuleEl } from "./skill-rules";

/** Extra looks after the first one before a missing item counts as missing. */
export const CHECK_LOOKS_MAX = 3;
/** Wait before each extra look (ms). */
export const CHECK_POLL_MS = 2_000;

export type CheckVerdict =
  | { kind: "pass" }
  | { kind: "look" }
  | { kind: "fail"; missing: CheckRule[] };

/** pass = every check rule is shown; look = something is missing and looks are left; fail = missing and none left. */
export function checkVerdict(rules: SkillRules | undefined, els: readonly RuleEl[], looksDone: number): CheckVerdict {
  const missing = missingChecks(rules, els);
  if (!missing.length) return { kind: "pass" };
  return looksDone < CHECK_LOOKS_MAX ? { kind: "look" } : { kind: "fail", missing };
}

/** Plain words for the cards and the audit row: what was not shown. Owner text only. */
export const missingWords = (missing: readonly CheckRule[]): string[] => missing.map((r) => `${matchWords(r.expect)} was not shown`);

/** The error card text ("Check failed: 'Acknowledgement number' was not shown"). */
export const checkFailedMessage = (words: readonly string[]): string => `${CHECK_FAILED}: ${words.join("; ")}`;

/** Start of the run's outcome when a check failed (task-end.ts keeps an outcome that starts with it). */
export const CHECK_FAILED = "Check failed";

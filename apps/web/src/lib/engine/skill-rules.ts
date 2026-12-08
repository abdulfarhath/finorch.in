/**
 * Lane rules (#9, #10): code evaluates the owner's skill rules (packages/shared skill-rules.ts) on a snapshot. R3-safe:
 * only an element's kept label, role and state are read; a secret field (password / OTP / captcha) is never matched and
 * a field's value is never in the snapshot. No AI, no word list: the owner's text is compared as written (case and
 * spacing folded).
 */
import type { CheckRule, FailureRule, RuleMatch, SkillRules } from "@orchesh/shared";

/** The part of a snapshot element a rule may read. */
export interface RuleEl { role: string; label?: string; state?: string; secret?: true }

const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/** True when one element shows `m`: its kept label contains the owner's text, and role / state match when given. */
export function shows(els: readonly RuleEl[], m: RuleMatch): boolean {
  const want = fold(m.text);
  return els.some((e) => !e.secret && !!e.label && fold(e.label).includes(want)
    && (m.role === undefined || e.role === m.role)
    && (m.state === undefined || e.state === m.state));
}

/** The first failure rule the page matches (owner's order), or undefined. */
export function failureHit(rules: SkillRules | undefined, els: readonly RuleEl[]): FailureRule | undefined {
  return rules?.failure.find((r) => shows(els, r.when));
}

/** Check rules the page does NOT satisfy (empty = all pass). */
export function missingChecks(rules: SkillRules | undefined, els: readonly RuleEl[]): CheckRule[] {
  return (rules?.check ?? []).filter((r) => !shows(els, r.expect));
}

/** Plain words for a match, for cards and the skill page ("'Submit' (button, disabled)"). Owner text only. */
export function matchWords(m: RuleMatch): string {
  const extra = [m.role, m.state].filter(Boolean).join(", ");
  return `'${m.text}'${extra ? ` (${extra})` : ""}`;
}

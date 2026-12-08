/**
 * Lane rules (#9, #10): code evaluates the owner's skill rules (packages/shared skill-rules.ts) on a snapshot. R3-safe:
 * only an element's kept label, role and state are read; a secret field (password / OTP / captcha) is never matched and
 * a field's value is never in the snapshot. No AI, no word list: the owner's text is compared as written.
 * CASE: the label path folds case and spacing; the hash path (a plain page line the snapshot kept only as a hash) is the
 * whole line, case-sensitive (only spacing folded). So a plain line must be written exactly as the page shows it (the
 * editor says so, SKILL_RULES_TERMS.note).
 */
import type { CheckRule, FailureRule, RuleMatch, SkillRules } from "@orchesh/shared";
import { textHash } from "@orchesh/snapshot";

/** The part of a snapshot element a rule may read. */
export interface RuleEl { role: string; label?: string; state?: string; secret?: true }

/**
 * A page as a rule reads it: the snapshot's elements, and optionally its `text_hashes` (free text the snapshot did not
 * keep as a label, hashed by the snapshot; server only, never sent to the AI). A bare element list is a page too.
 */
export type RulePage = readonly RuleEl[] | { els: readonly RuleEl[]; text_hashes?: readonly string[] };

const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * True when the page shows `m`: an element's kept label contains the owner's text (case and spacing folded), with role
 * and state matching when given. A text-only rule also matches text the snapshot did not keep as a label (a plain
 * "No records found" line on a page seen for the first time): the owner's text hashed the snapshot's way equals one of
 * the page's text hashes (the whole text, spacing folded). The text itself never leaves the snapshot (R3).
 */
export function shows(page: RulePage, m: RuleMatch): boolean {
  const els = "els" in page ? page.els : page;
  const want = fold(m.text);
  const byLabel = els.some((e) => !e.secret && !!e.label && fold(e.label).includes(want)
    && (m.role === undefined || e.role === m.role)
    && (m.state === undefined || e.state === m.state));
  if (byLabel || m.role !== undefined || m.state !== undefined || !("els" in page) || !page.text_hashes?.length) return byLabel;
  return page.text_hashes.includes(textHash(m.text));
}

/** The first failure rule the page matches (owner's order), or undefined. */
export function failureHit(rules: SkillRules | undefined, page: RulePage): FailureRule | undefined {
  return rules?.failure.find((r) => shows(page, r.when));
}

/** Check rules the page does NOT satisfy (empty = all pass). */
export function missingChecks(rules: SkillRules | undefined, page: RulePage): CheckRule[] {
  return (rules?.check ?? []).filter((r) => !shows(page, r.expect));
}

/** Plain words for a match, for cards and the skill page ("'Submit' (button, disabled)"). Owner text only. */
export function matchWords(m: RuleMatch): string {
  const extra = [m.role, m.state].filter(Boolean).join(", ");
  return `'${m.text}'${extra ? ` (${extra})` : ""}`;
}

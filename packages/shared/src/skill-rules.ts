/**
 * Lane rules (#9, #10): the owner's rules for one skill, stored as `rules.json` in the skill version (R8: the version's
 * content hash and signature cover it). Two kinds:
 *   - failure: "if the page shows <text> (as <role>, <state>), stop with outcome <outcome>" (#9). Checked by code after
 *     each step; a match ends the run cleanly with that outcome and no repair attempts.
 *   - check: "after the last step, confirm <text> (as <role>, <state>) appears" (#10). Checked by code before "done".
 * A match is on what the snapshot keeps (R3): an element's kept label (a label, heading, error or static text), its role
 * and its state. Never a typed value: a field's value is not in the snapshot. No word lists: the owner's own text only.
 */
import { z } from "zod";
import { zFieldState } from "./gen/enums.zod.ts";

/** The snapshot roles (packages/snapshot `Role`; a test keeps the two lists the same). */
export const RULE_ROLES = ["textbox", "combobox", "checkbox", "radio", "file", "button", "tab", "link", "heading", "error", "text"] as const;
export const zRuleRole = z.enum(RULE_ROLES);

const zRuleId = z.string().regex(/^[a-z0-9_-]{1,24}$/);
const zText = z.string().trim().min(1).max(120);

/** What to look for on the page: text the owner wrote (required), optionally narrowed by role and state. */
export const zRuleMatch = z.strictObject({
  text: zText,
  role: zRuleRole.optional(),
  state: zFieldState.optional(),
});
export type RuleMatch = z.infer<typeof zRuleMatch>;

export const zFailureRule = z.strictObject({
  id: zRuleId,
  when: zRuleMatch,
  /** The named outcome the run ends with ("nothing to download"). Owner text, shown on screen. */
  outcome: z.string().trim().min(1).max(60),
});
export type FailureRule = z.infer<typeof zFailureRule>;

export const zCheckRule = z.strictObject({
  id: zRuleId,
  expect: zRuleMatch,
});
export type CheckRule = z.infer<typeof zCheckRule>;

export const RULES_MAX = 20;

export const zSkillRules = z.strictObject({
  v: z.literal(1),
  failure: z.array(zFailureRule).max(RULES_MAX),
  check: z.array(zCheckRule).max(RULES_MAX),
}).superRefine((r, ctx) => {
  const ids = [...r.failure.map((x) => x.id), ...r.check.map((x) => x.id)];
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) ctx.addIssue({ code: "custom", message: `rule id ${dup} is used twice` });
});
export type SkillRules = z.infer<typeof zSkillRules>;

export const NO_RULES: SkillRules = { v: 1, failure: [], check: [] };
export const hasRules = (r: SkillRules | undefined): r is SkillRules => !!r && (r.failure.length > 0 || r.check.length > 0);

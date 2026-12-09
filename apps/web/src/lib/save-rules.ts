/**
 * Lane rules (#9, #10): [save rules] on the skill page. The owner's failure and check rules become the NEXT version of the
 * skill (rules.json beside recipe, fieldmap and gates), signed here: the owner's own press is the approval (R8), so the
 * content hash and signature cover the rules. Runs inside the caller's transaction (withUser, RLS): a failed check
 * leaves the old version live.
 *
 * `rulesFromRows` is the trust boundary: the editor's rows (untrusted) go through zSkillRules before anything is
 * written. The server gives every rule its id. Owner text only; a value is never in a rule (R2).
 */
import { z } from "zod";
import { looksLikeValue } from "@orchesh/snapshot";
import {
  and, approveAndSign, eq, loadVerifiedSkill, skills, subagents, writeSkillVersion, type Tx,
} from "@orchesh/db";
import { RULES_MAX, SKILL_RULES_TERMS as T, zFieldState, zRuleRole, zSkillRules, type SkillRules } from "@orchesh/shared";
import { auditAs } from "./audit";

const zMatchRow = { text: z.string().trim().min(1).max(120), role: zRuleRole.optional(), state: zFieldState.optional() };
/** What the editor sends: rows without ids. */
export const zRuleRows = z.strictObject({
  failure: z.array(z.strictObject({ ...zMatchRow, outcome: z.string().trim().min(1).max(60) })).max(RULES_MAX),
  check: z.array(z.strictObject(zMatchRow)).max(RULES_MAX),
});
export type RuleRows = z.infer<typeof zRuleRows>;

export const zSaveRules = z.strictObject({ subagentId: z.uuid(), rows: zRuleRows });

/** A refusal the owner can read. */
export class RulesRefused extends Error {}

/** Editor rows → the signed rule set (ids f1.., c1..), or the words to show. Pure. */
export function rulesFromRows(raw: unknown): { ok: true; rules: SkillRules } | { ok: false; error: string } {
  const rows = zRuleRows.safeParse(raw);
  if (!rows.success) {
    const tooMany = rows.error.issues.some((i) => i.code === "too_big" && i.path.length === 1);
    return { ok: false, error: tooMany ? T.tooMany(RULES_MAX) : T.failed };
  }
  // R2 at the trust boundary: a rule's text and outcome are owner words, never a value (PAN, number, email ...). The shared
  // schema cannot import the snapshot guard, so the check lives here, where the editor's rows come in (shortcut: rules.json
  // read back from storage is not re-checked for this; it is signed text the owner pressed save on).
  for (const [kind, , list] of [[T.kindFailure, "failure", rows.data.failure], [T.kindCheck, "check", rows.data.check]] as const) {
    for (const [i, r] of list.entries()) {
      const outcome = "outcome" in r ? (r as { outcome: string }).outcome : "";
      if (looksLikeValue(r.text) || looksLikeValue(outcome)) return { ok: false, error: T.valueLike(kind, i + 1) };
    }
  }
  const rules = zSkillRules.safeParse({
    v: 1,
    failure: rows.data.failure.map((r, i) => ({ id: `f${i + 1}`, when: matchOf(r), outcome: r.outcome })),
    check: rows.data.check.map((r, i) => ({ id: `c${i + 1}`, expect: matchOf(r) })),
  });
  return rules.success ? { ok: true, rules: rules.data } : { ok: false, error: T.failed };
}
const matchOf = (r: { text: string; role?: string | undefined; state?: string | undefined }) =>
  ({ text: r.text, ...(r.role ? { role: r.role } : {}), ...(r.state ? { state: r.state } : {}) });

export interface SaveRulesDeps { sign: typeof approveAndSign }
const realDeps: SaveRulesDeps = { sign: approveAndSign };

/** Writes and signs the next version with `rules`; the recipe, field map and gates are the live version's, unchanged. */
export async function saveRules(
  tx: Tx, userId: string, input: unknown, deps: SaveRulesDeps = realDeps,
): Promise<{ skillId: string; version: number }> {
  const parsed = zSaveRules.safeParse(input);
  if (!parsed.success) throw new RulesRefused(T.failed);
  const built = rulesFromRows(parsed.data.rows);
  if (!built.ok) throw new RulesRefused(built.error);
  // RLS limits this to the user's own sub-agents; the user_id check is the second line (another user's id is refused).
  const [sub] = await tx.select({ id: subagents.id }).from(subagents)
    .where(and(eq(subagents.id, parsed.data.subagentId), eq(subagents.userId, userId)));
  if (!sub) throw new RulesRefused(T.nothingLive);
  // Lock the sub-agent row first: a concurrent saveDraft waits, so the live version read next is not stale.
  await tx.select({ id: subagents.id }).from(subagents)
    .where(and(eq(subagents.id, sub.id), eq(subagents.userId, userId))).for("update");
  const [live] = await tx.select({ id: skills.id }).from(skills).where(and(eq(skills.subagentId, sub.id), eq(skills.status, "approved")));
  if (!live) throw new RulesRefused(T.nothingLive);
  const v = await loadVerifiedSkill(tx, live.id).catch(() => null);
  if (!v) throw new RulesRefused(T.checkFailed);
  const draft = await writeSkillVersion(tx, {
    userId, subagentId: sub.id,
    files: { "recipe.json": v.recipe, "fieldmap.json": v.fieldmap, "gates.json": v.gates, "rules.json": built.rules },
  });
  const signed = await deps.sign(tx, { skillId: draft.id, userId });
  await auditAs(tx, { userId, actor: "user" }, "skill.rules", signed.id,
    `v${signed.version} · ${built.rules.failure.length} stop, ${built.rules.check.length} check · ${signed.contentHash.slice(0, 12)}`);
  return { skillId: signed.id, version: signed.version };
}

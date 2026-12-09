/**
 * FIND layer 2: ONE small-model call when a skill version is saved or approved (`prompts/system/skill-describe.md`,
 * purpose `route`, code-built forced tool `skill_describe`, one ai_usage row, R11). The model reads LABELS only: the
 * skill's name, its sites and its step labels (R2, R3). Code validates the answer (describe-check.ts: shape, length caps,
 * no value of the run, no value the user holds anywhere) and stores it on the skill version (skills.description /
 * desc_examples). Skills saved before this lane are described lazily, the first time they are listed (`describeMissing`).
 */
import { AiError, call, type CodeTool } from "@orchesh/ai-proxy";
import { and, anyValueCheck, asc, desc, eq, isNotNull, isNull, lt, loadVerifiedSkill, or, readRunValueForTyping, runs, runValues, skills, subagents, type Tx } from "@orchesh/db";
import { isSecretName, textHoldsValue, zAiPurpose } from "@orchesh/shared";
import { checkDescribed, zDescribe, type Description } from "./describe-check";
import { cleanHost } from "../../site-check";
import { quoted } from "./text";

/** Skills described at most in one listing (a listing never costs more than this many calls). */
export const BACKFILL_PER_LIST = 3;
/** A skill whose description was refused (or whose call failed) is not tried again for this long (round 2, LOW-3). */
export const DESCRIBE_BACKOFF_MS = 6 * 60 * 60 * 1000;
const LABELS_MAX = 30;
const LABEL_CHARS = 60;

const tool: CodeTool = {
  name: "skill_describe",
  description: "One plain line about the skill and exactly 5 ways a user might ask for it (two in Hinglish).",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["description", "examples"],
    properties: {
      description: { type: "string", maxLength: 200 },
      examples: { type: "array", minItems: 3, maxItems: 8, items: { type: "string", maxLength: 120 } },
    },
  },
};

/**
 * The labels the model reads: name, sites, step labels. Never a value (R2): code drops any label that holds a value of a run of
 * this skill or a value the user holds anywhere (hash check), and a name that does. All text is quoted as data (text.ts `quoted`).
 */
export async function describeInput(tx: Tx, skillId: string, userId?: string): Promise<string | null> {
  try {
    const sk = await tx.transaction((sp) => loadVerifiedSkill(sp, skillId));
    const [row] = await tx.select({ name: subagents.name, userId: subagents.userId }).from(subagents).where(eq(subagents.id, sk.skill.subagentId)).limit(1);
    const who = userId ?? row?.userId;
    const held = await heldValues(tx, skillId);
    const holds = async (t: string) => held.some((v) => textHoldsValue(t, v)) || (!!who && (await holdsAnyValue(tx, who, [t])));
    const labels = new Set<string>();
    const add = async (raw: string | undefined) => {
      const l = (raw ?? "").replace(/\s+/g, " ").trim().slice(0, LABEL_CHARS);
      if (l && !labels.has(l) && !(await holds(l))) labels.add(l);
    };
    for (const s of sk.recipe.steps) await add(s.target?.label[0] ?? s.intent);
    for (const f of Object.values(sk.fieldmap)) await add(f.label);
    const sites = sk.recipe.domains.map(cleanHost).filter((h): h is string => h !== null);
    const name = (row?.name ?? sk.recipe.name).slice(0, 80);
    return [`name: ${quoted(await holds(name) ? "(named by the owner)" : name)}`, `sites: ${sites.join(", ") || "-"}`,
      `step labels: ${[...labels].slice(0, LABELS_MAX).map((l) => quoted(l)).join(", ") || "-"}`].join("\n");
  } catch {
    return null; // a skill that does not verify is not described
  }
}

/** Every value a run of this skill held (decrypted for this check only, never logged), for the validation. */
async function heldValues(tx: Tx, skillId: string): Promise<string[]> {
  const rows = await tx.select({ runId: runValues.runId, name: runValues.name }).from(runValues)
    .innerJoin(runs, eq(runs.id, runValues.runId)).where(eq(runs.skillId, skillId)).limit(200);
  const out: string[] = [];
  for (const r of rows) {
    if (isSecretName(r.name)) continue;
    const v = await readRunValueForTyping(tx, r.runId, r.name);
    if (v?.value) out.push(v.value);
  }
  return out;
}

/** Does any word, or any two next words, of `texts` equal a value the user holds anywhere? (hash check, no decrypt) */
export async function holdsAnyValue(tx: Tx, userId: string, texts: readonly string[]): Promise<boolean> {
  const is = await anyValueCheck(tx, userId);
  for (const t of texts) {
    const w = t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    for (let i = 0; i < w.length; i++) {
      if (is(w[i]!) || (i + 1 < w.length && is(`${w[i]} ${w[i + 1]}`))) return true;
    }
  }
  return false;
}

/**
 * Describes one skill version. Stores nothing and returns null when the model fails or code refuses the answer (the
 * ai_usage row stays in the caller's tx). `ctx.sessionId` is optional (a listing has none).
 */
export async function describeSkill(
  tx: Tx, ctx: { userId: string; sessionId?: string }, skillId: string,
): Promise<Description | null> {
  const ok = await describeOnce(tx, ctx, skillId);
  // A refusal or a failure is remembered: `described_at` is set with no description, and the lazy backfill waits DESCRIBE_BACKOFF_MS.
  if (!ok) await tx.update(skills).set({ describedAt: new Date() }).where(and(eq(skills.id, skillId), isNull(skills.description)));
  return ok;
}

async function describeOnce(
  tx: Tx, ctx: { userId: string; sessionId?: string }, skillId: string,
): Promise<Description | null> {
  const skill = await describeInput(tx, skillId, ctx.userId);
  if (!skill) return null;
  let raw: unknown;
  try {
    ({ output: raw } = await call(
      { purpose: zAiPurpose.enum.route, prompt: "skill-describe", schema: zDescribe, tool, vars: { skill } },
      { tx, userId: ctx.userId, ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}) },
    ));
  } catch (e) {
    if (e instanceof AiError) return null;
    throw e;
  }
  const ok = checkDescribed(raw, await heldValues(tx, skillId));
  if (!ok) return null;
  if (await holdsAnyValue(tx, ctx.userId, [ok.description, ...ok.examples])) return null;
  // A savepoint for the write alone: a database error here keeps the ai_usage row of the call above (R11) and the caller's transaction.
  try {
    await tx.transaction((sp) => sp.update(skills).set({ description: ok.description, descExamples: ok.examples, describedAt: new Date() }).where(eq(skills.id, skillId)));
  } catch { return null; }
  return ok;
}

/** The newest approved, signed skill versions of the user with no description yet (oldest skill first). */
export async function undescribed(tx: Tx, limit: number): Promise<string[]> {
  const rows = await tx.select({ id: skills.id, sub: skills.subagentId }).from(skills)
    .innerJoin(subagents, eq(subagents.id, skills.subagentId))
    .where(and(eq(skills.status, "approved"), isNotNull(skills.kmsSignature), isNull(subagents.mergedInto),
      or(isNull(skills.describedAt), and(isNull(skills.description), lt(skills.describedAt, new Date(Date.now() - DESCRIBE_BACKOFF_MS))))))
    .orderBy(asc(skills.createdAt), desc(skills.version));
  return rows.slice(0, limit).map((r) => r.id);
}

/** Lazy backfill: describes up to BACKFILL_PER_LIST saved skills that have none. A failed one is tried again next listing. */
export async function describeMissing(tx: Tx, ctx: { userId: string; sessionId?: string }): Promise<number> {
  let n = 0;
  // A savepoint per skill: a database error in one describe never aborts the caller's transaction (round 2, LOW-2).
  for (const id of await undescribed(tx, BACKFILL_PER_LIST)) if (await tx.transaction((sp) => describeSkill(sp, ctx, id)).catch(() => null)) n++;
  return n;
}

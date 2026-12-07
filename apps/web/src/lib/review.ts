/**
 * Review screen data (B7.4, docs/09 §4, F-09: the user checks fields before submit). Server only.
 * Rows = the fieldmap value names that recipe steps fill, in recipe order, grouped by recipe page.
 * No value is decrypted here (FX1.3: only typing time decrypts): a row shows the session value's name, label,
 * source and whether it passed its check when it was saved. The AI never sees any of this (R2, R3).
 * Every fact comes from the database (R13).
 */
import { runName } from "./list-format";
import { eq, loadVerifiedSkill, runSteps, runs, skills, subagents, type Tx } from "@orchesh/db";
import { zStepMethod, type RunStatus } from "@orchesh/shared";
import { runFieldMeta, type SessionValueSource } from "./session-values";

/** pass/fail = saved validity; missing = required and no value (fails); empty = optional, no value. */
type CheckState = "pass" | "fail" | "missing" | "empty";
type FillState = "ok" | "failed" | "human" | "not_reached";
type ValueSource = SessionValueSource;

interface ReviewRow {
  bind: string;
  label: string;
  /** true = the session holds a value for this name. */
  has: boolean;
  source: ValueSource | null;
  check: CheckState;
  fill: FillState;
  /** The session value changed after the run started (docs/09 U4). */
  changed: boolean;
}

export interface Review {
  runId: string;
  status: RunStatus;
  sessionId: string | null;
  subagentName: string;
  pages: { page: string; rows: ReviewRow[] }[];
  summary: { total: number; filled: number; failing: number; changed: number };
}

export class ReviewError extends Error {}

/** The run's header facts, under RLS. Only runs of a saved soldier have a review. */
async function runFacts(tx: Tx, runId: string) {
  const [r] = await tx
    .select({ status: runs.status, sessionId: runs.sessionId, skillId: runs.skillId, startedAt: runs.startedAt, goal: runs.goal, skillStatus: skills.status, subagentName: subagents.name })
    .from(runs)
    .leftJoin(skills, eq(skills.id, runs.skillId))
    .leftJoin(subagents, eq(subagents.id, skills.subagentId))
    .where(eq(runs.id, runId));
  if (!r) throw new ReviewError("Run not found.");
  return r;
}

/** Value names the verified skill fills: first recipe step per name, in recipe order. Throws SkillIntegrityError (fail closed). */
async function filledBinds(tx: Tx, skillId: string) {
  const { recipe, fieldmap } = await loadVerifiedSkill(tx, skillId);
  const out = new Map<string, { stepId: string; page: string }>();
  for (const s of recipe.steps) {
    if (s.value && Object.hasOwn(fieldmap, s.value) && !out.has(s.value)) out.set(s.value, { stepId: s.id, page: s.page });
  }
  return { binds: out, fieldmap };
}

/** Builds the review of one run. */
export async function loadReview(tx: Tx, runId: string): Promise<Review> {
  const run = await runFacts(tx, runId);
  // CORE2-2 (§6.3 REVIEW: never "Run not found"): a learning run's draft is not a signed skill yet: its review has the
  // run's facts and no field rows (the verified fieldmap exists only after Save).
  const { binds, fieldmap } = run.skillId && run.skillStatus === "approved" ? await filledBinds(tx, run.skillId) : { binds: new Map<string, { stepId: string; page: string }>(), fieldmap: {} as Record<string, never> };
  const values = await runFieldMeta(tx, runId); // CORE2-1: the run's own values, then the profile's (V-3)
  const steps = new Map(
    (await tx.select({ stepId: runSteps.stepId, ok: runSteps.ok, method: runSteps.method })
      .from(runSteps).where(eq(runSteps.runId, runId)))
      .map((s) => [s.stepId, s]),
  );

  const pages = new Map<string, ReviewRow[]>();
  for (const [bind, at] of binds) {
    const entry = fieldmap[bind]!;
    const v = values.get(bind);
    const check: CheckState = !v ? (entry.required ? "missing" : "empty") : v.valid ? "pass" : "fail";
    const s = steps.get(at.stepId);
    const fill: FillState = !s ? "not_reached"
      : s.method === zStepMethod.enum.human ? "human"
      : s.ok === true ? "ok"
      : s.ok === false ? "failed"
      : "not_reached";
    const row: ReviewRow = {
      bind,
      label: entry.label.trim() || v?.label || bind,
      has: !!v,
      source: v?.source ?? null,
      check,
      fill,
      changed: !!v && !!run.startedAt && v.updatedAt > run.startedAt,
    };
    pages.set(at.page, [...(pages.get(at.page) ?? []), row]);
  }

  const rows = [...pages.values()].flat();
  return {
    runId,
    status: run.status,
    sessionId: run.sessionId,
    subagentName: run.subagentName ?? runName({ goal: run.goal }),
    pages: [...pages].map(([page, rows]) => ({ page, rows })),
    summary: {
      total: rows.length,
      filled: rows.filter((r) => r.fill === "ok" || r.fill === "human").length,
      failing: rows.filter((r) => r.check === "fail" || r.check === "missing").length,
      changed: rows.filter((r) => r.changed).length,
    },
  };
}

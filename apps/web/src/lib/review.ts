/**
 * Review screen data (B7.4, docs/09 §4, docs/01 "CA / partner checks before submit"). Server only.
 * Rows = the fieldmap binds that recipe steps fill, in recipe order, grouped by recipe page.
 * PII leaves this file masked (loadProfile); the validator check decrypts on the server and drops the value.
 * Never log values; the AI never sees any of this (R2, R3). Every fact comes from the database (R13).
 */
import { clientFields, clients, eq, loadVerifiedSkill, runSteps, runs, subagents, tasks, type Tx } from "@orchesh/db";
import { FIELD_VALIDATORS, zStepMethod, type RunStatus, type zValueSource } from "@orchesh/shared";
import type { z } from "zod";
import { FIELDS, type FieldKey } from "./clients";
import { ClientError, loadProfile, revealValue } from "./clients-server";

/** pass/fail = validator result; missing = required and no value (fails); empty = optional, no value; none = no validator. */
export type CheckState = "pass" | "fail" | "missing" | "empty" | "none";
export type FillState = "ok" | "failed" | "human" | "not_reached";
export type ValueSource = z.infer<typeof zValueSource>;

export interface ReviewRow {
  bind: string;
  label: string;
  /** Profile key when the bind is a profile field (`client.<key>`), else null. */
  key: FieldKey | null;
  /** Plain value, or the mask of a PII value. null = no value. */
  shown: string | null;
  /** true = PII with a value: Show decrypts it on demand (audited). */
  canReveal: boolean;
  source: ValueSource | null;
  check: CheckState;
  fill: FillState;
  /** client_fields.updated_at after the run started (docs/09 U4). */
  changed: boolean;
}

export interface Review {
  runId: string;
  status: RunStatus;
  clientId: string;
  clientName: string;
  subagentName: string;
  pages: { page: string; rows: ReviewRow[] }[];
  summary: { total: number; filled: number; failing: number; changed: number };
}

export class ReviewError extends Error {}

const keyOf = (bind: string): FieldKey | null => {
  const k = bind.startsWith("client.") ? bind.slice("client.".length) : "";
  return Object.hasOwn(FIELDS, k) ? (k as FieldKey) : null;
};

/** The run's header facts, under RLS. */
async function runFacts(tx: Tx, runId: string) {
  const [r] = await tx
    .select({
      status: runs.status, skillId: runs.skillId, startedAt: runs.startedAt,
      clientId: clients.id, clientName: clients.displayName, subagentName: subagents.name,
    })
    .from(runs)
    .innerJoin(tasks, eq(tasks.id, runs.taskId))
    .innerJoin(clients, eq(clients.id, tasks.clientId))
    .innerJoin(subagents, eq(subagents.id, tasks.subagentId))
    .where(eq(runs.id, runId));
  if (!r) throw new ReviewError("Run not found.");
  return r;
}

/** Binds the verified skill fills: first recipe step per bind, in recipe order. Throws SkillIntegrityError (fail closed). */
async function filledBinds(tx: Tx, skillId: string) {
  const { recipe, fieldmap } = await loadVerifiedSkill(tx, skillId);
  const out = new Map<string, { stepId: string; page: string }>();
  for (const s of recipe.steps) {
    if (s.bind && Object.hasOwn(fieldmap, s.bind) && !out.has(s.bind)) out.set(s.bind, { stepId: s.id, page: s.page });
  }
  return { binds: out, fieldmap };
}

/** Builds the review of one run. */
export async function loadReview(tx: Tx, runId: string): Promise<Review> {
  const run = await runFacts(tx, runId);
  const { binds, fieldmap } = await filledBinds(tx, run.skillId);
  const profile = new Map((await loadProfile(tx, run.clientId)).map((f) => [f.key, f]));
  const updated = new Map(
    (await tx.select({ field: clientFields.field, updatedAt: clientFields.updatedAt })
      .from(clientFields).where(eq(clientFields.clientId, run.clientId)))
      .map((r) => [r.field, r.updatedAt]),
  );
  const steps = new Map(
    (await tx.select({ stepId: runSteps.stepId, ok: runSteps.ok, method: runSteps.method })
      .from(runSteps).where(eq(runSteps.runId, runId)))
      .map((s) => [s.stepId, s]),
  );

  const pages = new Map<string, ReviewRow[]>();
  for (const [bind, at] of binds) {
    const entry = fieldmap[bind]!;
    const key = keyOf(bind);
    const f = key ? profile.get(key) : undefined;
    const has = !!f && f.shown !== null && !f.unreadable;

    let check: CheckState;
    if (!has) check = entry.required ? "missing" : "empty";
    else if (!f.valid) check = "fail";
    else if (!entry.validator) check = "none";
    else {
      // The full value stays here: validated, then dropped. Not a reveal, so no audit row.
      // shortcut: PII with a validator is decrypted twice (loadProfile for the mask, revealValue here) — upgrade: have loadProfile return a check callback or the validator result.
      const value = FIELDS[f.key].pii ? await revealValue(tx, run.clientId, f.key).catch(() => null) : f.shown;
      check = value !== null && FIELD_VALIDATORS[entry.validator].safeParse(value).success ? "pass" : "fail";
    }

    const s = steps.get(at.stepId);
    const fill: FillState = !s ? "not_reached"
      : s.method === zStepMethod.enum.human ? "human"
      : s.ok === true ? "ok"
      : s.ok === false ? "failed"
      : "not_reached";

    const u = updated.get(bind);
    const row: ReviewRow = {
      bind,
      label: entry.label.trim() || (key ? FIELDS[key].label : bind),
      key,
      shown: has ? f.shown : null,
      canReveal: has && FIELDS[f.key].pii,
      source: has ? (f.source as ValueSource) : null,
      check,
      fill,
      changed: !!u && !!run.startedAt && u > run.startedAt,
    };
    pages.set(at.page, [...(pages.get(at.page) ?? []), row]);
  }

  const rows = [...pages.values()].flat();
  return {
    runId,
    status: run.status,
    clientId: run.clientId,
    clientName: run.clientName,
    subagentName: run.subagentName,
    pages: [...pages].map(([page, rows]) => ({ page, rows })),
    summary: {
      total: rows.length,
      filled: rows.filter((r) => r.fill === "ok" || r.fill === "human").length,
      failing: rows.filter((r) => r.check === "fail" || r.check === "missing").length,
      changed: rows.filter((r) => r.changed).length,
    },
  };
}

/** Full value of one bind of this run's review (reveal on demand). The caller audits `run.review.reveal`. */
export async function revealReviewValue(tx: Tx, runId: string, bind: string): Promise<string> {
  const run = await runFacts(tx, runId);
  const { binds } = await filledBinds(tx, run.skillId);
  const key = keyOf(bind);
  if (!binds.has(bind) || !key) throw new ReviewError("This field is not part of this review.");
  try {
    return await revealValue(tx, run.clientId, key);
  } catch (e) {
    if (e instanceof ClientError) throw new ReviewError(e.message);
    throw new ReviewError("This value cannot be read.");
  }
}

/**
 * Lane rules #11: the run's audit trail, written beside each logged step (loop.ts `rec`, training.ts saveStep) and each
 * gate. Names and labels only (R2/R3): the value is named (`session.x`), the target is the step's saved label, and a
 * label that is the text of a session value (`valueHashes`) is left out. The trail never breaks a run: the write runs
 * in a savepoint, so a refused (value-like) row or ANY database error (e.g. a seq clash of two writers) is logged
 * and skipped, and the caller's transaction (step, gate) goes on.
 */
import { addTrail, TrailError, type StepRecord, type Tx, type TrailInput } from "@orchesh/db";
import { SESSION_FILE_RE, SESSION_VALUE_RE, type RecipeStep } from "@orchesh/shared";
import { textHash } from "@orchesh/snapshot";

/** The trail row of one logged step. Pure. */
export function trailOfStep(step: RecipeStep | undefined, stepId: string, row: Pick<StepRecord, "ok" | "method" | "failureClass" | "ms">, valueHashes?: ReadonlySet<string>): TrailInput {
  const label = step?.target?.label[0]?.trim();
  const name = step?.value ?? step?.file;
  const failure = row.failureClass && /^[a-z_]{1,40}$/.test(row.failureClass) ? row.failureClass : undefined;
  const outcome = row.ok === false ? "failed" : row.method === "repair" ? "repaired" : row.method === "human" ? "human" : "ok";
  return {
    stepId,
    action: step?.op ?? (step?.gate ? "GATE" : "STEP"),
    target: label && !valueHashes?.has(textHash(label)) ? label : null,
    valueName: name && (SESSION_VALUE_RE.test(name) || SESSION_FILE_RE.test(name)) ? name : null,
    outcome,
    ms: row.ms ?? null,
    // shortcut: the note is a code word, not the repair's new label — upgrade: store the RepairNote change, value-checked (SHORTCUTS 325)
    repairNote: failure ? `failure: ${failure}` : outcome === "repaired" ? "repaired by AI" : null,
  };
}

/** Writes a trail row in a savepoint; any failure is logged (error name only) and skipped, never thrown. */
export async function writeTrail(t: Tx, runId: string, userId: string, i: TrailInput): Promise<void> {
  try {
    await t.transaction((sp) => addTrail(sp as Tx, runId, userId, i));
  } catch (e) {
    console.error(`engine: trail row skipped for run ${runId}: ${e instanceof TrailError ? e.message : e instanceof Error ? e.name : "error"}`);
  }
}

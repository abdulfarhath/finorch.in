/**
 * Lane rules #11: the run's audit trail, written beside each logged step (loop.ts `rec`, training.ts saveStep) and each
 * gate. Names and labels only (R2/R3): the value is named (`session.x`), the target is the step's saved label, and a
 * label that is the text of a session value (`valueHashes`) is left out. The trail never breaks a run: a refused
 * (value-like) row is logged and skipped; a database error still fails the transaction like any step write.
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
    repairNote: failure ? `failure: ${failure}` : outcome === "repaired" ? "repaired by AI" : null,
  };
}

/** Writes a trail row; a refused row is logged (name only) and skipped. */
export async function writeTrail(t: Tx, runId: string, userId: string, i: TrailInput): Promise<void> {
  try {
    await addTrail(t, runId, userId, i);
  } catch (e) {
    if (!(e instanceof TrailError)) throw e;
    console.error(`engine: trail row refused for run ${runId}: ${e.message}`);
  }
}

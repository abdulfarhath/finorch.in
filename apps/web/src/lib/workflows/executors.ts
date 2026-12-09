/**
 * #5 WORKFLOWS (D-wf1): the real executor of each block kind.
 *
 *  skill    starts a REPLAY run of the saved skill in the workflow run's work session, with the block's inputs read by
 *           name (param <- value name) and typed by code (scopeRunValues). The run is created here and queued; after the
 *           commit a `RunStarter` tries to start it (the FINORCH browser on the server; in the bench the fake
 *           extension). A run the server cannot start now stays queued and the block note says so; the owner's open
 *           browser starts it from the run page. `finish` copies the declared outputs from the run's values into the
 *           workflow scope BY NAME (a file output the run downloaded is copied into the session, downloads2) and maps
 *           the run's end status to an outcome. Run start: skill-run.ts (shared with the loop).
 *  loop     loop.ts: one replay run of the skill per row of a table file, on lane/listloop's driver (D-integ-wf).
 *  extract  extract.ts: a CSV / XLSX file read by code into a table file or one value (D-integ-wf).
 *  email, http     lib/workflows/email.ts and http.ts (#14).
 */
import { afterCommit, readRunValueForTyping, runs, inArray, type Tx } from "@orchesh/db";
import { WORKFLOW_TERMS, isSessionFileName, type WorkflowOutcome } from "@orchesh/shared";
import { later } from "../later";
import { emailExecutor } from "./email";
import { extractExecutor } from "./extract";
import { httpExecutor } from "./http";
import { loopExecutor, stopListsOfRuns } from "./loop";
import { fileFromRuns, readInputs, START_AFTER_MS, startSkillRun } from "./skill-run";
import type { BlockExecutor, Executors } from "./types";

export { runIsLive, setRunStarter, type RunStart, type RunStarter } from "./skill-run";

// ── skill ─────────────────────────────────────────────────────────────────────────────────────────────────────

const refused = (note: string) => ({ kind: "ended" as const, outcome: "failed" as const, note });

export const skillExecutor: BlockExecutor<Extract<import("@orchesh/shared").WorkflowBlock, { kind: "skill" }>> = {
  async run(tx, ctx, block, scope) {
    // 1. The inputs, read by NAME. A name with no value fails the block (the owner sees which one).
    const inputs = await readInputs(tx, ctx, block.inputs, scope);
    if (!inputs.ok) return refused(inputs.note);
    // 2. The run (typed by code, started after the commit).
    const r = await startSkillRun(tx, ctx, { subagentId: block.subagentId, label: block.label, values: inputs.values, blockId: block.id });
    if (!r.ok) return refused(r.note);
    return { kind: "started", runIds: [r.start.run_id], note: WORKFLOW_TERMS.queued };
  },

  async finish(tx, ctx, block, scope, runIds) {
    const rows = await tx.select({ id: runs.id, status: runs.status, owed: runs.govSubmitOwed, submitted: runs.ownerSubmitAt }).from(runs).where(inArray(runs.id, runIds));
    const outcome: WorkflowOutcome = rows.length > 0 && rows.every((r) => r.status === "done") ? "done" : rows.some((r) => r.status === "stopped") ? "stopped" : "failed";
    if (outcome !== "done") return { outcome, note: outcome === "stopped" ? "The run was stopped." : "The run did not finish." };
    // R4 / R12 (integ review, closes shortcut 376; D-integ-review1 M1): a government run that ended still owing the owner's own
    // Submit is not a done block: the block HOLDS for the owner (waiting_owner, whatever its onFail), so the workflow never goes
    // on past a filing the owner has not made (the API says needs_owner too).
    if (rows.some((r) => r.owed && !r.submitted)) return { hold: WORKFLOW_TERMS.submitOwed };
    // The declared outputs: the run's own values (and its files, which live in the same work session) by name.
    const missing: string[] = [];
    for (const name of block.outputs) {
      if (isSessionFileName(name)) {
        // A session file of that name, else the file the run downloaded into that slot (downloads2), copied into the session.
        if (!(await scope.file(name)) && !(await fileFromRuns(tx, ctx, scope, name, runIds))) missing.push(name);
        continue;
      }
      let got: { value: string; scope: string } | null = null;
      for (const id of runIds) {
        const v = await readRunValueForTyping(tx, id, name);
        if (v && v.scope === "run") { got = v; break; }
      }
      if (!got) { missing.push(name); continue; }
      await scope.put(name, name, got.value); // the guarded scope only lets a declared output through
    }
    return missing.length ? { outcome: "failed", note: `The skill did not make ${missing.join(", ")}.`.slice(0, 200) } : { outcome: "done" };
  },
};

/** Stops the skill runs of a stopped workflow (an ended one is left alone), and a loop block's list. The listeners hear it after the commit. */
export async function stopSkillRuns(tx: Tx, userId: string, runIds: string[]): Promise<void> {
  const { controlRun, runStatusChanged } = await import("../runs");
  // D-integ-review1 (M1): a loop block held for the owner's government Submit has a paused list and an ended run: stop the list.
  await stopListsOfRuns(tx, userId, runIds);
  const rows = await tx.select({ id: runs.id, status: runs.status }).from(runs).where(inArray(runs.id, runIds));
  for (const r of rows) {
    if (["done", "failed", "stopped"].includes(r.status)) continue;
    const run = await tx.transaction((sp) => controlRun(sp, { userId, actor: "user" }, r.id, "stop")).catch(() => null);
    if (!run) continue;
    // After the COMMIT of the outer transaction (a rollback tells nobody); no open one: the timer alone.
    const tell = () => later("workflow stop run", () => runStatusChanged(run.id, run.status), START_AFTER_MS);
    if (!afterCommit(tell)) tell();
  }
}

// ── loop, extract (D-integ-wf): lane/listloop's driver and the sheet readers ─────────────────────────────────

/** Runs the block's skill once per row of the table `over` (loop.ts). */
export type LoopExecutor = Executors["loop"];
/** Reads the table or one value out of `file.x` and saves it as `as` (extract.ts). */
export type ExtractExecutor = Executors["extract"];

// On globalThis: the integrator wires loop / extract once at server start (server.ts), and the Next server actions must see
// the same executors (they load their own module copy).
const holder = globalThis as unknown as { finorchWorkflowExecutors?: Executors };
export const realExecutors: Executors = (holder.finorchWorkflowExecutors ??= {
  skill: skillExecutor,
  loop: loopExecutor,
  extract: extractExecutor,
  email: emailExecutor,
  http: httpExecutor,
});

/** Tests swap the loop / extract executors here (the defaults are the real ones); the engine does not change. */
export function wireExecutors(w: Partial<Pick<Executors, "loop" | "extract">>): void {
  Object.assign(realExecutors, w);
}

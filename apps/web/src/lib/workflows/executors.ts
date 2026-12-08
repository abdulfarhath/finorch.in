/**
 * #5 WORKFLOWS (D-wf1): the real executor of each block kind.
 *
 *  skill    starts a REPLAY run of the saved skill in the workflow run's work session, with the block's inputs read by
 *           name (param <- value name) and typed by code (scopeRunValues). The run is created here and queued; after the
 *           commit a `RunStarter` tries to start it (the FINORCH browser on the server; in the bench the fake
 *           extension). A run the server cannot start now stays queued and the block note says so; the owner's open
 *           browser starts it from the run page. `finish` copies the declared outputs from the run's values into the
 *           workflow scope BY NAME and maps the run's end status to an outcome.
 *  loop, extract   STUBS behind the interfaces below (lane/listloop, lane/extract, lane/downloads are not in this base).
 *           The integrator replaces them with `wireExecutors({ loop, extract })`; the engine is not touched.
 *  email, http     lib/workflows/email.ts and http.ts (#14).
 */
import { afterCommit, and, createRun, eq, isTerminal, readRunValueForTyping, RunError, runs, inArray, withUser, type Tx } from "@orchesh/db";
import { RELEARN_TERMS, WORKFLOW_TERMS, isSessionFileName, zRunMode, type WorkflowOutcome } from "@orchesh/shared";
import { auditAs } from "../audit";
import { relearnDue } from "../engine/relearn";
import { applyRunMode } from "../gov";
import { later } from "../later";
import { setOrderAction, skillOrderAction } from "../order-action";
import { putSessionBytes } from "../sessions-api";
import { scopeRunValues } from "../start-values";
import { subagentStartUrl } from "../start-url";
import { emailExecutor } from "./email";
import { httpExecutor } from "./http";
import type { BlockExecutor, Executors } from "./types";

// ── How a queued run reaches a browser ────────────────────────────────────────────────────────────────────────

export interface RunStart { run_id: string; mode: string; start_url?: string; title?: string }
/** Starts a queued run now, if the server can (the FINORCH browser). false = left queued for the owner's own browser. */
export interface RunStarter {
  start(userId: string, s: RunStart): Promise<boolean>;
}

/** The FINORCH browser on the server, when it is set up and already paired for this user. Never pairs by itself. */
const hostStarter: RunStarter = {
  async start(userId, s) {
    const { hostConfig, httpHostClient } = await import("../browser/host-client");
    const cfg = hostConfig();
    if (!cfg) return false;
    try {
      const r = await httpHostClient(cfg).start({ userId, start: { t: "start", ...s } });
      if (r.ok) (await import("../browser/registry")).serverRuns.set(s.run_id, userId);
      return r.ok;
    } catch {
      return false;
    }
  },
};

let starter: RunStarter = hostStarter;
/** The bench puts the fake extension here; `null` restores the FINORCH browser. */
export function setRunStarter(s: RunStarter | null): void {
  starter = s ?? hostStarter;
}

/** The run row is there (committed) and not ended, read as its owner under RLS. */
export async function runIsLive(userId: string, runId: string): Promise<boolean> {
  const { appDb } = await import("../db");
  const [r] = await withUser(appDb(), userId, (tx) => tx.select({ status: runs.status }).from(runs).where(and(eq(runs.id, runId), eq(runs.userId, userId))));
  return !!r && !isTerminal(r.status);
}

/** A queued run is started 300 ms after the commit (the same kick as engine/api.ts), never inside the transaction. */
const START_AFTER_MS = 300;

// ── skill ─────────────────────────────────────────────────────────────────────────────────────────────────────

const refused = (note: string) => ({ kind: "ended" as const, outcome: "failed" as const, note });

export const skillExecutor: BlockExecutor<Extract<import("@orchesh/shared").WorkflowBlock, { kind: "skill" }>> = {
  async run(tx, ctx, block, scope) {
    // 1. The inputs, read by NAME. A name with no value fails the block (the owner sees which one).
    const values: Record<string, string> = {};
    for (const [param, from] of Object.entries(block.inputs)) {
      if (isSessionFileName(param)) {
        const f = await scope.file(from);
        if (!f) return refused(`The file ${from} is missing.`);
        // Same work session as the run: a file of the same name is already there; another name is copied under the param's.
        if (param !== from) await putSessionBytes(tx, { id: ctx.userId }, { sessionId: ctx.sessionId, name: param, fileName: f.fileName, mime: f.mime, bytes: Buffer.from(f.bytes) });
        continue;
      }
      const v = await scope.get(from);
      if (v === null) return refused(`The value ${from} is missing.`);
      values[param] = v;
    }
    // 2. The run.
    if (await relearnDue(tx, block.subagentId)) return refused(RELEARN_TERMS.refused);
    let created;
    try {
      created = await createRun(tx, { userId: ctx.userId, sessionId: ctx.sessionId, chatId: null, mode: zRunMode.enum.replay, subagentId: block.subagentId });
    } catch (e) {
      if (e instanceof RunError) return refused(e.message.slice(0, 200));
      throw e;
    }
    await setOrderAction(tx, created.id, await skillOrderAction(tx, block.subagentId));
    const scoped = await scopeRunValues(tx, { sessionId: ctx.sessionId, runId: created.id, keepRunId: null, values });
    if (scoped.errors.length) return refused(`A value was refused: ${scoped.errors.map((x) => x.key).join(", ")}.`.slice(0, 200));
    const mode = await applyRunMode(tx, created);
    await auditAs(tx, { userId: ctx.userId, actor: "system" }, "run.create", created.id, `workflow run ${ctx.workflowRunId} · block ${block.id} · subagent ${block.subagentId} · ${mode}`);
    const startUrl = await subagentStartUrl(tx, block.subagentId);
    const start: RunStart = { run_id: created.id, mode, title: block.label.slice(0, 80), ...(startUrl && URL.canParse(startUrl) ? { start_url: startUrl } : {}) };
    const go = async () => {
      // The hook also fires when only a SAVEPOINT that made this run rolled back (the outer transaction committed): start it
      // only when the run row exists and has not ended (D-wf10).
      if (!(await runIsLive(ctx.userId, created.id))) return;
      const ok = await starter.start(ctx.userId, start);
      if (!ok) console.log(`workflows: run ${created.id} is queued for the owner's browser`);
    };
    // Only after the creating transaction COMMITS (a rollback never starts a run that does not exist); no open one: a timer.
    if (!afterCommit(() => later("workflow start run", go, START_AFTER_MS))) later("workflow start run", go, START_AFTER_MS);
    return { kind: "started", runIds: [created.id], note: WORKFLOW_TERMS.queued };
  },

  async finish(tx, _ctx, block, scope, runIds) {
    const rows = await tx.select({ id: runs.id, status: runs.status }).from(runs).where(inArray(runs.id, runIds));
    const outcome: WorkflowOutcome = rows.length > 0 && rows.every((r) => r.status === "done") ? "done" : rows.some((r) => r.status === "stopped") ? "stopped" : "failed";
    if (outcome !== "done") return { outcome, note: outcome === "stopped" ? "The run was stopped." : "The run did not finish." };
    // The declared outputs: the run's own values (and its files, which live in the same work session) by name.
    const missing: string[] = [];
    for (const name of block.outputs) {
      if (isSessionFileName(name)) {
        if (!(await scope.file(name))) missing.push(name);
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

/** Stops the skill runs of a stopped workflow (an ended one is left alone). The listeners hear it after the commit. */
export async function stopSkillRuns(tx: Tx, userId: string, runIds: string[]): Promise<void> {
  const { controlRun, runStatusChanged } = await import("../runs");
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

// ── loop, extract: stubs behind the lanes' interfaces ─────────────────────────────────────────────────────────

const NOT_BUILT = "This block is not built yet.";
const notBuilt: BlockExecutor<never> = { run: async () => ({ kind: "ended", outcome: "failed", note: NOT_BUILT }) };

/** lane/listloop: runs the block's skill once per item of the list `over`. */
export type LoopExecutor = Executors["loop"];
/** lane/extract (+ lane/downloads for the file): reads the table or values out of `file.x` and saves them as `as`. */
export type ExtractExecutor = Executors["extract"];

// On globalThis: the integrator wires loop / extract once at server start (server.ts), and the Next server actions must see
// the same executors (they load their own module copy).
const holder = globalThis as unknown as { finorchWorkflowExecutors?: Executors };
export const realExecutors: Executors = (holder.finorchWorkflowExecutors ??= {
  skill: skillExecutor,
  loop: notBuilt as LoopExecutor,
  extract: notBuilt as ExtractExecutor,
  email: emailExecutor,
  http: httpExecutor,
});

/** The integrator wires the lanes that are not in this base (listloop, extract) here; the engine does not change. */
export function wireExecutors(w: Partial<Pick<Executors, "loop" | "extract">>): void {
  Object.assign(realExecutors, w);
}

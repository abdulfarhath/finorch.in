/**
 * #5 WORKFLOWS (D-wf1, D-integ-wf): how a workflow block starts ONE replay run of a saved skill. Shared by the skill block
 * (executors.ts) and the loop block (loop.ts: one run per list row), so both start runs the same way: the values are
 * typed into the run by code (scopeRunValues, R2), the run's gates and free-mode rules are the run's own, and the run is
 * handed to a browser only after the creating transaction commits.
 */
import { afterCommit, and, createRun, eq, isTerminal, RunError, runs, withUser, type Tx } from "@orchesh/db";
import { RELEARN_TERMS, isSessionFileName, zRunMode } from "@orchesh/shared";
import { createHash } from "node:crypto";
import { blobStoreFromEnv } from "@orchesh/vault";
import { auditAs } from "../audit";
import { relearnDue } from "../engine/relearn";
import { resolveFileSlot } from "../file-slots";
import { applyRunMode } from "../gov";
import { later } from "../later";
import { setOrderAction, skillOrderAction } from "../order-action";
import { putSessionBytes } from "../sessions-api";
import { scopeRunValues } from "../start-values";
import { subagentStartUrl } from "../start-url";
import type { WorkflowCtx, WorkflowScope } from "./types";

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
export const START_AFTER_MS = 300;

export type Started = { ok: true; start: RunStart } | { ok: false; note: string };

/**
 * Creates one replay run of `subagentId` in the workflow's work session with `values` (by name) typed in by code, and
 * starts it after the commit. A refusal is a plain note (a name, never a value).
 */
export async function startSkillRun(tx: Tx, ctx: WorkflowCtx, o: { subagentId: string; label: string; values: Record<string, string>; blockId: string }): Promise<Started> {
  if (await relearnDue(tx, o.subagentId)) return { ok: false, note: RELEARN_TERMS.refused };
  let created;
  try {
    created = await createRun(tx, { userId: ctx.userId, sessionId: ctx.sessionId, chatId: null, mode: zRunMode.enum.replay, subagentId: o.subagentId });
  } catch (e) {
    if (e instanceof RunError) return { ok: false, note: e.message.slice(0, 200) };
    throw e;
  }
  await setOrderAction(tx, created.id, await skillOrderAction(tx, o.subagentId));
  const scoped = await scopeRunValues(tx, { sessionId: ctx.sessionId, runId: created.id, keepRunId: null, values: o.values });
  if (scoped.errors.length) return { ok: false, note: `A value was refused: ${scoped.errors.map((x) => x.key).join(", ")}.`.slice(0, 200) };
  const mode = await applyRunMode(tx, created);
  await auditAs(tx, { userId: ctx.userId, actor: "system" }, "run.create", created.id, `workflow run ${ctx.workflowRunId} · block ${o.blockId} · subagent ${o.subagentId} · ${mode}`);
  const startUrl = await subagentStartUrl(tx, o.subagentId);
  const start: RunStart = { run_id: created.id, mode, title: o.label.slice(0, 80), ...(startUrl && URL.canParse(startUrl) ? { start_url: startUrl } : {}) };
  const go = async () => {
    // The hook also fires when only a SAVEPOINT that made this run rolled back (the outer transaction committed): start it
    // only when the run row exists and has not ended (D-wf10).
    if (!(await runIsLive(ctx.userId, created.id))) return;
    const ok = await starter.start(ctx.userId, start);
    if (!ok) console.log(`workflows: run ${created.id} is queued for the owner's browser`);
  };
  // Only after the creating transaction COMMITS (a rollback never starts a run that does not exist); no open one: a timer.
  if (!afterCommit(() => later("workflow start run", go, START_AFTER_MS))) later("workflow start run", go, START_AFTER_MS);
  return { ok: true, start };
}

/**
 * A block's inputs read by NAME (param <- value name). A file input is put in the work session under the param's name.
 * `skip` = the source names a caller fills itself (a loop's item). A name with no value fails the block (the note names it).
 */
export async function readInputs(
  tx: Tx, ctx: WorkflowCtx, inputs: Record<string, string>, scope: WorkflowScope, skip?: string,
): Promise<{ ok: true; values: Record<string, string> } | { ok: false; note: string }> {
  const values: Record<string, string> = {};
  for (const [param, from] of Object.entries(inputs)) {
    if (from === skip) continue;
    if (isSessionFileName(param)) {
      const f = await scope.file(from);
      if (!f) return { ok: false, note: `The file ${from} is missing.` };
      // Same work session as the run: a file of the same name is already there; another name is copied under the param's.
      if (param !== from) await putSessionBytes(tx, { id: ctx.userId }, { sessionId: ctx.sessionId, name: param, fileName: f.fileName, mime: f.mime, bytes: Buffer.from(f.bytes) });
      continue;
    }
    const v = await scope.get(from);
    if (v === null) return { ok: false, note: `The value ${from} is missing.` };
    values[param] = v;
  }
  return { ok: true, values };
}

/**
 * D-integ-wf (downloads2): a file a skill run of this workflow downloaded (or was given) lives in that run's stored-file
 * slot, not in the work session. The block's declared file output `name` is copied into the work session (through the
 * guarded scope, so only a declared output can be written), so every later block finds it by name. Only the runs the
 * engine gave this block are searched (never "the newest file in the slot": another client's file is never used, H2).
 * The bytes are checked against the stored hash and the blob must sit under this user. No model sees the file (R2).
 */
export async function fileFromRuns(tx: Tx, ctx: WorkflowCtx, scope: WorkflowScope, name: string, runIds: readonly string[]): Promise<boolean> {
  if (!isSessionFileName(name) || !scope.putFile) return false;
  for (const runId of [...runIds].reverse()) {
    const f = await resolveFileSlot(tx, { runId, sessionId: null, slot: name });
    if (!f || !f.s3Key.startsWith(`u/${ctx.userId}/`)) continue;
    const bytes = await blobStoreFromEnv().get(f.s3Key).catch(() => null);
    if (!bytes || createHash("sha256").update(bytes).digest("hex") !== f.sha256) continue;
    await scope.putFile(name, f.name, f.mime, bytes);
    return true;
  }
  return false;
}

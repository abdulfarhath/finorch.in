/**
 * #5 WORKFLOWS (D-wf1): the state machine of one workflow run. The engine owns the ORDER, the status of each block, the
 * per-block `onFail`, the condition and the wait. A block of any other kind is done by an executor (types.ts), which
 * returns what happened; values pass between blocks by NAME through the run's vault (scope.ts), and a block may read
 * and write only the names its definition declares (guardedScope).
 *
 * Shape (no nested top-level transaction, bench PGlite rules): every entry takes the caller's `tx`.
 *   startWorkflowRun(tx, ...)   verifies the live version (R8), makes the run + its work session, copies start values
 *                               by name, and runs the blocks until one has to wait.
 *   advance(tx, id)             runs blocks from the cursor; a block that started skill run(s) or waits stops it.
 *   resumeFromRun(tx, id)       the skill run(s) of the current block ended: executor.finish, then advance.
 *   retryBlock(tx, id)          the owner answered a question of the current block: it runs again.
 *   stopWorkflowRun(tx, ...)    the owner stops the run.
 * R8: the signature is verified before the run and again before EACH block. Audit rows hold ids and names only (R2).
 */
import {
  afterCommit, and, audit, createWorkSession, eq, inArray, isTerminal, liveWorkflowVersion, loadVerifiedWorkflow, readProfileValueForTyping, runs, uuidv7,
  withUser, WorkflowIntegrityError, workflowAsks, workflowRuns, workflows, type Tx,
} from "@orchesh/db";
import {
  blockOutputs, blockReads, EMAIL_HTTP_TERMS, labelOfName, type WorkflowBlock, type WorkflowBlockState, type WorkflowDefinition, type WorkflowOutcome,
  type WorkflowRunStatus, type WorkflowTrigger,
} from "@orchesh/shared";
import { appDb } from "../db";
import { later } from "../later";
import { guardedScope, ScopeError, sessionScope } from "./scope";
import type { BlockResult, Executors, FinishResult, WorkflowCtx } from "./types";

export class WorkflowError extends Error {
  constructor(readonly code: "not_found" | "bad_value" | "conflict" | "integrity", message: string) {
    super(message);
    this.name = "WorkflowError";
  }
}

/** What the engine needs from outside: the executors (fakes in tests), the clock, and how to stop skill runs. */
export interface EngineDeps {
  executors: Executors;
  now: () => Date;
  /** Stops the skill runs a stopped workflow started (default: lib/workflows/executors.ts stopSkillRuns). */
  stopRuns: (tx: Tx, userId: string, runIds: string[]) => Promise<void>;
}

let override: Partial<EngineDeps> | null = null;
/** Tests and the bench replace parts of the deps (executors, clock). `null` puts the real ones back. */
export function setEngineDeps(d: Partial<EngineDeps> | null): void {
  override = d;
}

async function depsOf(): Promise<EngineDeps> {
  const real = override?.executors && override.stopRuns ? null : await import("./executors");
  return {
    executors: override?.executors ?? real!.realExecutors,
    now: override?.now ?? (() => new Date()),
    stopRuns: override?.stopRuns ?? real!.stopSkillRuns,
  };
}

const SKIPPED_NOTE = "Not run.";
const NO_CHECK = "This workflow's saved version did not pass its check, so it was not run.";

type RunRow = typeof workflowRuns.$inferSelect;
const isFailed = (o: WorkflowOutcome) => o === "failed" || o === "stopped";

const initialStates = (d: WorkflowDefinition): WorkflowBlockState[] => d.blocks.map((b) => ({ id: b.id, status: "pending" }));
const ctxOf = (run: RunRow, free: boolean): WorkflowCtx => ({
  userId: run.userId, workflowId: run.workflowId, workflowRunId: run.id, sessionId: run.sessionId, chatId: run.chatId, free,
});

/** Skips every block still pending from `from` on. */
function skipRest(states: WorkflowBlockState[], from: number, note = SKIPPED_NOTE): void {
  for (let i = from; i < states.length; i++) {
    if (states[i]!.status === "pending") states[i] = { ...states[i]!, status: "skipped", outcome: "skipped", note };
  }
}

/** A note for a block that threw: names and plain reasons only, never a value or a driver message. */
const noteOfError = (e: unknown): string =>
  e instanceof ScopeError || e instanceof WorkflowError ? e.message.slice(0, 200) : `The block could not run (${e instanceof Error ? e.name : "error"}).`;

async function userFree(tx: Tx, userId: string): Promise<boolean> {
  const { freeMode } = await import("../policy");
  return freeMode(tx, userId);
}

// ── start ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Starts a run of the workflow's live version for `userId` (the caller runs under withUser as that user, RLS). Start
 * values (names the definition lists) are given by name and checked like any value; a start value not given is read
 * from the owner's profile of that name (a scheduled run has nobody to ask). The first blocks run now, in `tx`.
 */
export async function startWorkflowRun(
  tx: Tx, userId: string, workflowId: string,
  o: { trigger: WorkflowTrigger; chatId?: string | null; values?: Readonly<Record<string, string>> },
): Promise<{ workflowRunId: string }> {
  const [wf] = await tx.select({ id: workflows.id, name: workflows.name, archived: workflows.archived, userId: workflows.userId })
    .from(workflows).where(eq(workflows.id, workflowId)).limit(1);
  if (!wf || wf.userId !== userId || wf.archived) throw new WorkflowError("not_found", "Workflow not found.");
  const live = await liveWorkflowVersion(tx, workflowId);
  if (!live) throw new WorkflowError("not_found", "This workflow has no saved version.");
  let verified;
  try {
    verified = await loadVerifiedWorkflow(tx, live.id); // R8: fail closed
  } catch (e) {
    if (e instanceof WorkflowIntegrityError) {
      await audit(tx, { userId, actor: "system", action: "workflow.run.refused", target: workflowId, detail: `version ${live.version}` });
      throw new WorkflowError("integrity", NO_CHECK);
    }
    throw e;
  }
  const def = verified.definition;
  const given = o.values ?? {};
  const allowed = new Set(def.startValues);
  for (const k of Object.keys(given)) if (!allowed.has(k)) throw new WorkflowError("bad_value", `${k.slice(0, 80)} is not a start value of this workflow.`);

  const session = await createWorkSession(tx, { userId, title: `workflow ${wf.name}`.slice(0, 200), kind: "workflow" });
  const scope = sessionScope(tx, { userId, sessionId: session.id });
  for (const name of def.startValues) {
    const v = given[name]?.trim();
    if (v) {
      try {
        await scope.put(name, labelOfName(name), v);
      } catch {
        throw new WorkflowError("bad_value", `The value ${name} is empty or too long.`); // never the value
      }
      continue;
    }
    const p = name.startsWith("session.") ? await readProfileValueForTyping(tx, userId, name) : null;
    if (p?.value) await scope.put(name, labelOfName(name), p.value);
  }

  const id = uuidv7();
  await tx.insert(workflowRuns).values({
    id, userId, workflowId, versionId: verified.version.id, sessionId: session.id, chatId: o.chatId ?? null,
    trigger: o.trigger, status: "running", cursor: 0, blocks: initialStates(def),
  });
  await audit(tx, { userId, actor: o.trigger === "schedule" ? "system" : "user", action: "workflow.run.start", target: id, detail: `workflow ${workflowId} v${verified.version.version} ${o.trigger}` });
  await advance(tx, id);
  return { workflowRunId: id };
}

// ── the loop ──────────────────────────────────────────────────────────────────────────────────────────────────

const lockRun = async (tx: Tx, id: string): Promise<RunRow | null> =>
  (await tx.select().from(workflowRuns).where(eq(workflowRuns.id, id)).for("update"))[0] ?? null;

/** Runs the blocks of run `id` from its cursor until one has to wait, the run ends, or a block fails with onFail stop. */
export async function advance(tx: Tx, id: string, at?: Date): Promise<WorkflowRunStatus | null> {
  const run = await lockRun(tx, id);
  if (!run) return null;
  const d = await depsOf();
  return drive(tx, run, at ? { ...d, now: () => at } : d, null);
}

/**
 * The owner's answer to the current block's question is in: the block runs again. `blockId` = the block the answered ask
 * belongs to (L7): an answer for any other block than the current one does nothing.
 */
export async function retryBlock(tx: Tx, id: string, blockId?: string): Promise<WorkflowRunStatus | null> {
  const run = await lockRun(tx, id);
  if (!run || run.status !== "waiting_owner") return run?.status ?? null;
  if (blockId !== undefined && run.blocks[run.cursor]?.id !== blockId) return run.status;
  // D-integ-review1 (M1): a block that holds skill run(s) (a run waiting for the owner, or a government Submit still owed) is no
  // question: it is never started again here (that would start a second run); resumeFromRun finishes it.
  if (run.blocks[run.cursor]?.runIds?.length) return run.status;
  const states = run.blocks.map((s, i) => (i === run.cursor && s.status === "waiting_owner" ? { id: s.id, status: "pending" as const } : s));
  await tx.update(workflowRuns).set({ status: "running", blocks: states, updatedAt: new Date() }).where(eq(workflowRuns.id, id));
  return drive(tx, { ...run, status: "running", blocks: states }, await depsOf(), null);
}

/**
 * A skill run of workflow run `id` changed status. All the current block's runs ended: the executor's `finish` says
 * the outcome (and copies the declared outputs by name), then the next blocks run. A run that now waits for the owner
 * marks the block `waiting_owner`; one that runs again marks it `running`.
 */
export async function resumeFromRun(tx: Tx, id: string, runStatus?: string): Promise<WorkflowRunStatus | null> {
  const run = await lockRun(tx, id);
  if (!run || (run.status !== "running" && run.status !== "waiting_owner")) return run?.status ?? null;
  const st = run.blocks[run.cursor];
  if (!st?.runIds?.length || (st.status !== "running" && st.status !== "waiting_owner")) return run.status;
  const rows = await tx.select({ id: runs.id, status: runs.status }).from(runs).where(inArray(runs.id, st.runIds));
  if (rows.some((r) => !isTerminal(r.status))) {
    // Still going. A run that waits for the owner shows so on the block; one that goes on shows running.
    const waiting = rows.some((r) => ["waiting_human", "ready_to_submit", "needs_repair", "paused"].includes(r.status));
    const want = waiting ? "waiting_owner" : "running";
    if (st.status !== want || run.status !== want) {
      const states = run.blocks.map((s, i) => (i === run.cursor ? { ...s, status: want as WorkflowBlockState["status"] } : s));
      await tx.update(workflowRuns).set({ blocks: states, status: want, updatedAt: new Date() }).where(eq(workflowRuns.id, id));
    }
    return want;
  }
  void runStatus;
  // D-integ-review1 (M1): a block held for the owner's government Submit stays held (no write) until that Submit is recorded.
  if (st.held && st.status === "waiting_owner" && run.status === "waiting_owner" && (await submitStillOwed(tx, st.runIds))) return "waiting_owner";
  return drive(tx, { ...run, status: "running" }, await depsOf(), { runIds: st.runIds });
}

type Finished = { runIds: string[] } | { result: { outcome: WorkflowOutcome; note?: string } };

/** A done run of these still owes the owner's government Submit (runs.gov_submit_owed and no owner_submit_at). */
async function submitStillOwed(tx: Tx, runIds: string[]): Promise<boolean> {
  const rows = await tx.select({ status: runs.status, owed: runs.govSubmitOwed, at: runs.ownerSubmitAt }).from(runs).where(inArray(runs.id, runIds));
  return rows.some((r) => r.status === "done" && r.owed && !r.at);
}

async function drive(tx: Tx, run: RunRow, d: EngineDeps, finished: Finished | null): Promise<WorkflowRunStatus> {
  if (run.status !== "running") return run.status;
  const states: WorkflowBlockState[] = run.blocks.map((s) => ({ ...s }));
  let cursor = run.cursor;
  let status = "running" as WorkflowRunStatus; // assigned inside closures too: no narrowing
  let wakeAt: Date | null = null;
  let free: boolean | null = null;
  let archived: boolean | null = null;
  let fin = finished;

  for (;;) {
    // R8: the signature is checked before EACH block.
    let def: WorkflowDefinition;
    try {
      def = (await loadVerifiedWorkflow(tx, run.versionId)).definition;
    } catch (e) {
      if (!(e instanceof WorkflowIntegrityError)) throw e;
      const at = Math.min(cursor, states.length - 1);
      if (states[at] && (states[at]!.status === "pending" || states[at]!.status === "running" || states[at]!.status === "waiting_owner")) {
        states[at] = { ...states[at]!, status: "failed", outcome: "failed", note: NO_CHECK, endedAt: d.now().toISOString() };
      }
      skipRest(states, at + 1, NO_CHECK);
      await audit(tx, { userId: run.userId, actor: "system", action: "workflow.run.refused", target: run.id, detail: `block ${cursor}` });
      status = "failed";
      break;
    }
    while (states.length < def.blocks.length) states.push({ id: def.blocks[states.length]!.id, status: "pending" });
    if (cursor >= def.blocks.length) {
      status = "done";
      break;
    }
    const b = def.blocks[cursor]!;
    const st = states[cursor]!;
    const reads = [...blockReads(b), ...blockOutputs(b), ...(b.kind === "loop" ? [b.itemAs] : [])];
    const writes = [...blockOutputs(b), ...(b.kind === "loop" ? [b.itemAs] : [])];
    const scopeIn = (t: Tx) => guardedScope(sessionScope(t, { userId: run.userId, sessionId: run.sessionId }), { reads, writes });
    const end = (outcome: WorkflowOutcome, note?: string) => {
      const failed = isFailed(outcome);
      states[cursor] = {
        ...st, held: undefined, status: failed ? "failed" : outcome === "skipped" ? "skipped" : "done", outcome, ...(note ? { note: note.slice(0, 300) } : {}),
        endedAt: d.now().toISOString(), startedAt: st.startedAt ?? d.now().toISOString(), ...(st.send ? { send: "sent" as const } : {}),
      };
      if (failed && b.onFail === "stop") {
        skipRest(states, cursor + 1, "Not run: an earlier block failed.");
        status = "failed";
        return "stop" as const;
      }
      cursor++;
      return "next" as const;
    };

    // A block whose skill run(s) ended (resumeFromRun).
    if (fin && st.status !== "pending") {
      const f = fin;
      fin = null;
      let r: FinishResult;
      if ("result" in f) {
        r = f.result; // a send that ended (completeSend) or was given up (recoverSends)
      } else {
        const runIds = f.runIds;
        const exec = d.executors[b.kind as "skill"] as Executors["skill"] | undefined;
        try {
          if (b.kind === "condition" || b.kind === "wait" || !exec?.finish) r = await outcomeOfRuns(tx, runIds);
          else r = await tx.transaction((sp) => (exec.finish as NonNullable<typeof exec.finish>)(sp, ctxOf(run, false), b as never, scopeIn(sp), runIds));
        } catch (e) {
          r = { outcome: "failed", note: noteOfError(e) };
        }
      }
      if ("hold" in r) {
        // D-integ-review1 (M1): the owner's government Submit is owed: the block and the run wait for the owner, whatever the
        // block's onFail (never a failed block that "continue" would step past). Its run ids stay: resumeFromRun checks again.
        states[cursor] = { ...st, status: "waiting_owner", held: true, note: r.hold.slice(0, 300), startedAt: st.startedAt ?? d.now().toISOString() };
        status = "waiting_owner";
        await audit(tx, { userId: run.userId, actor: "system", action: "workflow.block.owner_submit", target: run.id, detail: `block ${b.id}` });
        break;
      }
      if ("more" in r) {
        // D-integ-wf: a loop block started its next row's run: the block keeps running and waits for THAT run.
        if (r.more.length) {
          states[cursor] = { ...st, held: undefined, status: "running", runIds: r.more, ...(r.note ? { note: r.note.slice(0, 300) } : {}) };
          break;
        }
        r = { outcome: "failed", note: "The block started nothing." }; // fail closed: never wait on no run
      }
      if (end(r.outcome, r.note) === "stop") break;
      continue;
    }
    // A block that is waiting (skill runs going, owner question, a sleep).
    if (st.status === "waiting_owner") {
      status = "waiting_owner";
      break;
    }
    if (st.status === "running") {
      if (st.until && new Date(st.until) <= d.now()) {
        if (end("done", b.kind === "wait" ? "Waited." : st.note) === "stop") break;
        continue;
      }
      if (st.until) wakeAt = new Date(st.until);
      break;
    }

    // LOW-6: a workflow that was removed starts nothing more (archive stops its open runs; this is the second line of defence).
    archived ??= (await tx.select({ a: workflows.archived }).from(workflows).where(eq(workflows.id, run.workflowId)).limit(1))[0]?.a ?? true;
    if (archived) {
      states[cursor] = { ...st, status: "failed", outcome: "stopped", note: "This workflow was removed, so it was stopped.", startedAt: d.now().toISOString(), endedAt: d.now().toISOString() };
      skipRest(states, cursor + 1, "Not run: the workflow was removed.");
      status = "stopped";
      break;
    }

    // ── a block that starts now
    if (b.kind === "condition") {
      const tested = def.blocks.findIndex((x) => x.id === b.block);
      const got = tested >= 0 ? states[tested] : undefined;
      const outcome = got?.outcome ?? (got?.status === "skipped" ? "skipped" : undefined);
      const act = outcome === b.is ? b.then : b.else;
      const at = d.now().toISOString();
      const done = (note: string) => { states[cursor] = { ...st, status: "done", note, startedAt: at, endedAt: at }; };
      if (act === "next") {
        done(`${outcome === b.is ? "Yes" : "No"}: went on.`);
        cursor++;
      } else if (act === "end") {
        done(`${outcome === b.is ? "Yes" : "No"}: ended the workflow.`);
        skipRest(states, cursor + 1, "Not run: the workflow ended.");
        status = "done";
        break;
      } else {
        const to = def.blocks.findIndex((x) => x.id === act.goto);
        if (to <= cursor) { // the definition checks this; refuse anyway
          states[cursor] = { ...st, status: "failed", outcome: "failed", note: "The jump goes to a block that is not later.", startedAt: at, endedAt: at };
          skipRest(states, cursor + 1);
          status = "failed";
          break;
        }
        done(`${outcome === b.is ? "Yes" : "No"}: jumped to "${def.blocks[to]!.label.slice(0, 40)}".`);
        for (let i = cursor + 1; i < to; i++) if (states[i]!.status === "pending") states[i] = { ...states[i]!, status: "skipped", outcome: "skipped", note: "Skipped by a jump." };
        cursor = to;
      }
      continue;
    }
    if (b.kind === "wait") {
      const until = new Date(d.now().getTime() + b.minutes * 60_000);
      states[cursor] = { ...st, status: "running", startedAt: d.now().toISOString(), until: until.toISOString(), note: `Waiting ${b.minutes} min.` };
      wakeAt = until;
      break;
    }

    // Every other kind: an executor. It runs in a savepoint, so a failed query fails the block, not the run.
    free ??= await userFree(tx, run.userId);
    const exec = d.executors[b.kind as Exclude<WorkflowBlock["kind"], "condition" | "wait">];
    states[cursor] = { ...st, status: "running", startedAt: d.now().toISOString() };
    let result: BlockResult;
    try {
      result = await tx.transaction((sp) => (exec as { run: (...a: unknown[]) => Promise<BlockResult> }).run(sp, ctxOf(run, free!), b, scopeIn(sp), { deferSend: true }));
    } catch (e) {
      result = { kind: "ended", outcome: "failed", note: noteOfError(e) };
    }
    if (result.kind === "ended") {
      if (end(result.outcome, result.note) === "stop") break;
      continue;
    }
    if (result.kind === "send") {
      // M2: only the INTENT is committed with this transaction; the real send runs after the commit (performSend).
      states[cursor] = { ...states[cursor]!, status: "running", send: "intent", sendAt: d.now().toISOString(), note: result.note.slice(0, 300) };
      scheduleSend(run.userId, run.id, b.id, result.perform);
      break;
    }
    if (result.kind === "started") {
      states[cursor] = { ...states[cursor]!, status: "running", runIds: result.runIds, ...(result.note ? { note: result.note.slice(0, 300) } : {}) };
      break;
    }
    if (result.kind === "ask_owner") {
      states[cursor] = { ...states[cursor]!, status: "waiting_owner", note: result.note.slice(0, 300) };
      status = "waiting_owner";
      await audit(tx, { userId: run.userId, actor: "system", action: "workflow.block.ask", target: run.id, detail: `block ${b.id} ask ${result.askId}` });
      break;
    }
    // sleep
    states[cursor] = { ...states[cursor]!, status: "running", until: result.until.toISOString(), ...(result.note ? { note: result.note.slice(0, 300) } : {}) };
    wakeAt = result.until;
    break;
  }

  const ended = status === "done" || status === "failed" || status === "stopped";
  await tx.update(workflowRuns).set({
    blocks: states, cursor, status, wakeAt: ended ? null : wakeAt, ...(ended ? { endedAt: d.now() } : {}), updatedAt: new Date(),
  }).where(eq(workflowRuns.id, run.id));
  if (ended) {
    await audit(tx, { userId: run.userId, actor: "system", action: "workflow.run.end", target: run.id, detail: status });
    await closeRunAsks(tx, run.userId, run.id);
  }
  return status;
}

// ── M2: the send happens AFTER the commit, at most once per (run, block) ──────────────────────────────────────

const SEND_FALLBACK_MS = 300;

/** Runs `performSend` once the open withUser transaction has committed (its row is then visible); with none open, a short timer. */
function scheduleSend(userId: string, runId: string, blockId: string, perform: (tx: Tx) => Promise<{ ok: true; note?: string } | { ok: false; note: string }>): void {
  const go = () => later("workflow send", () => performSend(userId, runId, blockId, perform));
  if (!afterCommit(go)) later("workflow send", () => performSend(userId, runId, blockId, perform), SEND_FALLBACK_MS);
}

/**
 * Transaction 1 claims the send (intent -> sending; any other state means it was already claimed, so NOTHING is sent), the
 * call runs outside any workflow transaction, transaction 2 writes the answer and goes on. A crash between 1 and 2 leaves
 * "sending": `recoverSends` then fails the block with a note and never sends again.
 */
export async function performSend(
  userId: string, runId: string, blockId: string, perform: (tx: Tx) => Promise<{ ok: true; note?: string } | { ok: false; note: string }>,
): Promise<boolean> {
  const claimed = await withUser(appDb(), userId, async (tx) => {
    const run = await lockRun(tx, runId);
    const st = run?.blocks[run.cursor];
    if (!run || run.status !== "running" || !st || st.id !== blockId || st.send !== "intent") return false;
    const states = run.blocks.map((s, i) => (i === run.cursor ? { ...s, send: "sending" as const, sendAt: new Date().toISOString() } : s));
    await tx.update(workflowRuns).set({ blocks: states, updatedAt: new Date() }).where(eq(workflowRuns.id, runId));
    return true;
  });
  if (!claimed) return false;
  let r: { ok: true; note?: string } | { ok: false; note: string };
  try {
    r = await withUser(appDb(), userId, (tx) => perform(tx));
  } catch {
    r = { ok: false, note: EMAIL_HTTP_TERMS.notSure }; // thrown after the call may have gone out: not sure
  }
  await completeWithRetry(userId, runId, blockId, r);
  return true;
}

/** Test seams for performSend: the writer of the answer and the waits (ms) between its tries. */
export const sendSeams = { complete: completeSend as typeof completeSend, retryMs: [50, 250, 1000] as number[] };

/**
 * LOW-3: the call is done and its answer is KNOWN, so writing it down is tried again a few times with a short wait before it is
 * given up (a lost answer would end as "may have been sent" through `recoverSends`: safe, but the real result is better).
 */
async function completeWithRetry(userId: string, runId: string, blockId: string, r: { ok: true; note?: string } | { ok: false; note: string }): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await withUser(appDb(), userId, (tx) => sendSeams.complete(tx, runId, blockId, r));
      return;
    } catch (e) {
      if (i >= sendSeams.retryMs.length) {
        console.error("workflows: could not write the send answer:", e instanceof Error ? e.name : "error");
        throw e;
      }
      await new Promise((ok) => setTimeout(ok, sendSeams.retryMs[i]));
    }
  }
}

/** The send answered: the block ends (done / failed) and the run goes on. A block not in "sending" is left alone. */
export async function completeSend(tx: Tx, id: string, blockId: string, r: { ok: true; note?: string } | { ok: false; note: string }): Promise<WorkflowRunStatus | null> {
  const run = await lockRun(tx, id);
  const st = run?.blocks[run.cursor];
  // LOW-2: the owner stopped the run while the call was out. The run stays stopped, but the block's note tells what really happened.
  if (run && run.status === "stopped" && st && st.id === blockId && st.send === "sending") {
    const states = run.blocks.map((s, i) => (i === run.cursor ? { ...s, send: "sent" as const, note: (r.ok ? EMAIL_HTTP_TERMS.sentBeforeStop : r.note).slice(0, 300) } : s));
    await tx.update(workflowRuns).set({ blocks: states, updatedAt: new Date() }).where(eq(workflowRuns.id, id));
    return run.status;
  }
  if (!run || run.status !== "running" || !st || st.id !== blockId || st.send !== "sending") return run?.status ?? null;
  return drive(tx, run, await depsOf(), { result: { outcome: r.ok ? "done" : "failed", ...(r.note ? { note: r.note } : {}) } });
}

/**
 * A send that was left half way (the process stopped): "intent" older than `intentMs` was never sent, so the block runs
 * again; "sending" older than `sendingMs` may have been sent, so it FAILS with a note (never sent twice).
 */
export async function recoverSends(tx: Tx, id: string, at: Date, o: { intentMs?: number; sendingMs?: number } = {}): Promise<WorkflowRunStatus | null> {
  const run = await lockRun(tx, id);
  const st = run?.blocks[run.cursor];
  if (!run || run.status !== "running" || !st?.send || st.send === "sent") return run?.status ?? null;
  const age = at.getTime() - new Date(st.sendAt ?? 0).getTime();
  // shortcut: stale send thresholds are fixed (intent 2 min, sending 10 min) — upgrade: per-sender timeouts from the transport (mail 30 s, HTTP 10 s) plus a margin, in settings
  if (st.send === "intent" && age >= (o.intentMs ?? 2 * 60_000)) {
    const states = run.blocks.map((s, i) => (i === run.cursor ? { id: s.id, status: "pending" as const } : s));
    await tx.update(workflowRuns).set({ blocks: states, updatedAt: new Date() }).where(eq(workflowRuns.id, id));
    return drive(tx, { ...run, blocks: states }, { ...(await depsOf()), now: () => at }, null);
  }
  if (st.send === "sending" && age >= (o.sendingMs ?? 10 * 60_000)) {
    return drive(tx, run, { ...(await depsOf()), now: () => at }, { result: { outcome: "failed", note: EMAIL_HTTP_TERMS.notSure } });
  }
  return run.status;
}

/** Default outcome of a block's skill runs when its executor has no `finish`: all done = done, a stop = stopped, else failed. */
async function outcomeOfRuns(tx: Tx, runIds: string[]): Promise<{ outcome: WorkflowOutcome }> {
  const rows = await tx.select({ status: runs.status }).from(runs).where(inArray(runs.id, runIds));
  if (rows.length && rows.every((r) => r.status === "done")) return { outcome: "done" };
  return { outcome: rows.some((r) => r.status === "stopped") ? "stopped" : "failed" };
}

/**
 * An ended or stopped run leaves no open question: its pending asks are closed ("no"; the card then does nothing), so a later
 * run never links to a card nobody can answer. A run that waited on THIS run's card (a link row) is asked again with its own card.
 * Lock order (D-wf10): the caller holds this run's lock (lockRun) BEFORE the ask rows are updated here; the owner's answer
 * (owner-ask.answerOwnerAskLocked) locks the runs first too. Not fully one order: the orphan re-drive below locks a linked
 * run AFTER its link row, so a stop racing an answer (linked run older) or two stops at once can deadlock; Postgres aborts one
 * and the owner presses again (nothing lost).
 * shortcut: closeRunAsks locks a linked run after its link row — upgrade: lock the workflow's open runs in id order (lockRunsOfAsk by workflow) before lockRun in stopWorkflowRun, and the orphan runs before deleting their link rows
 */
async function closeRunAsks(tx: Tx, userId: string, runId: string): Promise<void> {
  const closed = await tx.update(workflowAsks).set({ status: "no", answeredAt: new Date(), updatedAt: new Date() })
    .where(and(eq(workflowAsks.userId, userId), eq(workflowAsks.workflowRunId, runId), eq(workflowAsks.status, "pending"))).returning({ id: workflowAsks.id });
  for (const c of closed) {
    const orphans = await tx.delete(workflowAsks)
      .where(and(eq(workflowAsks.userId, userId), eq(workflowAsks.viaAskId, c.id), eq(workflowAsks.status, "pending"))).returning();
    for (const o of orphans) await retryBlock(tx, o.workflowRunId, o.blockId);
  }
}

// ── stop and wake ─────────────────────────────────────────────────────────────────────────────────────────────

/** The owner stops the run: the block that is going fails as "stopped", the rest are skipped, its skill runs are stopped. */
export async function stopWorkflowRun(tx: Tx, userId: string, id: string): Promise<void> {
  const run = await lockRun(tx, id);
  if (!run || run.userId !== userId) throw new WorkflowError("not_found", "Workflow run not found.");
  if ((["done", "failed", "stopped"] as WorkflowRunStatus[]).includes(run.status)) return;
  const d = await depsOf();
  const states: WorkflowBlockState[] = run.blocks.map((s) => ({ ...s }));
  const at = d.now().toISOString();
  const cur = states[run.cursor];
  if (cur && (cur.status === "running" || cur.status === "waiting_owner")) {
    if (cur.runIds?.length) await d.stopRuns(tx, userId, cur.runIds);
    // LOW-2: a send whose call is out may have gone: the note says so (never just "stopped"); completeSend then writes the real result.
    const note = cur.send === "sending" ? EMAIL_HTTP_TERMS.stoppedWhileSending : "You stopped this workflow.";
    states[run.cursor] = { ...cur, status: "failed", outcome: "stopped", note, endedAt: at };
  }
  skipRest(states, run.cursor, "Not run: you stopped the workflow.");
  await tx.update(workflowRuns).set({ blocks: states, status: "stopped", wakeAt: null, endedAt: d.now(), updatedAt: new Date() }).where(eq(workflowRuns.id, id));
  await audit(tx, { userId, actor: "user", action: "workflow.run.stop", target: id });
  await closeRunAsks(tx, userId, id);
}

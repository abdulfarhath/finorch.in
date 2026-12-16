/**
 * Run state machine (docs/02 §2–4, docs/06 §1). Code owns control flow (R4); Postgres enforces the
 * legal status moves with the `runs_status_check` trigger (migration 0004), which holds the same table
 * as RUN_TRANSITIONS below — change both together.
 * Every function runs inside the caller's transaction (withUser → RLS), so a failed step rolls back whole.
 */
import { and, asc, desc, eq, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import { zRunStatus, type HandoverKind, type RunMode, type RunStatus } from "@orchesh/shared";
import { audit } from "./audit.ts";
import type { Tx } from "./client.ts";
import { chats, gateEvents, runSteps, runs, skills, subagents, users, type RunLoopState, type RunWhere, type TrainingLoopState } from "./schema.ts";

const S = zRunStatus.enum;

/**
 * Legal run status moves. Same pairs as orchesh_run_status_check() (0004, replaced by 0020 for needs_repair).
 * CORE2-5 (SPEC-5 §5.4, A1): `needs_repair` = a replay could not do a step after its self-heal (the page changed). It is
 * neither "waiting for you" (waiting_human) nor a user pause / parked side task (paused).
 */
export const RUN_TRANSITIONS: Record<RunStatus, readonly RunStatus[]> = {
  [S.queued]: [S.running, S.waiting_human, S.paused, S.failed, S.stopped],
  [S.running]: [S.waiting_human, S.paused, S.ready_to_submit, S.needs_repair, S.done, S.failed, S.stopped],
  [S.waiting_human]: [S.running, S.paused, S.failed, S.stopped],
  [S.paused]: [S.running, S.waiting_human, S.failed, S.stopped],
  [S.ready_to_submit]: [S.running, S.waiting_human, S.paused, S.done, S.failed, S.stopped],
  [S.needs_repair]: [S.running, S.waiting_human, S.paused, S.failed, S.stopped],
  [S.done]: [],
  [S.failed]: [],
  [S.stopped]: [],
};

/**
 * CORE2-5 (A1): where a run that the engine must hold goes. A changed page (replay could not match it after its
 * self-heal) is `needs_repair` when the current status may move there (from running); every other hold, and a changed
 * page seen while the run already waits, is `paused` as before.
 */
export const holdStatus = (current: RunStatus, pageChanged: boolean): RunStatus =>
  pageChanged && RUN_TRANSITIONS[current].includes(S.needs_repair) ? S.needs_repair : S.paused;

const TERMINAL_RUN_STATUSES: readonly RunStatus[] = [S.done, S.failed, S.stopped];
export const isTerminal = (s: RunStatus) => TERMINAL_RUN_STATUSES.includes(s);

/** Expected refusals. Routes map `not_found` → 404 and `conflict` → 409. */
export class RunError extends Error {
  constructor(readonly code: "not_found" | "conflict", message: string) {
    super(message);
  }
}

/**
 * Credits plan: a run was refused for credits (its hold is more than the balance, or a go-on at 90% that the balance does
 * not cover). A RunError("conflict") so every caller shows its plain words; `errorCode` NO_CREDITS lets an API answer it
 * apart (HTTP 402).
 */
export class NoCreditsError extends RunError {
  readonly errorCode = "NO_CREDITS" as const;
  constructor(message: string, readonly need: number, readonly have: number) {
    super("conflict", message);
  }
}

type RunRow = typeof runs.$inferSelect;
/**
 * Credits plan: the app's meter (apps/web lib/credits/meter.ts), set once. Every hook runs in the caller's transaction.
 *   created     after a run row is inserted (createRun): reserve its hold; throw (NoCreditsError) to refuse the start.
 *   ended       after a METERED run (credits_mode set) reached its final status (transition): charge, release, refund.
 *               Run in a savepoint: a failure never stops the run's own move (the meter settles it later).
 *   gateClosing before closeGate closes a METERED run's open gate: a go-on at the 90% ask sets more aside; throw to keep
 *               it open.
 * Unset (tests, scripts): nothing is metered.
 */
export interface RunMeter {
  created(tx: Tx, run: RunRow): Promise<void>;
  ended(tx: Tx, run: RunRow): Promise<void>;
  gateClosing(tx: Tx, run: RunRow, gate: { kind: string; stepId: string | null }): Promise<void>;
}
const mg = globalThis as unknown as { orcheshRunMeter?: RunMeter | null };
/** Set (the app, once at load) or clear (null) the run meter. */
export const setRunMeter = (m: RunMeter | null) => { mg.orcheshRunMeter = m; };

/**
 * Start of the pause reason (run.pause audit detail) when the run cannot go on without a skill fix (A-76): the run
 * page shows the way out (Stop, or teach the sub-agent again). Resume only checks the page again.
 */
export const PAUSE_REPAIR = "Skill needs repair";

// ── Runs ───────────────────────────────────────────────────────────────────

/** The sub-agent's latest approved and signed skill version (R7, R8), or RunError("conflict"). */
async function latestSignedSkill(tx: Tx, subagentId: string) {
  // FK checks ignore RLS, so look the sub-agent up under RLS first: no run on another user's soldier.
  const [s] = await tx.select({ id: subagents.id }).from(subagents).where(eq(subagents.id, subagentId));
  if (!s) throw new RunError("not_found", "Subagent not found.");
  const [skill] = await tx.select({ id: skills.id }).from(skills)
    .where(and(
      eq(skills.subagentId, subagentId),
      eq(skills.status, "approved"),
      isNotNull(skills.approvedAt),
      isNotNull(skills.kmsSignature),
    ))
    .orderBy(desc(skills.version)).limit(1);
  if (!skill) throw new RunError("conflict", "This subagent has no saved steps yet. Save it first.");
  return skill;
}

/**
 * Creates a run. `replay` / `prepare` / `demo` of a saved soldier: pass `subagentId`, the run takes its latest
 * signed skill version. `training`: no skill yet (FX5.4 saves the steps); pass the order as `goal`.
 * Every run belongs to a work session (its values). CORE2-5 (R-5, RN-4): the run slot is the CHAT's, not the
 * session's or the user's: `chatId` writes runs.chat_id, and only an active run of the SAME chat refuses the start
 * (unique index `runs_one_active_per_chat`, 0020). A paused run (user pause, parked side task) does not hold the slot.
 * No `chatId` (POST /api/runs): the run has no chat; one active no-chat run per user (D-rev20).
 */
export async function createRun(
  tx: Tx,
  r: {
    userId: string; sessionId: string; chatId?: string | null; mode: RunMode; subagentId?: string | null; goal?: string | null;
    loopState?: RunLoopState;
    /** D-startcard1: where the run's browser is (the chat-start card's answer), written with the row so the hold at start prices it. Default local. */
    where?: RunWhere;
  },
) {
  const skill = r.subagentId ? await latestSignedSkill(tx, r.subagentId) : null;
  // demo ("i will show you", F-03 b) records a new task too: no skill yet, like training.
  if (!skill && r.mode !== "training" && r.mode !== "demo") throw new RunError("conflict", "Only a learning run starts without a saved subagent.");
  const chatId = r.chatId ?? null;
  if (chatId) {
    // Lock the CHAT row (RLS: the caller's own), so two starts in one chat cannot both pass the check below.
    const [c] = await tx.select({ id: chats.id }).from(chats).where(eq(chats.id, chatId)).for("update");
    if (!c) throw new RunError("not_found", "Chat not found.");
    const [active] = await tx.select({ id: runs.id, status: runs.status, startedAt: runs.startedAt }).from(runs)
      .where(and(eq(runs.chatId, chatId), notInArray(runs.status, [...SLOT_FREE_STATUSES]))).limit(1);
    if (active && await neverStarted(tx, active)) {
      // loop 4.1: the extension never picked this run up (no tab, closed panel, page left), so it can never connect.
      await transition(tx, active.id, S.failed);
      await audit(tx, { userId: r.userId, actor: "system", action: "run.fail", target: active.id, detail: "the extension never took the run; a new start came" });
    } else if (active) throw new RunError("conflict", CHAT_SLOT_TAKEN);
  } else {
    // D-rev20: a run with no chat (POST /api/runs) is limited to one active no-chat run per user (RLS: the caller's
    // runs). Lock the user's row so two such starts cannot both pass.
    const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.id, r.userId)).for("update");
    if (!u) throw new RunError("not_found", "User not found.");
    const [active] = await tx.select({ id: runs.id, status: runs.status, startedAt: runs.startedAt }).from(runs)
      .where(and(isNull(runs.chatId), notInArray(runs.status, [...SLOT_FREE_STATUSES]))).limit(1);
    if (active && await neverStarted(tx, active)) {
      await transition(tx, active.id, S.failed);
      await audit(tx, { userId: r.userId, actor: "system", action: "run.fail", target: active.id, detail: "the extension never took the run; a new start came" });
    } else if (active) throw new RunError("conflict", NO_CHAT_SLOT_TAKEN);
  }
  const [run] = await tx.insert(runs).values({
    userId: r.userId, sessionId: r.sessionId, chatId, skillId: skill?.id ?? null, mode: r.mode, goal: r.goal ?? null,
    ...(r.loopState ? { loopState: r.loopState } : {}), ...(r.where ? { where: r.where } : {}),
  }).returning();
  // Credits plan: the hold is taken in the same transaction as the run row; a refusal (NoCreditsError) rolls both back.
  await mg.orcheshRunMeter?.created(tx, run!);
  return run!;
}

/** Statuses that do not hold a chat's run slot (same list as the `runs_one_active_per_chat` predicate, 0020). */
export const SLOT_FREE_STATUSES: readonly RunStatus[] = [S.done, S.failed, S.stopped, S.paused];

/** D-rev20: the refusal when another run started outside a chat is still open. */
export const NO_CHAT_SLOT_TAKEN = "Another run started outside a chat is still open. Finish it or stop it first.";

/** The refusal when this chat's own task is still open (another chat never blocks: RN-4). */
export const CHAT_SLOT_TAKEN = "This chat's task is still open. Finish it, pause it or stop it, then give the order again.";

/** A run the extension never picked up: still queued, never running, no step logged (same test as `endUnstartedRun`). */
async function neverStarted(tx: Tx, r: { id: string; status: RunStatus; startedAt: Date | null }): Promise<boolean> {
  if (r.status !== S.queued || r.startedAt) return false;
  const [step] = await tx.select({ id: runSteps.id }).from(runSteps).where(eq(runSteps.runId, r.id)).limit(1);
  return !step;
}

const lockRun = async (tx: Tx, runId: string) => {
  const [run] = await tx.select().from(runs).where(eq(runs.id, runId)).for("update");
  if (!run) throw new RunError("not_found", "Run not found.");
  return run;
};

const endHooks = new Set<(runId: string) => void>();
/** A hook called after a run reaches a final status (done, failed, stopped...): for memory kept per run. Must not throw. */
export const onRunEnd = (fn: (runId: string) => void) => { endHooks.add(fn); };

/**
 * Moves a run to `to`. Same status → no-op (idempotent retries).
 * Illegal move → RunError("conflict"); the DB trigger refuses it too.
 */
export async function transition(tx: Tx, runId: string, to: RunStatus) {
  const run = await lockRun(tx, runId);
  if (run.status === to) return run;
  if (!RUN_TRANSITIONS[run.status].includes(to)) {
    throw new RunError("conflict", `A ${run.status} run cannot move to ${to}.`);
  }
  const now = new Date();
  if (isTerminal(to)) await closeOpenGates(tx, runId, now);
  const [row] = await tx.update(runs).set({
    status: to,
    startedAt: to === S.running && !run.startedAt ? now : undefined,
    endedAt: isTerminal(to) ? now : undefined,
  }).where(eq(runs.id, runId)).returning();
  if (isTerminal(to) && mg.orcheshRunMeter && row!.creditsMode) {
    const meter = mg.orcheshRunMeter;
    // Credits plan: charge + release in the same transaction as the final status, in a savepoint so a metering failure
    // never undoes the move (the meter settles a run it missed later: it is idempotent).
    await tx.transaction((sp) => meter.ended(sp, row!)).catch((e: unknown) => console.error("credits: run not settled now:", e instanceof Error ? e.name : typeof e));
  }
  if (isTerminal(to)) for (const fn of endHooks) { try { fn(runId); } catch { /* a hook never blocks the run */ } }
  return row!;
}

// ── Steps ──────────────────────────────────────────────────────────────────

export type StepRecord = Pick<typeof runSteps.$inferInsert,
  "pageSig" | "method" | "ok" | "failureClass" | "ms" | "aiTurns" | "position">;

/** Logs one recipe step. Idempotent on (run_id, step_id): a retry overwrites the same row. */
export async function recordStep(tx: Tx, runId: string, stepId: string, s: StepRecord) {
  const [run] = await tx.select({ userId: runs.userId }).from(runs).where(eq(runs.id, runId));
  if (!run) throw new RunError("not_found", "Run not found.");
  const [row] = await tx.insert(runSteps).values({ ...s, userId: run.userId, runId, stepId })
    .onConflictDoUpdate({ target: [runSteps.runId, runSteps.stepId], set: { ...s, updatedAt: new Date() } })
    .returning();
  return row!;
}

/** Marks `stepId` as the last confirmed step (its expect passed). Resume starts after it. */
export async function confirmStep(tx: Tx, runId: string, stepId: string) {
  const [step] = await tx.select({ ok: runSteps.ok }).from(runSteps)
    .where(and(eq(runSteps.runId, runId), eq(runSteps.stepId, stepId)));
  if (!step?.ok) throw new RunError("conflict", "Only a logged, passed step can be confirmed.");
  await tx.update(runs).set({ confirmedStepId: stepId }).where(eq(runs.id, runId));
}

/** Where a reconnecting extension / restarted loop picks up: the step after `confirmedStepId`. */
export async function resumePoint(tx: Tx, runId: string) {
  const [run] = await tx.select({
    status: runs.status, mode: runs.mode, skillId: runs.skillId,
    confirmedStepId: runs.confirmedStepId,
  }).from(runs).where(eq(runs.id, runId));
  if (!run) throw new RunError("not_found", "Run not found.");
  const [gate] = await tx.select({ kind: gateEvents.kind, stepId: gateEvents.stepId }).from(gateEvents)
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt)));
  return { ...run, openGate: gate ?? null };
}

// ── Gates (R1: a human does every gate) ────────────────────────────────────

/** Closes the run's open gate and adds its open time to runs.active_human_s. Returns true if one was open. */
async function closeOpenGates(tx: Tx, runId: string, now: Date): Promise<boolean> {
  const closed = await tx.update(gateEvents).set({ closedAt: now })
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt)))
    .returning({ openedAt: gateEvents.openedAt });
  const secs = closed.reduce((n, g) => n + Math.max(0, Math.round((now.getTime() - g.openedAt.getTime()) / 1000)), 0);
  if (secs > 0) await tx.update(runs).set({ activeHumanS: sql`${runs.activeHumanS} + ${secs}` }).where(eq(runs.id, runId));
  return closed.length > 0;
}

/**
 * Opens a human gate and moves the run to waiting_human (a paused run stays paused).
 * Idempotent: the same kind already open → that row. A different open kind is closed first (one open gate per run).
 */
/**
 * `hold` (CORE2-5 phase 2, RN-5): the status the run waits in. Default waiting_human ("waiting for you"); a replay
 * step that could not be done is `needs_repair` (the gate row names the step). A paused run stays paused.
 */
export async function openGate(tx: Tx, runId: string, g: { kind: HandoverKind; stepId?: string | null; hold?: typeof S.waiting_human | typeof S.needs_repair }) {
  const run = await lockRun(tx, runId);
  if (isTerminal(run.status)) throw new RunError("conflict", `The run is ${run.status}.`);
  const [open] = await tx.select().from(gateEvents)
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt)));
  if (open?.kind === g.kind) return open;
  if (open) await closeOpenGates(tx, runId, new Date());
  const [row] = await tx.insert(gateEvents)
    .values({ userId: run.userId, runId, kind: g.kind, stepId: g.stepId ?? null }).returning();
  const hold = g.hold ?? S.waiting_human;
  if (run.status !== S.paused && (hold === S.waiting_human || run.status !== S.waiting_human)) await transition(tx, runId, hold);
  return row!;
}

/** The human pressed Continue: close the gate; a waiting_human run goes back to running. Idempotent. */
export async function closeGate(tx: Tx, runId: string) {
  const run = await lockRun(tx, runId);
  // A training human step (AI stuck) is not a gate: the chat ends it through humanDone (engine/training.ts, M8 F3),
  // which checks the page first. A plain "continue" here would set the run running while it still waits for that step.
  // M8 F6: the words never send the user to the side panel.
  if ((run.loopState as { training?: { phase?: string } } | null)?.training?.phase === "stuck")
    throw new RunError("conflict", "Do the step in the site tab, then press “done” on its card in the chat.");
  if (mg.orcheshRunMeter && run.creditsMode) {
    // Credits plan: done on the 90% ask sets more credits aside first (a NoCreditsError keeps the gate open).
    const [open] = await tx.select({ kind: gateEvents.kind, stepId: gateEvents.stepId }).from(gateEvents)
      .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt)));
    if (open) await mg.orcheshRunMeter.gateClosing(tx, run, open);
  }
  await closeOpenGates(tx, runId, new Date());
  // CORE2-5 phase 2: continue on a needs_repair step (done by hand) goes on like a gate.
  return run.status === S.waiting_human || run.status === S.needs_repair ? transition(tx, runId, S.running) : run;
}

/**
 * D-rev23 (D-core2-5g): a Settings fix ends one SETUP wait. The run row is locked first; then only the open gate of
 * kind SETUP whose step id is exactly this cause marker (`~setup:key` / `~setup:limit`) is closed. Any other open
 * gate (a SUBMIT or LOGIN gate opened in between, a hold, another cause) stays open: R4, never closed without the
 * user. null: nothing closed (the run moved on, or the gate was closed already, e.g. by a second save at once).
 */
export async function closeSetupGate(tx: Tx, runId: string, stepId: string) {
  const run = await lockRun(tx, runId);
  if (run.status !== S.waiting_human) return null;
  const now = new Date();
  const closed = await tx.update(gateEvents).set({ closedAt: now })
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt), eq(gateEvents.kind, "SETUP"), eq(gateEvents.stepId, stepId)))
    .returning({ openedAt: gateEvents.openedAt });
  if (!closed.length) return null;
  const secs = closed.reduce((n, g) => n + Math.max(0, Math.round((now.getTime() - g.openedAt.getTime()) / 1000)), 0);
  if (secs > 0) await tx.update(runs).set({ activeHumanS: sql`${runs.activeHumanS} + ${secs}` }).where(eq(runs.id, runId));
  return transition(tx, runId, S.running);
}

/** Run + steps + gates for the run page. */
export async function runDetail(tx: Tx, runId: string) {
  const [run] = await tx.select().from(runs).where(eq(runs.id, runId));
  if (!run) throw new RunError("not_found", "Run not found.");
  // Recipe order: steps written in one transaction share created_at. Rows from before migration 0007 have no position.
  const steps = await tx.select().from(runSteps).where(eq(runSteps.runId, runId))
    .orderBy(sql`${runSteps.position} asc nulls last`, asc(runSteps.createdAt));
  const gates = await tx.select().from(gateEvents).where(eq(gateEvents.runId, runId)).orderBy(asc(gateEvents.openedAt));
  return { run, steps, gates };
}

// ── Training loop state (FX5.2, TRAINING_LOOP §2): lives in runs.loop_state, survives restarts ──────────────

/** A fresh training state for a new run. */
export const newTrainingState = (t: { startUrl?: string; guide?: string; agentId?: string; domains?: string[] }): TrainingLoopState => ({
  steps: [], domains: t.domains ?? [], startUrl: t.startUrl, guide: t.guide, agentId: t.agentId,
  phase: "explore", tries: 0, acts: 0, nextNo: 1,
});

/** The run row (locked FOR UPDATE) and its training state. RunError when the run is not a training run. */
async function lockTraining(tx: Tx, runId: string) {
  const run = await lockRun(tx, runId);
  const tr = run.loopState.training;
  if (run.mode !== "training" || !tr) throw new RunError("conflict", "This is not a training run.");
  return { run, ls: run.loopState, tr };
}

/**
 * Read-modify-write of a training run's loop state under the run row lock: `fn` changes `tr` (and may set run page
 * keys on `ls`) in place. Call inside the tx that writes the step row, so a step and its state commit together.
 */
export async function updateTraining<T>(
  tx: Tx, runId: string,
  fn: (tr: TrainingLoopState, ls: RunLoopState, run: typeof runs.$inferSelect) => T | Promise<T>,
): Promise<T> {
  const { run, ls, tr } = await lockTraining(tx, runId);
  const out = await fn(tr, ls, run);
  await tx.update(runs).set({ loopState: { ...ls, training: tr } }).where(eq(runs.id, runId));
  return out;
}

/** recordStep plus the saved skill step it became (run_steps.saved_step_id). Idempotent on (run_id, step_id). */
export async function recordSavedStep(tx: Tx, runId: string, stepId: string, s: StepRecord & { savedStepId: string | null }) {
  const { savedStepId, ...row } = s;
  const out = await recordStep(tx, runId, stepId, row);
  await tx.update(runSteps).set({ savedStepId }).where(and(eq(runSteps.runId, runId), eq(runSteps.stepId, stepId)));
  return out;
}

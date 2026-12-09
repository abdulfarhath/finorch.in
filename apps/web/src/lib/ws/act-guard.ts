/**
 * Never-stuck (D-never-stuck): the one bound on every act a run sends, whatever path sent it.
 *
 * Root cause class (run 01a25c98, 6,698 OPENs in 5 min, no step, no card): a path that sends an act, gets a refusal and
 * sends the act again, outside the loop's own bounded decide/advance step (a refused OPEN's rule flow, a retry timer, a
 * reconnect, a stale copy of a fact in the extension). Every such path ends in `sendToRun` (ws/gateway.ts), so the
 * bound lives there, not in each path:
 *   - hard cap: at most HARD_CAP acts per run between two owner answers;
 *   - repeat cap: the same act (op + target + address) at most REPEAT_CAP times with no progress in between;
 *   - no-progress cap: at most NO_PROGRESS_ACTS acts (WAIT looks: WAIT_CAP) in a row with no progress;
 *   - refusal cap: every refusal the extension sends counts as a try; REFUSAL_CAP in a row with no progress stops it;
 *   - watchdog (`sweep`): a running run with no frame, act or AI call for SILENT_MS, or no progress for STALL_MS.
 * Progress = a new page (the snapshot's page signature, path or host changed), a step saved, an owner answer. An AI
 * call counts for the time watchdog only (it is work, not proof of progress).
 * A trip blocks every further act of the run (sendToRun returns false, as with no socket) and calls the run loop's
 * trip handler once: the loop stops its in-flight act and posts an honest card (what it tried, what blocked it) with
 * Continue / Stop. Only an owner answer (the run goes back to running after it waited) lifts the block.
 * While the run waits for the owner (any status but running), its looks (WAIT) are not counted: a look at an away tab
 * while a your-turn card is up is not a loop. Every other act is counted in any status. Values never reach this file: the act's `reason` (no value, R2), op, target id
 * and host only.
 */
import { isTerminal } from "@orchesh/db";
import { NEVER_STUCK_TERMS } from "@orchesh/shared";
import { onRunStatus } from "../runs";

export const GUARD = {
  HARD_CAP: 2000,
  REPEAT_CAP: 4,
  NO_PROGRESS_ACTS: 16,
  WAIT_CAP: 40,
  WAITING_LOOKS: 300,
  /** Paced looks (a watch while the owner works) on pages already seen, while running. */
  WATCH_LOOKS: 300,
  /** Acts over the run's whole life, whatever progress (a backstop above HARD_CAP, which counts since a step). */
  LIFE_CAP: 20_000,
  REFUSAL_CAP: 8,
  SILENT_MS: 3 * 60_000,
  STALL_MS: 8 * 60_000,
  SWEEP_MS: 15_000,
  /** A look the loop paces itself (wait_ms at least this) is a watch while the owner works (prepare, a gate's page). */
  PACED_MS: 2000,
  /** Pages remembered since the last step / owner answer (a page seen again is not progress). */
  PAGES_MAX: 200,
} as const;

export type TripKind = "repeat" | "no_progress" | "refusals" | "hard_cap" | "silent" | "stalled" | "watched";
export interface Trip {
  kind: TripKind;
  /** Plain words for the card (NEVER_STUCK_TERMS), first line = what was tried and what blocked it. */
  lines: string[];
  /** For logs and tests: counts and codes only. */
  n: number;
  failure?: string;
  host?: string;
}

type ActFrame = { t: string; act?: unknown; wait_ms?: number };
type LastAct = { op: string; reason: string; host?: string };

interface Watch {
  training: boolean;
  total: number;
  sinceProgress: number;
  waitsSinceProgress: number;
  waitingLooks: number;
  pacedLooks: number;
  /** The loop declared the next look an owner watch (prepare mode). */
  ownerWatch?: boolean;
  /** Last status event or real (non-look) act: the clock for re-reading a "waiting" run's status. */
  lastRealAt: number;
  life: number;
  refusals: number;
  repeats: Map<string, number>;
  lastAct?: LastAct;
  lastRefusal?: { failure: string; host?: string };
  page?: string;
  /** Pages seen since the last step saved or owner answer: only a NEW one is progress (a page that flips is not). */
  seen: Set<string>;
  lastActivityAt: number;
  lastProgressAt: number;
  ai: number;
  /** Bumped on every status event (recheck() never overwrites a newer event with an older read). */
  statusAt: number;
  /** The run is not running (it waits for the owner, or is paused): acts are not counted. */
  waiting: boolean;
  tripped?: Trip;
  /** The run went to a wait after the trip (the card is up): the next `running` is the owner's answer. */
  tripHeld?: boolean;
}

type TripHandler = (runId: string, trip: Trip) => void | Promise<void>;
type StatusReader = (runId: string) => Promise<string | undefined>;
type GuardState = { runs: Map<string, Watch>; handlers: { training?: TripHandler; loop?: TripHandler }; timer?: ReturnType<typeof setInterval>; now: () => number; readStatus: StatusReader; hooked?: boolean };
const gs = globalThis as unknown as { orcheshActGuard?: GuardState };
/** The run's status from the database (jobs role: the guard runs outside any user's request). */
const dbStatus: StatusReader = async (runId) => {
  const [{ dbFor }, { eq, runs }] = await Promise.all([import("../db"), import("@orchesh/db")]);
  const [r] = await dbFor("JOBS_DATABASE_URL").select({ status: runs.status }).from(runs).where(eq(runs.id, runId)).limit(1);
  return r?.status;
};
const state: GuardState = (gs.orcheshActGuard ??= { runs: new Map(), handlers: {}, now: () => Date.now(), readStatus: dbStatus });

// The guard hears every status move BEFORE the run loops do: this module is imported by them (training.ts, loop.ts)
// before they register their own listeners, so an owner's answer lifts a stop before the loop's first act after it.
if (!state.hooked) {
  state.hooked = true;
  onRunStatus((runId, status) => noteStatus(runId, status, isTerminal(status)));
}

/** The run loops register how they stop a run the guard tripped (training.ts, loop.ts). */
export function setTripHandler(kind: "training" | "loop", fn: TripHandler): void {
  state.handlers[kind] = fn;
}

function watch(runId: string, training?: boolean): Watch {
  let w = state.runs.get(runId);
  if (!w) {
    const now = state.now();
    w = { training: !!training, total: 0, sinceProgress: 0, waitsSinceProgress: 0, waitingLooks: 0, pacedLooks: 0, life: 0, statusAt: 0, lastRealAt: now, refusals: 0, repeats: new Map(), seen: new Set(), lastActivityAt: now, lastProgressAt: now, ai: 0, waiting: false };
    state.runs.set(runId, w);
    ensureSweep();
  } else if (training !== undefined) w.training = training;
  return w;
}

const hostOf = (url: unknown): string | undefined => {
  if (typeof url !== "string" || !URL.canParse(url)) return undefined;
  return new URL(url).hostname || undefined;
};
const clip = (s: string) => s.replace(/["\n\r]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "the next step";

function actOf(frame: ActFrame): LastAct & { key: string } {
  const a = (frame.act ?? {}) as { op?: unknown; target_id?: unknown; url?: unknown; reason?: unknown; option?: unknown };
  const op = typeof a.op === "string" ? a.op : frame.t;
  const host = hostOf(a.url);
  // The key never holds a value: op, target id, the address without its query (a filled search address carries one).
  const where = typeof a.url === "string" && URL.canParse(a.url) ? (() => { const u = new URL(a.url as string); return `${u.host}${u.pathname}`; })() : "";
  const key = `${op}|${typeof a.target_id === "number" ? a.target_id : ""}|${where}`;
  return { op, reason: clip(typeof a.reason === "string" ? a.reason : op.toLowerCase()), ...(host ? { host } : {}), key };
}

function blockerOf(w: Watch): string {
  return NEVER_STUCK_TERMS.blocker(w.lastRefusal?.failure, w.lastRefusal?.host ?? w.lastAct?.host);
}

function trip(runId: string, w: Watch, kind: TripKind, n: number): Trip {
  const doing = w.lastAct?.reason ?? "the next step";
  const blocker = blockerOf(w);
  const first = kind === "repeat" ? NEVER_STUCK_TERMS.repeat(doing, n, blocker)
    : kind === "no_progress" ? NEVER_STUCK_TERMS.noProgress(n, doing, blocker)
    : kind === "refusals" ? NEVER_STUCK_TERMS.refusals(n, blocker)
    : kind === "hard_cap" ? NEVER_STUCK_TERMS.hardCap(n)
    : kind === "watched" ? NEVER_STUCK_TERMS.watched(Math.max(1, Math.round((n * 3000) / 60_000)))
    : kind === "silent" ? NEVER_STUCK_TERMS.silent(Math.round(n / 60_000))
    : NEVER_STUCK_TERMS.stalled(Math.round(n / 60_000), doing, blocker);
  const t: Trip = {
    kind, n, lines: [first, kind === "silent" ? NEVER_STUCK_TERMS.nextSilent : NEVER_STUCK_TERMS.next],
    ...(w.lastRefusal ? { failure: w.lastRefusal.failure } : {}), ...(w.lastRefusal?.host ?? w.lastAct?.host ? { host: w.lastRefusal?.host ?? w.lastAct?.host } : {}),
  };
  w.tripped = t;
  w.tripHeld = w.waiting; // tripped while it waits for the owner: the card is up, the owner's answer lifts it
  console.warn(`act-guard: run ${runId} stopped (${kind}, n=${n}${t.failure ? `, ${t.failure}` : ""})`); // codes and counts only
  const h = w.training ? state.handlers.training : state.handlers.loop;
  if (h) void Promise.resolve().then(() => h(runId, t)).catch((e: unknown) => {
    console.error(`act-guard: trip handler failed for run ${runId}:`, e instanceof Error ? e.name : "error");
    releaseTrip(runId); // no card could be posted: never keep a stop with no card (the watchdog tries again)
  });
  return t;
}

/**
 * Called by sendToRun for every act-bearing frame BEFORE it leaves. undefined = send it; a Trip = do not send (the run
 * is stopped, or this act would pass a bound: the run is stopped now).
 */
export function beforeAct(runId: string, frame: ActFrame, training?: boolean): Trip | undefined {
  const w = watch(runId, training);
  if (w.tripped) return w.tripped;
  w.lastActivityAt = state.now();
  if (frame.t !== "do") return undefined; // approve_click / secret_fill / extract: activity, not a counted act (their own flows bound them)
  const a = actOf(frame);
  const wait = a.op === "WAIT";
  // A look the loop paced itself (a watch while the owner works on the page: prepare mode, a gate's page not up yet):
  // the owner's time, bounded in rate by its own pace. Activity, never a counted act, never a stall.
  const waitMs = (frame as { wait_ms?: unknown }).wait_ms;
  // Review round 2: still bounded: WATCH_LOOKS paced looks on pages already seen (15 min at 3 s) end in a card.
  // The loop said the owner does the steps now (prepare mode: FINORCH only watches): the owner's time, never counted.
  if (wait && w.ownerWatch) {
    w.ownerWatch = false;
    w.lastProgressAt = w.lastActivityAt;
    return undefined;
  }
  if (wait && typeof waitMs === "number" && waitMs >= GUARD.PACED_MS) {
    // While the guard thinks the run waits: the same backstop as any look (review round 3: never unbounded).
    if (w.waiting) { w.waitingLooks += 1; return w.waitingLooks > GUARD.WAITING_LOOKS ? trip(runId, w, "no_progress", GUARD.WAITING_LOOKS) : undefined; }
    w.lastProgressAt = w.lastActivityAt;
    w.pacedLooks += 1;
    return w.pacedLooks > GUARD.WATCH_LOOKS ? trip(runId, w, "watched", GUARD.WATCH_LOOKS) : undefined;
  }
  // The loops send a real act only while the run runs: a status event the guard missed (a move to running with no
  // event) must not leave it counting the run as waiting (the watchdog would skip it).
  if (!wait) { w.waiting = false; w.lastRealAt = w.lastActivityAt; }
  // A look while the run waits for the owner (is the away tab back?) is not counted. Any other act is, waiting or not:
  // a status the guard missed must never open a hole for clicks.
  if (wait && w.waiting) {
    // Backstop: even a wait with its card up looks at most WAITING_LOOKS times between two owner answers / new pages.
    w.waitingLooks += 1;
    return w.waitingLooks > GUARD.WAITING_LOOKS ? trip(runId, w, "no_progress", GUARD.WAITING_LOOKS) : undefined;
  }
  if (!wait) {
    w.lastAct = { op: a.op, reason: a.reason, ...(a.host ? { host: a.host } : {}) };
    w.total += 1;
    w.life += 1;
    if (w.total > GUARD.HARD_CAP) return trip(runId, w, "hard_cap", GUARD.HARD_CAP);
    if (w.life > GUARD.LIFE_CAP) return trip(runId, w, "hard_cap", GUARD.LIFE_CAP);
  }
  if (wait) {
    w.waitsSinceProgress += 1;
    if (w.waitsSinceProgress > GUARD.WAIT_CAP) return trip(runId, w, "no_progress", GUARD.WAIT_CAP);
    return undefined;
  }
  w.sinceProgress += 1;
  const n = (w.repeats.get(a.key) ?? 0) + 1;
  w.repeats.set(a.key, n);
  if (n > GUARD.REPEAT_CAP) return trip(runId, w, "repeat", GUARD.REPEAT_CAP);
  if (w.sinceProgress > GUARD.NO_PROGRESS_ACTS) return trip(runId, w, "no_progress", GUARD.NO_PROGRESS_ACTS);
  return undefined;
}

function progress(w: Watch): void {
  w.sinceProgress = 0;
  w.waitsSinceProgress = 0;
  w.waitingLooks = 0;
  w.pacedLooks = 0;
  w.refusals = 0;
  w.repeats.clear();
  w.lastRefusal = undefined;
  w.lastProgressAt = w.lastActivityAt = state.now();
}

/** A step was saved, or the owner answered: progress (pages seen before count as new again). */
export function noteProgress(runId: string, why: "step" | "owner"): void {
  const w = state.runs.get(runId);
  if (!w) return;
  progress(w);
  w.seen.clear();
  w.total = 0; // HARD_CAP counts acts since the last saved step or owner answer (review round 2: long healthy lists)
  if (why === "owner") { w.life = 0; w.tripped = undefined; }
}

type InFrame = { t: string; ok?: boolean; failure?: string; host?: string; auto?: boolean; action?: string; snapshot?: unknown };

/** Called by the gateway for every checked frame from the extension. */
export function afterFrame(runId: string, m: InFrame, training?: boolean): void {
  const w = watch(runId, training);
  w.lastActivityAt = state.now();
  if (m.t === "snapshot") {
    const s = (m.snapshot ?? {}) as { page_sig?: unknown; url_path?: unknown };
    const page = `${m.host ?? ""}|${typeof s.url_path === "string" ? s.url_path : ""}|${typeof s.page_sig === "string" ? s.page_sig : ""}`;
    // Only a page not seen since the last step / owner answer is progress: a portal that flips between a spinner and its
    // form (or login and back) would otherwise reset every count for ever.
    if (w.page !== undefined && page !== w.page && !w.seen.has(page)) progress(w);
    if (w.seen.size < GUARD.PAGES_MAX) w.seen.add(page);
    w.page = page;
    return;
  }
  if (m.t === "result" && m.ok === false && !w.waiting && !w.tripped) {
    w.refusals += 1;
    w.lastRefusal = { failure: m.failure ?? "exec_error", ...(m.host ? { host: m.host } : w.lastAct?.host ? { host: w.lastAct.host } : {}) };
    if (w.refusals > GUARD.REFUSAL_CAP) trip(runId, w, "refusals", GUARD.REFUSAL_CAP);
    return;
  }
  // The owner's own press in the side panel: an answer.
  if ((m.t === "continue" && !m.auto) || m.t === "manual_step" || (m.t === "control" && (m.action === "resume" || m.action === "skip"))) noteProgress(runId, "owner");
}

/** A model call for the run started or ended (ai-proxy call()): work, so not silent; the stall clock restarts. */
export function noteAiCall(runId: string, phase: "start" | "end"): void {
  const w = state.runs.get(runId);
  if (!w) return;
  w.ai = Math.max(0, w.ai + (phase === "start" ? 1 : -1));
  w.lastActivityAt = state.now(); // work, not progress: a loop of model calls with no step still stalls
}

/** The run's status moved (lib/runs.ts onRunStatus), or was read at a socket's start (`register`: watch it from now). */
export function noteStatus(runId: string, status: string, terminal: boolean, o: { register?: boolean; training?: boolean } = {}): void {
  if (terminal) { state.runs.delete(runId); return; }
  const w = o.register ? watch(runId, o.training) : state.runs.get(runId);
  if (!w) return;
  const waiting = status !== "running" && status !== "queued";
  w.statusAt += 1;
  w.lastRealAt = state.now();
  if (waiting && w.tripped) w.tripHeld = true;
  // The run waited after a trip (its card was up) and runs again: the owner answered (Continue on the card).
  if (!waiting && w.waiting && w.tripped && w.tripHeld) { w.tripped = undefined; w.tripHeld = false; progress(w); w.seen.clear(); w.total = 0; w.life = 0; }
  // Back from any owner wait: the wait itself is no silence.
  if (!waiting && w.waiting) w.lastActivityAt = w.lastProgressAt = state.now();
  w.waiting = waiting;
}

/**
 * The progress watchdog: a running run (not waiting for the owner, no AI call in flight) with no frame or act for
 * SILENT_MS, or no progress for STALL_MS, is stopped with a card. `now` for tests.
 */
export function sweep(now = state.now()): Trip[] {
  const out: Trip[] = [];
  for (const [runId, w] of state.runs) {
    // A run the guard thinks waits, quiet for SILENT_MS: its status is read again (a move to running may have come with
    // no event); a running one is watched from now on, so the next sweep can stop it.
    // Timed from the last status event or real act, not any activity: looks alone must not hide a stale flag (review round 3).
    if (w.waiting && !w.tripped && now - w.lastRealAt > GUARD.SILENT_MS) { w.lastRealAt = now; void recheck(runId, w); }
    if (w.waiting || w.tripped || w.ai > 0) continue;
    if (now - w.lastActivityAt > GUARD.SILENT_MS) out.push(trip(runId, w, "silent", now - w.lastActivityAt));
    else if (now - w.lastProgressAt > GUARD.STALL_MS) out.push(trip(runId, w, "stalled", now - w.lastProgressAt));
  }
  return out;
}

async function recheck(runId: string, w: Watch): Promise<void> {
  const at = w.statusAt;
  const status = await state.readStatus(runId).catch(() => undefined);
  if (status === undefined || w.statusAt !== at) return; // a status event came meanwhile: it is newer than this read
  if (isTerminal(status as never)) { state.runs.delete(runId); return; }
  if (status === "running") w.waiting = false;
}

function ensureSweep(): void {
  if (state.timer) return;
  state.timer = setInterval(() => void sweep(), GUARD.SWEEP_MS);
  state.timer.unref?.();
}

/**
 * The trip handler found the run already waiting for the owner (a card is up): the owner's next answer lifts the block.
 * Without this a run that waited before the trip would stay blocked after its owner pressed done.
 */
export function holdTrip(runId: string): void {
  const w = state.runs.get(runId);
  if (!w?.tripped) return;
  w.tripHeld = true;
  w.waiting = true;
}

/** The loop's next look is an owner watch (prepare mode: the owner does every step, FINORCH only ticks them). */
export function noteOwnerWatch(runId: string): void {
  const w = state.runs.get(runId);
  if (w) w.ownerWatch = true;
}

/** The guard's view of a run (status replies, tests). */
export function guardOf(runId: string): Readonly<Pick<Watch, "total" | "sinceProgress" | "refusals" | "waiting" | "tripped">> | undefined {
  const w = state.runs.get(runId);
  return w && { total: w.total, sinceProgress: w.sinceProgress, refusals: w.refusals, waiting: w.waiting, tripped: w.tripped };
}

/** The trip handler has no live state for the run (another process, a restart): no card can be posted here, so the
 * stop is lifted rather than kept with no card; the watchdog stops the run again if it is still stuck. */
export function releaseTrip(runId: string): void {
  const w = state.runs.get(runId);
  if (!w) return;
  w.tripped = undefined;
  w.tripHeld = false;
  progress(w);
}

/** Tests and the bench: forget every run (a world closes), optionally set the clock and the status reader. */
export function resetGuard(now?: () => number, readStatus?: StatusReader): void {
  state.runs.clear();
  state.now = now ?? (() => Date.now());
  state.readStatus = readStatus ?? dbStatus;
}

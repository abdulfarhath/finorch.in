/**
 * Outer loop (B4.3, docs/06 §1, docs/04, docs/01 §4). Code owns control flow (R4): for each recipe step after the
 * last confirmed one it handles gates (R1), autonomy pauses (R16) and Prepare + check (R11), resolves the step
 * through the resolver tiers (R6), acts through the extension one `do` at a time and logs the step.
 *
 * Data-loss rules: every DB write runs in a short withUser transaction (never across an extension round trip);
 * a step is confirmed only after its expect passed (resume = step after `confirmed_step_id`); a step whose act
 * may have run without a snapshot (`no_page`, `snapshot_failed`, timeout, reconnect) is never re-typed: it goes to
 * the human, and after Continue it is confirmed as a human step.
 *
 * Frames and values are never logged (B4.4). Errors are logged by name only.
 */
import { AiError, call } from "@orchesh/ai-proxy";
import {
  and, audit, autoDown, closeGate, confirmStep, desc, effectiveAutonomy, eq, gateEvents, gskDeadlineFor, inArray, isNull, isTerminal,
  loadVerifiedSkill, ne, openGate, pageSignatures, PAUSE_REPAIR, recordCleanRun, recordStep, resumePoint, runSteps, runs, skills,
  SkillIntegrityError, sql, tasks, transition, withUser, type RunLoopState, type StepRecord, type Tx,
} from "@orchesh/db";
import {
  FAILURE_GATE, FAILURES, checkExpect, fingerprint, resolve, ruleMatch, type AiTurnInput, type CacheStore, type Failure, type ResolveDeps,
} from "@orchesh/resolver";
import { dbCacheStore } from "@orchesh/resolver/server";
import {
  zAct, zActOp, zAutonomy, zGateKind, zRunMode, zRunStatus, zStepMethod, zTier,
  type Act, type Fieldmap, type GateKind, type Recipe, type RecipeStep, type RunMode, type RunStatus,
} from "@orchesh/shared";
import { textHash, type Snapshot } from "@orchesh/snapshot";
import { appDb, dbFor } from "../db";
import { ActNotAllowedError, assertActAllowed, runModeFor, setRunMode } from "../gov";
import { onRunStatus, runStatusChanged } from "../runs";
import { CLOSE, closeRun, sendToRun, setRunHandler, type InFrame } from "../ws/gateway";
import { zExecFailure, zSnapshotFrame } from "./frames";
import { notePage, staticSetIfGrown } from "./pages";
import { SwapInError, buildDo, clientValueHashes, inactiveSteps, waitDo } from "./swapin";

const S = zRunStatus.enum;
const M = zRunMode.enum;
const A = zAutonomy.enum;
const G = zGateKind.enum;

/** One `do` reply (result + snapshot) must arrive within this, else the act counts as lost (never re-typed). */
const REPLY_MS = 45_000;
/** Prepare + check / suggest: how often the loop asks for a fresh snapshot to tick steps the user did. */
const WATCH_POLL_MS = 3_000;
/** Retry delay when the extension has no page to snapshot. */
const NO_PAGE_RETRY_MS = 5_000;
/** Autofill: polls to wait for a step's page while the tab is on another page of the recipe, before the hand-over. */
const OFF_PAGE_POLLS = 5;
/** Gate rows one extension-reported gate (same step, same kind) may add to a run: Continue with the gate still on the page reports it again. */
const EXT_GATE_ROWS_MAX = 5;

/** Failures where the act may have run but no snapshot came back: never act on that step again. */
const LOST = new Set(["no_page", "snapshot_failed", "timeout"]);
/** Resolver failures that mean the skill needed a human fix: R16 auto-down `repair`. */
const REPAIR = new Set<Failure>(["no_match", "ambiguous", "expect_failed", "field_error", "page_left", "stale_target", "bad_bind", "invalid_act", "blocked"]);

type ExecResult = { ok: boolean; failure?: string };
interface Waiter {
  /** true: a resolver act waits for it. false: a WAIT the loop sent to get a snapshot. */
  listen: boolean;
  result?: ExecResult;
  done(r: ExecResult, s?: Snapshot): void;
  timer?: ReturnType<typeof setTimeout>;
}

interface RunState {
  runId: string;
  userId: string;
  clientId: string;
  skillId: string;
  recipe: Recipe;
  fieldmap: Fieldmap;
  /** gates.json: gate kind by step id (R1). */
  gateAt: Map<string, GateKind>;
  /** recipe.branches: branch number by step id. A branch applies when its `when` is true for the client (see `off`). */
  branchOf: Map<string, number>;
  /** Branch steps whose `when` is false for this run's client: never asked, never acted on, no row. */
  off: Set<string>;
  /** Page signatures of the recipe's steps. */
  pages: Set<string>;
  mode: RunMode;
  valueHashes: Set<string>;
  snap?: Snapshot;
  epoch?: number;
  /** Continue was pressed after `snap` was taken: the human acted, so nothing is decided on it. */
  stale?: boolean;
  /** `gate` and `continue` frames are handled one at a time, in arrival order. */
  human?: Promise<void>;
  /** Replies expected, in send order (one act in flight; WAITs queue behind it). */
  queue: Waiter[];
  driving: boolean;
  again: boolean;
  /** The drive loop in progress, so a reconnect waits for it before a new state drives the run. */
  loop?: Promise<void>;
  /** Next step the loop looked at (step_id on WAIT frames). */
  current?: RecipeStep;
  /** Per step: model requests used (R4), last executor failure, last AI error. */
  stepTurns: number;
  execFailure?: string;
  aiError?: AiError;
  /** Last gate kind the extension reported. */
  extGate?: GateKind;
  /** Autofill: polls spent waiting for this step's page (OFF_PAGE_POLLS). */
  offPage?: { stepId: string; polls: number };
  noted: Set<string>;
  /** Static text sets by page signature, as last read (sent with WAIT frames). */
  staticSets: Map<string, string[]>;
  /** Page signature whose static text set went out with the last `do`: the next snapshot keeps that page's text only. */
  setSig?: string;
  /** Durable (runs.loop_state, saved with each change): pauses already taken, so a restart never asks again. */
  reviewed: Set<string>;
  pagePaused: Set<string>;
  watched: Set<string>;
  /** Durable: step whose act was sent and has no step row yet (a restart must not send it again). */
  inFlight?: string;
  /** Durable: the step `stepTurns` counts for (R4). */
  turnsOf?: string;
  /** Prepare + check: unknown signature seen on the last poll (the repair pause needs it twice in a row). */
  changedSeen?: string;
  /** Unknown page signature -> is it a changed recipe page (same URL path as a recipe page)? Read once per run. */
  changed: Map<string, boolean>;
  /** Recipe page signature -> URL paths it was seen on (page_signatures). Read once per run. */
  pathOf: Map<string, string[]>;
}

// The socket-bound part of a run (reply queue, last snapshot, caches) lives in the process that holds the run's
// socket: one process only, enforced per run by the gateway's advisory lock. What a restart must not lose is in the
// DB: the resume point (runs.confirmed_step_id), steps, gates, auto-down (audit) and runs.loop_state.
const g = globalThis as unknown as { orcheshLoop?: Map<string, RunState> };
const states = (g.orcheshLoop ??= new Map());

const tx = <T>(st: { userId: string }, fn: (t: Tx) => Promise<T>) => withUser(appDb(), st.userId, fn);
/** Writes the durable loop state (call inside the tx that takes the pause, so both commit or neither). */
const saveState = (t: Tx, st: RunState) => {
  const loopState: RunLoopState = {
    reviewed: [...st.reviewed], pagePaused: [...st.pagePaused], watched: [...st.watched], current: st.current?.id, offPage: st.offPage,
    inFlight: st.inFlight, turns: st.turnsOf ? { stepId: st.turnsOf, n: st.stepTurns } : undefined,
  };
  return t.update(runs).set({ loopState }).where(eq(runs.id, st.runId));
};
/** recordStep with the step's recipe position (run page order). */
const rec = (t: Tx, st: RunState, stepId: string, row: StepRecord) =>
  recordStep(t, st.runId, stepId, { ...row, position: st.recipe.steps.findIndex((s) => s.id === stepId) });
const logErr = (what: string, runId: string, e: unknown) =>
  console.error(`engine: ${what} failed for run ${runId}:`, e instanceof Error ? e.name : "error");
/** prepare_check wins over autofill (R11, fail closed). */
const stricter = (a: RunMode, b: RunMode): RunMode => (a === M.autofill && b === M.autofill ? M.autofill : M.prepare_check);
const isAction = (s: RecipeStep) => !s.gate && s.op !== undefined && s.target !== undefined;
const gateOf = (st: RunState, s: RecipeStep): GateKind | undefined => s.gate ?? st.gateAt.get(s.id);
const leavesPage = (s: RecipeStep) => s.expect?.next_page !== undefined && s.expect.next_page !== s.page;
const isFailure = (f: string): f is Failure => (FAILURES as readonly string[]).includes(f);

/** Gate the human sees when a step is handed over for `failure`. */
function gateFor(failure: string | null | undefined): GateKind {
  if (!failure) return G.BLOCKED;
  if (LOST.has(failure)) return G.PORTAL_DOWN;
  if (failure === "missing_data" || failure === "file_unavailable") return G.MISSING_DATA;
  return isFailure(failure) ? FAILURE_GATE[failure] : G.BLOCKED;
}

/** Index of the nearest step after `i` that lives on page `sig`, or -1. */
// shortcut: a page signature the recipe uses again further on (a second login on the same page) reads as "the human moved on" — upgrade: follow expect.next_page links from step `i` instead of a plain search
const laterOn = (list: readonly RecipeStep[], i: number, sig: string) => list.findIndex((s, j) => j > i && s.page === sig);

/**
 * How the page hashes `label` when it is free text that is not in the static set yet (docs/03 V2): the whole text
 * node, so the label alone or with the trailing mark portals put after it.
 */
const labelHashes = (label: string) => [label, `${label}:`, `${label} :`, `${label}*`, `${label} *`].map(textHash);

/**
 * Did the human finish this step (or is a WAIT step's expect already on the page)? Code checks the step's expect
 * on the snapshot (R5). `visible_label` text the snapshot may not show yet (free text is kept only once two clients
 * have seen it) is proven by its hash in `text_hashes` instead: same text, still value-blind.
 */
function humanDone(step: RecipeStep, snap: Snapshot): boolean {
  if (!step.expect) return false;
  const el = step.target ? ruleMatch(step, snap).el : undefined;
  const fp = el && fingerprint(snap, el);
  if (checkExpect(step, snap, fp).ok) return true;
  const label = step.expect.visible_label;
  if (label === undefined || !labelHashes(label).some((h) => snap.text_hashes.includes(h))) return false;
  return checkExpect({ ...step, expect: { ...step.expect, visible_label: undefined } }, snap, fp).ok;
}

const HUMAN_OK = (pageSig: string | undefined): StepRecord => ({
  pageSig: pageSig ?? null, tier: zTier.enum.H_human, method: zStepMethod.enum.human, ok: true, failureClass: null, ms: 0, aiTurns: 0,
});

// ── Reply queue (CONTRACT: one `do` → `result` → `snapshot`, except no_page / snapshot_failed: result only) ─────

function settle(st: RunState, w: Waiter, r: ExecResult, s?: Snapshot) {
  const i = st.queue.indexOf(w);
  if (i >= 0) st.queue.splice(i, 1);
  if (w.timer) clearTimeout(w.timer);
  w.done(r, s);
}

function failAll(st: RunState, failure: string) {
  for (const w of [...st.queue]) settle(st, w, { ok: false, failure });
}

/** Adds a waiter in send order. On timeout the socket is closed with 4001 so the extension reconnects in step. */
function enqueue(st: RunState, listen: boolean, done: Waiter["done"]): Waiter {
  const w: Waiter = { listen, done };
  w.timer = setTimeout(() => {
    settle(st, w, { ok: false, failure: "timeout" });
    // shortcut: a lost reply re-syncs by closing the socket with 4001 (the extension fetches a new JWT and reconnects; onOpen sends WAIT 0) — upgrade: echo a do id in result frames
    closeRun(st.runId, CLOSE.badJwt);
  }, REPLY_MS);
  st.queue.push(w);
  return w;
}

/**
 * Asks for a fresh snapshot with `do` WAIT (allowed in every mode, R11). Only when nothing is in flight.
 * `pageSig`: the page the snapshot is expected on (its static text set goes along); default the current page.
 */
function poll(st: RunState, waitMs: number, pageSig?: string) {
  if (st.queue.length > 0 || states.get(st.runId) !== st) return;
  const w = enqueue(st, false, (r) => {
    if (r.ok) return kick(st);
    if (r.failure === "halt" || r.failure === "timeout") return; // no socket / resync: onOpen polls again
    if (LOST.has(r.failure ?? "")) setTimeout(() => poll(st, 0), NO_PAGE_RETRY_MS);
    // `gate`: the extension holds a gate and refused the WAIT at once, but sent a snapshot. Look at it after the
    // usual wait, not at once: with no gate open on the server (capped, or not written yet) that would spin.
    else if (r.failure === "gate") setTimeout(() => kick(st), WATCH_POLL_MS);
    else kick(st);
  });
  const sig = pageSig ?? st.snap?.page_sig;
  st.setSig = sig;
  const { frame, extra } = waitDo(st.current, waitMs, sig, sig ? st.staticSets.get(sig) : undefined);
  if (!sendToRun(st.runId, frame, extra)) settle(st, w, { ok: false, failure: "halt" });
}

// ── Drive: one serialised loop per run ─────────────────────────────────────

function kick(st: RunState) {
  if (states.get(st.runId) !== st) return;
  if (st.driving) { st.again = true; return; }
  st.driving = true;
  st.loop = (async () => {
    try {
      do {
        st.again = false;
        await steps(st);
      } while (st.again && states.get(st.runId) === st);
    } catch (e) {
      logErr("loop", st.runId, e);
    } finally {
      st.driving = false;
    }
  })();
}

function notify(runId: string, status: RunStatus) {
  if (status !== S.running) runStatusChanged(runId, status); // the loop's own moves to running need no kick
}

/** Pauses the run with a reason in the audit log (shown on the run page). Values never appear in `reason`. */
async function pauseRun(st: RunState, reason: string, extra?: (t: Tx) => Promise<unknown>) {
  const run = await tx(st, async (t) => {
    if (extra) await extra(t);
    const r = await transition(t, st.runId, S.paused);
    await audit(t, { userId: st.userId, actor: "system", action: "run.pause", target: st.runId, detail: reason });
    return r;
  });
  notify(st.runId, run.status);
}

/**
 * Opens a human gate for a step (R1), starts the GSK clock when it is a GSK gate, and tells the extension.
 * `ext`: the gate was reported by the extension. It never replaces a gate that is already open (the human is already
 * asked), and one gate adds at most EXT_GATE_ROWS_MAX rows to a run; past that the extension still holds its own
 * gate state and refuses every act until Continue (R1), the run just gets no new row.
 */
async function handToHuman(st: RunState, kind: GateKind, stepId: string | null, opts: { row?: StepRecord; repair?: boolean; announce?: boolean; ext?: boolean } = {}) {
  const status = await tx(st, async (t) => {
    if (opts.row && stepId) {
      await rec(t, st, stepId, opts.row);
      if (st.inFlight === stepId) { st.inFlight = undefined; await saveState(t, st); }
    }
    if (opts.repair) await autoDown(t, { skillId: st.skillId, reason: "repair", runId: st.runId });
    if (opts.ext) {
      await t.select({ id: runs.id }).from(runs).where(eq(runs.id, st.runId)).for("update"); // check + open as one step
      const [open] = await t.select({ id: gateEvents.id }).from(gateEvents)
        .where(and(eq(gateEvents.runId, st.runId), isNull(gateEvents.closedAt))).limit(1);
      if (open) return null;
      const [same] = await t.select({ n: sql<number>`count(*)::int` }).from(gateEvents)
        .where(and(eq(gateEvents.runId, st.runId), eq(gateEvents.kind, kind), stepId ? eq(gateEvents.stepId, stepId) : isNull(gateEvents.stepId)));
      if ((same?.n ?? 0) >= EXT_GATE_ROWS_MAX) return null;
    }
    const gate = await openGate(t, st.runId, { kind, stepId });
    await gskDeadlineFor(t, { id: st.runId }, gate);
    const [r] = await t.select({ status: runs.status }).from(runs).where(eq(runs.id, st.runId));
    return r!.status;
  });
  if (!status) return;
  notify(st.runId, status);
  if (opts.announce !== false) sendToRun(st.runId, { t: "gate", gate: kind });
}

async function confirmHuman(st: RunState, list: RecipeStep[], pageSig: string | undefined) {
  await tx(st, async (t) => {
    for (const s of list) {
      await rec(t, st, s.id, HUMAN_OK(pageSig));
      await confirmStep(t, st.runId, s.id);
    }
  });
}

/** Everything the next decision needs, read in one transaction. */
async function view(st: RunState) {
  return tx(st, async (t) => {
    const rp = await resumePoint(t, st.runId);
    const [skill] = await t.select({ autonomyLevel: skills.autonomyLevel }).from(skills).where(eq(skills.id, st.skillId));
    const list = st.recipe.steps;
    const start = rp.confirmedStepId ? list.findIndex((s) => s.id === rp.confirmedStepId) + 1 : 0;
    // Branch steps (recipe.branches) apply to some clients only. One whose `when` is false for this client is passed
    // over without a row (st.off, A-83). A gate step that applies is passed over only when the page is already past it.
    let i = start;
    /** Branch steps passed over because the page is already past them. */
    const passed: RecipeStep[] = [];
    const sig = st.snap?.page_sig;
    for (let s = list[i]; s; s = list[++i]) {
      if (!st.branchOf.has(s.id)) break;
      if (st.off.has(s.id)) continue;
      // Only a gate step is passed over this way (signing done, page moved on before Continue). Any other step the
      // human did on an earlier page gets its row through the "human moved on" path in steps().
      if (!(gateOf(st, s) && sig !== undefined && sig !== s.page && laterOn(list, i, sig) >= 0)) break;
      passed.push(s);
    }
    const step = list[i];
    const [row] = step
      ? await t.select({ ok: runSteps.ok, method: runSteps.method, failureClass: runSteps.failureClass }).from(runSteps)
        .where(and(eq(runSteps.runId, st.runId), eq(runSteps.stepId, step.id)))
      : [];
    const [lastGate] = await t.select({ stepId: gateEvents.stepId, kind: gateEvents.kind, closedAt: gateEvents.closedAt })
      .from(gateEvents).where(eq(gateEvents.runId, st.runId)).orderBy(desc(gateEvents.openedAt)).limit(1);
    return { rp, skillLevel: skill?.autonomyLevel ?? A.suggest, start, i, step, row, lastGate, passed };
  });
}

async function steps(st: RunState): Promise<void> {
  for (;;) {
    if (states.get(st.runId) !== st) return;
    const snap = st.snap;
    if (!snap || st.stale) return poll(st, 0);
    const v = await view(st);
    const { rp, i, step } = v;
    if (isTerminal(rp.status) || rp.openGate || rp.status === S.paused || rp.status === S.ready_to_submit) return;
    if (rp.confirmedStepId && v.start === 0) return pauseRun(st, "confirmed step is not in this skill version");
    // The human did a branch gate (DSC or EVC) and the page moved on before Continue: the step was passed over as
    // "past" without a row. Its closed gate says the human did it, so it gets its row like any other gate step.
    const signed = v.passed.find((s) => v.lastGate?.stepId === s.id && v.lastGate.closedAt);
    if (signed) { await confirmHuman(st, [signed], snap.page_sig); continue; }

    if (!step) {
      // Last step confirmed: done, then count the clean run (A-43).
      const run = await tx(st, async (t) => {
        if (rp.status !== S.running) await transition(t, st.runId, S.running);
        const r = await transition(t, st.runId, S.done);
        await recordCleanRun(t, { skillId: st.skillId, runId: st.runId, gateSteps: st.recipe.steps.filter((s) => gateOf(st, s)).map((s) => s.id) });
        return r;
      });
      return notify(st.runId, run.status);
    }
    st.current = step;
    if (rp.status !== S.running) await tx(st, (t) => transition(t, st.runId, S.running));

    // Mode: R11 first, then suggest = no acts (the side panel sheet + Copy is the Prepare + check sheet).
    st.mode = stricter(st.mode, rp.mode);
    const level = effectiveAutonomy({ autonomyLevel: rp.autonomyLevel }, { autonomyLevel: v.skillLevel });
    if (st.mode === M.autofill && level === A.suggest) {
      await tx(st, async (t) => {
        await setRunMode(t, st.runId, M.prepare_check);
        await audit(t, { userId: st.userId, actor: "system", action: "run.mode", target: st.runId, detail: "suggest: prepare_check" });
      });
      st.mode = M.prepare_check;
    }

    // The page is a later step's page: the human moved on (under a gate, or typing in Prepare + check). The steps
    // left behind were done by the human, gate steps too (only a human passes a gate, R1): no gate is asked on a
    // page that is gone, and no step is resolved on the wrong page (no AI turn, no auto-down). Branch steps get no row.
    if (snap.page_sig !== step.page) {
      const k = laterOn(st.recipe.steps, i, snap.page_sig);
      const left = k > i ? st.recipe.steps.slice(i, k).filter((s) => !st.off.has(s.id)) : [];
      if (left.length) { await confirmHuman(st, left, snap.page_sig); continue; }
    }
    /** On another page of the recipe that is not ahead of this step and not where it leads: the step's page is not up. */
    // An unknown signature on another URL path than the step's page is another page too (a changed portal page
    // further on): code must never resolve this step's target there (a "District" on another form).
    const behind = snap.page_sig !== step.page && snap.page_sig !== step.expect?.next_page
      && (st.pages.has(snap.page_sig) || (await offPath(st, step.page, snap)));

    // Gate step (recipe gate or gates.json): the human does it (R1). Continue on a gate opened at this step confirms
    // it, whatever kind it was opened as (onGate).
    const gk = gateOf(st, step);
    if (gk) {
      const g0 = v.lastGate;
      if (g0?.stepId === step.id && g0.closedAt) { await confirmHuman(st, [step], snap.page_sig); continue; }
      // The gate's page is not up yet (the human is still on an earlier page): ask there, not here.
      if (behind) return poll(st, WATCH_POLL_MS);
      if (gk === G.SUBMIT && st.mode === M.autofill && level === A.fill_all_review && !st.reviewed.has(step.id)) {
        // fill_all_review: stop once before final submit for field_review (docs/06 §6). Resume → the SUBMIT gate.
        st.reviewed.add(step.id);
        const run = await tx(st, async (t) => {
          await saveState(t, st);
          return transition(t, st.runId, S.ready_to_submit);
        });
        return notify(st.runId, run.status);
      }
      if (st.stale) return poll(st, 0); // Continue came in meanwhile: look at the page again first
      return handToHuman(st, gk, step.id);
    }

    // A step handed to the human earlier: after Continue on its gate the human did it; never act on it again.
    if (v.row && v.row.ok === false && v.row.method === zStepMethod.enum.human) {
      const want = gateFor(v.row.failureClass);
      const g0 = v.lastGate;
      if (g0?.stepId === step.id && g0.kind === want && g0.closedAt) { await confirmHuman(st, [step], snap.page_sig); continue; }
      return handToHuman(st, want, step.id);
    }

    if (st.mode === M.prepare_check) {
      // Prepare + check and suggest: no acts. Steps tick when code sees their expect on the page.
      if (await retakeWithSet(st, snap)) return;
      if (!behind && humanDone(step, snap)) { await confirmHuman(st, [step], snap.page_sig); continue; }
      // A changed recipe page (portal release): no step of this skill can be ticked there, so watching would never
      // end. Stay paused until the skill is fixed; Resume only looks at the page again (A-76).
      if (await changedPage(st, snap)) {
        // One odd snapshot (page still loading, a dialog open) is not a portal release: pause when the next poll agrees.
        if (st.changedSeen !== snap.page_sig) { st.changedSeen = snap.page_sig; return poll(st, WATCH_POLL_MS); }
        return pauseRun(st, `${PAUSE_REPAIR}: the portal changed this page and the skill no longer matches it.`, (t) =>
          autoDown(t, { skillId: st.skillId, reason: "new_page_signature", runId: st.runId }));
      }
      return poll(st, WATCH_POLL_MS);
    }

    if (!isAction(step)) return handToHuman(st, G.BLOCKED, step.id, { row: { ...HUMAN_OK(snap.page_sig), ok: false, failureClass: "no_match" } });

    if (behind) {
      // The step's target is not on this page, so nothing is resolved here: no AI turn, and no auto-down (R16 is for
      // repairs). Wait a little for the page (the human may be finishing a gate), then hand the step over.
      if (st.offPage?.stepId !== step.id) st.offPage = { stepId: step.id, polls: 0 };
      if (st.offPage.polls++ < OFF_PAGE_POLLS) {
        await tx(st, (t) => saveState(t, st));
        return poll(st, WATCH_POLL_MS);
      }
      return handToHuman(st, gateFor("page_left"), step.id, { row: { ...HUMAN_OK(snap.page_sig), ok: false, failureClass: "page_left" } });
    }

    if (await retakeWithSet(st, snap)) return;

    // A WAIT step only observes: when code already sees its expect, it is done.
    if (step.op === zActOp.enum.WAIT && humanDone(step, snap)) {
      await tx(st, async (t) => {
        await rec(t, st, step.id, { ...HUMAN_OK(snap.page_sig), tier: zTier.enum.T2_rule, method: zStepMethod.enum.rule });
        await confirmStep(t, st.runId, step.id);
      });
      continue;
    }

    // fill_pause_page: pause before the step that leaves the page ("Save & Continue"), docs/06 §6, but only when code
    // filled something on this page: a page with nothing to check (dashboard, TRN issued) is just navigation.
    if (level === A.fill_pause_page && leavesPage(step) && !st.pagePaused.has(step.id) && (await codeFilled(st, i))) {
      st.pagePaused.add(step.id);
      return pauseRun(st, "end of page: check the page, then resume", (t) => saveState(t, st));
    }

    const stop = await runStep(st, step, snap);
    if (stop) return;
  }
}

/**
 * The human brought this page up (gate, hand-over), so its snapshot was taken with another page's static text set and
 * shows link and text labels as shapes. Take it again with this page's set before deciding on labels. True = re-polled.
 */
async function retakeWithSet(st: RunState, snap: Snapshot): Promise<boolean> {
  if (st.setSig === snap.page_sig) return false;
  const set = st.staticSets.get(snap.page_sig) ?? (await staticSetIfGrown(snap.page_sig, 0));
  if (set?.length) {
    st.staticSets.set(snap.page_sig, set);
    poll(st, 0);
    return true;
  }
  st.setSig = snap.page_sig; // nothing is static on this page yet
  return false;
}

/** Did code fill (TYPE / SELECT / UPLOAD / a non-leaving CLICK) any step on step `i`'s page in this run? */
async function codeFilled(st: RunState, i: number): Promise<boolean> {
  const page = st.recipe.steps[i]!.page;
  const ids = st.recipe.steps.slice(0, i)
    .filter((s) => s.page === page && isAction(s) && s.op !== zActOp.enum.WAIT && !leavesPage(s)).map((s) => s.id);
  if (!ids.length) return false;
  const [hit] = await tx(st, (t) => t.select({ id: runSteps.id }).from(runSteps)
    .where(and(eq(runSteps.runId, st.runId), inArray(runSteps.stepId, ids), eq(runSteps.ok, true), ne(runSteps.method, zStepMethod.enum.human)))
    .limit(1));
  return !!hit;
}

/** True when recipe page `page` is known on a URL path and the snapshot is on another one. Unknown path: false. */
async function offPath(st: RunState, page: string, snap: Snapshot): Promise<boolean> {
  let at = st.pathOf.get(page);
  if (at === undefined) {
    const rows = await tx(st, (t) => t.select({ path: pageSignatures.urlPattern }).from(pageSignatures).where(eq(pageSignatures.sig, page)));
    st.pathOf.set(page, (at = rows.map((r) => r.path)));
  }
  return at.length > 0 && !at.includes(snap.url_path);
}

/** A page signature the recipe does not know, on the URL path of one it does: the portal changed a recipe page. */
// shortcut: any unknown signature on a recipe page's URL path counts as changed, so a modal or one extra control on a known page also pauses (Resume once it is gone goes on) — upgrade: pause only when the step's target is missing from the page
async function changedPage(st: RunState, snap: Snapshot): Promise<boolean> {
  const sig = snap.page_sig;
  if (st.pages.has(sig) || st.recipe.steps.some((s) => s.expect?.next_page === sig)) return false;
  let hit = st.changed.get(sig);
  if (hit === undefined) {
    const [row] = await tx(st, (t) => t.select({ id: pageSignatures.id }).from(pageSignatures)
      .where(and(eq(pageSignatures.urlPattern, snap.url_path), inArray(pageSignatures.sig, [...st.pages]))).limit(1));
    st.changed.set(sig, (hit = !!row));
  }
  return hit;
}

/**
 * Page the snapshot after Continue on step `stepId`'s gate is expected on: the next non-branch step's page after a
 * gate step (the ARN page after the submit gates), so that snapshot, and the receipt the extension captures on it,
 * keeps that page's static text (A-71). A hand-off on an action step stays on its page: undefined.
 */
function pageAfterGate(st: RunState, stepId: string | null | undefined): string | undefined {
  const list = st.recipe.steps;
  const i = list.findIndex((s) => s.id === stepId);
  const step = list[i];
  if (!step || !gateOf(st, step)) return undefined;
  return list.slice(i + 1).find((s) => !st.off.has(s.id) && s.page !== step.page)?.page;
}

/** Resolves and runs one action step. Returns true when the loop must stop (gate, pause, lost act). */
async function runStep(st: RunState, step: RecipeStep, snap: Snapshot): Promise<boolean> {
  if (st.turnsOf !== step.id) { st.turnsOf = step.id; st.stepTurns = 0; } // same step again (pause, reconnect, restart): the count goes on (R4)
  st.execFailure = undefined;
  st.aiError = undefined;
  const t0 = Date.now();
  const r = await resolve(step, snap, deps(st, step));
  const ms = Date.now() - t0;
  const base = { pageSig: snap.page_sig, tier: r.tier, method: r.method, ms, aiTurns: st.stepTurns };

  if (r.ok) {
    await tx(st, async (t) => {
      await rec(t, st, step.id, { ...base, ok: true, failureClass: null });
      await confirmStep(t, st.runId, step.id);
      if (st.inFlight === step.id) { st.inFlight = undefined; await saveState(t, st); }
    });
    return false;
  }
  const exec = st.execFailure;
  if (exec === "halt") return true; // paused, gate open or socket gone before anything was sent
  if (exec === "gate") {
    // The extension refused the act: a gate is open on the page (R1). The act did not run.
    await handToHuman(st, st.extGate ?? G.BLOCKED, step.id, { announce: false, ext: true });
    return true;
  }
  const cap = (st.aiError as AiError | undefined)?.code; // set inside resolve() by aiResolve
  if (cap === "cap_run" || cap === "cap_month") {
    // Not a hand-off (method ai): after the user resumes, the step is resolved again.
    await pauseRun(st, cap === "cap_run" ? "AI token cap for this run reached" : "monthly AI token limit reached", (t) =>
      rec(t, st, step.id, { ...base, tier: zTier.enum.T3_ai, method: zStepMethod.enum.ai, ok: false, failureClass: "ai_error" }));
    return true;
  }
  const failure = exec ?? r.failure;
  // The resolver names the gate kind when it refused a gate control (A-67): show that, not BLOCKED.
  await handToHuman(st, exec === undefined && r.failure === "gate" ? r.gate : gateFor(failure), step.id, {
    row: { ...base, tier: zTier.enum.H_human, method: zStepMethod.enum.human, ok: false, failureClass: failure },
    repair: exec === undefined && REPAIR.has(r.failure),
  });
  return true;
}

function deps(st: RunState, step: RecipeStep): ResolveDeps {
  const cache: CacheStore = {
    lookup: (p, k) => tx(st, (t) => dbCacheStore(t, st.userId).lookup(p, k)),
    ok: (p, k, fp) => tx(st, (t) => dbCacheStore(t, st.userId).ok(p, k, fp)),
    fail: (p, k) => tx(st, (t) => dbCacheStore(t, st.userId).fail(p, k)),
  };
  return {
    cache,
    binds: new Set(Object.keys(st.fieldmap)),
    execute: (act: Act) => execute(st, step, act),
    aiResolve: async (input: AiTurnInput) => {
      const vars = {
        skill_context: `Skill: ${st.recipe.name}. Steps: ${st.recipe.steps.length}.`,
        // shortcut: no few-shots from past resolutions of this page — upgrade: up to 3 resolver_cache rows for page_sig (docs/06 §5)
        fewshots: "None.",
        step: JSON.stringify({
          id: input.step.id, intent: input.step.intent, target: input.step.target, op: input.step.op,
          bind: input.step.bind, file: input.step.file, expect: input.step.expect, turn: input.turn, last_failure: input.last_failure ?? null,
        }),
        snapshot: input.table, // toTable(): no text_hashes, no values (R3)
      };
      // ai_usage rows are written in this tx; an AiError is caught inside so they commit (R14, A-20).
      const out = await tx(st, async (t) => {
        try {
          const o = await call({ purpose: "resolve", prompt: "resolver", vars, schema: zAct }, { tx: t, userId: st.userId, runId: st.runId, stepTurns: st.stepTurns });
          st.stepTurns += o.turns;
          await saveState(t, st); // with the ai_usage rows: a restart cannot hand the step fresh turns
          return o;
        } catch (e) {
          if (e instanceof AiError) return e;
          throw e;
        }
      });
      if (out instanceof AiError) { st.aiError = out; throw out; }
      return out.output;
    },
  };
}

/** Sends one act (swap-in, B4.4) and waits for its result + snapshot. Throws on any failure (never retried, A-24). */
async function execute(st: RunState, step: RecipeStep, act: Act): Promise<Snapshot> {
  const halt = (why: string): never => { st.execFailure = "halt"; throw new Error(why); };
  let built;
  try {
    built = await tx(st, async (t) => {
      const [run] = await t.select({ status: runs.status, mode: runs.mode }).from(runs).where(eq(runs.id, st.runId));
      const [open] = await t.select({ id: gateEvents.id }).from(gateEvents)
        .where(and(eq(gateEvents.runId, st.runId), isNull(gateEvents.closedAt))).limit(1);
      if (!run || run.status !== S.running || open) halt("run is not running or a gate is open"); // R1
      st.mode = stricter(st.mode, run!.mode);
      assertActAllowed({ mode: st.mode }, act); // R11 on every act
      const pageSig = act.op === zActOp.enum.CLICK && step.expect?.next_page ? step.expect.next_page : st.snap?.page_sig;
      st.setSig = pageSig;
      const out = await buildDo(t, { clientId: st.clientId, step, epoch: st.epoch, pageSig }, act, st.fieldmap);
      // Durable before the frame leaves: if the app dies before the step row is written, the act is treated as lost.
      st.inFlight = step.id;
      await saveState(t, st);
      return out;
    });
  } catch (e) {
    st.inFlight = undefined;
    if (e instanceof SwapInError) st.execFailure = e.failure;
    else if (e instanceof ActNotAllowedError) st.execFailure = "halt";
    else st.execFailure ??= "halt";
    throw e instanceof Error ? new Error(e.name) : new Error("execute");
  }
  const reply = new Promise<{ r: ExecResult; s?: Snapshot }>((res) => enqueue(st, true, (r, s) => res({ r, s })));
  const w = st.queue[st.queue.length - 1]!;
  const sent = sendToRun(st.runId, built.frame, built.extra);
  built.extra.value = undefined; // B4.4: the value leaves once; drop it now
  if (!sent) {
    st.inFlight = undefined; // nothing left this process
    await tx(st, (t) => saveState(t, st));
    settle(st, w, { ok: false, failure: "halt" });
  }
  const { r, s } = await reply;
  if (!r.ok || !s) {
    st.execFailure = r.failure ?? "exec_error";
    throw new Error(`executor: ${st.execFailure}`);
  }
  return s;
}

// ── Frames ─────────────────────────────────────────────────────────────────

/** Loads the run, its verified skill (fail closed) and the client's value hashes. null = do not drive this run. */
async function load(runId: string, old: RunState | undefined): Promise<RunState | null> {
  // The gateway authenticated the socket for this run; its owner is looked up once on the jobs pool (A-36 pattern),
  // and everything after runs under RLS as that owner.
  const [owner] = await dbFor("JOBS_DATABASE_URL").select({ userId: runs.userId }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!owner) return null;
  const userId = owner.userId;
  const res = await withUser(appDb(), userId, async (t) => {
    const rp = await resumePoint(t, runId);
    if (isTerminal(rp.status)) return null;
    const [task] = await t.select({ clientId: tasks.clientId, loopState: runs.loopState }).from(runs)
      .innerJoin(tasks, eq(tasks.id, runs.taskId)).where(eq(runs.id, runId));
    if (!task) return null;
    try {
      const skill = await t.transaction((sp) => loadVerifiedSkill(sp, rp.skillId)); // savepoint: a failure keeps the tx usable
      const valueHashes = old?.valueHashes ?? (await clientValueHashes(t, task.clientId));
      const off = await inactiveSteps(t, task.clientId, skill.recipe);
      return { rp, clientId: task.clientId, skill, valueHashes, off, ls: task.loopState };
    } catch (e) {
      if (!(e instanceof SkillIntegrityError)) throw e;
      // R8 / docs/11 T4: a skill that does not verify never runs.
      const r = await transition(t, runId, S.failed);
      await audit(t, { userId, actor: "system", action: "run.fail", target: runId, detail: "skill failed verification" });
      return { failed: r.status };
    }
  });
  if (!res) return null;
  if ("failed" in res) { if (res.failed) notify(runId, res.failed); return null; }
  const { rp, clientId, skill, valueHashes, off, ls } = res;
  return {
    runId, userId, clientId, skillId: rp.skillId,
    recipe: skill.recipe, fieldmap: skill.fieldmap,
    gateAt: new Map(skill.gates.map((x) => [x.where.step_id, x.kind])),
    branchOf: new Map((skill.recipe.branches ?? []).flatMap((b, n) => b.steps.map((id) => [id, n] as const))),
    off,
    pages: new Set(skill.recipe.steps.map((s) => s.page)),
    mode: rp.mode, valueHashes,
    queue: [], driving: false, again: false, stepTurns: ls.turns?.n ?? 0,
    current: skill.recipe.steps.find((s) => s.id === ls.current), offPage: ls.offPage,
    inFlight: ls.inFlight, turnsOf: ls.turns?.stepId,
    noted: old?.noted ?? new Set(), staticSets: old?.staticSets ?? new Map(), changed: old?.changed ?? new Map(), pathOf: old?.pathOf ?? new Map(),
    reviewed: new Set(ls.reviewed), pagePaused: new Set(ls.pagePaused), watched: new Set(ls.watched),
  };
}

async function onOpen(runId: string) {
  const old = states.get(runId);
  if (old) {
    states.delete(runId);
    failAll(old, "no_page"); // a reply lost with the old socket: the act may have run, never re-type it
    await old.loop; // its hand-off is written before the new state reads the run
  }
  const st = await load(runId, old);
  if (!st) return;
  states.set(runId, st);
  if (st.inFlight) {
    // The process that sent this step's act ended before its result was written (restart): the act may have run.
    // Same as a reply lost with the socket: the human looks at the page; the step is never sent again.
    const lost = st.inFlight;
    const [row] = await tx(st, (t) => t.select({ id: runSteps.id }).from(runSteps).where(and(eq(runSteps.runId, runId), eq(runSteps.stepId, lost))).limit(1));
    if (row) st.inFlight = undefined;
    else await handToHuman(st, gateFor("no_page"), lost, { announce: false, row: { ...HUMAN_OK(undefined), ok: false, failureClass: "no_page" } });
  }
  const { rp } = await view(st);
  if (rp.openGate) sendToRun(runId, { t: "gate", gate: rp.openGate.kind }); // R1: the extension shows the open gate again
  poll(st, 0); // CONTRACT: `do` WAIT 0 at start and after every reconnect
}

/** A-41 gap: an autofill run on a government host with automation off goes to Prepare + check and pauses. */
async function govCheck(st: RunState) {
  // The snapshot frame carries no host (CONTRACT.md: page_sig, url_path, els, text_hashes); the host comes from the
  // verified recipe's domains, the only hosts the run may be on (the extension acts only on allowlisted hosts).
  if (st.mode !== M.autofill || runModeFor(st.recipe.domains) === M.autofill) return;
  st.mode = M.prepare_check; // in memory first: no act leaves after this snapshot
  const [run] = await tx(st, (t) => t.select({ status: runs.status }).from(runs).where(eq(runs.id, st.runId)));
  if (!run || isTerminal(run.status)) return;
  await pauseRun(st, "government portal with automation off: Prepare + check", async (t) => setRunMode(t, st.runId, M.prepare_check));
}

async function onSnapshot(st: RunState, raw: Record<string, unknown>) {
  const head = st.queue[0];
  const parsed = zSnapshotFrame.safeParse(raw);
  if (!parsed.success) {
    if (head?.result) settle(st, head, { ok: false, failure: "snapshot_failed" });
    return;
  }
  const { snapshot, epoch } = parsed.data;
  st.snap = snapshot;
  st.epoch = epoch;
  st.stale = false;
  const govPending = govCheck(st); // sync part flips st.mode before any next act is built
  if (head?.result) settle(st, head, head.result, snapshot);
  else if (!head) kick(st);
  await govPending;

  if (st.noted.has(snapshot.page_sig)) {
    // Another client's run may have promoted text on this page since this run first saw it (also across a
    // reconnect, which keeps `noted`): the next `do` then carries the grown set.
    const grown = await staticSetIfGrown(snapshot.page_sig, st.staticSets.get(snapshot.page_sig)?.length ?? 0);
    if (grown) st.staticSets.set(snapshot.page_sig, grown);
    return;
  }
  st.noted.add(snapshot.page_sig);
  const { release, set } = await notePage(st.clientId, snapshot, st.valueHashes);
  st.staticSets.set(snapshot.page_sig, set);
  const known = st.recipe.steps.some((s) => s.page === snapshot.page_sig || s.expect?.next_page === snapshot.page_sig);
  if (known || st.watched.has(snapshot.page_sig)) return;
  // `release` is true only the first time anyone sees this signature. A run that meets a changed recipe page someone
  // else's run already saw must pause and drop the level too (R16), so the recipe itself is asked as well.
  if (!release && !(await changedPage(st, snapshot))) return;
  // Portal release (docs/04 §3): new signature on a known path → slider −1 (R16) and watch mode: pause on this page.
  st.watched.add(snapshot.page_sig);
  const down = async (t: Tx) => {
    await saveState(t, st);
    await autoDown(t, { skillId: st.skillId, reason: "new_page_signature", runId: st.runId });
  };
  if (st.mode === M.autofill) await pauseRun(st, "portal page changed (new page signature): check it, then resume", down);
  else await tx(st, down);
}

function onResult(st: RunState, msg: Extract<InFrame, { t: "result" }>) {
  const head = st.queue[0];
  if (!head || head.result) return;
  const failure = msg.ok ? undefined : (zExecFailure.safeParse(msg.failure).data ?? "exec_error");
  head.result = { ok: msg.ok, failure };
  if (failure === "no_page" || failure === "snapshot_failed") settle(st, head, head.result); // no snapshot follows
}

/** The extension saw a gate on the page (CONTRACT.md "Gates") and now refuses every act until Continue. */
async function onGate(st: RunState, kind: GateKind) {
  st.extGate = kind;
  await st.loop; // the loop's own decision on this snapshot (confirm, recipe gate) is written first
  if (states.get(st.runId) !== st) return;
  const v = await view(st);
  if (isTerminal(v.rp.status)) return;
  // fill_all_review: the review stop was just taken on this page. A gate the extension sees there (the submit page
  // always shows one) must not replace it; Resume opens the SUBMIT gate (steps()).
  if (v.rp.status === S.ready_to_submit) return;
  const step = v.step;
  const own = step && gateOf(st, step);
  if (!own) return handToHuman(st, kind, step?.id ?? null, { announce: false, ext: true });
  // At a recipe gate step the recipe names the gate: the detector's first hit can be another kind (CAPTCHA on the
  // LOGIN page, EVC on the SUBMIT page). On another page it is not this step's gate (no step id), so Continue on it
  // does not confirm the step.
  const onPage = st.snap?.page_sig === step.page;
  await handToHuman(st, onPage ? own : kind, onPage ? step.id : null, { announce: false, ext: true });
}

async function onContinue(st: RunState) {
  st.extGate = undefined;
  const { run, stepId } = await tx(st, async (t) => {
    const [open] = await t.select({ stepId: gateEvents.stepId }).from(gateEvents)
      .where(and(eq(gateEvents.runId, st.runId), isNull(gateEvents.closedAt))).limit(1);
    return { run: await closeGate(t, st.runId), stepId: open?.stepId };
  });
  notify(st.runId, run.status);
  // The human may be on the next page already (the ARN page after the submit gate): ask with that page's set.
  const next = pageAfterGate(st, stepId ?? st.current?.id);
  if (next && !st.staticSets.has(next)) {
    const set = await staticSetIfGrown(next, 0);
    if (set) st.staticSets.set(next, set);
  }
  poll(st, 0, next); // CONTRACT: at least one `do` after Continue (evidence moment 3), and a fresh snapshot to verify the page
}

function onFrame(runId: string, msg: InFrame, raw: Record<string, unknown>) {
  const st = states.get(runId);
  if (!st) return;
  // result / snapshot touch the reply queue synchronously, so frame order is kept.
  if (msg.t === "result") return onResult(st, msg);
  if (msg.t === "snapshot") return onSnapshot(st, raw);
  // A Continue right behind a gate frame must close that gate, not race it.
  const kind = msg.t === "gate" ? msg.gate : undefined;
  if (!kind) st.stale = true; // at once: a decision the loop is making on the old snapshot must not open a gate
  const turn = (st.human ?? Promise.resolve()).then(() => (kind ? onGate(st, kind) : onContinue(st)));
  st.human = turn.catch(() => undefined);
  return turn;
}

// User resumed (ready_to_submit / paused → running): fresh snapshot, then the loop goes on. Terminal: forget the run.
onRunStatus((runId, status) => {
  const st = states.get(runId);
  if (!st) return;
  if (isTerminal(status)) {
    states.delete(runId);
    failAll(st, "halt");
  } else if (status === S.running) poll(st, 0);
});

setRunHandler({ onOpen, onFrame });

/**
 * CORE2-2 (SPEC-5 §6.1 + A1, A8; DECISIONS_LOG D-core2-2a): the controller state of a chat, DERIVED on read from DB
 * facts and never stored (one truth: runs.status + loop_state + gate_events + chat_task_state). Pure: no DB, no React.
 *
 * The facts come in as `ControllerFacts` (a small interface): the phase 2 loader fills it from the DB. Fields that
 * need CORE2-5 (lane/core2-5: migrations 0020/0021) use the names of SPEC-5 §5.4 and are optional here:
 * `status: "needs_repair"` (new run status), `chatSkill` (chats.subagent_id), `pauseReason` (A1: the cause of a
 * `paused` run). Until CORE2-5 lands the loader leaves them out, and the state falls back to today's meanings.
 */
import type { RunMode, RunStatus } from "@orchesh/shared";

/** A1: why a `paused` run is paused. page_changed -> needs_repair; setup (token cap, site rule, could not open) -> a wait. */
export type PauseReason = "user" | "take_over" | "side_task" | "page_changed" | "setup";

/**
 * What the user is waited for (A8: a rule card is an `answer`). `approve`: an open SUBMIT gate (the approve card, D-cc2).
 * `review`: the learning field review with no gate yet ("check, then you press Send", D-152): no click from here.
 */
export const WAIT_KINDS = ["answer", "login", "code", "manual", "stuck", "approve", "review"] as const;
export type WaitKind = (typeof WAIT_KINDS)[number];

export const STATE_NAMES = ["idle", "starting", "running", "waiting_user", "needs_repair", "parked", "done", "failed"] as const;
export type StateName = (typeof STATE_NAMES)[number];

/** A row of the transition table: the state name, with the wait kind for `waiting_user`. */
export const STATE_KEYS = [
  "idle", "starting", "running",
  "wait:answer", "wait:login", "wait:code", "wait:manual", "wait:stuck", "wait:approve", "wait:review",
  "needs_repair", "parked", "done", "failed",
] as const;
export type StateKey = (typeof STATE_KEYS)[number];

export type ControllerFacts = {
  /** The chat's task run (chat_task_state.run_id), or null. */
  run: null | {
    id: string;
    status: RunStatus | "needs_repair";
    mode: RunMode;
    /** runs.loop_state.training.phase (learning runs). */
    phase?: string | null;
    /** The open gate_events row (closed_at null). `kind` is text: the 9 gate kinds + BLOCKED, MISSING_DATA, PORTAL_DOWN, SETUP (A1). */
    openGate?: { id: string; kind: string; label?: string } | null;
    /** The stuck step is the "I can't read this page yet" step (training.stuck.load). */
    stuckLoad?: boolean;
    pauseReason?: PauseReason | null;
    /** The run ended `done` and its result card was closed (a new order, or saved): the chat is idle again. */
    reviewClosed?: boolean;
    /** D-rev10: the run's page has a password / secret field (pageHasSecret, lib/brain/load.ts liveSnap). */
    secretField?: boolean;
  };
  /** chat_task_state.parked_run_id while that run can still go on (J7). */
  parkedRunId: string | null;
  /** No run yet, but a start waits for the user: the site question or a held start (rule card). */
  startAsk?: boolean;
  /** CORE2-5: the chat owns a saved skill (chats.subagent_id). */
  chatSkill?: boolean;
  /** D-fixg: an extend card of this chat is open (its buttons show): the brain may name it, never a card that is not there. */
  extendOpen?: boolean;
};

export type ControllerState = {
  name: StateName;
  /** Only for `waiting_user`. */
  wait: WaitKind | null;
  /** The mode of the run the intents act on; null with no run. */
  mode: RunMode | null;
  /** The run the intents act on: the active run, the parked / paused run, or the last ended run. */
  runId: string | null;
  /** The open gate row (the approve card's Yes checks it, D-cc2) and its kind (the R2 secret guard reads it). */
  gateId: string | null;
  gateKind: string | null;
  /** D-rev33: the open SUBMIT gate's button label (interface text), when known. */
  gateLabel?: string;
  /** wait:stuck on the page-load step ([try again] = load the page again). */
  stuckLoad: boolean;
  /** The open run's page has a password field (with or without a gate): the R2 guard applies (context.ts secretWaitOpen). */
  secretField: boolean;
  /** Only for `parked`: parked for a side task (resume = unpark, J7) or paused by the user (resume = control). */
  parkKind: "side_task" | "pause" | null;
  /** A parked run of the chat that is not `runId` (a side task runs now). */
  parkedRunId: string | null;
  chatSkill: boolean;
  /** D-fixg: an extend card is open in this chat (loadControllerFacts). */
  extendOpen?: boolean;
};

/** Gate kinds the user ends with a code or a typed secret (R4): words in the chat never end them. */
const CODE_GATES: ReadonlySet<string> = new Set(["CAPTCHA", "OTP", "AADHAAR"]);

/** The wait kind of a `waiting_human` / `ready_to_submit` run: the open gate first, then the training phase. */
function waitOf(r: NonNullable<ControllerFacts["run"]>): WaitKind {
  const gate = r.openGate?.kind ?? null;
  if (gate === "SUBMIT") return "approve";
  if (gate === "LOGIN") return "login";
  if (gate && CODE_GATES.has(gate)) return "code";
  if (gate === "MISSING_DATA") return "answer";
  // PAYMENT, DSC, EVC, GSK (R4), BLOCKED, PORTAL_DOWN, SETUP (A1): the user does it on the page, then continue.
  if (gate) return "manual";
  if (r.status === "ready_to_submit" || r.phase === "review") return "review"; // no gate row: nothing to click yet
  if (r.phase === "ask" || r.phase === "rule") return "answer"; // A8: the rule card folds into answer
  if (r.phase === "stuck") return "stuck";
  return "manual"; // away (outside page), or a wait with no known cause
}

const TERMINAL: ReadonlySet<string> = new Set(["done", "failed", "stopped"]);

/** SPEC-5 §6.1 + A1: the state of a chat. Derived on read; never stored. */
export function deriveState(f: ControllerFacts): ControllerState {
  const s = deriveBase(f);
  return f.extendOpen ? { ...s, extendOpen: true } : s;
}

function deriveBase(f: ControllerFacts): ControllerState {
  const r = f.run;
  const base = { wait: null, gateId: null, gateKind: null, stuckLoad: false, secretField: false, parkKind: null, chatSkill: !!f.chatSkill };
  const parked = f.parkedRunId && f.parkedRunId !== r?.id ? f.parkedRunId : null;
  const at = (name: StateName, extra: Partial<ControllerState> = {}): ControllerState =>
    ({ ...base, name, mode: r?.mode ?? null, runId: r?.id ?? null, parkedRunId: parked, ...extra });
  const waiting = (wait: WaitKind) =>
    at("waiting_user", { wait, gateId: r?.openGate?.id ?? null, gateKind: r?.openGate?.kind ?? null, ...(r?.openGate?.label ? { gateLabel: r.openGate.label } : {}), stuckLoad: wait === "stuck" && !!r?.stuckLoad });

  if (r && !TERMINAL.has(r.status) && r.status !== "paused") {
    const open = (s: ControllerState): ControllerState => ({ ...s, secretField: !!r.secretField });
    switch (r.status) {
      case "queued": return open(at("starting"));
      case "running": return open(at("running"));
      // SPEC-5 §6.4: a learning run never needs repair: its stuck step is a manual step "by you".
      case "needs_repair": return open(r.mode === "training" ? waiting("stuck") : at("needs_repair"));
      default: return open(waiting(waitOf(r))); // waiting_human, ready_to_submit
    }
  }
  if (r?.status === "paused") {
    // A1: two pause causes are not a pause. Until CORE2-5 moves them, the reason says what the run waits for.
    if (r.pauseReason === "page_changed") return r.mode === "training" ? waiting("stuck") : at("needs_repair");
    if (r.pauseReason === "setup") return waiting("manual");
    // user pause, take over, or parked for a side task whose start did not take its place
    const side = r.pauseReason === "side_task" || f.parkedRunId === r.id;
    return at("parked", { parkedRunId: null, parkKind: side ? "side_task" : "pause" });
  }
  // The task run ended (or there is none). A parked run waits for "Back to …?".
  if (parked) return { ...at("parked"), mode: null, runId: parked, parkedRunId: null, parkKind: "side_task" };
  if (!r) return f.startAsk ? at("starting") : at("idle");
  if (r.status === "done") return r.reviewClosed ? at("idle") : at("done");
  return at("failed"); // failed, stopped
}

/** The table row of a state. */
export const stateKey = (s: ControllerState): StateKey => (s.name === "waiting_user" ? `wait:${s.wait ?? "manual"}` : s.name) as StateKey;

/**
 * Rows where the mode differences of SPEC-5 §6.4 apply. D-rev19: never at a login, code or manual wait (R4: the page
 * check stays; a demo / prepare "done" there must not skip it), nor at the field review.
 */
export const MODE_KEYS: ReadonlySet<StateKey> = new Set<StateKey>(["running", "wait:answer", "wait:stuck", "wait:approve", "needs_repair"]);

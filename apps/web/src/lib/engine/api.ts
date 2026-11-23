/**
 * The run engine's interface for the commander chat (FX4.4). The chat's template actions call ONLY these
 * functions for run work the engine owns (training loop, take over, gate input, retry, tab focus). The engine
 * stream (FX5.x / FX6.x) fills the bodies; the signatures are the contract.
 *
 * Every function runs inside the caller's `withRequestUser` tx (RLS: the user's own rows) and throws
 * `EngineNotBuiltError` until built, which the chat shows as a plain error card.
 */
import type { Tx } from "@orchesh/db";

export class EngineNotBuiltError extends Error {
  constructor(what: string) {
    super(`${what} is not built yet.`);
    this.name = "EngineNotBuiltError";
  }
}

export type EngineUser = { id: string };

export type StartTrainingInput = {
  /** Work session of the chat (every run belongs to one; one active run per session). */
  sessionId: string;
  /** The user's order, as typed (TRAINING_LOOP §2). Free-text items ("a pant") stay here; never a saved value. */
  goal: string;
  /** Officer the new soldier will likely go under (placement hint only). */
  agentId?: string;
  /** Start page on a site whose rule is already confirmed (the chat ran the site check first). */
  startUrl?: string;
  /** Text of an uploaded guide, given to the explorer as hints (F-03 c). PII-scanned before it gets here. */
  guideText?: string;
};

/**
 * Creates a `training` run (createRun mode "training", goal = order) and readies the explorer loop.
 * The client then sends the extension `{t:"start", mode:"training", run_id, start_url?, title, who?}`.
 */
// shortcut: engine stream implements — upgrade: training loop (FX5.2) creates the run and starts the explorer
export async function startTrainingRun(_tx: Tx, _user: EngineUser, _input: StartTrainingInput): Promise<{ runId: string }> {
  throw new EngineNotBuiltError("Training");
}

/** `take_over`: the user finishes the run by hand; the engine stops acting (WS control `take_over`). */
// shortcut: engine stream implements — upgrade: send control take_over to the run socket and mark the run
export async function takeOverRun(_tx: Tx, _user: EngineUser, _runId: string): Promise<void> {
  throw new EngineNotBuiltError("Take over");
}

/** `gate_input_save` (your_turn needsInput, e.g. a challan number): stored on the run, not in AI context. */
// shortcut: engine stream implements — upgrade: store the input on the run (loop_state) and audit it
export async function saveGateInput(_tx: Tx, _user: EngineUser, _input: { runId: string; stepNo: number; value: string }): Promise<void> {
  throw new EngineNotBuiltError("Saving this input");
}

/** `run_retry` (error card): retry a failed / stopped run, from a step when given. Returns the run to follow. */
// shortcut: engine stream implements — upgrade: new run of the same soldier/goal resuming at fromStep
export async function retryRun(_tx: Tx, _user: EngineUser, _input: { runId: string; fromStep?: number }): Promise<{ runId: string }> {
  throw new EngineNotBuiltError("Retry");
}

/** `focus_tab`: bring the run's tab to the front (WS `focus_tab` frame). */
// shortcut: engine stream implements — upgrade: send focus_tab on the run socket
export async function focusRunTab(_tx: Tx, _user: EngineUser, _runId: string): Promise<void> {
  throw new EngineNotBuiltError("Going to the site tab");
}

/**
 * `missing_data_submit` for a run that waits on an ASK: the named values are now in the session, go on.
 * Called after the values are saved (sessions-api.ts). Names only, never values.
 */
// shortcut: engine stream implements — upgrade: resume the ASK step of the training / replay loop
export async function valuesProvided(_tx: Tx, _user: EngineUser, _input: { runId: string; names: string[] }): Promise<void> {
  throw new EngineNotBuiltError("Going on after new values");
}

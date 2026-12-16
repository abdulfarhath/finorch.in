/**
 * The run engine's interface for the commander chat (FX4.4) and the run page. Every function runs inside the
 * caller's `withRequestUser` tx (RLS: the user's own rows). Socket work (frames to the extension) happens through the
 * gateway in this process; DB state is what the loops read, so a change made here is picked up after commit
 * (kickTraining re-reads a few times).
 */
import {
  and, createRun, eq, gateEvents, isNull, isTerminal, unpinRun, newTrainingState, putRunValue, rules, isNotNull, RunError, runs, skills,
  transition, updateTraining, type Tx,
} from "@orchesh/db";
import { endCover } from "./cover";
import { RELEARN_TERMS, zRunMode, SKILL_MSG_TERMS } from "@orchesh/shared";
import { auditAs } from "../audit";
import { applyRunMode, modeForHosts } from "../gov";
import { freeMode } from "../policy";
import { autoAllowSite } from "../rules";
import { controlRun, runStatusChanged } from "../runs";
import { runValueNames } from "../sessions";
import { hasFileSlot } from "../file-slots";
import { scopeRunValues } from "../start-values";
import { forgetPin, hasSocket, sendToRun } from "../ws/gateway";
import { holdStep, isHoldGate } from "../ws/socket-gone";
import type { ExtStart } from "../tell-extension";
import { subagentStartUrl } from "../start-url";
import { appendRunCard } from "./replay-cards";
import { kickTraining, openHost } from "./training";
import { relearnDue } from "./relearn";

/**
 * A refusal with a plain message for the user. A RunError, so the chat, the run page and the run controls show it
 * like every other run refusal (an error card / the page's error line).
 */
export class TrainingRefusedError extends RunError {
  constructor(message: string) {
    super("conflict", message);
    this.name = "TrainingRefusedError";
  }
}

export type EngineUser = { id: string };

export type StartTrainingInput = {
  /** Work session of the chat (every run belongs to one: its values). */
  sessionId: string;
  /** CORE2-5: the chat the run belongs to (runs.chat_id); its slot holds one active run. None = a run outside a chat. */
  chatId?: string;
  /** The user's order, as typed (TRAINING_LOOP §2). Free-text items ("a pant") stay here; never a saved value. */
  goal: string;
  /** Officer the new soldier will likely go under (placement hint only). */
  agentId?: string;
  /** Start page on a site whose rule is already confirmed (the chat ran the site check first). */
  startUrl?: string;
  /** Text of an uploaded guide, given to the explorer as hints (F-03 c). PII-scanned before it gets here. */
  guideText?: string;
  /** Who caused the start: "user" = an order or a button press (default); "code" = a re-learn that was due or a held start resumed. */
  startedBy?: "user" | "code";
  /** D-startcard1: where the run's browser is (the chat-start card's answer); written on the run row, so the hold prices it. */
  where?: "local" | "server";
};

/** Checks the start page: https (http on localhost), a confirmed allow rule, not a government portal with automation off. */
async function checkStart(tx: Tx, userId: string, startUrl: string | undefined, demo = false): Promise<string | undefined> {
  if (!startUrl) return undefined;
  const host = openHost(startUrl);
  if (!host) throw new TrainingRefusedError("The start page must be an https address.");
  // R11: no AI typing on a government portal while the switch is off; a demo (the user types) may record there.
  if (!demo && modeForHosts([host], zRunMode.enum.training) !== zRunMode.enum.training) {
    throw new TrainingRefusedError(`${host} is a government portal and automation is off, so FINORCH cannot train on it. Use prepare mode: FINORCH shows the values with copy buttons and you type them.`);
  }
  const [rule] = await tx.select({ id: rules.id }).from(rules)
    .where(and(eq(rules.domain, host), eq(rules.verdict, "allow"), isNotNull(rules.approvedAt), eq(rules.reviewNeeded, false))).limit(1);
  // D-free (R5): with free mode ON a new site's allow rule is confirmed by code (a stop / "you do it" rule of the owner stands).
  if (!rule && host !== "localhost" && (await freeMode(tx, userId)) && (await autoAllowSite(tx, { id: userId }, host))) return host;
  if (!rule && host !== "localhost") throw new TrainingRefusedError(`${host} has no confirmed site rule yet. Confirm the site rule first.`);
  return host;
}

/**
 * Creates a `training` run (createRun mode "training", goal = the order) with a fresh training loop state. The client
 * then sends the extension `{t:"start", mode:"training", run_id, start_url?, title, who?}`; the extension opens the
 * WebSocket and the training loop (engine/training.ts) drives the run.
 */
export async function startTrainingRun(tx: Tx, user: EngineUser, input: StartTrainingInput): Promise<{ runId: string }> {
  const goal = input.goal.replace(/\s+/g, " ").trim().slice(0, 500);
  if (!goal) throw new TrainingRefusedError("Say what the task is, then start training.");
  const host = await checkStart(tx, user.id, input.startUrl);
  const run = await createRun(tx, {
    userId: user.id, sessionId: input.sessionId, chatId: input.chatId, mode: "training", goal, ...(input.where ? { where: input.where } : {}),
    loopState: {
      training: newTrainingState({
        startUrl: input.startUrl, guide: input.guideText?.slice(0, 4000), agentId: input.agentId, domains: host ? [host] : [],
      }),
      ...(host ? { site: host } : {}), stepsExpected: 10, valuesUsed: [], stepInfo: {},
    },
  });
  await auditAs(tx, { userId: user.id, actor: input.startedBy ?? "user" }, "run.training.start", run.id, host ?? "no start page");
  // The caller (chat startTraining) writes the run_progress card and sends the extension `start`.
  return { runId: run.id };
}

/**
 * `demo` ("i will show you", F-03 b): a run with no skill whose recording the extension uploads to
 * POST /api/extension/runs/:id/trace. The chat's teach card "i will show you" calls it, then sends `start` mode demo.
 */
export async function startDemoRun(tx: Tx, user: EngineUser, input: Omit<StartTrainingInput, "guideText">): Promise<{ runId: string }> {
  const goal = input.goal.replace(/\s+/g, " ").trim().slice(0, 500) || "Demonstration";
  const host = await checkStart(tx, user.id, input.startUrl, true);
  const run = await createRun(tx, {
    userId: user.id, sessionId: input.sessionId, chatId: input.chatId, mode: "demo", goal,
    loopState: { training: newTrainingState({ startUrl: input.startUrl, agentId: input.agentId, domains: host ? [host] : [] }), ...(host ? { site: host } : {}) },
  });
  await auditAs(tx, { userId: user.id, actor: "user" }, "run.demo.start", run.id, host ?? "no start page");
  return { runId: run.id };
}

const runOf = async (tx: Tx, runId: string) => {
  const [r] = await tx.select().from(runs).where(eq(runs.id, runId)).limit(1);
  if (!r) throw new TrainingRefusedError("Run not found.");
  return r;
};

/**
 * `take_over`: the user takes control of the run's tab; the engine stops acting. The run is paused and, for training,
 * held as taken over. Panel feature 6: the extension is told (`user_control` on), so its executor refuses every act
 * in that tab even if one is already on the wire; a resume (hand back) reaches it as `state_changed` running.
 */
export async function takeOverRun(tx: Tx, user: EngineUser, runId: string): Promise<void> {
  const r = await runOf(tx, runId);
  if (isTerminal(r.status)) return;
  if (r.mode === "training" && r.loopState.training) await updateTraining(tx, runId, (tr) => { tr.held = "take_over"; });
  await endCover(tx, runId); // EXT / D-cc2: the user took over: no one-Yes cover goes on
  const run = await transition(tx, runId, "paused");
  await auditAs(tx, { userId: user.id, actor: "user" }, "run.take_over", runId);
  setTimeout(() => {
    sendToRun(runId, { t: "user_control", on: true });
    runStatusChanged(runId, run.status);
  }, 300);
}

/**
 * `gate_input_save` (your_turn needsInput, e.g. a challan number): stored encrypted as a value of the RUN (CORE2-1)
 * `session.gate_input_<stepNo>` (source "you"), never in loop state, a log or the AI context.
 */
export async function saveGateInput(tx: Tx, user: EngineUser, input: { runId: string; stepNo: number; value: string }): Promise<void> {
  const r = await runOf(tx, input.runId);
  const n = Math.max(1, Math.min(999, Math.trunc(input.stepNo)));
  await putRunValue(tx, { userId: user.id, runId: r.id, name: `session.gate_input_${n}`, value: input.value, source: "you", label: `Input at step ${n}` });
  await auditAs(tx, { userId: user.id, actor: "user" }, "run.gate_input", input.runId, `step ${n}`);
}

/**
 * `run_retry` ("try again" on an error card): a PAUSED run (token cap, site rule, grant, draft failure) is resumed
 * in place; a finished run gets a new run in the same session. Training: same order, start page and guide, fresh state (the steps of
 * the old run are not reused). Replay: the soldier's latest signed version. CORE2-1 (V-4): the new run copies the
 * retried run's values (source `copied`), never a newer order's.
 */
// shortcut: `fromStep` is ignored (a retry starts from the beginning of the task) — upgrade: replay resumes at fromStep via confirmed_step_id
export async function retryRun(tx: Tx, user: EngineUser, input: { runId: string; fromStep?: number }): Promise<{ runId: string }> {
  const r = await runOf(tx, input.runId);
  // CORE2-5: a run that needs repair (A1) resumes in place too: the loop looks at the page again (one more self-heal).
  if (r.status === "paused" || r.status === "needs_repair") {
    const run = await controlRun(tx, { userId: user.id, actor: "user" }, input.runId, "resume");
    setTimeout(() => runStatusChanged(run.id, run.status), 300); // after commit: the loop looks at the page again
    return { runId: run.id };
  }
  if (!isTerminal(r.status)) throw new TrainingRefusedError("This run is still in progress. Stop it first, then retry.");
  if (r.mode === "training" || r.mode === "demo") {
    const old = r.loopState.training;
    const host = await checkStart(tx, user.id, old?.startUrl, r.mode === "demo");
    const run = await createRun(tx, {
      userId: user.id, sessionId: r.sessionId, chatId: r.chatId, mode: r.mode, goal: r.goal,
      loopState: {
        training: {
          ...newTrainingState({ startUrl: old?.startUrl, guide: old?.guide, agentId: old?.agentId, domains: host ? [host] : old?.domains ?? [] }),
          // D-rev26: a retried re-learn is still that skill's re-learn (a save is its next version, not a second skill).
          ...(old?.relearnOf ? { relearnOf: old.relearnOf } : {}),
          ...(old?.goalFrom ? { goalFrom: old.goalFrom } : {}), // D-goal1: a retried run still learns that goal's new site way (its guide keeps the hint)
        },
        ...(host ? { site: host } : {}),
        ...(r.loopState.orderAction ? { orderAction: r.loopState.orderAction } : {}), // D-rev28: the same order
      },
    });
    await scopeRunValues(tx, { sessionId: r.sessionId, runId: run.id, keepRunId: r.id }); // CORE2-1 V-4: the retried run's own values
    if (r.mode === "training") await appendRunCard(tx, user.id, r.sessionId, { t: "run_progress", v: 1, data: { runId: run.id } });
    return { runId: run.id };
  }
  if (!r.skillId) throw new TrainingRefusedError(SKILL_MSG_TERMS.noRetry);
  const [sk] = await tx.select({ subagentId: skills.subagentId }).from(skills).where(eq(skills.id, r.skillId));
  // D-rev25 (2, RC-9): a skill due a re-learn is not replayed a third time (the chat offers [learn again]).
  if (sk && (await relearnDue(tx, sk.subagentId))) throw new TrainingRefusedError(RELEARN_TERMS.refused);
  const run = await createRun(tx, {
    userId: user.id, sessionId: r.sessionId, chatId: r.chatId, mode: "prepare", subagentId: sk!.subagentId,
    ...(r.loopState.orderAction ? { loopState: { orderAction: r.loopState.orderAction } } : {}), // D-rev28: the same order
  });
  await scopeRunValues(tx, { sessionId: r.sessionId, runId: run.id, keepRunId: r.id }); // CORE2-1 V-4: the retried run's own values
  await applyRunMode(tx, { id: run.id, skillId: run.skillId });
  await appendRunCard(tx, user.id, r.sessionId, { t: "run_progress", v: 1, data: { runId: run.id } });
  return { runId: run.id };
}

/**
 * CORE2-5 phase 2 [use this tab]: a run held for its tab or its browser (a closed tab, a browser restart: tab ids are
 * new) re-pins to the allowed tab in front. Clears the pin (runs.tab_id) and returns the extension `start` with
 * `use_tab`; the first snapshot from that tab pins it and ends the hold (gateway.ts).
 */
export async function useThisTabForRun(tx: Tx, _user: EngineUser, runId: string): Promise<ExtStart> {
  const r = await runOf(tx, runId); // RLS: only the user's own run
  const [open] = await tx.select({ kind: gateEvents.kind, stepId: gateEvents.stepId }).from(gateEvents)
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
  // D-rev21: only a tab hold (the pinned tab closed); a run waiting for the browser goes on by its own start.
  if (isTerminal(r.status) || !isHoldGate(open?.kind, open?.stepId) || !open?.stepId?.startsWith(holdStep("tab"))) {
    throw new TrainingRefusedError("This task does not wait for a tab.");
  }
  await unpinRun(tx, runId);
  forgetPin(runId);
  // D-rev21 (review 5): a replay restarts from its recipe's start (RC-4: every replay begins at start.url): the steps
  // done in the closed tab are gone with it. The start page loads in the chosen tab; the loop starts at step 1.
  let startUrl: string | undefined;
  if (r.mode !== "training" && r.skillId) {
    await tx.update(runs).set({ confirmedStepId: null }).where(eq(runs.id, runId));
    const [sk] = await tx.select({ subagentId: skills.subagentId }).from(skills).where(eq(skills.id, r.skillId)).limit(1);
    startUrl = sk?.subagentId ? await subagentStartUrl(tx, sk.subagentId) : undefined;
  }
  // The run's site goes with it: the worker uses only a tab on that site (tab-pin.ts useThisTab).
  return { run_id: runId, mode: r.mode, use_tab: true, ...(r.tabOrigin ? { tab_origin: r.tabOrigin } : {}), ...(startUrl ? { start_url: startUrl } : {}) };
}

/** `focus_tab`: bring the run's tab to the front (WS `focus_tab`). No socket: the extension is not connected. */
export async function focusRunTab(tx: Tx, _user: EngineUser, runId: string): Promise<void> {
  await runOf(tx, runId); // RLS: only the user's own run
  if (!hasSocket(runId) || !sendToRun(runId, { t: "focus_tab" })) {
    throw new TrainingRefusedError("The extension is not connected to this run. Open the FINORCH side panel.");
  }
}

/**
 * `missing_data_submit` for a run that waits on an ASK: the named values are now in the session, go on.
 * Training: when every asked name has a value (or file), the run goes back to running and the loop looks at the page
 * again. Any other mode: nothing here (the replay MISSING_DATA hold is closed by loop.ts `missingDataSaved`, which
 * the same handlers call first).
 */
export async function valuesProvided(tx: Tx, user: EngineUser, input: { runId: string; names: string[] }): Promise<void> {
  const r = await runOf(tx, input.runId);
  if (isTerminal(r.status)) return;
  if (r.mode === "training" && r.loopState.training) {
    const values = new Map((await runValueNames(tx, r.id)).map((v) => [v.name, v.filled]));
    const fileSlots = new Set<string>();
    for (const n of r.loopState.training.ask ?? []) if (n.startsWith("file.") && (await hasFileSlot(tx, { runId: r.id, sessionId: r.sessionId, slot: n }))) fileSlots.add(n); // feature #8: session, run, picked or stored
    const go = await updateTraining(tx, input.runId, (tr) => {
      if (tr.phase !== "ask") return false;
      const left = (tr.ask ?? []).filter((n) => !(n.startsWith("file.") ? fileSlots.has(n) : values.get(n)));
      if (left.length) { tr.ask = left; return false; }
      tr.ask = undefined;
      tr.phase = "explore";
      tr.tries = 0;
      tr.lastError = undefined;
      return true;
    });
    if (go && r.status === "waiting_human") await transition(tx, input.runId, "running");
    await auditAs(tx, { userId: user.id, actor: "user" }, "run.values", input.runId, input.names.slice(0, 20).join(" ").slice(0, 300));
    if (go) kickTraining(input.runId);
    return;
  }
}

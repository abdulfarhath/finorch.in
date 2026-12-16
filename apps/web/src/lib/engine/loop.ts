/**
 * Outer loop (B4.3, docs/06 §1, docs/04, docs/01 §4). Code owns control flow (R4): for each recipe step after the
 * last confirmed one it handles gates (R1), the field_review stop before submit (F-09) and Prepare + check (R11), resolves the step
 * through the resolver tiers (R6), acts through the extension one `do` at a time and logs the step.
 *
 * Data-loss rules: every DB write runs in a short withUser transaction (never across an extension round trip);
 * a step is confirmed only after its expect passed (resume = step after `confirmed_step_id`); a step whose act
 * may have run without a snapshot (`no_page`, `snapshot_failed`, timeout, reconnect) is never re-typed: it goes to
 * the human, and after Continue it is confirmed as a human step.
 *
 * Frames and values are never logged (B4.4). Errors are logged by name only.
 *
 * FX6.1 (replay of v3 saved steps): order per step (R6) = resolver cache -> label rules -> AI repair (resolver.md,
 * small model, max 3 turns, labels only) -> you. The AI is called ONLY after cache and rules failed on the step, so
 * a replay on unchanged pages makes no AI call (A7). A value missing or empty in the session raises `missing_data`
 * (card in chat, run waits on a MISSING_DATA hold, resumes through `missingDataSaved`). A real change met while
 * repairing (new gate / new field) is noted; at the end of the run it becomes a draft new version (replay-repair.ts).
 * No autonomy levels (F-09): every non-gate step is acted on; before final submit the run stops at field_review.
 * Cards go through ONE adapter (replay-cards.ts) in the template format {t, v, data}.
 */
import { PM_USERNAME_NAME, hasPmSource, loginPassword } from "../pwmgr/source";
import { AiError, call, flagInjection } from "@orchesh/ai-proxy";
import { modelOpt } from "../ai/models";
import {
  and, audit, closeGate, confirmStep, desc, eq, gateEvents, inArray, isNotNull, isNull, isTerminal, rules, skills,
  loadVerifiedSkill, openGate, pageSignatures, PAUSE_REPAIR, holdStatus, recordStep, resumePoint, runSteps, runs, runValueMeta,
  SkillIntegrityError, sql, transition, withUser, type RepairNote, type RunLoopState, type SkillContent, type StepRecord, type Tx,
} from "@orchesh/db";
import { notePmValue } from "@orchesh/db";
import {
  FAILURE_GATE, FAILURES, POST_POLL_MS, asPost, checkExpect, checkPost, fastMatch, fingerprint, resolve, ruleMatch, stepCacheKey, strictMatch, targetHasParam, cacheSlot, type AiTurnInput, type CacheStore, type Failure, type ResolveDeps,
} from "@orchesh/resolver";
import { gateStepPost, paramHashes, v4Deps, v4Of, v4Pages, healNote, type V4 } from "./replay-v4";
import { v4HumanDone } from "./prepare-v4";
import { newSeen, noteSeen, upgradeSkill, type Seen } from "./upgrade-v4";
import { planDoneAfter } from "../brain/plan";
import { planOf } from "./progress-frame";
import { dbCacheStore } from "@orchesh/resolver/server";
import {
  mayApprove, mayAutoContinue, zAct, zActOp, zHandoverKind, zRunMode, zRunStatus, zStepMethod,
  type Act, type Fieldmap, type Gates, type HandoverKind, type Recipe, type RecipeStep, type RunMode, type RunStatus,
  SKILL_MSG_TERMS, NEEDS_REPAIR_LINE, CONTROL_TERMS, NEVER_STUCK_TERMS,
} from "@orchesh/shared";
import { AI_CREDIT_TERMS, secretNameFor, usernameNameFor } from "@orchesh/shared";
import type { FailureRule, SkillRules } from "@orchesh/shared";
import type { RunValueRow } from "@orchesh/db";
import { RuleStopError, endByRule, ruleStopFor } from "./rule-stop";
import { isSetupStep, setupLines, setupStep, waitKind, type PauseCode, type SetupOpts } from "./wait-kind";
import { lostLook } from "./snap-fail";
import { CHECK_POLL_MS, checkFailedMessage, checkVerdict, missingWords } from "./check-rules";
import { finalCheck } from "./final-check";
import { later } from "../later";
import { findLoginControl, livePaymentOnPage, scanGates, textHash, type GateScan, type Snapshot } from "@orchesh/snapshot";
import { appDb, dbFor } from "../db";
import { ActNotAllowedError, anyGovHost, assertActAllowed, govOrUnknownHosts, isOwnerFinalGate, markGovSubmitOwed, ownerFinalAt, recordOwnerSubmit, runModeFor, setRunMode } from "../gov";
import { freeMode, FREE_ACTOR, LOGIN_DETAIL, rulesForUser, STOP_DETAIL, stopFinalOf } from "../policy";
import { mustStop, orderNamesFinal } from "../stop-policy";
import { autoAllowSite } from "../rules";
import { onRunStatus, runStatusChanged } from "../runs";
import { autoCheckSite } from "../site-check";
import { CLOSE, closeRun, sendToRun, setRunHandler, type InFrame } from "../ws/gateway";
import { holdTrip, noteOwnerWatch, noteProgress, releaseTrip, setTripHandler } from "../ws/act-guard";
import { isHumanDoneStep } from "./human-done";
import { forgetApproval, markApproved, wasApproved } from "./approvals";
import { autoGoOnWords } from "@/components/templates/handoff";
import { textCard } from "../orchestrator-chat";
import { hasFileSlot } from "../file-slots";
import { HELD, NO_SNAPSHOT, zExecFailure, zSnapshotFrame } from "./frames";
import "../task-end"; // M3 D1: a run that ends marks its chat's task done
import "../list/hook"; // #6: a list row follows its run
import { notePage, staticSetIfGrown } from "./pages";
import {
  errorCard, fieldReviewCard, missingDataCard, missingType, progressCard, resultCard, sameTurnCard, writeReplayCard, yourTurnCard,
  type MissingItem, type ReviewField,
} from "./replay-cards";
import { approveCard, clickedWords, controlWords, filledLoginCard, ownerSubmitCard, pressedLoginCard, reaskWords } from "./hands-cards";
import { approveTargetFor, approveTargetOf } from "./step-saver";
import { addNote, draftFromNotes, fieldNote, gateNote, targetNote } from "./replay-repair";
import { fewshotsFrom, skillContext, triageFailure } from "./repair-notes";
import { trailOfStep, writeTrail } from "./trail-hook";
import { dialogTrail, PROMPT_PAUSE } from "./site-dialog"; // D-dialog1
import { sessionValueTags } from "./explorer";
import { confirmStep as askConfirm } from "./quality";
import { isGatePage, shotIds } from "../ai/shot";
import { qualityFirst } from "../policy";
import { extractOnce } from "../extract/step";
import { EXTRACT_LOST_MAX } from "./extract-limits";
import { gatewayExtractPort } from "../ws/extract-port";
import { injectionNote, withoutInjection } from "./page-guard";
import { SwapInError, VALUE_TTL_MS, buildDo, recipeDefaults, runValueHashes, inactiveSteps, waitDo, runRepeatCount, loginCtxFor, loginUserToType, valueToType } from "./swapin";
import { pageHost } from "./hands-rules";
import { learnedWaitSafe, learnPostSafe, learnPreSafe, runLabelOf, type LearnCtx } from "../skills/step-learn";
import { baseId, expandRepeat, loopIds, loopStepOf, repeatAskLabel } from "./repeat";
import { REPEAT_COUNT_NAME } from "./extend-types";
import { approveCheck } from "./approve";
import { writeGateCard, writeUserStepCard } from "./gate-card-write";
import { draftNames, isDraftGate, isUserStepKind, userStepFacts } from "./gate-cards";
import { gateCardOpen, settleGateCards } from "../cards/gate-card-state";
import { actionableCount, CANT_READ, failedOnLoadingPage, loadDecision, markRepair, LOAD_BACKOFF_MS, LOAD_MIN_CONTROLS, showsGate } from "./guard";
import { coverNames, coverWords, endCover, takeCover } from "./cover";
import { endPageOf, noteEndPage } from "../brain/end-page";
import { brainEventLater } from "../brain/events";

const S = zRunStatus.enum;
const M = zRunMode.enum;
const G = zHandoverKind.enum;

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
/** Resolver failures that mean the skill needed a human fix (repair). */
const REPAIR = new Set<Failure>(["no_match", "ambiguous", "expect_failed", "field_error", "page_left", "stale_target", "bad_bind", "invalid_act", "blocked"]);
/**
 * Replay-lists B2: the self-heal DECLINED the step (STUCK, an answer that is no step act, the incident's WAIT before B1):
 * the explorer then tries the step itself before the owner gets it, only when NOTHING was sent to the page for this step
 * (no act can run twice). A heal that tried acts and failed went to its own
 * limit (RC-8 / Q5) and goes to the owner as before. Every model try of the step counts: R7's 3 per step, never more.
 */
const FALLBACK_ON = new Set<Failure>(["blocked"]);
/** R7: model tries per step, the heal's and the fallback's together. */
const STEP_TRIES = 3;

type ExecResult = { ok: boolean; failure?: string };
interface Waiter {
  /** true: a resolver act waits for it. false: a WAIT the loop sent to get a snapshot. */
  listen: boolean;
  result?: ExecResult;
  done(r: ExecResult, s?: Snapshot): void;
  timer?: ReturnType<typeof setTimeout>;
}

interface RunState {
  /** D-free: gate steps auto-approved this run: the same step asked again is NOT clicked a second time (no double send). */
  freeTried?: Set<string>;
  /** Q6: the newest snapshot's screenshot frame, UNCHECKED, in memory only (explore() / quality.ts verify it before a model sees it). */
  shot?: unknown;
  /** Live run 5: the newest snapshot is of a raw JSON / text document (loaded, no controls). */
  rawDoc?: boolean;
  runId: string;
  userId: string;
  /** The run's work session (files, cards). CORE2-1: values are the RUN's (run_values -> recipe default -> profile). */
  sessionId: string | null;
  /** CORE2-1 (V-3): the recipe's param defaults by value name (none in a format 3 recipe). */
  defaults: ReadonlyMap<string, string>;
  skillId: string;
  /** M10 I6: the saved subagent this skill belongs to: its approved rules reach the AI repair. */
  subagentId: string;
  recipe: Recipe;
  /** Lane rules (#9, #10): the owner's failure and check rules of this verified version (rules.json, R8-signed). */
  rules?: SkillRules;
  /** Lane rules (#10): extra looks spent at the end of the run for a check rule's item (memory only; check-rules.ts). */
  checkLooks?: number;
  /** Lane rules #9: the failure rule the page matched mid-step (set in execute / look); the run ends by it, no repair. */
  ruleHit?: FailureRule;
  /** EXT: the recipe as saved when `recipe` is the loop expanded into plain steps (drafts and upgrades start from this one). */
  base?: Recipe;
  /** EXT: the loop's count is missing, not a whole number or over the cap: nothing runs until the owner gives a good one. */
  repeatAsk?: "missing" | "invalid" | "over_cap";
  /** D-integ-api: this run was marked as owing the owner's government Submit (memory only: one write per run). */
  govOwed?: boolean;
  fieldmap: Fieldmap;
  /** gates.json: gate kind by step id (R1). */
  gateAt: Map<string, HandoverKind>;
  /** gates.json as verified (the base of a draft new version, FX6.1). */
  gates: Gates;
  /** recipe.branches: branch number by step id. A branch applies when its `when` is true for the session (see `off`). */
  branchOf: Map<string, number>;
  /** Branch steps whose `when` is false for this run's session: never asked, never acted on, no row. */
  off: Set<string>;
  /** Page signatures of the recipe's steps. */
  pages: Set<string>;
  mode: RunMode;
  valueHashes: Set<string>;
  snap?: Snapshot;
  epoch?: number;
  /** Continue was pressed after `snap` was taken: the human acted, so nothing is decided on it. */
  stale?: boolean;
  /** D-core2-5h: lost looks in a row (no page); at NO_PAGE_PAUSE_AT the run waits for its tab (snap-fail.ts lostLook). */
  lostLooks?: number;
  /** Never-stuck: refusals on an old copy in the extension (paused / gate the server does not hold) since the last act that ran. */
  staleRefusals?: number;
  /** Never-stuck: `stale_target` answers for one step (the page moved on before the act came; nothing ran). */
  staleTarget?: { stepId: string; n: number };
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
  extGate?: HandoverKind;
  /** Autofill: polls spent waiting for this step's page (OFF_PAGE_POLLS). */
  offPage?: { stepId: string; polls: number };
  /** D-fixg: loading waits spent on a page with too few controls (the training back-off, guard.ts); the page whose wait is over. */
  loadWaits?: number;
  /** L3: how many times the Q4 look found the page moved (the loop then re-checks the new page). */
  confirmMoves?: number;
  loadedSig?: string;
  /** D-integ-learn: ms the back-off paid in this loading wait so far; what it paid before `stepId`'s page was ready (learnPost records it). */
  loadWaitedMs?: number;
  loadPaid?: { stepId: string; ms: number };
  noted: Set<string>;
  /** Static text sets by page signature, as last read (sent with WAIT frames). */
  staticSets: Map<string, string[]>;
  /** Page signature whose static text set went out with the last `do`: the next snapshot keeps that page's text only. */
  setSig?: string;
  /** Durable (runs.loop_state, saved with each change): pauses already taken, so a restart never asks again. */
  reviewed: Set<string>;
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
  /** Durable (FX6.1): run_progress card written; real changes noted for a draft version; the draft made from them. */
  announced: boolean;
  repairs: RepairNote[];
  drafted?: string;
  /** X12: host of the run tab's top frame from the last snapshot. */
  host?: string;
  /** Hosts outside the recipe's domains already checked this run (each is asked once). */
  sitesSeen: Set<string>;
  /** P3a (D-145): `target` repair notes of past done runs of this subagent (few-shots), read once per run. */
  pastRepairs?: RepairNote[];
  /** P2 (D-144): injection-guard reasons from the last AI table built (written as one audit row by aiResolve). */
  hidden?: string[];
  /** CORE2-3: a format 4 recipe (pages, start, params); undefined = format 3, replayed as before. */
  v4?: V4;
  /** Durable (CORE2-3, RC-4): the start page was reloaded before the first step. */
  reset?: boolean;
  /** Durable (CORE2-3, RC-9): the step this replay could not do after self-heal. */
  needsRepair?: string;
  /** 9 Dec: the page was still loading when the step failed (relearn.ts does not count it). */
  repairWhy?: "page_loading";
  /** Durable (feature #7): the extract step's lost page calls (capped, then the owner does the step) and its first page's key (W6). */
  extractTry?: { stepId: string; lost: number; firstKey?: string };
  /** Durable (CORE2-3, RC-5): the page signature a format 4 approve gate opened on. */
  approveSig?: string;
  approveLabel?: string;
  /** D-rev28: the order's action, stored at the run's creation; kept by every save of the loop state. */
  orderAction?: string;
  /** CORE2-3 follow-up: what a format 3 replay saw (pages, acted labels), for its upgrade to format 4 at the end. */
  seen?: Seen;
  /** Durable: the chat's plan (the run card's checklist) and the items done (CORE2-4: a step whose check passed). */
  plan?: string[];
  planDone?: number;
  /** CORE2-4: looks taken for a Send / Submit gate step's postcondition after the user's go-ahead (memory only). */
  postPolls?: number;
  /** D-stop (login by code): the saved password sent to this LOGIN / CAPTCHA gate's page (memory only: once per gate). */
  loginFill?: { gateId: string; sig: string; captcha: boolean };
  /** Durable (D-stop): the Login button code presses after the fill (engine/approve.ts approveCheck `login`). */
  loginPress?: { gateId: string; sig: string; target: { role: string; label?: string; key?: string } };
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
    reviewed: [...st.reviewed], watched: [...st.watched], current: st.current?.id, offPage: st.offPage,
    inFlight: st.inFlight, turns: st.turnsOf ? { stepId: st.turnsOf, n: st.stepTurns } : undefined,
    stepsTotal: stepsTotal(st.recipe, st.off),
    announced: st.announced, repairs: st.repairs.length ? st.repairs : undefined, drafted: st.drafted,
    // Run page keys (run-view.ts): host from the verified recipe, value names of the steps that apply, the repair draft.
    site: st.host ?? st.recipe.domains[0],
    valuesUsed: valuesUsed(st.recipe, st.off),
    draftSkillId: st.drafted && st.drafted !== "none" ? st.drafted : undefined,
    reset: st.reset, needsRepair: st.needsRepair, repairWhy: st.repairWhy, approveSig: st.approveSig,
    ...(st.extractTry ? { extractTry: st.extractTry } : {}),
    ...(st.approveLabel ? { approveLabel: st.approveLabel } : {}),
    ...(st.plan ? { plan: st.plan, planDone: st.planDone ?? 0 } : {}),
    ...(st.orderAction ? { orderAction: st.orderAction } : {}),
    ...(st.loginPress ? { loginPress: st.loginPress } : {}),
  };
  // CORE3 A3b: the whole state is rebuilt from memory, so a key the chat sets meanwhile (`sameTaskOk`, [for this task])
  // is merged from the stored row, not from memory: it is never erased by the next step's save.
  // EXT: the D-cc2 cover (engine/cover.ts) is written by the Yes handler, not by this loop: it is kept the same way.
  const merged = sql`${JSON.stringify(loopState)}::jsonb || case when coalesce(${runs.loopState}, '{}'::jsonb) ? 'sameTaskOk' then '{"sameTaskOk":true}'::jsonb else '{}'::jsonb end || case when coalesce(${runs.loopState}, '{}'::jsonb) ? 'cover' then jsonb_build_object('cover', ${runs.loopState}->'cover') else '{}'::jsonb end || case when coalesce(${runs.loopState}, '{}'::jsonb) ? 'ruleEnd' then jsonb_build_object('ruleEnd', ${runs.loopState}->'ruleEnd') else '{}'::jsonb end`;
  return t.update(runs).set({ loopState: merged }).where(eq(runs.id, st.runId));
};
/** `session.x` names the steps that apply to this session type (names only, never a value). */
const valuesUsed = (recipe: Recipe, off: Set<string>) =>
  [...new Set(recipe.steps.filter((s) => !off.has(s.id)).map(stepName).filter((n): n is string => !!n && /^session\.[a-z0-9_]+$/.test(n)))];
/** Saved steps that apply to this session (the shell shows "steps done of stepsTotal"). */
const stepsTotal = (recipe: Recipe, off: Set<string>) => recipe.steps.filter((s) => !off.has(s.id)).length;
/** recordStep with the step's recipe position (run page order). */
const rec = async (t: Tx, st: RunState, stepId: string, row: StepRecord) => {
  const out = await recordStep(t, st.runId, stepId, { ...row, position: st.recipe.steps.findIndex((s) => s.id === stepId) });
  if (row.ok) noteProgress(st.runId, "step"); // never-stuck: a step done is progress
  // Lane rules #11: the run's audit trail, one row per logged step (names and labels only).
  await writeTrail(t, st.runId, st.userId, trailOfStep(st.recipe.steps.find((s) => s.id === stepId), stepId, row, st.valueHashes));
  return out;
};
const logErr = (what: string, runId: string, e: unknown) =>
  console.error(`engine: ${what} failed for run ${runId}:`, e instanceof Error ? e.name : "error");
/** prepare_check wins over autofill (R11, fail closed). */
const stricter = (a: RunMode, b: RunMode): RunMode => (a === M.replay && b === M.replay ? M.replay : M.prepare);
// M8 F3: a step the user did with no recorded target ("you did: …", human-done.ts) is not acted on: it is handed to the user.
const isAction = (s: RecipeStep) => !s.gate && s.op !== undefined && s.target !== undefined && !isHumanDoneStep(s);
const gateOf = (st: RunState, s: RecipeStep): HandoverKind | undefined => s.gate ?? st.gateAt.get(s.id);
/** D-integ-review1 (L5): step `stepId`'s gate is the owner's final act (gov.ts ownerFinalAt), on the run's walked recipe. */
const ownerFinalHere = (st: RunState, stepId: string): boolean =>
  ownerFinalAt(st.recipe.steps, st.recipe.steps.findIndex((s) => s.id === stepId), (s) => gateOf(st, s));
/** The run is on a government portal now (the live host, else the recipe's domains; none known = yes: fail closed). For a cover. */
const onGovHost = (st: RunState): boolean => govOrUnknownHosts(st.host ? [st.host] : st.recipe.domains);
/** D-integ-review2 (LOW-4): a KNOWN government host (the live one, else a recipe domain). Marking a Submit owed needs one. */
const knownGovHost = (st: RunState): boolean => anyGovHost(st.host ? [st.host] : st.recipe.domains);

/**
 * D-integ-review2 (closes SHORTCUTS 378): a run that ends still owing the owner's government Submit gets one code-built card with
 * the owner's way out: [I submitted it] / [Nothing to submit] (gov.ts ownerSubmitAnswer). Labels of code only.
 */
async function ownerSubmitCardIfOwed(t: Tx, st: RunState): Promise<void> {
  const [r] = await t.select({ owed: runs.govSubmitOwed, at: runs.ownerSubmitAt }).from(runs).where(eq(runs.id, st.runId));
  if (!r?.owed || r.at) return;
  await writeReplayCard(t, st.userId, st.sessionId, ownerSubmitCard(st.runId, st.recipe.name), st.runId);
}
const isFailure = (f: string): f is Failure => (FAILURES as readonly string[]).includes(f);

/** Gate the human sees when a step is handed over for `failure`. */
function gateFor(stored: string | null | undefined): HandoverKind {
  // P3c (D-145): failure_class may carry the triage class after a slash ("no_match/label_renamed").
  const failure = stored?.split("/")[0];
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
function humanDone(step: RecipeStep, snap: Snapshot, v4done?: (step: RecipeStep, snap: Snapshot) => boolean): boolean {
  if (v4done) return v4done(step, snap); // CORE2-3 follow-up: a format 4 {param} target is filled by hash (prepare-v4.ts)
  if (!step.expect) return false;
  const el = step.target ? ruleMatch(step, snap).el : undefined;
  const fp = el && fingerprint(snap, el);
  if (checkExpect(step, snap, fp).ok) return true;
  const label = step.expect.visible_label;
  if (label === undefined || !labelHashes(label).some((h) => snap.text_hashes.includes(h))) return false;
  return checkExpect({ ...step, expect: { ...step.expect, visible_label: undefined } }, snap, fp).ok;
}

/** Format 4: the human-done check with the run's param hashes (read per look: a value just given counts). */
const v4DoneOf = async (st: RunState) =>
  st.v4 ? v4HumanDone(st.v4, st.host, await tx(st, (t) => paramHashes(t, st.runId, st.v4!.params))) : undefined;

const HUMAN_OK = (pageSig: string | undefined): StepRecord => ({
  pageSig: pageSig ?? null, method: zStepMethod.enum.human, ok: true, failureClass: null, ms: 0, aiTurns: 0,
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
    if (r.ok) {
      st.lostLooks = 0;
      st.staleRefusals = 0;
      return kick(st);
    }
    if (r.failure === "halt" || r.failure === "timeout") return; // no socket / resync: onOpen polls again
    // X13 `away`: the tab is on an outside page (sign-in, payment): nothing ran there; look again later.
    if (r.failure === "away") setTimeout(() => poll(st, 0), NO_PAGE_RETRY_MS);
    else if (LOST.has(r.failure ?? "")) {
      // D-core2-5h, D-rev23: no page is not proof the tab is gone (a slow page answers no_page; a closed tab is the
      // extension's `tab_gone`, held by the gateway). Look again with a growing wait; after LOST_LOOKS_MAX the run
      // waits for the user as "could not open" (A1 SETUP), never a 5 s loop for ever.
      const next = lostLook(st.lostLooks ?? 0);
      st.lostLooks = next.fails;
      if (next.do === "retry") setTimeout(() => poll(st, 0), next.ms);
      else later("replay: page lost", () => pauseRun(st, SKILL_MSG_TERMS.pageLost, undefined, "OPEN_FAILED"));
    }
    // `gate`: the extension holds a gate and refused the WAIT at once, but sent a snapshot. Look at it after the
    // usual wait, not at once: with no gate open on the server (capped, or not written yet) that would spin.
    else if (r.failure === "gate") {
      setTimeout(() => kick(st), WATCH_POLL_MS);
      later("replay: stale gate", () => staleCopy(st, "gate"));
    }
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

/** Step number (1-based recipe position) and intent, for plain-words cards ("step 4 (choose district)"). */
const stepNoOf = (st: RunState, stepId: string | null | undefined) => st.recipe.steps.findIndex((s) => s.id === stepId) + 1;

/** D-stop5: the why line of a code press that did not finish a step (replay; no Yes is asked on a site that is no stop). */
const pressedOnceWords = (target: { label?: string }) => `I pressed ${controlWords(target)} once and the page looks the same. I do not press it twice.`;
const lookAgainLine = (target: { label?: string }) => `The page changed, so I did not press ${controlWords(target)}.`;
const stepWords = (st: RunState, stepId: string | null | undefined) => {
  const no = stepNoOf(st, stepId);
  const s = st.recipe.steps[no - 1];
  return no > 0 && s ? `step ${no} (${s.intent})` : "the run";
};

/**
 * Pauses the run with a reason in the audit log (shown on the run page) and an `error` card in the chat.
 * Values never appear in `reason`. CORE2-5 (A1): a changed page (PAGE_CHANGED) is not a pause: the run goes to
 * `needs_repair` ("needs repair: step n", RN-5) when its status allows it (from running), else it pauses as before.
 */
async function pauseRun(st: RunState, reason: string, extra?: (t: Tx) => Promise<unknown>, code: "PAGE_CHANGED" | "LIMIT_REACHED" | "KEY_FAILED" | "RULE_STOP" | "OPEN_FAILED" | "UNKNOWN" = "UNKNOWN", o: SetupOpts = {}) {
  if (waitKind(code) === "setup") return setupWait(st, reason, extra, code, o);
  const run = await tx(st, async (t) => {
    if (extra) await extra(t);
    const [cur] = await t.select({ status: runs.status }).from(runs).where(eq(runs.id, st.runId)).for("update");
    const to = cur ? holdStatus(cur.status, code === "PAGE_CHANGED") : S.paused;
    const repair = to === S.needs_repair;
    const r = await transition(t, st.runId, to);
    await audit(t, { userId: st.userId, actor: "system", action: repair ? "run.needs_repair" : "run.pause", target: st.runId, detail: reason });
    const at = stepWords(st, st.current?.id);
    await writeReplayCard(t, st.userId, st.sessionId, errorCard(st.runId, code === "OPEN_FAILED" ? "UNKNOWN" : code, repair ? `Needs repair at ${at}: ${reason}` : `Paused at ${at}: ${reason}`, true));
    return r;
  });
  notify(st.runId, run.status);
  brainEventLater(st.userId, st.runId, "failed", undefined, { pause: code }); // M10 I8: one sentence below the error card (D-rev10: not for LIMIT_REACHED)
}

/**
 * CORE2-5 phase 2 (SPEC-5 A1): token cap and site rule are not a pause: the run waits for the user (waiting_human,
 * gate SETUP) and its chat says what to fix; continue on the card goes on (the step is tried again).
 */
async function setupWait(st: RunState, reason: string, extra: ((t: Tx) => Promise<unknown>) | undefined, code: PauseCode, o: SetupOpts) {
  const status = await tx(st, async (t) => {
    if (extra) await extra(t);
    // D-core2-5g: the marker says the cause (a fix in Settings ends only its own cause); no recipe step has it, so
    // continue does not mark a step done.
    await openGate(t, st.runId, { kind: G.SETUP, stepId: setupStep(code, o) });
    await audit(t, { userId: st.userId, actor: "system", action: "run.wait_setup", target: st.runId, detail: `${code}: ${reason}`.slice(0, 200) });
    // D-rev21: one card while the cause stays the same (pressing done again does not add a card).
    if (!(await sameTurnCard(t, st.runId, setupLines(reason)))) await writeReplayCard(t, st.userId, st.sessionId, {
      t: "your_turn", v: 1, data: { runId: st.runId, stepNo: 0, kind: "OTHER", instructions: setupLines(reason) },
    });
    const [r] = await t.select({ status: runs.status }).from(runs).where(eq(runs.id, st.runId));
    return r!.status;
  });
  notify(st.runId, status);
  brainEventLater(st.userId, st.runId, "failed", undefined, { pause: code }); // M10 I8 (as pauseRun)
}

/**
 * Opens a human gate for a step (R1), starts the GSK clock when it is a GSK gate, and tells the extension.
 * `ext`: the gate was reported by the extension. It never replaces a gate that is already open (the human is already
 * asked), and one gate adds at most EXT_GATE_ROWS_MAX rows to a run; past that the extension still holds its own
 * gate state and refuses every act until Continue (R1), the run just gets no new row.
 */
async function handToHuman(st: RunState, kind: HandoverKind, stepId: string | null, opts: { row?: StepRecord; repair?: boolean; announce?: boolean; ext?: boolean; why?: string; loading?: boolean } = {}) {
  // Round 5c: a saved Submit / Send step whose LIVE page now says payment is a PAYMENT turn ("your turn: pay"), not "Click Submit?".
  if (kind === G.SUBMIT && stepId && livePaymentOnPage(st.snap, approveTargetOf(st.recipe.steps.find((s) => s.id === stepId))?.label)) kind = G.PAYMENT;
  let approveGate: string | undefined; // D-core2-2d: the approve card's gate id, for the side panel's [Yes]
  let covered: { gateId: string; used: number; free?: boolean; draft?: boolean } | undefined; // EXT: this Send is covered by the owner's one Yes for N; free = approved by code (D-free); draft = the user's Send on an edited draft
  let draftGate: string | undefined; // panel spec 4: a draft card waits for its own Send (the panel offers no approve)
  const status = await tx(st, async (t) => {
    if (opts.row && stepId) {
      await rec(t, st, stepId, opts.row);
      if (st.inFlight === stepId) { st.inFlight = undefined; await saveState(t, st); }
    }
    if (opts.ext) {
      await t.select({ id: runs.id }).from(runs).where(eq(runs.id, st.runId)).for("update"); // check + open as one step
      const [open] = await t.select({ id: gateEvents.id }).from(gateEvents)
        .where(and(eq(gateEvents.runId, st.runId), isNull(gateEvents.closedAt))).limit(1);
      if (open) return null;
      const [same] = await t.select({ n: sql<number>`count(*)::int` }).from(gateEvents)
        .where(and(eq(gateEvents.runId, st.runId), eq(gateEvents.kind, kind), stepId ? eq(gateEvents.stepId, stepId) : isNull(gateEvents.stepId)));
      if ((same?.n ?? 0) >= EXT_GATE_ROWS_MAX) return null;
    }
    const [prev] = await t.select({ kind: gateEvents.kind }).from(gateEvents)
      .where(and(eq(gateEvents.runId, st.runId), isNull(gateEvents.closedAt))).limit(1);
    // CORE2-5 phase 2 (RN-5, A1): a saved replay step the run could not do is `needs_repair` ("needs repair: step n"),
    // not "waiting for you". The gate row names the step; continue (done by hand) goes on.
    const repair = st.mode === M.replay && kind === G.BLOCKED && !!stepId && !opts.ext;
    // 9 Dec (fix-relearn2): a hand-over that says the saved step failed (`repair`: runStep, replayExtract, confirmBefore) or
    // that the page never loaded (`loading`: loadWait's cant_read) counts toward a re-learn; markRepair keeps an earlier real
    // failure from being hidden by a later loading one. A hand-over that is no sign the saved steps broke (a lost extract
    // socket, EXTRACT_LOST_MAX; a page that keeps changing) says neither and never sets the flag.
    if (repair && (opts.repair || opts.loading)) {
      markRepair(st, !!opts.loading, stepId);
      await saveState(t, st);
    }
    const gate = await openGate(t, st.runId, { kind, stepId, ...(repair ? { hold: S.needs_repair } : {}) });
    // D-integ-review1 (H1): an owner-final gate (SUBMIT; a last DSC / EVC) opened on a government page: the owner's Submit is
    // owed (also when the recipe's domains did not say so). A gate with no recipe step (the page showed it) counts (fail closed).
    // D-integ-review2 (MED-2): the recipe's own gate at this step decides; a gate the recipe does not mark (no step, or a step that is
    // no gate step) counts by its live kind. LOW-4: only on a KNOWN government host.
    const known = stepId ? st.recipe.steps.find((s) => s.id === stepId) : undefined;
    const final = known && gateOf(st, known) ? ownerFinalHere(st, known.id) : isOwnerFinalGate(kind, null);
    if (!st.govOwed && final && knownGovHost(st)) {
      await markGovSubmitOwed(t, st.runId);
      st.govOwed = true;
    }
    // D-integ-review3 (MED-1): an owner-final gate the recipe does not mark is never recorded from the page (a timeout to the login
    // page, the owner going back or an error page all change it): the run stays owed and ends with the owner's own card.
    if (prev?.kind !== kind) await writeTrail(t, st.runId, st.userId, { stepId, action: "GATE", target: kind, outcome: "gate" }); // lane rules #11: one trail row per gate opened
    // M12 J3 (D-cc2): a saved approve step asks the same question again ("Click Submit on <site>?"); a replay never
    // clicks it without the user's Yes. One card per gate opened.
    // D-stop (15 Dec, owner): the FIXED stop list (lib/stop-policy.ts) decides, not free mode: a saved Send / Submit / File is pressed by
    // code (no card) unless the page is a stop site (government portal, net banking, unknown host) with the owner's "Stop before final
    // submit" ON and the order not naming the act. PAYMENT / DSC / EVC and a payment host always stop (mayApprove is SUBMIT only).
    const free = kind === G.SUBMIT && !(await submitStops(t, st));
    const approve = mayApprove(kind) ? approveTargetOf(st.recipe.steps.find((s) => s.id === stepId)) : undefined;
    const livePay = !!approve && livePaymentOnPage(st.snap, approve.label); // MED-2: the live label says payment: code never approves
    // D-rev34: the approve button's label rides on the run row, for the controller's engineAway line (no engine here).
    const label = approve?.label?.replace(/\s+/g, " ").trim().slice(0, 40) || undefined;
    if (label !== st.approveLabel) { st.approveLabel = label; await saveState(t, st); }
    if (approve && st.v4 && st.snap) { st.approveSig = st.snap.page_sig; await saveState(t, st); }
    // D-free: free mode ON approves the Send / Submit / File in code: no card, no panel button. Once per step per run
    // (a click that did not land is asked as usual, never clicked twice). The check, frame and audit row follow in coverClick.
    const freeKey = `${stepId}|${st.snap?.page_sig ?? ""}`;
    if (prev?.kind !== kind && approve && free && !livePay && !(st.freeTried ??= new Set()).has(freeKey)) {
      st.freeTried.add(freeKey);
      covered = { gateId: gate.id, used: 0, free: true };
      // D-stop5: code's own press is the approval of this step (the extension's `approved` may come after its continue): the step
      // is then judged by its post, not asked again as an unapproved press.
      if (stepId) markApproved(st.runId, stepId);
    } else if (prev?.kind !== kind && approve && free && !livePay) {
      // D-stop5 (live run 4): pressed once already on this same page: never pressed twice, and never asked "Click Submit?" (on this
      // site the Send / Submit is no stop). The step is handed over as a step the run could not finish, with the reason.
      await writeReplayCard(t, st.userId, st.sessionId, yourTurnCard(st.runId, stepNoOf(st, stepId), G.BLOCKED, st.recipe.steps.find((s) => s.id === stepId)?.intent, pressedOnceWords(approve)));
    } else if (prev?.kind !== kind && approve) {
      // EXT / D-cc2 (7 Dec): a Send inside a declared loop. The first one asks once for all N ([Yes, N] [one at a time] [No]);
      // a later one is approved by the cover while it still holds (same run, step, count and values), else asked as usual.
      const lp = stepId && st.base?.repeat ? loopStepOf(st.base, stepId) : undefined;
      const n = lp ? (st.recipe.steps.filter((s) => baseId(s.id) === lp.base).length) : 0;
      const names = lp && st.base ? coverNames(st.base.steps.filter((s) => loopStepOf(st.base!, s.id))) : [];
      const isSend = !!lp && st.base?.repeat && lp.base === loopIds(st.base).at(-1);
      // D-integ-review1 (L4): on a government portal (or with no host known) one Yes never covers N Submits: each is asked.
      const gov = onGovHost(st) || govOrUnknownHosts(st.recipe.domains);
      if (gov && lp) await endCover(t, st.runId);
      const taken = lp && isSend && lp.n > 1 && !livePay && !gov ? await takeCover(t, st.runId, { stepId: lp.base, count: n, names }) : "none";
      const words = lp && n > 1 && lp.n === 1 && st.base && !gov ? coverWords(st.base, st.fieldmap) : undefined;
      if (taken === "covered") covered = { gateId: gate.id, used: n }; // covered: no [Yes] card and no panel approve, its own audit row follows
      else {
        const c = await replayGateCard(t, st, gate.id, stepId, approve, words && isSend ? { count: n, ...words } : undefined);
        if (c.pressed) covered = { gateId: gate.id, used: 0, draft: true }; // the user's Send on the edited draft: sent once, now
        else if (c.draft) draftGate = gate.id;
        else approveGate = gate.id;
      }
    }
    // Owner 15 Dec 2026 ("Switch it on"): PAYMENT / DSC / EVC get the user-step card ([Take control] [Not now]; the facts the page shows),
    // bound to this gate and the page as it is now, in place of the older your-turn card. FINORCH never pays or signs.
    else if (prev?.kind !== kind && isUserStepKind(kind) && st.snap && /^[0-9a-f]{16}$/.test(st.snap.page_sig)) {
      const snap = st.snap;
      const own = scanGates(snap).gates.find((x) => x.kind === kind)?.elementIds ?? [];
      await writeUserStepCard(t, {
        runId: st.runId, gateId: gate.id, pageSig: snap.page_sig, kind, site: st.host ?? st.recipe.domains[0], facts: userStepFacts(snap, kind, own),
        write: (card) => writeReplayCard(t, st.userId, st.sessionId, card, st.runId), // the run's own chat (an API run's too)
      });
    }
    // One your_turn card per gate opened (openGate keeps an open gate of the same kind: no second card).
    else if (prev?.kind !== kind) {
      const intent = st.recipe.steps.find((s) => s.id === stepId)?.intent;
      const n = stepNoOf(st, stepId);
      const why = repair ? [`${NEEDS_REPAIR_LINE(n)}.`, opts.why].filter(Boolean).join(" ") : opts.why;
      await writeReplayCard(t, st.userId, st.sessionId, yourTurnCard(st.runId, n, kind, intent, why));
    }
    const [r] = await t.select({ status: runs.status }).from(runs).where(eq(runs.id, st.runId));
    return r!.status;
  });
  if (!status) return;
  notify(st.runId, status);
  brainEventLater(st.userId, st.runId, "gate", `${kind}|${stepId ?? ""}`); // M10 I8
  // D-core2-2d: an approve gate is announced with its id (also when the extension found the gate itself), so the
  // side panel's main button is the chat's [Yes] for that gate.
  if (approveGate) sendToRun(st.runId, { t: "gate", gate: kind, gate_id: approveGate, approve: true });
  else if (draftGate) sendToRun(st.runId, { t: "gate", gate: kind, gate_id: draftGate, draft: true }); // panel spec 4: the panel points to the chat's card
  else if (covered) sendToRun(st.runId, { t: "gate", gate: kind }); // covered: the worker learns the gate is open; no approve button
  else if (opts.announce !== false) sendToRun(st.runId, { t: "gate", gate: kind });
  if (covered) await coverClick(st, covered.gateId, covered.free === true, covered.draft === true);
  // D-stop (login by code): a replay's login page: code fills the saved password too (as learning does), then presses Login when the
  // page shows no captcha or OTP (onLoginFilled). Once per gate.
  if ((kind === G.LOGIN || kind === G.CAPTCHA) && st.loginFill?.sig !== st.snap?.page_sig) await replayLoginFill(st);
}

/** D-stop: the page's ONE password box of a LOGIN gate (two = sign up: none). */
function loginBox(snap: Snapshot, scan: GateScan) {
  const boxes = snap.els.filter((e) => e.secret && e.role === "textbox" && scan.controls.get(e.id) === G.LOGIN);
  return boxes.length === 1 ? boxes[0] : undefined;
}

/**
 * D-stop (login by code): the saved password of THIS page's host into its one password box: the value is read here (the source that
 * wins: a password manager or the vault), goes only into the secret_fill frame's top-level extra and is dropped at once.
 */
async function replayLoginFill(st: RunState) {
  const snap = st.snap;
  const host = pageHost(st.host);
  if (!snap || !host) return;
  const scan = scanGates(snap);
  if (!scan.gates.some((g) => g.kind === G.LOGIN) || !loginBox(snap, scan)) return;
  const [open] = await tx(st, (t) => t.select({ id: gateEvents.id }).from(gateEvents).where(and(eq(gateEvents.runId, st.runId), isNull(gateEvents.closedAt))).limit(1));
  if (!open) return;
  const scope = { runId: st.runId, ...(st.defaults ? { defaults: st.defaults } : {}) };
  const run = <T>(fn: (t: Tx) => Promise<T>) => tx(st, fn);
  const c = await loginCtxFor(run, scope, host, snap.url_path).catch(() => null);
  let secret = c ? await loginPassword(run, st.userId, c).catch(() => null) : await run((t) => valueToType(t, scope, secretNameFor(host)));
  if (secret === null) return; // nothing saved: the your-turn card stands (the user signs in)
  if (c) await run((t) => notePmValue(t, st.runId, secret!)); // R2: a page that shows it back is masked too
  st.loginFill = { gateId: open.id, sig: snap.page_sig, captcha: scan.gates.some((g) => g.kind === G.CAPTCHA) };
  const extra: { value?: string } = { value: secret };
  secret = null;
  const sent = sendToRun(st.runId, { t: "secret_fill", page_sig: snap.page_sig, host, value_ttl_ms: VALUE_TTL_MS }, extra);
  extra.value = undefined;
  if (!sent) st.loginFill = undefined;
}

/** D-stop: the extension's answer to the replay's secret_fill: on a plain login page (findLoginControl) code presses Login. */
async function onLoginFilled(st: RunState, ok: boolean) {
  const f = st.loginFill;
  const snap = st.snap;
  if (!f || !ok || f.captcha || !snap || snap.page_sig !== f.sig) return;
  const btn = findLoginControl(snap, scanGates(snap));
  if (!btn) return;
  const site = st.host ?? st.recipe.domains[0];
  const frame = await tx(st, async (t) => {
    const [g] = await t.select({ id: gateEvents.id, kind: gateEvents.kind }).from(gateEvents).where(and(eq(gateEvents.runId, st.runId), isNull(gateEvents.closedAt))).limit(1);
    if (!g || g.id !== f.gateId || g.kind !== G.LOGIN) return null;
    const held = await runValueHashes(t, st.runId);
    const target = approveTargetFor(btn, (x) => held.has(textHash(x)));
    if (!target) return null;
    st.loginPress = { gateId: g.id, sig: f.sig, target };
    await saveState(t, st);
    const c = await approveCheck(t, st.runId, g.id, { login: true });
    if (!c.ok) return null;
    await audit(t, { userId: st.userId, actor: FREE_ACTOR, action: "run.login_click", target: st.runId, detail: `${LOGIN_DETAIL}: gate ${g.id}`.slice(0, 200) });
    await writeReplayCard(t, st.userId, st.sessionId, pressedLoginCard(site));
    return c.frame;
  }).catch((e: unknown) => { logErr("login press", st.runId, e); return null; });
  if (frame) sendToRun(st.runId, frame);
}

/** D-stop: does a saved Send / Submit / File stop for the owner on this run's page (lib/stop-policy.ts mustStop)? */
async function submitStops(t: Tx, st: RunState): Promise<boolean> {
  return mustStop(G.SUBMIT, { page: st.host, more: st.recipe.domains }, { stopFinal: await stopFinalOf(t, st.userId), ordered: orderNamesFinal(await runGoal(t, st.runId)) });
}

/**
 * Panel spec 3 + 4: the card of a saved Send / Submit that waits for the owner: the approval card (this gate, this page) or, for a
 * Send on a mail / chat app, the draft card. The loop's one question for N sends (`loop`) keeps its own card. No valid page
 * signature: the old question (approveCheck refuses a press then anyway).
 */
async function replayGateCard(t: Tx, st: RunState, gateId: string, stepId: string | null, target: { label?: string }, loop?: Parameters<typeof approveCard>[4]): Promise<{ draft: boolean; pressed: boolean }> {
  const step = stepId ? st.recipe.steps.find((s) => s.id === stepId) : undefined;
  const sig = step && /^[0-9a-f]{16}$/.test(step.page) ? step.page : st.approveSig;
  const site = st.host ?? st.recipe.domains[0];
  if (loop || !sig || !/^[0-9a-f]{16}$/.test(sig)) {
    await settleGateCards(t, st.runId, "cancelled");
    await writeReplayCard(t, st.userId, st.sessionId, approveCard(st.runId, gateId, target, site, loop));
    return { draft: false, pressed: false };
  }
  const at = step ? st.recipe.steps.indexOf(step) : -1;
  const names = draftNames(at >= 0 ? st.recipe.steps.slice(0, at) : []);
  return writeGateCard(t, {
    runId: st.runId, gateId, pageSig: sig, kind: "SUBMIT", target, site, host: st.host, stepNo: stepNoOf(st, stepId),
    ...(names ? { names } : {}), scope: { runId: st.runId, ...(st.defaults ? { defaults: st.defaults } : {}) },
    write: (card) => writeReplayCard(t, st.userId, st.sessionId, card),
  });
}

/** D-stop: the run's order as the owner wrote it (runs.goal), for the order's own verb (stop-policy orderNamesFinal). */
async function runGoal(t: Tx, runId: string): Promise<string | null> {
  const [r] = await t.select({ goal: runs.goal }).from(runs).where(eq(runs.id, runId)).limit(1);
  return r?.goal ?? null;
}

/** EXT: the covered Send's own approval: the same check and the same frame as the owner's Yes, with its own audit row. */
async function coverClick(st: RunState, gateId: string, free = false, draft = false) {
  const frame = await tx(st, async (t) => {
    const c = await approveCheck(t, st.runId, gateId);
    if (!c.ok) return null;
    const detail = draft ? `the draft card's Send (edited words, typed again): gate ${gateId}` : free ? `${STOP_DETAIL}: gate ${gateId}` : `covered by the owner's Yes for the loop: gate ${gateId}`;
    await audit(t, { userId: st.userId, actor: draft ? "user" : free ? FREE_ACTOR : "system", action: "run.approve_click", target: st.runId, detail: detail.slice(0, 200) });
    return c.frame;
  });
  if (frame) sendToRun(st.runId, frame);
}

/**
 * CORE2-4: the postcondition of a format 4 gate step after the gate closed (the user's Yes click, own press or done).
 * Send = its `post` (the message is on the page, the box is empty); submit = the page moved off the step's page, or
 * its `post` (a receipt); login / OTP / captcha / payment = that gate is gone from the page (`gateStepPost`). Not yet:
 * looked at again at POST_POLL_MS ("poll"); still not: "fail".
 */
async function gatePost(st: RunState, step: RecipeStep, snap: Snapshot, at: ReadonlySet<string> | undefined): Promise<"pass" | "poll" | "fail"> {
  const post = gateStepPost(step);
  if (!st.v4 || !post) return "pass";
  const moved = post.kind === "submit" && !!at && at.size > 0 && !at.has(step.page);
  const hashes = await tx(st, (t) => paramHashes(t, st.runId, st.v4!.params));
  const v = moved ? { pass: true } : checkPost(post, { snap, ...(st.host ? { host: st.host } : {}), hashes, pages: st.v4.pages });
  if (v.pass) { st.postPolls = 0; return "pass"; }
  const n = st.postPolls ?? 0;
  if (n < POST_POLL_MS.length) { st.postPolls = n + 1; poll(st, POST_POLL_MS[n]!); return "poll"; }
  st.postPolls = 0;
  // D-stop5 (live run 4, form site): code pressed this Submit itself (the site is no stop) and the page shows its answer as text only:
  // the press is not asked again ("Press Yes and I click Submit" was the bug); the run goes on, as learning did.
  if (post.kind === "submit" && step.gate === G.SUBMIT && freePressed(st, step.id)) return "pass";
  return "fail";
}

/** D-stop5: code pressed this saved Send / Submit by the stop list in this run (no card). */
const freePressed = (st: RunState, stepId: string) => [...(st.freeTried ?? [])].some((k) => k.startsWith(`${stepId}|`));

/** CORE2-4 (PC-1, Prepare + check): a step the user did counts only when its postcondition holds on the page. */
async function postHolds(st: RunState, step: RecipeStep, snap: Snapshot): Promise<boolean> {
  const post = asPost(step.post);
  if (!st.v4 || !post || step.gate) return true;
  const hashes = await tx(st, (t) => paramHashes(t, st.runId, st.v4!.params));
  return checkPost(post, { snap, ...(st.host ? { host: st.host } : {}), hashes, pages: st.v4.pages }).pass;
}

/** CORE2-4 (6.1 WAIT_APPROVE): the page does not show the gate step done: the gate is asked again (no tick, no row). */
async function notDone(st: RunState, kind: HandoverKind, step: RecipeStep) {
  const k = gateStepPost(step)?.kind;
  // Panel spec 4: the card says it was not done and keeps the draft; the gate is asked again with a new card below.
  if (mayApprove(kind)) await tx(st, (t) => settleGateCards(t, st.runId, "failed", { note: k === "send" ? "Not sent: I do not see the message in the chat. Your draft is kept." : "Not done: I do not see it done on the page." }));
  // D-rev29: the one reply to the user's done (the controller says nothing at an approve wait); then [Yes] is asked again.
  await tx(st, (t) => writeReplayCard(t, st.userId, st.sessionId, textCard(mayApprove(kind) ? CONTROL_TERMS.waitNotDone(kind, "approve", approveTargetOf(step) ? controlWords(approveTargetOf(step)!) : undefined, !(st.v4 && k)) : k === "send"
    ? "I do not see the message sent in the chat yet: the message box still holds text, or the message is not there."
    : k === "submit" ? "I do not see the result page yet." : "I still see that step on the page.")));
  return handToHuman(st, kind, step.id);
}

async function confirmHuman(st: RunState, list: RecipeStep[], pageSig: string | undefined) {
  for (const s of list) tick(st, s, "user");
  await tx(st, async (t) => {
    for (const s of list) {
      await rec(t, st, s.id, HUMAN_OK(pageSig));
      await confirmStep(t, st.runId, s.id);
    }
    // D-integ-api: the owner's own Submit (or, D-integ-review1 L5, the DSC / EVC that is the recipe's last filing gate) is
    // recorded: a government run may now report done. The same rule as what is owed (gov.ts ownerFinalAt).
    if (list.some((s) => ownerFinalHere(st, s.id))) await recordOwnerSubmit(t, st.runId, { userId: st.userId, how: "the owner's own Submit step was confirmed" });
    if (st.plan?.length) await saveState(t, st);
  });
}

/** Everything the next decision needs, read in one transaction. */
async function view(st: RunState) {
  return tx(st, async (t) => {
    const rp = await resumePoint(t, st.runId);
    const list = st.recipe.steps;
    const start = rp.confirmedStepId ? list.findIndex((s) => s.id === rp.confirmedStepId) + 1 : 0;
    // Branch steps (recipe.branches) apply to some sessions only. One whose `when` is false for this session is passed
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
    return { rp, start, i, step, row, lastGate, passed };
  });
}

/** Lane rules (#10): "go" = every check passed (hook included); "stop" = the run looks again later or ended as failed. */
async function endCheck(st: RunState, snap: Snapshot): Promise<"go" | "stop"> {
  const verdict = checkVerdict(st.rules, snap, st.checkLooks ?? 0);
  if (verdict.kind === "look") { st.checkLooks = (st.checkLooks ?? 0) + 1; poll(st, CHECK_POLL_MS); return "stop"; }
  let missing = verdict.kind === "fail" ? missingWords(verdict.missing) : [];
  if (verdict.kind === "pass") {
    // Q2 (quality mode): the final check sees the page with a masked screenshot when one passes (never on a gate page, R4).
    const seen = qualityFirst() ? await lookWithShot(st, snap) : undefined;
    const end = seen?.snap ?? snap;
    const fin = await finalCheck({
      runId: st.runId, userId: st.userId, sessionId: st.sessionId, pageLabels: end.els.flatMap((e) => (e.label && !e.secret ? [e.label] : [])),
      goal: st.recipe.name, snap: end, done: st.recipe.steps.map((x) => x.intent).filter((x): x is string => !!x).slice(-15),
      ...(seen?.shot !== undefined ? { shot: seen.shot } : {}), ...(seen?.epoch !== undefined ? { epoch: seen.epoch } : {}),
      db: (fn) => tx(st, fn),
    });
    if (fin.ok) return "go";
    missing = fin.missing;
  }
  const message = checkFailedMessage(missing);
  const run = await tx(st, async (t) => {
    const [cur] = await t.select({ status: runs.status }).from(runs).where(eq(runs.id, st.runId)).for("update");
    if (!cur || isTerminal(cur.status)) return null;
    if (cur.status !== S.running) await transition(t, st.runId, S.running);
    const r = await transition(t, st.runId, S.failed);
    await t.update(runs).set({ outcome: message.slice(0, 200) }).where(eq(runs.id, st.runId));
    await audit(t, { userId: st.userId, actor: "system", action: "run.check_failed", target: st.runId, detail: message.slice(0, 500) });
    await writeTrail(t, st.runId, st.userId, { stepId: null, action: "CHECK", target: null, outcome: "check_failed", repairNote: message.slice(0, 200) }); // lane rules #11
    await writeReplayCard(t, st.userId, st.sessionId, errorCard(st.runId, "UNKNOWN", message, false));
    return r;
  });
  if (run) { notify(st.runId, run.status); brainEventLater(st.userId, st.runId, "failed", undefined, { pause: "UNKNOWN" }); }
  return "stop";
}

/** Lane rules #9: ends the run by `rule` (rule-stop.ts). True = the run ended (or is held): the caller stops, no repair starts. */
async function endIfRule(st: RunState, rule: FailureRule | undefined, acted?: RecipeStep): Promise<boolean> {
  if (!rule) return false;
  const status = await tx(st, async (t) => {
    // The step whose act ran (the page it led to matched the rule) is logged as done first, so the result card counts it.
    // endByRule returns undefined (and writes nothing) unless the run is running, so check that before rec.
    const [cur] = await t.select({ status: runs.status }).from(runs).where(eq(runs.id, st.runId)).for("update");
    if (acted && cur?.status === S.running) await rec(t, st, acted.id, { pageSig: st.snap?.page_sig ?? "", method: zStepMethod.enum.rule, ok: true, failureClass: null, ms: 0, aiTurns: 0 });
    const s = await endByRule(t, { runId: st.runId, userId: st.userId, sessionId: st.sessionId, name: st.recipe.name, rule });
    if (s === S.done) await ownerSubmitCardIfOwed(t, st); // D-integ-review2: the owner's way out of an owed Submit
    // Lane rules #11: the stop is in the run's trail (the owner's rule text and outcome, never a value).
    if (s) await writeTrail(t, st.runId, st.userId, { stepId: acted?.id ?? null, action: "RULE_END", target: rule.when.text, outcome: "rule_stop", repairNote: `stopped: ${rule.outcome}`.slice(0, 200) });
    st.inFlight = undefined;
    return s;
  });
  st.ruleHit = undefined;
  if (!status) return acted !== undefined; // an act ran but the run is not running now (paused, gone): still no repair
  notify(st.runId, status);
  // No brain sentence for a rule stop: the result card already words the owner's outcome, and a "done" sentence could claim success.
  return true;
}

async function steps(st: RunState): Promise<void> {
  for (;;) {
    if (states.get(st.runId) !== st) return;
    const snap = st.snap;
    if (!snap || st.stale) return poll(st, 0);
    const v = await view(st);
    const { rp, i, step } = v;
    if (isTerminal(rp.status) || rp.openGate || rp.status === S.paused || rp.status === S.ready_to_submit || rp.status === S.needs_repair) return;
    if (rp.confirmedStepId && v.start === 0) return pauseRun(st, "confirmed step is not in this skill version");
    // Lane rules #9: the page after a done step shows a failure rule of the skill: the run ends by it (no gate, no AI, no repair).
    if (rp.status === S.running && await endIfRule(st, ruleStopFor(st.rules, snap, !!rp.confirmedStepId))) return;
    if (st.repeatAsk) { if (await askRepeat(st)) return; continue; } // EXT: a good count now: the loop is walked from the top
    // The human did a branch gate (DSC or EVC) and the page moved on before Continue: the step was passed over as
    // "past" without a row. Its closed gate says the human did it, so it gets its row like any other gate step.
    const signed = v.passed.find((s) => v.lastGate?.stepId === s.id && v.lastGate.closedAt);
    if (signed) { await confirmHuman(st, [signed], snap.page_sig); continue; }

    if (!step) {
      // Lane rules (#10): the owner's check rules and the final-check hook decide before "done". A failed check is not Done.
      const end = await endCheck(st, snap);
      if (end === "stop") return;
      // Last step confirmed. Real changes met on the way become one draft new version first (FX6.1), then done + result.
      if (st.repairs.length && !st.drafted) await draftVersion(st);
      else if (!st.v4 && st.seen && !st.repairs.length) await upgradeVersion(st);
      const run = await tx(st, async (t) => {
        if (rp.status !== S.running) await transition(t, st.runId, S.running);
        // CORE2-4 (PC-1): every saved step passed its check, so every checklist item is done.
        if (st.plan?.length) { st.planDone = st.plan.length; await saveState(t, st); }
        const r = await transition(t, st.runId, S.done);
        await writeReplayCard(t, st.userId, st.sessionId, await resultCard(t, st.runId, `${st.recipe.name}: all saved steps done.`));
        await ownerSubmitCardIfOwed(t, st); // D-integ-review2: the owner's way out of an owed Submit
        return r;
      });
      noteEndPage(st.runId, endPageOf(snap, st.host)); // live run 7: the done sentence names the page the tab shows
      brainEventLater(st.userId, st.runId, "done"); // M10 I8
      return notify(st.runId, run.status);
    }
    st.current = step;
    if (rp.status !== S.running) await tx(st, (t) => transition(t, st.runId, S.running));

    // Mode: R12 (the government switch). No autonomy levels (F-09): a replay run acts on every non-gate step.
    st.mode = stricter(st.mode, rp.mode);

    // CORE2-3 (RC-4): a format 4 replay begins at the recipe's start page, reloaded, whatever the tab showed.
    if (st.v4 && !st.reset && !rp.confirmedStepId) return resetToStart(st);

    // D-fixg: the same loading wait as training (guard.ts). A page with fewer than 2 controls is still loading (a chat app's
    // splash has none): no act, no self-heal; look again with the back-off, then the user. Gate and WAIT steps look only.
    if (isAction(step) && !gateOf(st, step) && step.op !== zActOp.enum.WAIT && st.mode !== M.prepare) {
      const w = await loadWait(st, step, snap);
      if (w === "stop") return;
    }

    // CORE2-3 (RC-5): format 4 pages are known by URL pattern + landmarks (a page can be two recipe pages at once);
    // format 3 by the page signature.
    const at = st.v4 ? v4Pages(st.v4, st.host, snap) : undefined;
    const here = (s: RecipeStep) => (at ? at.has(s.page) : snap.page_sig === s.page);

    // The page is a later step's page: the human moved on (under a gate, or typing in Prepare + check). The steps
    // left behind were done by the human, gate steps too (only a human passes a gate, R1): no gate is asked on a
    // page that is gone, and no step is resolved on the wrong page (no AI turn, no auto-down). Branch steps get no row.
    if (!here(step)) {
      const k = at ? st.recipe.steps.findIndex((s, j) => j > i && at.has(s.page)) : laterOn(st.recipe.steps, i, snap.page_sig);
      const left = k > i ? st.recipe.steps.slice(i, k).filter((s) => !st.off.has(s.id)) : [];
      if (left.length) { await confirmHuman(st, left, snap.page_sig); continue; }
    }
    /** On another page of the recipe that is not ahead of this step and not where it leads: the step's page is not up. */
    // An unknown signature on another URL path than the step's page is another page too (a changed portal page
    // further on): code must never resolve this step's target there (a "District" on another form).
    const behind = at && st.v4
      ? !here(step) && !(typeof step.post?.page === "string" && at.has(step.post.page)) && (at.size > 0 || !st.v4.urlFits(step.page, st.host, snap))
      : snap.page_sig !== step.page && snap.page_sig !== step.expect?.next_page
        && (st.pages.has(snap.page_sig) || (await offPath(st, step.page, snap)));

    // Gate step (recipe gate or gates.json): the human does it (R1). Continue on a gate opened at this step confirms
    // it, whatever kind it was opened as (onGate).
    const gk = gateOf(st, step);
    if (gk) {
      const g0 = v.lastGate;
      // D-rev22 (1): a SUBMIT / SEND step is done only after [Yes] (the extension clicked) or a send seen on the page.
      // D-rev29: a format 4 step has its own `post` (gateStepPost): a chat done at the wait, with no [Yes], is judged by it
      // (pass = the user sent it by hand; fail = notDone reopens the wait with a reply). Format 3: the old humanDone.
      if (g0?.stepId === step.id && g0.closedAt && (!mayApprove(gk) || wasApproved(st.runId, step.id) || (st.v4 && !!gateStepPost(step)) || humanDone(step, snap))) {
        // CORE2-4 (SPEC-5 §5.3): a Send / Submit is done when the page shows it, not when the gate closed.
        const post = await gatePost(st, step, snap, at);
        if (post === "poll") return;
        if (post === "fail") return notDone(st, gk, step);
        forgetApproval(st.runId);
        await confirmHuman(st, [step], snap.page_sig);
        // Panel spec 3 + 4: "Submitted" / "Sent to X", in place. Owner 15 Dec: a PAYMENT / DSC / EVC card reads "Done" only here (page checked).
        if (gk === G.SUBMIT || isUserStepKind(gk)) await tx(st, (t) => settleGateCards(t, st.runId, "done"));
        continue;
      }
      // The gate's page is not up yet (the human is still on an earlier page): ask there, not here.
      // Never-stuck (review round 2): a few looks, then the gate is the owner's with its card (as an action step that
      // is off its page), never an endless quiet watch while the chat says working.
      if (behind) {
        if (st.offPage?.stepId !== step.id) st.offPage = { stepId: step.id, polls: 0 };
        if (st.offPage.polls++ < OFF_PAGE_POLLS) return poll(st, WATCH_POLL_MS);
        return handToHuman(st, gk, step.id);
      }
      // F-09: the user checks the fields (field_review) once before final submit. Resume → the SUBMIT gate.
      // Panel spec 4: a Send on a mail / chat app shows its words on the draft card (that is the review).
      if (gk === G.SUBMIT && !isDraftGate(gk, st.host, approveTargetOf(step)) && (await reviewStop(st, baseId(step.id)))) return;
      if (st.stale) return poll(st, 0); // Continue came in meanwhile: look at the page again first
      // D-rev30: a Send / Submit gate the user closed with no [Yes] and no send the page shows (format 3, or no `post`):
      // one reply (waitNotDone), then [Yes] is asked again. Never silent.
      if (g0?.stepId === step.id && g0.closedAt && g0.kind === gk && mayApprove(gk) && !wasApproved(st.runId, step.id)) return notDone(st, gk, step);
      return handToHuman(st, gk, step.id);
    }

    // A step handed to the human earlier: after Continue on its gate the human did it; never act on it again.
    if (v.row && v.row.ok === false && v.row.method === zStepMethod.enum.human) {
      const want = gateFor(v.row.failureClass);
      const g0 = v.lastGate;
      if (g0?.stepId === step.id && g0.kind === want && g0.closedAt) { await confirmHuman(st, [step], snap.page_sig); continue; }
      return handToHuman(st, want, step.id);
    }

    // Feature #7: an extract step reads the page with its saved map: no AI call while the page still fits. Prepare mode
    // (no acts: the next-page click is one) reads the first page only (D-ext7); it never ticks the step by "done by you".
    if (step.extract) { await replayExtract(st, step, snap, behind); return; }

    if (st.mode === M.prepare) {
      // Prepare + check and suggest: no acts. Steps tick when code sees their expect on the page.
      if (await retakeWithSet(st, snap)) return;
      // CORE2-4 (PC-1): the step the user did ticks only when its postcondition holds too (format 4).
      if (!behind && humanDone(step, snap, await v4DoneOf(st)) && (await postHolds(st, step, snap))) { await confirmHuman(st, [step], snap.page_sig); continue; }
      // A changed recipe page (portal release): no step of this skill can be ticked there, so watching would never
      // end. Stay paused until the skill is fixed; Resume only looks at the page again (A-76).
      if (await changedPage(st, snap)) {
        // One odd snapshot (page still loading, a dialog open) is not a portal release: pause when the next poll agrees.
        if (st.changedSeen !== snap.page_sig) { st.changedSeen = snap.page_sig; return poll(st, WATCH_POLL_MS); }
        return pauseRun(st, `${PAUSE_REPAIR}: the portal changed this page and the skill no longer matches it.`, undefined, "PAGE_CHANGED");
      }
      noteOwnerWatch(st.runId); // never-stuck: the owner does the steps here; this look is their time, not a loop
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
    if (step.op === zActOp.enum.WAIT && humanDone(step, snap, await v4DoneOf(st))) {
      await tx(st, async (t) => {
        await rec(t, st, step.id, { ...HUMAN_OK(snap.page_sig), method: zStepMethod.enum.rule });
        await confirmStep(t, st.runId, step.id);
      });
      continue;
    }

    const stop = await runStep(st, step, snap);
    if (stop) return;
  }
}

/**
 * D-fixg: replay's loading wait, the same decision as training (loadDecision, LOAD_BACKOFF_MS). "go": act on this page.
 * "stop": a new look is asked after the next wait, or the user has the step (the wait is over and the page shows nothing).
 */
async function loadWait(st: RunState, step: RecipeStep, snap: Snapshot): Promise<"go" | "stop"> {
  const controls = actionableCount(snap);
  const n = st.loadWaits ?? 0;
  // A page that shows a gate has loaded (training opens the gate before its wait): the step meets the gate at once.
  const d = loadDecision({ waits: n, controls, loadedSig: st.loadedSig, sig: snap.page_sig, max: LOAD_BACKOFF_MS.length, min: LOAD_MIN_CONTROLS, gate: showsGate(snap), doc: st.rawDoc });
  // ONE owner of the wait: this back-off (learnPre only prefers an element and never waits, L2). D-integ-learn: it is also where
  // the L2 wait is learned and used: what it paid before the page was ready goes to learnPost (runStep), and its first look on a
  // still-loading page is the step's learned wait when that is longer, so a known slow page costs one look, not the ladder.
  if (d === "go" || d === "few_ok") {
    if (d === "few_ok") st.loadedSig = snap.page_sig;
    else if (controls >= LOAD_MIN_CONTROLS) st.loadedSig = undefined; // a page that loaded: the few_ok look of an earlier page is stale
    // Kept over the loop's own re-polls (retakeWithSet, off-page polls): those come back here with n = 0. runStep takes it.
    if (n > 0 && st.loadWaitedMs) st.loadPaid = { stepId: step.id, ms: st.loadWaitedMs };
    st.loadWaits = st.loadWaitedMs = undefined;
    return "go";
  }
  if (d === "wait") {
    const ms = n === 0 ? Math.max(LOAD_BACKOFF_MS[0]!, await learnedWaitSafe(learnCtx(st), step)) : LOAD_BACKOFF_MS[n]!;
    st.loadWaits = n + 1;
    st.loadWaitedMs = (st.loadWaitedMs ?? 0) + ms;
    console.log(`replay: run ${st.runId} page loading (${controls} controls), look again in ${ms / 1000} s (${n + 1}/${LOAD_BACKOFF_MS.length})`);
    poll(st, ms);
    return "stop";
  }
  st.loadWaits = st.loadWaitedMs = st.loadPaid = undefined;
  // The page showed nothing for the whole back-off (a splash): no sign the saved steps broke, so no count toward a re-learn.
  await handToHuman(st, G.BLOCKED, step.id, { row: { ...HUMAN_OK(snap.page_sig), ok: false, failureClass: "page_left" }, why: CANT_READ, loading: true });
  return "stop";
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
  if (st.v4) return false; // CORE2-3 (RC-5): a format 4 page is its URL pattern + landmarks, not its label hash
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

/**
 * CORE2-3 (RC-4): the start of a format 4 replay: the recipe's start page is loaded in the run's tab (reset "reload"),
 * once per run (durable), before the first step; the snapshot after it drives the loop. Prepare mode only looks.
 */
async function resetToStart(st: RunState): Promise<void> {
  if (st.queue.length > 0) return; // a reply is due: it kicks the loop again, and the reset goes then
  st.reset = true;
  await tx(st, (t) => saveState(t, st));
  const start = st.v4?.start;
  if (!start || start.reset === "none" || st.mode !== M.replay) return poll(st, 0);
  const w = enqueue(st, false, (r) => {
    if (r.failure === "halt" || r.failure === "timeout") return;
    kick(st);
  });
  // shortcut: reset "new_tab" reloads the run's own tab like "reload" (the extension has no "open a second tab" act for a run) — upgrade: a `new_tab` flag on the OPEN act in CONTRACT.md
  if (!sendToRun(st.runId, { t: "do", act: { op: "OPEN", url: start.url, reason: "start from the start page" }, value_ttl_ms: VALUE_TTL_MS }, {})) settle(st, w, { ok: false, failure: "halt" });
}

/** CORE2-3 (RC-8): what the self-heal explorer of this step is given: the skill, the step's intent template, the steps done. */
const healContext = (st: RunState, step: RecipeStep) => {
  const i = st.recipe.steps.findIndex((s) => s.id === step.id);
  return {
    runId: st.runId, userId: st.userId, sessionId: st.sessionId, name: st.recipe.name, stepNo: i + 1,
    done: st.recipe.steps.slice(0, Math.max(0, i)).filter((s) => !st.off.has(s.id)).map((s) => s.intent),
    turns: (n: number) => { st.stepTurns += n; },
    site: st.recipe.domains[0],
    host: () => st.host,
    aiError: (e: AiError) => { st.aiError = e; },
    look: async (waitMs: number) => {
      const s = await look(st, waitMs);
      const hit = s ? ruleStopFor(st.rules, s, true) : undefined;
      if (hit) { st.ruleHit = hit; throw new RuleStopError(); } // Lane rules #9: no further poll, no heal turn
      return s;
    },
    lookShot: (snap: Snapshot) => lookWithShot(st, snap),
  };
};

/** L3: the page moved under a Q4 look. True = look again (up to 3 moves in a row); the 4th resets the count (L-c) so a resumed run starts fresh, and the caller hands to the user. */
export function confirmMoveAllowed(st: { confirmMoves?: number }): boolean {
  if ((st.confirmMoves = (st.confirmMoves ?? 0) + 1) <= 3) return true;
  st.confirmMoves = undefined;
  return false;
}

/**
 * C1: does the stored fingerprint of this step match the page now? Reads the resolver cache (fingerprints only) and runs the same
 * match the resolver will run (v4: strict by the run's value hashes; v3: the label rules). A read error is "no match": Q4 runs.
 */
// shortcut: trusts page_sig equality + one unique match, it does not re-read the page text for the confirm — upgrade: add a short hash of the target's neighbour labels to the row and compare it (SHORTCUTS 387)
async function fastReplay(st: RunState, step: RecipeStep, snap: Snapshot): Promise<boolean> {
  try {
    if (!step.op || !step.target) return false;
    const paramTarget = !!st.v4 && targetHasParam(step); // R2: its row holds role + page only
    const slot = cacheSlot(step, snap, st.v4 ? { page: step.page, key: stepCacheKey(step) } : undefined);
    const cached = await tx(st, (t) => dbCacheStore(t, st.userId).lookup(slot.page, slot.key));
    if (!cached) return false;
    const rule = st.v4
      ? strictMatch(step, snap, await tx(st, (t) => paramHashes(t, st.runId, st.v4!.params))).el
      : ruleMatch(step, snap).el;
    return fastMatch(snap, cached, rule, { paramTarget }).ok;
  } catch {
    return false;
  }
}

/** Q6: a fresh look of the same page that carries a masked screenshot (undefined: no look came). `shot` stays unchecked. */
async function lookWithShot(st: RunState, snap: Snapshot): Promise<{ snap: Snapshot; shot?: unknown; epoch?: number } | undefined> {
  if (isGatePage(snap)) { const s = await look(st, 0); return s ? { snap: s } : undefined; } // a gate page is never photographed for a model (R4)
  const tags = await tx(st, (t) => sessionValueTags(t, st.runId));
  st.shot = undefined;
  const s = await look(st, 0, { ids: shotIds(snap, tags), sig: snap.page_sig });
  if (!s) return undefined;
  return { snap: s, ...(s.page_sig === snap.page_sig && st.shot ? { shot: st.shot, ...(st.epoch !== undefined ? { epoch: st.epoch } : {}) } : {}) };
}

/**
 * Q4: before a replay step acts, a quick confirm (Opus; Sonnet in the fast tier): is this the right page and the right target for the saved step?
 * A doubt gets an Opus look. Still a wrong page or target = the step is not done: the user is asked (repair). A model that
 * cannot answer (no key, outage, bad output) never blocks the run: the resolver's own checks go on. Code still types the
 * values (R2); this call only reads.
 */
async function confirmBefore(st: RunState, step: RecipeStep, snap: Snapshot, shot: unknown, epoch?: number): Promise<"go" | "stop"> {
  const ctx = { userId: st.userId, runId: st.runId, sessionId: st.sessionId };
  const view = { intent: step.intent, op: step.op, target: step.target, bind: step.value, file: step.file };
  const good = (c: { right_page: string; right_target: string }) => c.right_page === "yes" && c.right_target === "yes";
  let c = await tx(st, (t) => askConfirm(t, ctx, { step: view, snap, shot, epoch }));
  if (c.failed || good(c)) return "go";
  c = await tx(st, (t) => askConfirm(t, ctx, { step: view, snap, shot, epoch, role: "look" }));
  if (c.failed || good(c)) return "go";
  if (c.right_page !== "no" && c.right_target !== "no") return "go"; // unsure after the Opus look: the resolver decides
  await handToHuman(st, G.BLOCKED, step.id, {
    row: { pageSig: snap.page_sig, method: zStepMethod.enum.human, ms: 0, aiTurns: st.stepTurns, ok: false, failureClass: c.right_page === "no" ? "confirm_page" : "confirm_target" },
    repair: true,
    why: c.right_page === "no" ? "this does not look like the page this step was saved on" : "the control this step was saved on is not clearly on the page",
  });
  return "stop";
}

/** CORE2-4: a fresh snapshot after `waitMs` for a postcondition poll (undefined when none came: halt, timeout). */
function look(st: RunState, waitMs: number, shot?: { ids: number[]; sig: string }): Promise<Snapshot | undefined> {
  return new Promise((res) => {
    const w = enqueue(st, true, (r, s) => res(r.ok && s ? s : undefined));
    const sig = st.snap?.page_sig;
    const { frame, extra: base } = waitDo(st.current, waitMs, sig, sig ? st.staticSets.get(sig) : undefined);
    const extra = shot ? { ...base, shot_ids: shot.ids, shot_sig: shot.sig } : base; // Q6: this look carries a masked screenshot
    if (!sendToRun(st.runId, frame, extra)) settle(st, w, { ok: false, failure: "halt" });
  });
}

/** CORE2-4 (PC-1): the checklist after a replay step passed its check (by the step's words; a user's step by "you"). */
function tick(st: RunState, step: RecipeStep, by: "code" | "user") {
  if (!st.plan?.length) return;
  st.planDone = planDoneAfter(st.plan, st.planDone ?? 0, step.intent, { aiStep: by === "code" });
  // Panel feature 5: the side panel's checklist moves with the check that just passed (never with the model's words).
  const plan = planOf(st, { kind: "working" });
  if (plan) sendToRun(st.runId, { t: "progress", saved: plan.done, steps: [], plan });
}

/**
 * Feature #7 (D-ext1): replays one extract step. Code scans the page, fits the saved map (same headers, any order) and
 * reads every page: no AI call. When the page changed, the map is repaired from labels only (one AI call, purpose
 * repair), the repaired map becomes a repair note (the next version, signed) and the run goes on. A page that has no
 * such table is handed to the owner. The loop stops after it (the page moved on): `poll` takes a fresh look.
 */
async function replayExtract(st: RunState, step: RecipeStep, snap: Snapshot, behind: boolean): Promise<void> {
  const map = step.extract!.map;
  if (behind) {
    if (st.offPage?.stepId !== step.id) st.offPage = { stepId: step.id, polls: 0 };
    if (st.offPage.polls++ < OFF_PAGE_POLLS) {
      await tx(st, (t) => saveState(t, st));
      return poll(st, WATCH_POLL_MS);
    }
    return handToHuman(st, gateFor("page_left"), step.id, { row: { ...HUMAN_OK(snap.page_sig), ok: false, failureClass: "page_left" } });
  }
  const pageSig = snap.page_sig;
  if (st.turnsOf !== step.id) { st.turnsOf = step.id; st.stepTurns = 0; }
  const t0 = Date.now();
  const readOnly = st.mode !== M.replay; // prepare (and demo): no acts, so no next-page click
  const alive = async () => states.get(st.runId) === st && (await tx(st, async (t) => (await t.select({ status: runs.status }).from(runs).where(eq(runs.id, st.runId)))[0]?.status === S.running));
  // shortcut: a retry after a lost connection starts on the page the tab shows and the file is flagged "starts later" (it does not re-open the first page) — upgrade: OPEN the recorded start URL before the retry
  // W6: the retry state of THIS step (another step starts clean). `progress` keeps the first page's key across attempts.
  const prev = st.extractTry?.stepId === step.id ? st.extractTry : { stepId: step.id, lost: 0 };
  const progress: { firstKey?: string } = prev.firstKey ? { firstKey: prev.firstKey } : {};
  const r = await extractOnce({
    port: gatewayExtractPort(st.runId, { alive }), alive, firstPageOnly: readOnly, noRepair: readOnly, progress,
    db: (fn) => tx(st, fn), userId: st.userId, runId: st.runId, sessionId: st.sessionId, goal: st.recipe.name, map,
  });
  const ms = Date.now() - t0;
  // Paused or stopped meanwhile: no step, no card, no confirm. The resume or the stop owns what comes next.
  if (!r.ok && r.why === "stopped") return;
  // The page did not answer (timeout, socket dropped or replaced): not a verdict on the page and not a try (R7). The
  // resync (onOpen / poll) retries the step; after LOST_MAX answers lost in a row (kept in loop_state, so a reopened
  // socket does not start again) the owner does it (no repair flag).
  if (!r.ok && r.why === "lost") {
    const lost = prev.lost + 1;
    st.extractTry = { stepId: step.id, lost, ...(progress.firstKey ? { firstKey: progress.firstKey } : {}) };
    if (lost < EXTRACT_LOST_MAX) {
      await tx(st, (t) => saveState(t, st));
      return poll(st, WATCH_POLL_MS);
    }
    st.extractTry = undefined;
    await tx(st, (t) => saveState(t, st));
    return handToHuman(st, G.BLOCKED, step.id, { row: { pageSig, method: zStepMethod.enum.human, ms, aiTurns: st.stepTurns, ok: false, failureClass: "no_match" } });
  }
  // Success or another failure: the count and the first key start again (a failure path saves the state when it holds).
  const hadTry = st.extractTry !== undefined;
  st.extractTry = undefined;
  if (!r.ok && hadTry) await tx(st, (t) => saveState(t, st));
  if (r.ok) {
    const method = r.repaired ? zStepMethod.enum.repair : zStepMethod.enum.replay;
    tick(st, step, "code");
    await tx(st, async (t) => {
      await rec(t, st, step.id, { pageSig, method, ms, aiTurns: 0, ok: true, failureClass: null });
      await confirmStep(t, st.runId, step.id);
      if (st.inFlight === step.id) st.inFlight = undefined;
      // Round-6 MED-A: a replay for an order read as `download` that read a table is an extract task (a code fact).
      if (st.orderAction === "download") st.orderAction = "extract";
      await saveState(t, st);
      if (st.sessionId) await writeReplayCard(t, st.userId, st.sessionId, r.card);
    });
    // Prepare mode only looks: the skill is never changed by it.
    if (r.repaired && !readOnly) await noteChange(st, { kind: "extract_map", before: step.id, map: r.map, by: r.by ?? "ai" });
    return poll(st, 0);
  }
  const cap = r.aiError?.code;
  const base = { pageSig, method: zStepMethod.enum.repair, ms, aiTurns: st.stepTurns };
  if (cap === "cap_run" || cap === "cap_month") {
    return pauseRun(st, cap === "cap_run" ? "AI token cap for this run reached" : "monthly AI token limit reached", (t) =>
      rec(t, st, step.id, { ...base, ok: false, failureClass: "ai_error" }), "LIMIT_REACHED", { runCap: cap === "cap_run" });
  }
  if (cap === "cap_credits") { // credits plan: 90% of the hold is used: the run waits and asks (done sets more aside)
    return pauseRun(st, r.aiError!.message, (t) =>
      rec(t, st, step.id, { ...base, ok: false, failureClass: "ai_error" }), "LIMIT_REACHED", { credits: true });
  }
  if (cap === "no_key") {
    return pauseRun(st, "Add your Anthropic API key in Settings, then press done.", (t) =>
      rec(t, st, step.id, { ...base, ok: false, failureClass: "ai_error" }), "KEY_FAILED");
  }
  if (cap === "no_credit") { // D-r15: the AI account has no credit: the run waits for it (not a repair, not a hand-off)
    return pauseRun(st, AI_CREDIT_TERMS.run, (t) =>
      rec(t, st, step.id, { ...base, ok: false, failureClass: "ai_error" }), "KEY_FAILED", { credit: true });
  }
  // Prepare mode only looks (no AI repair was asked, nothing is saved): the owner does this step; no repair flag.
  if (readOnly) {
    return handToHuman(st, G.BLOCKED, step.id, { row: { ...base, method: zStepMethod.enum.human, ok: false, failureClass: "no_match" } });
  }
  // No table like the saved one (or the page would not answer): the run needs repair; the owner does this step.
  const loading = failedOnLoadingPage(st, snap);
  markRepair(st, loading, step.id);
  await tx(st, (t) => saveState(t, st));
  await handToHuman(st, G.BLOCKED, step.id, { row: { ...base, method: zStepMethod.enum.human, ok: false, failureClass: "no_match" }, repair: true, loading });
}

/** Resolves and runs one action step. Returns true when the loop must stop (gate, pause, lost act). */
async function runStep(st: RunState, step: RecipeStep, snapIn: Snapshot): Promise<boolean> {
  let snap = snapIn;
  if (st.turnsOf !== step.id) { st.turnsOf = step.id; st.stepTurns = 0; } // same step again (pause, reconnect, restart): the count goes on (R4)
  st.execFailure = undefined;
  st.aiError = undefined;
  // FX6.1: a value or file the step needs is not in the session: ask first (no act, no AI turn, no cache write).
  if (await askMissing(st, step, false)) return true;
  const pre = await learnPreSafe(learnCtx(st), step, snap, { noProbe: true }); // L2: the element that worked last time; loadWait owns the wait
  // D-integ-learn: lane/learn's probe re-entry (REENTER_MAX, MED-1 / LOW-B / MED-A) is gone: with noProbe learnPre never looks, so
  // pre.snap is always this snapshot. Its three cases now belong to loadWait, which re-enters the loop on every fresh look: another
  // page is judged by behind / here(step) / offPath, the looks are bounded by LOAD_BACKOFF_MS, and the wait it paid before this
  // step's page was ready (it may span page_sig changes) is carried here and recorded by learnPost only when the step works.
  const paid = st.loadPaid?.stepId === step.id ? st.loadPaid.ms : 0;
  st.loadPaid = undefined;
  if (paid > 0 && !pre.missed) { pre.missed = true; pre.found = true; pre.waited = paid; }
  snap = pre.snap;
  // C1 (fast replay): a page fingerprint that matches (same page_sig, the target found once, the step's own rule agrees, the step worked
  // here before) acts with no look, no confirm and no model call. Drift or no fingerprint: Q4 below, then the resolver's tiers (heal on a miss).
  const fast = qualityFirst() && isAction(step) && !gateOf(st, step) && step.op !== zActOp.enum.WAIT && st.mode === M.replay ? await fastReplay(st, pre.step, snap) : false;
  // Q4 (quality mode): confirm the page and the target before acting (never for a gate step, a WAIT or a Prepare run).
  if (!fast && qualityFirst() && isAction(step) && !gateOf(st, step) && step.op !== zActOp.enum.WAIT && st.mode !== M.prepare) {
    const seen = await lookWithShot(st, snap);
    if (seen && seen.snap.page_sig !== snap.page_sig) {
      // L3: the page moved while the look was taken: here(step), the loading wait and the gate checks were done on the old
      // page. Nothing is resolved on this one: the main loop starts again from the new snapshot (st.snap).
      if (confirmMoveAllowed(st)) return false;
      await handToHuman(st, G.BLOCKED, step.id, { row: { pageSig: seen.snap.page_sig, method: zStepMethod.enum.human, ms: 0, aiTurns: st.stepTurns, ok: false, failureClass: "page_left" }, why: "the page keeps changing" });
      return true;
    }
    st.confirmMoves = undefined;
    if (seen) snap = seen.snap;
    if ((await confirmBefore(st, pre.step, snap, seen?.shot, seen?.epoch)) === "stop") return true;
  }
  const t0 = Date.now();
  st.ruleHit = undefined;
  let healSnap: Snapshot | undefined; // replay-lists A3: the page the heal's answer was given on (its ids refer to it)
  const heal = (mode: "heal" | "explore") => ({ ...healContext(st, pre.step), mode, acted: (s: Snapshot) => { healSnap = s; } });
  let r = await resolve(pre.step, snap, st.v4 ? await v4Deps(st.v4, deps(st, pre.step), heal("heal"), pre.step) : deps(st, pre.step))
    .catch((e: unknown) => { if (st.ruleHit) return undefined; throw e; });
  // Replay-lists B2: the self-heal ran out on a step a fresh try may still do (no gate, no field error, nothing ran
  // wrong in the tab, no AI cap): before the owner gets it, the explorer works this one step on the page as it is now.
  let fellBack: string | undefined;
  if (r && !r.ok && st.v4 && !st.ruleHit && st.execFailure === undefined && !st.aiError && FALLBACK_ON.has(r.failure) && r.aiTurns < STEP_TRIES && !r.sent) {
    fellBack = r.detail;
    // The explorer tier only: the saved act is never sent again (no cache, no strict target: a click or a typing that
    // already ran once must not run twice, e.g. "Add item"); every act still passes the gate / bind checks and the step check.
    const fb = await v4Deps(st.v4, deps(st, pre.step), heal("explore"), pre.step);
    const miss = r.detail;
    const { sigOnly: _s, cacheKey: _k, ...explorerOnly } = fb;
    const f = await resolve(pre.step, r.snapshot, { ...explorerOnly, strict: () => ({ failure: "no_match", detail: miss }), aiTurnsMax: Math.min(fb.aiTurnsMax ?? 1, STEP_TRIES - r.aiTurns) })
      .catch((e: unknown) => { if (st.ruleHit) return undefined; throw e; });
    if (f) r = f.ok ? f : { ...f, aiTurns: r.aiTurns + f.aiTurns };
  }
  // Lane rules #9: the page after the act matched a failure rule (execute / look set it): the run ends by it, no repair path starts.
  if (st.ruleHit) { await endIfRule(st, st.ruleHit, step); return true; }
  if (!r) throw new Error("resolve");
  const ms = Date.now() - t0;
  // In replay the AI tier is the repair (R6: cache -> label rules -> AI repair -> you).
  const method = r.method === zStepMethod.enum.ai ? zStepMethod.enum.repair : r.method;
  const base = { pageSig: snap.page_sig, method, ms, aiTurns: st.stepTurns };

  if (r.ok) {
    await learnPostSafe(learnCtx(st), pre, step, { ok: true, targetId: r.act.target_id, tries: r.aiTurns + 1, pageSig: snap.page_sig }); // L2
    tick(st, step, "code");
    await tx(st, async (t) => {
      await rec(t, st, step.id, { ...base, ok: true, failureClass: null });
      await confirmStep(t, st.runId, step.id);
      if (st.inFlight === step.id) st.inFlight = undefined;
      await saveState(t, st);
    });
    if (!st.v4) noteSeen((st.seen ??= newSeen()), step, snap, st.host, r.act.target_id); // CORE2-3 follow-up: format 3 -> 4
    // M5 D4: the AI repair found the target under a new label: saved in the draft new version at the end of the run.
    // CORE2-3 (RC-8): a format 4 self-heal: the healed target (its label as a template) is the next skill version.
    // L2: a swap for a remembered element (the saved one was not on the page) is a repair too: the skill gets a draft.
    if (method === zStepMethod.enum.repair || pre.swapped) {
      const ok = r;
      await noteChange(st, st.v4 ? await tx(st, (t) => healNote(t, st.runId, step, healSnap ?? snap, ok.act.target_id, st.base ?? st.recipe)) : targetNote(step, snap, ok.act.target_id, st.valueHashes));
    }
    return false;
  }
  const exec = st.execFailure;
  if (exec === "halt") return true; // paused, gate open or socket gone before anything was sent
  // Never-stuck: `stale_target` = the extension's page moved on (a newer look) before this act came: nothing ran. Look
  // again and do the step on the page as it is now, at most STALE_TARGET_TRIES times per step (each a counted try).
  if (exec === "stale_target") {
    const n = (st.staleTarget?.stepId === step.id ? st.staleTarget.n : 0) + 1;
    st.staleTarget = { stepId: step.id, n };
    if (n <= STALE_TARGET_TRIES) {
      st.inFlight = undefined;
      await tx(st, (t) => saveState(t, st));
      poll(st, 0);
      return true;
    }
  }
  // The value was empty at typing time ("" or invalid), or the extension could not fetch the file: the act did not
  // type anything. Ask in the chat and wait; the step runs again after the value is saved.
  if (exec === "missing_data" || exec === "file_unavailable") {
    await askMissing(st, step, true);
    return true;
  }
  if (exec === "gate") {
    // The extension refused the act: a gate is open on the page (R1). The act did not run.
    await noteChange(st, gateNote(step, snap.page_sig, st.extGate));
    // D-core3-a1-4: the extension opens no gate of its own when its scan names none (st.extGate unset): the BLOCKED gate
    // opened here is then announced, so the side panel shows the same gate and Continue as the server holds.
    await handToHuman(st, st.extGate ?? G.BLOCKED, step.id, { announce: st.extGate === undefined, ext: true });
    return true;
  }
  const cap = (st.aiError as AiError | undefined)?.code; // set inside resolve() by aiResolve
  if (cap === "cap_run" || cap === "cap_month") {
    // Not a hand-off (method ai): after the user resumes, the step is resolved again.
    await pauseRun(st, cap === "cap_run" ? "AI token cap for this run reached" : "monthly AI token limit reached", (t) =>
      rec(t, st, step.id, { ...base, method: zStepMethod.enum.repair, ok: false, failureClass: "ai_error" }), "LIMIT_REACHED", { runCap: cap === "cap_run" });
    return true;
  }
  if (cap === "cap_credits") { // credits plan: the 90% ask (not a hand-off; after done the step is resolved again)
    await pauseRun(st, (st.aiError as AiError | undefined)?.message ?? "", (t) =>
      rec(t, st, step.id, { ...base, method: zStepMethod.enum.repair, ok: false, failureClass: "ai_error" }), "LIMIT_REACHED", { credits: true });
    return true;
  }
  if (cap === "no_key") {
    // D-rev23: no usable API key: the same SETUP wait as training (KEY_FAILED), so adding a key lets the run go on.
    await pauseRun(st, "Add your Anthropic API key in Settings, then press done.", (t) =>
      rec(t, st, step.id, { ...base, method: zStepMethod.enum.repair, ok: false, failureClass: "ai_error" }), "KEY_FAILED");
    return true;
  }
  if (cap === "no_credit") {
    // D-r15: the AI account has no credit left: the same SETUP wait (cause ~setup:credit); adding credit + done goes on.
    await pauseRun(st, AI_CREDIT_TERMS.run, (t) =>
      rec(t, st, step.id, { ...base, method: zStepMethod.enum.repair, ok: false, failureClass: "ai_error" }), "KEY_FAILED", { credit: true });
    return true;
  }
  // L2 (M1): only now, after every pause / halt / gate / missing-data / AI-cap exit: a miss of the element itself counts.
  await learnPostSafe(learnCtx(st), pre, step, { ok: false, failure: r.failure, execFailure: exec, pageSig: snap.page_sig });
  const failure = exec ?? r.failure;
  // A real change (F-12): a gate the saved steps do not have here, or a field with an error no saved step fills.
  // The user does this one step now; the change becomes a draft new version at the end of the run.
  if (exec === undefined && r.failure === "gate") await noteChange(st, gateNote(step, snap.page_sig, r.gate));
  else if (exec === undefined && (r.failure === "field_error" || r.failure === "expect_failed")) await noteChange(st, fieldNote(step, r.snapshot, st.recipe));
  // The resolver names the gate kind when it refused a gate control (A-67): show that, not BLOCKED.
  // P3c (D-145): a repairable failure gets its triage class after a slash (gateFor reads the part before it).
  const triage = exec === undefined && REPAIR.has(r.failure) ? triageFailure(step, snap, r.snapshot, r.failure, st.recipe) : undefined;
  // CORE2-3 (RC-8, RC-9): the step could not be done after the self-heal: the run needs repair (counted for a re-learn).
  const repairs = exec === undefined && REPAIR.has(r.failure);
  const loading = repairs && failedOnLoadingPage(st, r.snapshot);
  if (repairs) { markRepair(st, loading, step.id); await tx(st, (t) => saveState(t, st)); }
  await handToHuman(st, exec === undefined && r.failure === "gate" ? r.gate : gateFor(failure), step.id, {
    row: { ...base, method: zStepMethod.enum.human, ok: false, failureClass: triage ? `${failure}/${triage}` : failure },
    repair: repairs,
    loading,
    // Replay-lists B2: honest words when the fresh try failed too.
    why: fellBack !== undefined && r.detail !== fellBack ? `the saved way failed (${fellBack.slice(0, 80)}), and a fresh try failed too: ${r.detail}` : r.detail,
  });
  return true;
}

/** L2: what the step memory needs of this run (site, user, the run's transaction, a look, the label as a template). */
const learnCtx = (st: RunState): LearnCtx => ({
  userId: st.userId, site: st.recipe.domains[0]?.toLowerCase(), run: (fn) => tx(st, fn), look: (ms) => look(st, ms),
  labelOf: runLabelOf((fn) => tx(st, fn), st.runId),
});

/** Notes a real change once (durable in loop_state, so a restart keeps it). */
async function noteChange(st: RunState, n: RepairNote | undefined) {
  if (n && addNote(st.repairs, n)) await tx(st, (t) => saveState(t, st));
}

/** The draft new version from the run's notes (FX6.1). A failure here never fails the run. */
/**
 * CORE2-3 follow-up (shortcut 284): a format 3 skill whose replay did every step becomes format 4 (start, params, page
 * ids, {param} names), written and signed as the next version like a self-heal; the old version stays. A failure here
 * never fails the run: the skill stays format 3 and the next replay tries again.
 */
async function upgradeVersion(st: RunState) {
  const before: SkillContent = { recipe: st.base ?? st.recipe, fieldmap: st.fieldmap, gates: st.gates };
  const seen = st.seen!;
  st.seen = undefined;
  try {
    await tx(st, (t) => upgradeSkill(t, { userId: st.userId, runId: st.runId, subagentId: st.subagentId, before, seen, host: st.host }));
  } catch (e) {
    console.error("replay: format 4 upgrade not saved:", e instanceof Error ? e.name : "error");
  }
}

async function draftVersion(st: RunState) {
  const before: SkillContent = { recipe: st.base ?? st.recipe, fieldmap: st.fieldmap, gates: st.gates };
  // EXT: notes name a step of an expanded loop (`s03.r2`): the draft is of the recipe as saved, so they name its own step.
  const notes = st.repairs.map((n) => (n.kind === "gate" || n.kind === "field" || n.kind === "target" || n.kind === "extract_map" ? { ...n, before: baseId(n.before) } : n));
  try {
    await tx(st, async (t) => {
      // CORE2-3 (RC-8): a format 4 run that ended after self-heals only (new target labels) saves them as the next
      // version, hashed and signed; any other change stays a draft the user saves and signs.
      // D-ext5 (changed by D-ext7): an extract map is auto-signed only when CODE fitted it (zero AI turns); an AI repair is a draft.
      const healed = !!st.v4 && st.repairs.every((n) => n.kind === "target" || (n.kind === "extract_map" && n.by === "code"));
      const id = await draftFromNotes(t, { userId: st.userId, runId: st.runId, sessionId: st.sessionId, skillId: st.skillId, before, notes, sign: healed });
      st.drafted = id ?? "none";
      await saveState(t, st);
    });
  } catch (e) {
    logErr("draft version", st.runId, e);
    st.drafted = "none";
    await tx(st, (t) => saveState(t, st)).catch(() => undefined);
  }
}

// ── Missing data (FX6.1): the run waits on a MISSING_DATA hold; the chat card asks; missingDataSaved resumes ──

/** D-stop: a user name saved for this run's site (Settings › Saved logins) stands in for `session.username`. */
function siteUserSaved(st: RunState, meta: Map<string, RunValueRow>): boolean {
  const hosts = [...(st.host ? [st.host] : []), ...st.recipe.domains].map((h) => pageHost(h)).filter((h): h is string => !!h);
  return hosts.some((h) => { const m = meta.get(usernameNameFor(h)); return !!m?.filled && !!m.valid; });
}

/**
 * Value / file names of the steps from `from` on (branch steps that are off excluded) that the session lacks or holds
 * an invalid value for. Names and validity only: nothing is decrypted here (FX1.3).
 */
async function missingFrom(t: Tx, st: RunState, from: RecipeStep): Promise<MissingItem[]> {
  const meta = await runValueMeta(t, st.runId);
  const out: MissingItem[] = [];
  const seen = new Set<string>();
  const produced = new Set<string>(); // feature #8: a slot an EARLIER step of this list downloads is not missing
  const list = st.recipe.steps;
  // #12: with a password manager connected, the login's user name is read from it at typing time (a miss asks then).
  const pmUser = await hasPmSource(t);
  for (const s of list.slice(Math.max(0, list.indexOf(from)))) {
    if (st.off.has(s.id) || gateOf(st, s)) continue;
    const name = stepName(s);
    // H2: only an EARLIER step's download counts as "will be made". The step being asked about (and so an UPLOAD step
    // that is running now) is checked against the stored rows; a download that did not produce the file leads to an ask.
    const madeBefore = s !== from && !!name && produced.has(name);
    if (s.saves_file) produced.add(s.saves_file);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    if (pmUser && name === PM_USERNAME_NAME) continue;
    if (name === PM_USERNAME_NAME && siteUserSaved(st, meta)) continue; // D-stop: the user name saved for this site types
    const file = name.startsWith("file.");
    // CORE2-1 (V-3): the run's value, the recipe default or the profile value; none of them: asked.
    const lacks = file ? !madeBefore && !(await hasFileSlot(t, { runId: st.runId, sessionId: st.sessionId, slot: name })) : !(meta.get(name)?.valid && meta.get(name)?.filled) && !st.defaults.has(name);
    if (lacks) out.push(missingItem(st, s, name));
  }
  return out;
}

/** The value or file name a step types, chooses or uploads (UNBOUND = none). */
const stepName = (s: RecipeStep) =>
  s.op === zActOp.enum.UPLOAD ? s.file
    : (s.op === zActOp.enum.TYPE || s.op === zActOp.enum.SELECT) && s.value !== "UNBOUND" ? s.value : undefined;

const missingItem = (st: RunState, s: RecipeStep, name: string): MissingItem => {
  const f = st.fieldmap[name];
  return { key: name, label: f?.label || s.target?.label[0] || name, type: missingType(f?.validator, name.startsWith("file.")) };
};

/**
 * Asks for the step's missing value (with the other missing names further on, up to 10) and holds the run.
 * `known`: typing time already found the value empty or the file unavailable. Returns false when nothing is missing.
 */
async function askMissing(st: RunState, step: RecipeStep, known: boolean): Promise<boolean> {
  const own = stepName(step);
  if (!own) return false;
  const status = await tx(st, async (t) => {
    const items = await missingFrom(t, st, step);
    if (!items.some((i) => i.key === own)) {
      if (!known) return null;
      items.unshift(missingItem(st, step, own));
    } else items.sort((a, b) => (a.key === own ? -1 : b.key === own ? 1 : 0));
    if (st.inFlight === step.id) st.inFlight = undefined; // nothing was typed (swap-in refused, or the file never came)
    await saveState(t, st);
    const [prev] = await t.select({ kind: gateEvents.kind }).from(gateEvents)
      .where(and(eq(gateEvents.runId, st.runId), isNull(gateEvents.closedAt))).limit(1);
    await openGate(t, st.runId, { kind: G.MISSING_DATA, stepId: step.id });
    if (prev?.kind !== G.MISSING_DATA) await writeReplayCard(t, st.userId, st.sessionId, missingDataCard(st.runId, items));
    const [r] = await t.select({ status: runs.status }).from(runs).where(eq(runs.id, st.runId));
    return r!.status;
  });
  if (!status) return false;
  notify(st.runId, status);
  brainEventLater(st.userId, st.runId, "value", step.id); // M10 I8
  return true;
}

/**
 * CORE2-4: what this process holds of a live replay run (checkWaitPostcondition reads it; never a value): the page
 * last seen, the recipe step a gate is on, the format 4 params and pages (undefined params = format 3).
 */
export function replayHeld(runId: string): {
  userId: string; page(): { snap?: Snapshot; host?: string }; step(id: string | null): RecipeStep | undefined;
  params?: V4["params"]; pages?: V4["pages"]; look(ms: number): Promise<{ snap?: Snapshot; host?: string } | undefined>;
} | undefined {
  const st: RunState | undefined = states.get(runId);
  if (!st) return undefined;
  return {
    userId: st.userId,
    page: () => { const n: RunState = states.get(runId) ?? st; return { ...(n.snap ? { snap: n.snap } : {}), ...(n.host ? { host: n.host } : {}) }; },
    step: (id) => (id ? st.recipe.steps.find((s: RecipeStep) => s.id === id) : undefined),
    look: async (ms) => { const n: RunState = states.get(runId) ?? st; const s = await look(n, ms); return s ? { snap: s, ...(n.host ? { host: n.host } : {}) } : undefined; },
    ...(st.v4 ? { params: st.v4.params, pages: st.v4.pages } : {}),
  };
}

/**
 * Call after the user saved values / files for a run's missing_data card (chat `missing_data_submit`, after
 * putSessionValue / putSessionFile). Closes the MISSING_DATA hold; the loop then runs the step again (and asks again
 * if a value is still missing). No-op when no such hold is open.
 */
export async function missingDataSaved(userId: string, runId: string): Promise<void> {
  const run = await withUser(appDb(), userId, async (t) => {
    const [open] = await t.select({ kind: gateEvents.kind }).from(gateEvents)
      .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
    if (open?.kind !== G.MISSING_DATA) return null;
    return closeGate(t, runId);
  });
  if (run) runStatusChanged(runId, run.status);
}

// ── Field review (F-09): before final submit, every value NAME with its source; the user submits ─────────

/** Value and file names the active steps fill, in recipe order (names and labels only). */
function reviewFields(st: RunState): ReviewField[] {
  const out = new Map<string, string>();
  for (const s of st.recipe.steps) {
    if (st.off.has(s.id) || gateOf(st, s)) continue;
    const name = stepName(s);
    if (name && !out.has(name)) out.set(name, missingItem(st, s, name).label);
  }
  return [...out].map(([key, label]) => ({ key, label }));
}

/**
 * Takes the field_review stop once per `key` (a SUBMIT step id, or the page of an extension-seen SUBMIT gate): the
 * run goes to ready_to_submit and a field_review card goes to the chat. True = stopped. Replay only. A run that
 * fills no value has nothing to review and goes straight to the SUBMIT gate (still the user's, R4).
 */
async function reviewStop(st: RunState, key: string): Promise<boolean> {
  if (st.mode !== M.replay || st.reviewed.has(key)) return false;
  // D-free: no field-review card, the run goes on to the Send. D-stop: nor where the Send / Submit does not stop (the fixed stop list).
  if (await tx(st, async (t) => (await freeMode(t, st.userId)) || !(await submitStops(t, st)))) return false;
  const fields = reviewFields(st);
  if (fields.length === 0) return false;
  st.reviewed.add(key);
  const run = await tx(st, async (t) => {
    await saveState(t, st);
    const r = await transition(t, st.runId, S.ready_to_submit);
    const card = await fieldReviewCard(t, st.runId, st.sessionId, "before final submit", fields);
    if (card) await writeReplayCard(t, st.userId, st.sessionId, card);
    return r;
  });
  notify(st.runId, run.status);
  return true;
}

function deps(st: RunState, step: RecipeStep): ResolveDeps {
  const cache: CacheStore = {
    lookup: (p, k) => tx(st, (t) => dbCacheStore(t, st.userId).lookup(p, k)),
    ok: (p, k, fp) => tx(st, (t) => dbCacheStore(t, st.userId).ok(p, k, fp)),
    // Lane rules #9: a rule stop thrown from execute is not a broken cache entry (the act worked): no fail mark.
    fail: (p, k) => st.ruleHit ? Promise.resolve() : tx(st, (t) => dbCacheStore(t, st.userId).fail(p, k)),
  };
  return {
    cache,
    binds: new Set(Object.keys(st.fieldmap)),
    // D-143: the AI repair table masks this session's values like the explorer's (R2 backstop); read per AI turn.
    sessionTags: async () => {
      const tags = await tx(st, (t) => sessionValueTags(t, st.runId));
      return { names: tags.exact, prefix: tags.prefix };
    },
    // D-144: page text aimed at the agent is hidden before the masking; the reasons become one audit row below.
    scrub: (snap: Snapshot) => {
      const g = withoutInjection(snap);
      st.hidden = g.reasons.length ? g.reasons : undefined;
      return g.snap;
    },
    execute: (act: Act) => execute(st, step, act),
    aiResolve: async (input: AiTurnInput) => {
      // M10 I6: the user's approved rules for the site and this subagent, read per call (a rule kept during the run applies).
      const taught = await tx(st, (t) => rulesForUser(t, st.userId, { site: st.recipe.domains[0] ?? null, subagentId: st.subagentId }));
      st.pastRepairs ??= await tx(st, (t) => pastRepairs(t, st.subagentId));
      const vars = {
        skill_context: skillContext(st.recipe, taught),
        // P3a (D-145): up to 3 past successful repairs of this subagent, labels only (value-blind, injection-checked).
        fewshots: fewshotsFrom(st.pastRepairs, st.recipe, input.step.id, (l) => !flagInjection(l).flagged),
        step: JSON.stringify({
          id: input.step.id, intent: input.step.intent, target: input.step.target, op: input.step.op,
          bind: input.step.value, file: input.step.file, expect: input.step.expect, turn: input.turn, last_failure: input.last_failure ?? null,
        }),
        snapshot: input.table, // toTable(): no text_hashes, no values (R3)
      };
      // ai_usage rows are written in this tx; an AiError is caught inside so they commit (R14, A-20).
      const out = await tx(st, async (t) => {
        if (st.hidden) {
          await audit(t, { userId: st.userId, actor: "system", action: "run.page_text_hidden", target: st.runId, detail: `${input.step.id} · ${injectionNote(st.hidden)}` });
          st.hidden = undefined;
        }
        try {
          const o = await call({ purpose: "repair", prompt: "resolver", vars, schema: zAct, ...modelOpt("heal") }, { tx: t, userId: st.userId, runId: st.runId, stepTurns: st.stepTurns });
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

/** Few-shot source: newest `target` repair notes of done runs of this subagent's skills (RLS: this user's runs). */
// shortcut: notes from the last 20 done runs only, read once per run — upgrade: a per-subagent few-shot table kept by draftFromNotes
async function pastRepairs(t: Tx, subagentId: string): Promise<RepairNote[]> {
  const rows = await t.select({ ls: runs.loopState }).from(runs).innerJoin(skills, eq(runs.skillId, skills.id))
    .where(and(eq(skills.subagentId, subagentId), eq(runs.status, S.done), sql`${runs.loopState} ? 'repairs'`))
    .orderBy(desc(runs.createdAt)).limit(20);
  return rows.flatMap((r) => [...(r.ls.repairs ?? [])].reverse().filter((n) => n.kind === "target"));
}

/** Sends one act (swap-in, B4.4) and waits for its result + snapshot. Throws on any failure (never retried, A-24). */
async function execute(st: RunState, step: RecipeStep, act: Act): Promise<Snapshot> {
  const halt = (why: string): never => { st.execFailure = "halt"; throw new Error(why); };
  // #12 (D-cc1): a saved step that types the login's user name reads it from the source that wins (vault or password
  // manager) before the transaction (a manager is a network call).
  const loginHost = act.op === zActOp.enum.TYPE && act.bind === PM_USERNAME_NAME ? pageHost(st.host) : undefined;
  let built;
  try {
    const loginUser = loginHost
      ? await loginUserToType((fn) => tx(st, fn), st.userId, { runId: st.runId, ...(st.defaults ? { defaults: st.defaults } : {}) }, loginHost, st.snap?.url_path).catch(() => undefined) // a failed read = the vault path, as before (review 4 LOW-1)
      : undefined;
    if (loginUser) {
      // #12 (R2): its hashes mask a page echo like a vault value, and the run's cached held set knows it (review 3 MED-B:
      // page-text stores and repair notes never keep it).
      await tx(st, (t) => notePmValue(t, st.runId, loginUser));
      st.valueHashes.add(textHash(loginUser));
    }
    built = await tx(st, async (t) => {
      const [run] = await t.select({ status: runs.status, mode: runs.mode }).from(runs).where(eq(runs.id, st.runId));
      const [open] = await t.select({ id: gateEvents.id }).from(gateEvents)
        .where(and(eq(gateEvents.runId, st.runId), isNull(gateEvents.closedAt))).limit(1);
      if (!run || run.status !== S.running || open) halt("run is not running or a gate is open"); // R1
      st.mode = stricter(st.mode, run!.mode);
      assertActAllowed({ mode: st.mode }, act); // R11 on every act
      const pageSig = act.op === zActOp.enum.CLICK && step.expect?.next_page ? step.expect.next_page : st.snap?.page_sig;
      st.setSig = pageSig;
      const out = await buildDo(t, { runId: st.runId, defaults: st.defaults, step, epoch: st.epoch, pageSig, ...(loginUser !== undefined ? { loginUser } : {}) }, act, st.fieldmap);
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
  if (st.queue.length > 0) {
    // A look went out while this act was built (a snapshot with no waiter kicked the loop, and a poll followed): the
    // extension answers that look first, so this act would carry an old epoch (stale_target, nothing run). Do not send
    // it; the look's answer drives this step again on the page as it is then.
    built.extra.value = undefined;
    st.inFlight = undefined;
    await tx(st, (t) => saveState(t, st));
    st.execFailure = "halt";
    throw new Error("look pending");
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
  // fix6 (M-2): a download button changes no page, so the extension may report no_effect. A format 4 step that saves a file is
  // judged by its file (v4Deps: "the file arrived for this step"), not by the page, so its look is handed on to that check.
  if (!r.ok && r.failure === "no_effect" && s && st.v4 && step.saves_file) return s;
  if (!r.ok || !s) {
    st.execFailure = r.failure ?? "exec_error";
    throw new Error(`executor: ${st.execFailure}`);
  }
  // Lane rules #9: the act ran and its page matches a failure rule: stop the resolver here (portal_down is a STOP failure: no heal).
  const hit = ruleStopFor(st.rules, s, true);
  if (hit) { st.ruleHit = hit; throw new RuleStopError(); }
  return s;
}

// ── Frames ─────────────────────────────────────────────────────────────────

/** Loads the run, its verified skill (fail closed) and the session's value hashes. null = do not drive this run. */
async function load(runId: string, old: RunState | undefined): Promise<RunState | null> {
  // The gateway authenticated the socket for this run; its owner is looked up once on the jobs pool (A-36 pattern),
  // and everything after runs under RLS as that owner.
  const [owner] = await dbFor("JOBS_DATABASE_URL").select({ userId: runs.userId }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!owner) return null;
  const userId = owner.userId;
  const res = await withUser(appDb(), userId, async (t) => {
    const rp = await resumePoint(t, runId);
    if (isTerminal(rp.status)) return null;
    // This loop replays a saved skill; a training run (no skill yet) is driven by the training loop (FX5.2).
    const skillId = rp.skillId;
    if (!skillId) return null;
    const [run] = await t.select({ loopState: runs.loopState, sessionId: runs.sessionId }).from(runs).where(eq(runs.id, runId));
    if (!run) return null;
    const sessionId = run.sessionId;
    try {
      const skill = await t.transaction((sp) => loadVerifiedSkill(sp, skillId)); // savepoint: a failure keeps the tx usable
      const valueHashes = old?.valueHashes ?? (await runValueHashes(t, runId));
      const off = await inactiveSteps(t, runId, skill.recipe);
      // EXT: a recipe with a loop is walked as plain steps: the body `count` times (engine/repeat.ts). A count that is
      // missing, not a whole number or over REPEAT_MAX walks nothing: the owner is asked (steps()).
      const rep = skill.recipe.repeat ? await repeatOf(t, runId, skill.recipe) : undefined;
      const walked = rep?.ok ? { ...skill.recipe, steps: expandRepeat(skill.recipe, rep.count) } : skill.recipe;
      const total = stepsTotal(walked, off);
      // The run_progress card is written once per run (FX6.1), with the loop state that says so.
      const announce = !run.loopState.announced;
      if (run.loopState.stepsTotal !== total || announce) {
        // CORE3 A3c: merged in SQL, not rewritten from the row read above (a key the chat set meanwhile is kept).
        await t.update(runs).set({ loopState: sql`coalesce(${runs.loopState}, '{}'::jsonb) || ${JSON.stringify({ stepsTotal: total, announced: true })}::jsonb` }).where(eq(runs.id, runId));
      }
      if (announce) await writeReplayCard(t, userId, sessionId, progressCard(runId));
      return { rp, skillId, sessionId, skill, valueHashes, off, walked, rep, ls: { ...run.loopState, announced: true } };
    } catch (e) {
      if (!(e instanceof SkillIntegrityError)) throw e;
      // R8 / docs/11 T4: a skill that does not verify never runs.
      const r = await transition(t, runId, S.failed);
      await audit(t, { userId, actor: "system", action: "run.fail", target: runId, detail: "skill failed verification" });
      await writeReplayCard(t, userId, sessionId, errorCard(runId, "SIGNATURE_INVALID",
        SKILL_MSG_TERMS.checkFailed, false));
      return { failed: r.status };
    }
  });
  if (!res) return null;
  if ("failed" in res) { if (res.failed) notify(runId, res.failed); return null; }
  const { rp, skillId, sessionId, skill, valueHashes, off, walked, rep, ls } = res;
  return {
    runId, userId, sessionId, skillId, subagentId: skill.skill.subagentId,
    recipe: walked, ...(walked !== skill.recipe || skill.recipe.repeat ? { base: skill.recipe } : {}),
    ...(rep && !rep.ok ? { repeatAsk: rep.why } : {}),
    fieldmap: skill.fieldmap, gates: skill.gates, defaults: recipeDefaults(skill.recipe),
    ...(skill.rules ? { rules: skill.rules } : {}),
    gateAt: gatesOf(walked, skill.gates),
    branchOf: new Map((skill.recipe.branches ?? []).flatMap((b, n) => b.steps.map((id) => [id, n] as const))),
    off,
    pages: new Set(walked.steps.map((s) => s.page)),
    mode: rp.mode, valueHashes,
    queue: [], driving: false, again: false, stepTurns: ls.turns?.n ?? 0,
    current: walked.steps.find((s) => s.id === ls.current), offPage: ls.offPage,
    inFlight: ls.inFlight, turnsOf: ls.turns?.stepId,
    noted: old?.noted ?? new Set(), staticSets: old?.staticSets ?? new Map(), changed: old?.changed ?? new Map(), pathOf: old?.pathOf ?? new Map(),
    reviewed: new Set(ls.reviewed), watched: new Set(ls.watched),
    announced: ls.announced ?? false, repairs: ls.repairs ?? [], drafted: ls.drafted, sitesSeen: old?.sitesSeen ?? new Set(),
    v4: v4Of(skill.recipe), extractTry: ls.extractTry ?? old?.extractTry, reset: ls.reset, needsRepair: ls.needsRepair, repairWhy: ls.repairWhy, approveSig: ls.approveSig, approveLabel: ls.approveLabel, orderAction: ls.orderAction, loginPress: ls.loginPress,
    seen: old?.skillId === skillId ? old.seen : undefined,
    ...(ls.plan ? { plan: ls.plan, planDone: ls.planDone ?? 0 } : {}),
  };
}

/** EXT: the loop's count of this run (`session.repeat_count`: the run's value, else the recipe's default / the profile's). */
async function repeatOf(t: Tx, runId: string, recipe: Recipe) {
  return runRepeatCount(t, runId, recipeDefaults(recipe));
}

/** gates.json by step id; a loop's later iterations (`s05.r2`) are gates of the same kind as their recipe step. */
function gatesOf(recipe: Recipe, gates: Gates): Map<string, HandoverKind> {
  const by = new Map(gates.map((x) => [x.where.step_id, x.kind] as const));
  return new Map(recipe.steps.flatMap((s) => { const k = by.get(s.id) ?? by.get(baseId(s.id)); return k ? [[s.id, k] as const] : []; }));
}

/**
 * EXT: the loop's count is bad: ask the owner (the missing_data card, one question) and hold the run. Once the owner has
 * given a good count the loop is walked from the saved recipe as usual. True = the run waits.
 */
async function askRepeat(st: RunState): Promise<boolean> {
  const base = st.base;
  if (!base?.repeat || !st.repeatAsk) return false;
  const now = await tx(st, (t) => repeatOf(t, st.runId, base));
  if (now.ok) {
    st.recipe = { ...base, steps: expandRepeat(base, now.count) };
    st.repeatAsk = undefined;
    st.pages = new Set(st.recipe.steps.map((s) => s.page));
    st.gateAt = gatesOf(st.recipe, st.gates);
    return false;
  }
  st.repeatAsk = now.why;
  const first = st.recipe.steps[0]!;
  const status = await tx(st, async (t) => {
    const [prev] = await t.select({ kind: gateEvents.kind }).from(gateEvents).where(and(eq(gateEvents.runId, st.runId), isNull(gateEvents.closedAt))).limit(1);
    await openGate(t, st.runId, { kind: G.MISSING_DATA, stepId: first.id });
    if (prev?.kind !== G.MISSING_DATA) {
      await audit(t, { userId: st.userId, actor: "system", action: "run.repeat_refused", target: st.runId, detail: now.why });
      await writeReplayCard(t, st.userId, st.sessionId, missingDataCard(st.runId, [{ key: REPEAT_COUNT_NAME, label: repeatAskLabel(now.why, await freeMode(t, st.userId)), type: "text" }]));
    }
    const [r] = await t.select({ status: runs.status }).from(runs).where(eq(runs.id, st.runId));
    return r!.status;
  });
  notify(st.runId, status);
  return true;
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
  // R1: the extension shows the open gate again; v3 (CONTRACT §8 h): nothing else while a gate is open, Continue polls.
  // A MISSING_DATA hold is answered in the chat, not in the tab (the loop polls on, D-61).
  if (rp.openGate && rp.openGate.kind !== G.MISSING_DATA) { sendToRun(runId, { t: "gate", gate: rp.openGate.kind }); return; }
  // D-core3-a1-2: no gate is open on the server, so a gate the panel still shows is stale (the extension no longer
  // re-announces a stored gate): close it.
  sendToRun(runId, { t: "gate_closed" }); // also for a MISSING_DATA hold: that one is answered in the chat
  poll(st, 0); // CONTRACT: `do` WAIT 0 at start and after every reconnect
}

const onDomain = (host: string, domains: readonly string[]) =>
  domains.some((d) => host === d || host.endsWith(`.${d}`) || d.endsWith(`.${host}`));

/**
 * X12 new-site check (FX6.1, D-62): the tab is on a host outside the soldier's domains. With a confirmed allow rule
 * it is only noted (the draft version adds it to `domains`); without one the run pauses and the app checks the
 * site's terms (A-88) and shows rule_confirm. Each host is asked once per run. True = the run paused.
 */
async function newSite(st: RunState, host: string): Promise<boolean> {
  if (host === "localhost" || onDomain(host, st.recipe.domains) || st.sitesSeen.has(host)) return false;
  st.sitesSeen.add(host);
  const allowed = await tx(st, async (t) => (await t.select({ id: rules.id }).from(rules)
    .where(and(eq(rules.domain, host), eq(rules.verdict, "allow"), isNotNull(rules.approvedAt), eq(rules.reviewNeeded, false))).limit(1)).length > 0);
  const n: RepairNote = { kind: "site", host };
  // D-free (R5): free mode ON confirms the new site's allow rule by code (the owner's stop / "you do it" rule stands).
  const auto = !allowed && await tx(st, async (t) => (await freeMode(t, st.userId)) && (await autoAllowSite(t, { id: st.userId }, host)));
  if (allowed || auto) {
    if (addNote(st.repairs, n)) await tx(st, (t) => saveState(t, st));
    return false;
  }
  addNote(st.repairs, n);
  if (st.mode !== M.replay) { await tx(st, (t) => saveState(t, st)); return false; }
  await pauseRun(st, SKILL_MSG_TERMS.offSite(host), (t) => saveState(t, st), "RULE_STOP");
  void tx(st, (t) => autoCheckSite(t, { id: st.userId }, host)).catch((e: unknown) => logErr("site check", st.runId, e));
  return true;
}

/** A-41 gap: an autofill run on a government host with automation off goes to Prepare + check and pauses. */
async function govCheck(st: RunState) {
  // Hosts: the verified recipe's domains plus the tab's own host from the snapshot (X12), so a government page the
  // recipe does not name is caught too.
  // D-integ-review1 (H1): a government page alone owes nothing (a read-only skill, a login page passed): the owner's Submit is
  // owed when a live government page opens an owner-final gate (handToHuman) or the recipe holds one (gov.ts applyRunMode).
  const hosts = [...st.recipe.domains, ...(st.host ? [st.host] : [])];
  if (st.mode !== M.replay || runModeFor(hosts) === M.replay) return;
  st.mode = M.prepare; // in memory first: no act leaves after this snapshot (fail closed, before any await)
  const [run] = await tx(st, (t) => t.select({ status: runs.status }).from(runs).where(eq(runs.id, st.runId)));
  if (!run || isTerminal(run.status)) return;
  await pauseRun(st, "government portal with ORCHESH_GOV_AUTOMATION off: prepare mode (copy buttons, you type)", async (t) => setRunMode(t, st.runId, M.prepare), "RULE_STOP");
}

async function onSnapshot(st: RunState, raw: Record<string, unknown>) {
  const head = st.queue[0];
  const parsed = zSnapshotFrame.safeParse(raw);
  if (!parsed.success) {
    if (head?.result) settle(st, head, { ok: false, failure: "snapshot_failed" });
    return;
  }
  const { snapshot, epoch, host } = parsed.data;
  st.snap = snapshot;
  st.shot = parsed.data.shot;
  st.rawDoc = parsed.data.raw_doc === true;
  st.epoch = epoch;
  st.stale = false;
  st.host = host; // round 4: a snapshot without a host leaves the host unknown (free mode then asks), never an older one
  if (host && (await newSite(st, host))) {
    if (head?.result) settle(st, head, head.result, snapshot);
    return;
  }
  const govPending = govCheck(st); // sync part flips st.mode before any next act is built
  if (head?.result) settle(st, head, head.result, snapshot);
  else if (!head) kick(st);
  await govPending;

  if (st.noted.has(snapshot.page_sig)) {
    // Another session's run may have promoted text on this page since this run first saw it (also across a
    // reconnect, which keeps `noted`): the next `do` then carries the grown set.
    const grown = await staticSetIfGrown(snapshot.page_sig, st.staticSets.get(snapshot.page_sig)?.length ?? 0);
    if (grown) st.staticSets.set(snapshot.page_sig, grown);
    return;
  }
  st.noted.add(snapshot.page_sig);
  const { release, set } = await notePage(st.sessionId ?? st.runId, snapshot, st.valueHashes);
  st.staticSets.set(snapshot.page_sig, set);
  // Lane rules #9: a new page that shows a failure rule is the owner's outcome, not a portal release: no pause, no repair.
  if (st.rules?.failure.length) {
    const done = st.inFlight !== undefined || !!(await tx(st, (t) => resumePoint(t, st.runId))).confirmedStepId;
    const hit = ruleStopFor(st.rules, snapshot, done);
    if (hit) { if (!head && st.inFlight === undefined) await endIfRule(st, hit); return; }
  }
  const known = st.recipe.steps.some((s) => s.page === snapshot.page_sig || s.expect?.next_page === snapshot.page_sig);
  // CORE2-3 (RC-5): a format 4 recipe does not know its pages by signature: a new signature is no portal release.
  if (st.v4 || known || st.watched.has(snapshot.page_sig)) return;
  // `release` is true only the first time anyone sees this signature. A run that meets a changed recipe page someone
  // else's run already saw must pause too, so the recipe itself is asked as well.
  if (!release && !(await changedPage(st, snapshot))) return;
  // Portal release (docs/04 §3): new signature on a known path → watch mode: pause on this page.
  st.watched.add(snapshot.page_sig);
  const down = (t: Tx) => saveState(t, st);
  if (st.mode === M.replay) await pauseRun(st, "portal page changed (new page signature): check it, then resume", down, "PAGE_CHANGED");
  else await tx(st, down);
}

/**
 * Never-stuck: the extension refused an act on its own copy of the run's phase (paused, taken over, a human step) or of
 * a gate. The server's state decides: running with no open gate means the copy is old (a resume or continue it missed).
 * The copy is told (state_changed / gate_closed) and the run looks again after a growing pause; after STALE_MAX such
 * refusals with no act that ran, the owner gets a card. Before: "halt" stopped the loop quietly, the chat said working.
 */
const STALE_MAX = 3;
const STALE_TARGET_TRIES = 2;
async function staleCopy(st: RunState, failure: string): Promise<void> {
  const [r] = await tx(st, (t) => t.select({ status: runs.status }).from(runs).where(eq(runs.id, st.runId)));
  const [open] = await tx(st, (t) => t.select({ id: gateEvents.id }).from(gateEvents).where(and(eq(gateEvents.runId, st.runId), isNull(gateEvents.closedAt))).limit(1));
  if (!r || r.status !== S.running || open || states.get(st.runId) !== st) return; // a real hold: resume / continue polls again
  if (failure === "gate" && st.extGate) return; // the extension just announced this gate (onGate): it is real, never closed here (R4)
  st.staleRefusals = (st.staleRefusals ?? 0) + 1;
  sendToRun(st.runId, failure === "gate" ? { t: "gate_closed" } : { t: "state_changed", facts: ["phase"], phase: "running" });
  if (st.staleRefusals > STALE_MAX) {
    st.staleRefusals = 0;
    return pauseRun(st, `${failure === "gate" ? NEVER_STUCK_TERMS.blocker("gate", undefined) : NEVER_STUCK_TERMS.stalePhase} ${NEVER_STUCK_TERMS.next}`, undefined, "OPEN_FAILED");
  }
  setTimeout(() => poll(st, 0), Math.min(NO_PAGE_RETRY_MS * 2 ** (st.staleRefusals - 1), 10_000));
}

/** D-dialog1: the site's own boxes an act or an approved press opened go to the run's step log (kind, who, length; never the text). */
function noteDialogs(st: RunState, dialogs: Extract<InFrame, { t: "result" }>["dialogs"]) {
  if (!dialogs?.length) return;
  const stepId = st.current?.id ?? null;
  later("replay: site box", () => tx(st, async (t) => { for (const row of dialogTrail(dialogs, stepId)) await writeTrail(t, st.runId, st.userId, row); }));
}

function onResult(st: RunState, msg: Extract<InFrame, { t: "result" }>) {
  noteDialogs(st, msg.dialogs);
  const head = st.queue[0];
  if (!head || head.result) return;
  const parsed = msg.ok ? undefined : (zExecFailure.safeParse(msg.failure).data ?? "exec_error");
  if (parsed === "dialog") {
    // D-dialog1: the act opened the site's own question box (typed text): FINORCH never answers it. Stop quietly (the act is
    // not a failed step) and pause with plain words; the user's resume looks at the page again.
    head.result = { ok: false, failure: "halt" };
    settle(st, head, head.result);
    later("replay: site question box", () => pauseRun(st, PROMPT_PAUSE));
    return;
  }
  if (parsed && HELD.has(parsed)) later("replay: stale copy", () => staleCopy(st, parsed));
  // v3: a held extension (pause / take over) refused the act; it did not run. Stop quietly; resume polls again.
  const failure = parsed && HELD.has(parsed) ? "halt" : parsed;
  head.result = { ok: msg.ok, failure };
  if (parsed && NO_SNAPSHOT.has(parsed)) settle(st, head, head.result); // v3: no snapshot follows
}

/** The extension saw a gate on the page (CONTRACT.md "Gates") and now refuses every act until Continue. */
async function onGate(st: RunState, kind: HandoverKind) {
  st.extGate = kind;
  await st.loop; // the loop's own decision on this snapshot (confirm, recipe gate) is written first
  if (states.get(st.runId) !== st) return;
  const v = await view(st);
  if (isTerminal(v.rp.status)) return;
  // field_review: the review stop was just taken on this page. A gate the extension sees there (the submit page
  // always shows one) must not replace it; Resume opens the SUBMIT gate (steps()).
  if (v.rp.status === S.ready_to_submit) return;
  const step = v.step;
  const own = step && gateOf(st, step);
  // D-stop5: the Submit code just pressed at this saved step (the site is no stop) still shows (its answer is text on the same page):
  // the extension's gate for it is no hand-over; the step's own check goes on and the run ends or moves on.
  if (kind === G.SUBMIT && step && own === G.SUBMIT && freePressed(st, step.id) && !(await tx(st, (t) => submitStops(t, st)))) return;
  if (!own) {
    // A final-submit gate the saved steps do not mark: the field_review stop comes first (F-09).
    if (kind === G.SUBMIT && (await reviewStop(st, `page:${st.snap?.page_sig ?? "submit"}`))) return;
    if (step && st.snap) await noteChange(st, gateNote(step, st.snap.page_sig, kind));
    return handToHuman(st, kind, step?.id ?? null, { announce: false, ext: true });
  }
  // At a recipe gate step the recipe names the gate: the detector's first hit can be another kind (CAPTCHA on the
  // LOGIN page, EVC on the SUBMIT page). On another page it is not this step's gate (no step id), so Continue on it
  // does not confirm the step.
  const onPage = st.snap?.page_sig === step.page;
  await handToHuman(st, onPage ? own : kind, onPage ? step.id : null, { announce: false, ext: true });
}

async function onContinue(st: RunState, auto?: boolean) {
  const got = await tx(st, async (t) => {
    const [open] = await t.select({ stepId: gateEvents.stepId, kind: gateEvents.kind }).from(gateEvents)
      .where(and(eq(gateEvents.runId, st.runId), isNull(gateEvents.closedAt))).limit(1);
    // M10 I5 (D-hands2): the extension went on by itself: only a LOGIN / OTP / CAPTCHA gate (never SUBMIT / PAYMENT, D-108).
    if (auto && !mayAutoContinue(open?.kind)) return null;
    if (auto) await writeReplayCard(t, st.userId, st.sessionId, textCard(autoGoOnWords(open!.kind)));
    return { run: await closeGate(t, st.runId), stepId: open?.stepId };
  });
  if (!got) return;
  st.extGate = undefined;
  // D-rev11: the ack of an auto continue (the extension keeps its gate until it), before the `do` that poll sends.
  if (auto) sendToRun(st.runId, { t: "gate_closed" });
  const { run, stepId } = got;
  notify(st.runId, run.status);
  // The human may be on the next page already (the ARN page after the submit gate): ask with that page's set.
  // D-core2-5g: a SETUP cause marker is no step (the current step is tried again), as a gate without a step id.
  const next = pageAfterGate(st, (isSetupStep(stepId) ? null : stepId) ?? st.current?.id);
  if (next && !st.staticSets.has(next)) {
    const set = await staticSetIfGrown(next, 0);
    if (set) st.staticSets.set(next, set);
  }
  poll(st, 0, next); // CONTRACT: at least one `do` after Continue (the receipt capture, FX7.4), and a fresh snapshot to verify the page
}

/**
 * M12 J3: the extension's answer to an approved click on a replay. ok: one line (its own `continue` follows and
 * confirms the gate step). Not ok: nothing was clicked: the gate stays open and the same question is asked again.
 */
async function onApproved(st: RunState, ok: boolean) {
  await tx(st, async (t) => {
    const [g] = await t.select({ id: gateEvents.id, kind: gateEvents.kind, stepId: gateEvents.stepId }).from(gateEvents)
      .where(and(eq(gateEvents.runId, st.runId), isNull(gateEvents.closedAt))).limit(1);
    // D-stop (login by code): code's Login press did not land: the user presses Login (the gate stays open, its continue follows).
    if (g?.kind === G.LOGIN && st.loginPress?.gateId === g.id) {
      st.loginPress = undefined;
      await saveState(t, st);
      if (!ok) await writeReplayCard(t, st.userId, st.sessionId, filledLoginCard(st.runId, st.host ?? st.recipe.domains[0], false));
      return;
    }
    const target = g && mayApprove(g.kind) ? approveTargetOf(st.recipe.steps.find((s) => s.id === g.stepId)) : undefined;
    if (!g || !target) return;
    if (ok && g.stepId) markApproved(st.runId, g.stepId);
    // Panel spec 3 + 4: a carded press is said by its card once the page shows it done (confirm below); a covered one as before.
    if (ok) return (await gateCardOpen(t, st.runId, g.id)) ? undefined : writeReplayCard(t, st.userId, st.sessionId, textCard(clickedWords(target)));
    await endCover(t, st.runId); // EXT: the page is not as it was: the one Yes for the loop is over, every send asks again
    // D-stop5: code's own press (no stop here) did not land: no "Click Submit?" (the owner never asked to be asked); the step is
    // handed over with the reason, as any step the run could not do.
    if (g.kind === G.SUBMIT && g.stepId && freePressed(st, g.stepId) && !(await submitStops(t, st))) {
      return writeReplayCard(t, st.userId, st.sessionId, yourTurnCard(st.runId, stepNoOf(st, g.stepId), G.BLOCKED, st.recipe.steps.find((s) => s.id === g.stepId)?.intent, lookAgainLine(target)));
    }
    await settleGateCards(t, st.runId, "cancelled"); // panel spec 3: the pressed card is cancelled in place; a new card follows
    await writeReplayCard(t, st.userId, st.sessionId, textCard(reaskWords(target)));
    if (g.stepId && st.v4 && st.snap) { st.approveSig = st.snap.page_sig; await saveState(t, st); } // the card is for the page as it is now
    const c = await replayGateCard(t, st, g.id, g.stepId, target);
    sendToRun(st.runId, c.draft ? { t: "gate", gate: g.kind as HandoverKind, gate_id: g.id, draft: true } : { t: "gate", gate: g.kind as HandoverKind, gate_id: g.id, approve: true }); // D-core2-2d: asked again
  }).catch((e: unknown) => logErr("approved", st.runId, e));
}

function onFrame(runId: string, msg: InFrame, raw: Record<string, unknown>) {
  const st = states.get(runId);
  if (!st) return;
  // result / snapshot touch the reply queue synchronously, so frame order is kept.
  if (msg.t === "result") return onResult(st, msg);
  if (msg.t === "snapshot") return onSnapshot(st, raw);
  if (msg.t === "approved") {
    noteDialogs(st, msg.dialogs); // D-dialog1: the approved press's box (the user's Yes covers its OK)
    return onApproved(st, msg.ok);
  } // M12 J3: never a continue (the extension sends that itself)
  if (msg.t === "secret_filled") return onLoginFilled(st, msg.ok); // D-stop: the replay's login fill answered (never a continue)
  // A Continue right behind a gate frame must close that gate, not race it.
  const kind = msg.t === "gate" ? msg.gate : undefined;
  if (!kind) st.stale = true; // at once: a decision the loop is making on the old snapshot must not open a gate
  const auto = msg.t === "continue" && msg.auto === true;
  const turn = (st.human ?? Promise.resolve()).then(() => (kind ? onGate(st, kind) : onContinue(st, auto)));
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

/**
 * Never-stuck (ws/act-guard.ts): the guard stopped this run (a repeated act, no progress, the watchdog). Its acts are
 * blocked already (the loop reads that as "halt" and stops quietly); here the run waits for the owner with a card that
 * says what it tried and what blocked it (SETUP wait: done = try again, as for a page FINORCH could not open).
 */
setTripHandler("loop", async (runId, trip) => {
  const st = states.get(runId);
  if (!st) return releaseTrip(runId); // not driven here: no card can be posted, so no stop is kept
  failAll(st, "halt");
  await st.loop;
  const [r] = await tx(st, (t) => t.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)));
  if (!r || isTerminal(r.status)) return;
  if (r.status !== S.running) return holdTrip(runId); // a card is up already: the owner's answer lifts the stop
  await pauseRun(st, trip.lines.join(" "), undefined, "OPEN_FAILED");
});

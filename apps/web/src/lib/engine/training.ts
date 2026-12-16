/**
 * FX5.2 Training loop (plan/TRAINING_LOOP.md §2, F-02): the AI DOES the task in the user's tab, one act at a time,
 * and every act that works is saved at once as a skill step. Code owns the loop (R7):
 *
 *   snapshot -> gate detector -> explorer (one act) -> validate -> do -> result + snapshot -> expect check
 *     ok   -> save step (FX5.4) -> progress -> next
 *     fail -> retry with last_error (max 3) -> human step (FX5.5)
 *     ASK  -> missing_data card, run waits, valuesProvided() resumes
 *     GATE -> your_turn, run waiting_human, AI off until continue (FX7.1), gate step saved
 *     DONE -> verify the page -> tidy -> draft skill -> save_subagent card (FX5.6)
 *
 * State: everything a restart must not lose is in `runs.loop_state.training` (TrainingLoopState), written in the same
 * transaction as the step row it goes with. The socket-bound part (last snapshot, reply timer) lives here in memory;
 * after a server or service-worker restart the extension reconnects, onOpen re-reads the state and goes on from the
 * last saved step (an act that was in flight is never assumed done: the AI is told and looks at the page again).
 *
 * Frames arrive through the gateway (zClientFrame checked) and are handled one at a time per run (a promise chain).
 * Every DB access runs under RLS as the run's owner (withUser). PRIVACY (R2, R3): the AI gets names, labels and
 * value-blind snapshots; the one value of a TYPE / SELECT is read at send time (readValueForTyping), put in the `do`
 * frame's `value` extra once, and dropped; it is never logged, stored in a step or sent to the AI. Gates are never
 * automated (R4): a gate control or a gate page always goes to the user.
 */
import { AiError, scanPii, scrubPageText } from "@orchesh/ai-proxy";
import {
  and, anyValueCheck, closeGate, eq, gateEvents, inArray, isNull, isTerminal, openGate, recordSavedStep, runs, transition,
  updateTraining, withUser,
  type RunLoopState, type TrainingLoopState, type Tx,
  runValueHashes, runFileSlots, detachStepFiles, dbNowMs,
} from "@orchesh/db";
import {
  isSecretName, labelOfName, sameRegistrableSite, sameSite, statusNotLanded, mayApprove, mayAutoContinue, secretNameFor, usernameNameFor, zCheck, zRunAct, zRunStatus, type Check, type ControlAction, type GateKind, type HandoverKind, type ManualStep,
  type RecipeStep, type RuleVerdict, type RunStatus,
  SKILL_MSG_TERMS, CONTROL_TERMS, SEND_TERMS, NEVER_STUCK_TERMS, CHOICE_TERMS, factVersion
} from "@orchesh/shared";
import { botWallAgainMessage, botWallMessage, botWallOf, playbackRefusedMessage, playbackRefusedOf, diffSnapshots, verifyingPageOf, editBlockMessage, editBlockOf, findLoginControl, findSendControl, scanGates, siteErrorPageOf, textHash, urlPattern, withoutSessionText, type DetectedGate, type GateScan, type SnapEl, type Snapshot } from "@orchesh/snapshot";
import { appDb, dbFor } from "../db";
import { auditAs } from "../audit";
import { later } from "../later";
import { govOrUnknownHosts, isGovHost, isPayHost, modeForHosts } from "../gov";
import { freeMode, FREE_ACTOR, LOGIN_DETAIL, STOP_DETAIL, stopFinalOf } from "../policy";
import { mustStop, orderNamesFinal } from "../stop-policy";
import { autoAllowSite } from "../rules";
import { controlRun, onRunStatus, runStatusChanged } from "../runs";
import { askForSiteRule, hostState } from "../site-check";
import { resolveOrderSite } from "../order-site";
import { CLOSE, closeRun, sendToRun, setTrainingHandler, type TrainingInFrame } from "../ws/gateway";
import { holdTrip, noteProgress, releaseTrip, setTripHandler } from "../ws/act-guard";
import { appendRunCard, runErrorCard as errorCard, sameTurnCard } from "./replay-cards";
import { cleanLabel, copyOrderValue, fillFromOrder, orderEmailAlias, orderHidKind, reapplyOrderValues, type ValueRole } from "../order-values";
import { textCard } from "../orchestrator-chat";
import { allowedHosts, explore, runTokenCap, sessionValueTags, tidy } from "./explorer";
import { isGatePage } from "../ai/shot";
import { checkEffect, qualityPlan } from "./quality";
import { researchTask } from "../research/research";
import { webNotes } from "../research/notes";
import { shotIds } from "../ai/shot";
import { leanShots, oneCallSteps, qualityFirst } from "../policy";
import { doneLookAllowed, shotNeededForExplore, tableThin } from "./shot-policy";
import { badIndex, badIndexNote } from "./index-check";
import { knownStartSig, noteStartSig, startPath, tabIsOnStartPage } from "./start-reload";
import { startCheck, takeVerdict, wakeIfHeld, type PendingCheck } from "./step-check";
import { filesNote } from "../evidence-download";
import type { ExploreAct } from "./explore-schema";
import { writeDraft } from "./finish";
import { NO_SNAPSHOT, zExecFailure, zSnapshot, zSnapshotFrame } from "./frames";
import { stepLabel } from "../step-label";
import { addAskedValue, runValueInfo, runValueNames, sessionFileNames } from "../sessions";
import { fileSlotNames, hasFileSlot } from "../file-slots";
import { manualUploadSlot, memoCheck, slotGuard, slotHoldsValue } from "../file-slot-name";
import {
  actionStep, actKey, approveStep, checkSavedSteps, clickEffect, collapseRepeats, isSearchSubmit, expectOf, expectPasses, gateStep, isStepGate, labelsOf, manualIntent,
  approveTargetFor, manualLabels, nameFrom, stepIdOf, skillFilesOf,
} from "./step-saver";
import { seenOf } from "./seen";
import { VALUE_TTL_MS, loginCtxFor, loginUserToType, valueToType } from "./swapin";
import { actionableCount, cantReadCard, finalIntent, loadDecision, LOAD_BACKOFF_MS, LOAD_MIN_CONTROLS, repeatNote, siteErrorMessage, siteErrorStop, verifyWallStop, snapRefusedNext, SNAP_REFUSED_MESSAGE, stuckGrace, STUCK_GRACE_NOTE } from "./guard";
import { ladderKey, nextClickRung, searchBox, nextStuckRung, reaskNote, startsWithOnlyRows, STUCK_REASK_NOTE, type Failed } from "./ladder";
import { ORDER_CHOICES_NOTE, unchosenOrderChoices } from "./order-choices";
import { pickPopupClose, POPUP_IGNORE_NOTE, POPUP_STEP, popupClosedNote, type PopupMode } from "./popup";
import { MAX_BATCH, chooseAsSelect } from "./explore-schema";
import { openQuestion } from "../open-question";
import { extractOnce } from "../extract/step";
import { EXTRACT_LOST_MAX } from "./extract-limits";
import { setOrderAction } from "../order-action";
import { withExtract } from "../extract/goal";
import { planKnown } from "../skills/goal";
import { gatewayExtractPort } from "../ws/extract-port";
import "../task-end"; // M3 D1: a run that ends marks its chat's task done
import {
  cleanHint, guideWithHints, hintHasSecret, hintHasValue, hintOkOnSecretPage, hintWithNames, keepHint, pageHasSecret, reopenHint, ruleAskDue, steerState, steerWay, takeHint,
  type SteerState, type SteerWay,
} from "./hints";
import { doneIntent, humanDoneStep, NO_CHANGE_WORDS, pageChanged, pageMark } from "./human-done";
import { autoGoOnWords, handoffChatLine, handoffWords } from "@/components/templates/handoff";
import { waitingWhat } from "@/components/templates/waiting";
import { setupLines, setupStep, waitKind, type SetupOpts } from "./wait-kind";
import { afterGate } from "./gate-check";
import type { TemplateCardValue } from "@/components/templates/parse";
import { failureClass, knownPageLook, snapFailStep } from "./snap-fail";
import { keepRule } from "../memory/server";
import { endPageOf, noteEndPage, withAnswer } from "../brain/end-page";
import { SUBMIT_ANSWERED_NOTE, answeredLast, answeredOnPage, resultLooksDone, textRows } from "./submit-answer";
import { MESSAGE_NEVER_TYPED_NOTE, messageNeverTyped, ORDER_MESSAGE_COPIED_NOTE, ORDER_VALUES_UNTYPED_NOTE, orderMessageFor, untypedOrderValues } from "./ask-order";
import { brainEventLater } from "../brain/events";
import { planDoneAfter, planDoneAfterAct } from "../brain/plan";
import { ruleAskWords, siteKey } from "../memory/memory";
import { approveCard, clickedWords, controlWords, filledLoginCard, lookAgainWords, passwordLabel, pressedLoginCard, reaskWords } from "./hands-cards";
import { pageHost, secretSaveOk } from "./hands-rules";
import { noteWall, recentWall } from "./recent-walls";
import { PM_USERNAME_NAME, hasPmSource, loginPassword, noteLoginTyped, type PmRunner } from "../pwmgr/source";
import { planOf, planWaitOf, progressFrame, type ProgressStep } from "./progress-frame";
import { handSeenOf, handSent, messageLeftInBox, refreshSeen } from "./hand-send";
import { isSearchBox, isValueOf, normaliseSteps, PAGES_MAX, pageSeen, markFacts, savedLabel, searchBoxOf, searchFirst, searchItemName, searchNameFrom, tagsOfRun, toFormat4 } from "./learn-v4";
import { asPost, checkPost, listTargetOf, POST_POLL_MS, templateOf, type Post, type PostResult } from "@orchesh/resolver";
import { paramHashes } from "./replay-v4";
import { strictMatch } from "@orchesh/resolver";
import { loopSendOk, mergeExtend, nextExtendStep, extendSaved } from "./extend";
import { coverNames, coverWords, endCover, takeCover } from "./cover";
import { endExtend } from "./finish";
import { approveCheck } from "./approve";
import { writeGateCard, writeUserStepCard } from "./gate-card-write";
import { draftNames, isDraftGate, isUserStepKind, userStepFacts } from "./gate-cards";
import { settleGateCards } from "../cards/gate-card-state";
import { pickSendControl } from "./send-pick";
import { approveTargetOf, isChoiceControl } from "./step-saver";
import { fileArrived } from "./step-file";
import { learnSaved } from "../skills/step-learn";
import { AI_CREDIT_TERMS, siteEditBlockPhrases, zRecipe, type ExtractionMap } from "@orchesh/shared";
import { bindHash, chatOfRun, loadVerifiedSkill, notePmValue, runValueTags } from "@orchesh/db";
import { fillChecked, searchTemplateFor } from "./search-template"; // D-core3-b5
import { LocatorCache, SEARCH_INTENT } from "./locator-cache"; // D-core3-b5
import { trailOfStep, writeTrail } from "./trail-hook"; // lane rules #11
import { dialogExplorerNote, dialogTrail, PROMPT_INTENT, PROMPT_LINES, promptLeft } from "./site-dialog"; // D-dialog1

const S = zRunStatus.enum;
/** TRAINING_LOOP §2: the per-run step cap (acts sent, working or not). The token cap (runTokenCap) is the other brake. */
const MAX_ACTS = 60;
/** Loop guard: acts remembered, and how long a "you already did this" note stays armed (in acts). */
const RECENT_KEEP = 4;
const MAX_TRIES = 3;
/** One `do` reply (result + snapshot) must arrive within this, else the act counts as lost. */
const REPLY_MS = 45_000;
/** A click whose address changed over an unchanged page is looked at again this many times, RELOOK_MS apart, before it is judged. */
const MAX_RELOOKS = 2;
const RELOOK_MS = 600; // C3: the extension's own settle (page/ready.ts, 3 s cap after a navigation) covers the rest; was 1500
const NO_PAGE_RETRY_MS = 3_000;
/** D-99: while the run tab is on an outside page (sign-in, payment), a `do WAIT` this often; no AI call. */
// shortcut: the server polls with do WAIT every 3 s while the tab is away — upgrade: the extension sends a `back` frame from tabs.onUpdated when the run tab returns to an allowed host
const AWAY_POLL_MS = 3_000;
/** B3: explorer calls in a row on the same page with no saved step; then the human step, no more AI calls. */
const MAX_IDLE_CALLS = 4;

interface Live {
  /**
   * D-stop5: the last Send / Submit code pressed by the stop list (no card): its page and the saved step count then. The same page
   * with no step saved since but that press is never pressed again (no double send) and never asked: the explorer reads the page.
   */
  freePressed?: { sig: string; steps: number };
  /** Q6: the newest snapshot's screenshot frame, UNCHECKED and in memory only (explore() / quality.ts run acceptShot on it). */
  shot?: unknown;
  /** Q6: looks asked for a screenshot before this explorer call (at most 2), and whether the look in flight is one (it keeps `changedFrom`). */
  shotTries?: number;
  shotLook?: boolean;
  /** Lean tab: a DONE the explorer answered, held while the end-of-task look (with a masked screenshot) is asked; and the page it was asked for. */
  doneAct?: ExploreAct;
  doneShotFor?: string;
  /** Lean tab: the step check (Opus) of the last saved step, running while the next explorer call runs (see holdForCheck). */
  pendingCheck?: PendingCheck;
  /** Lean tab: this run's start page was remembered (start-reload.ts). */
  startNoted?: boolean;
  /** Lean tab: the last act was held back by a failed step check (sendWake wakes the run; advance clears it). */
  heldNo?: boolean;
  /** Lean tab: end-of-task looks asked in this run (at most DONE_LOOKS_MAX, shot-policy.ts). */
  doneLooks?: number;
  /** Q2: the plan call was made for this connection (once). */
  planTried?: boolean;
  /** D-fastA: the saved-step count at the explorer's last bad element index (a second one at the same count goes to the owner). */
  badIndexAt?: number;
  /** D-fastA: the next explorer call is the one re-ask after a bad index: the full table (and, as a failed try, a screenshot). */
  indexReask?: boolean;
  /** Live run 8 (video-play-l2): the step count when a page first said its video does not play (NO_PLAY_NOTE given). */
  noPlayAt?: number;
  /**
   * Live run 10 (video-play-l3): fresh looks (new snapshots) that said so with no new step since `noPlayAt`, and the last one counted.
   * The server has no query string (url_path is value-blind), so a Mix moving on by itself shows as new looks of /watch.
   */
  noPlayLooks?: number;
  noPlaySeen?: Snapshot;
  /** Live run 5: the explorer was told once that the owner attached a file for this work (askAttached). */
  fileNudged?: boolean;
  /** Live run 9 (msg-send-l3): asked names already sent back once because the order's person / message were untyped (ask-order.ts). */
  orderNudged?: Set<string>;
  /** Live run 7 (video-play): the explorer was sent back once from a playlist / Mix link (PLAYLIST_NOTE). */
  playlistNudged?: boolean;
  /** Live run 7 (video-play): a DONE was refused once because no heading held the played item (the next DONE goes to the final check). */
  playChecked?: boolean;
  /** Live run 7 (repo-file): the saved-step count at code's own DONE look after the plan was all ticked (once per count). */
  probedAt?: number;
  /** Live run 7: code's own DONE act (planDoneProbe) while it is decided: its refusals are no failed try. */
  probeAct?: ExploreAct;
  runId: string;
  userId: string;
  sessionId: string;
  goal: string;
  snap?: Snapshot;
  epoch?: number;
  /** Snapshot the in-flight act was resolved on (the expect check's `before`). */
  before?: Snapshot;
  /** The page before the last act that ran, while `snap` is the page right after it (what that act changed). */
  changedFrom?: Snapshot;
  /**
   * Live run 5 (drag-drop): the last act was a DRAG the browser saw change the page. The items' own text is value-blind (two
   * `<para len=1> draggable` rows before and after a swap), so the table said "nothing on the page changed" and the explorer
   * kept trying to "confirm boxes swapped" until the user was asked. The next explorer call gets the code fact instead.
   */
  dropped?: boolean;
  /**
   * Live run 6 (drag-drop-l1/l2/l3): told nothing, the explorer tried to "read first box label" (the plan's own "check that the
   * boxes swapped" item) 3 times until the user was asked, though the tab already showed B | A. The drop fact stays, with no
   * "nothing changed" line, on every explorer call until a new step is saved or another act works: the saved step count.
   */
  dropSteps?: number;
  /** Result of the in-flight act, waiting for its snapshot. */
  result?: { ok: boolean; failure?: string; check?: Check };
  /** Extra looks taken for the in-flight click (the page was not settled). */
  relooks?: number;
  timer?: ReturnType<typeof setTimeout>;
  /** D-99: next WAIT while the run tab is away. */
  awayTimer?: ReturnType<typeof setTimeout>;
  /** Never-stuck: looks at the away tab since the run went away (the poll backs off with it). */
  awayPolls?: number;
  /** `do` frames sent on this socket and not answered yet, in order: results come back in the same order. */
  sent: ("wait" | "act")[];
  chain: Promise<void>;
  /** The extension has no tab for the run yet (WAIT answered no_page): the explorer starts with OPEN, no snapshot. */
  noPage?: boolean;
  /** Failed snapshot WAITs before the first snapshot (the start page did not load: down, or the site blocks the browser). */
  snapFails?: number;
  /** Live run 10 (weather): failed looks in a row while the run holds the page it read before (knownPageLook). */
  knownLookFails?: number;
  /** The extra fields of the last look asked (a screenshot request), so a failed look is asked again the same way. */
  lookExtra?: Record<string, unknown>;
  // shortcut: the extraction guard is per connection, in memory — upgrade: keep the tried names in loop_state.training
  /** Value names already looked for in the order on this connection (one extraction call per ASK batch, F cost guard). */
  orderTried?: Set<string>;
  /** 9 Dec: the op of the last act sent since the last snapshot (a page that left the site after a CLICK / TYPE is no site redirect). */
  lastActOp?: string;
  /** Run 4: times this run took its tab back after its own act led it off the site (bounded by OFFSITE_BACK_MAX). */
  offsiteBacks?: number;
  /** Run 4: why the run took its tab back, for the next explorer turn (the back OPEN's own settle clears tr.lastError). */
  backNote?: string;
  /** D-dialog1: the site's own box after the last act was answered by FINORCH (OK): the next explorer turn is told once. */
  dialogNote?: string;
  /** Host of the run tab from the last snapshot (B2: an OPEN of the page the tab is already on is not sent). */
  host?: string;
  /** CORE2-4: looks taken for the in-flight act's (or the closed gate's) postcondition (POST_POLL_MS, ~5 s). */
  polls?: number;
  /** CORE2-4: the in-flight act's postcondition on the last look (settleAct reads it). */
  postVerdict?: PostResult;
  /** CORE3-A2: the act decide() is about to send is a rung of the retry ladder. */
  rung?: boolean;
  /** D-core3-b5: the same-run locator cache (in memory) and the key of the act in flight (page_sig + the plan item it works on). */
  locate?: LocatorCache;
  loc?: { sig: string; intent: string; cached?: boolean };
  /** The act decide() is about to send came from the cache (it is not remembered again). */
  fromCache?: boolean;
  /** D-core3-b5: code already tried the site's direct search address once in this run. */
  directTried?: boolean;
  /** D-core3-b5b: the act decide() is about to send is the direct search code made (the only act that may go as a direct OPEN). */
  directAct?: boolean;
  /** CORE3-B5 (7): the act decide() is about to send is the explorer's own (a run with no plan can still go direct on a search box). */
  ownAct?: boolean;
  /** CORE3-B5 (8): HTTP status of the tab's main document in the newest snapshot (absent: the extension did not send one). */
  status?: number;
  /** Live run 5: the newest snapshot is of a raw JSON / text document (a form echo service's answer): loaded, with no controls. */
  rawDoc?: boolean;
  /** Live run 6: refused snapshot frames in a row (guard.ts snapRefusedNext). */
  refusedSnaps?: number;
  /** The template's host while a direct OPEN is in flight (names the site in messages; never the filled address). */
  directSent?: { id: string; host: string; path: string; sig: string };
  /** The tag of a direct search that did not land on the site's own results address: code types it itself (see advance). */
  directRetry?: string;
  directRetryOpened?: boolean;
  /** D-core3-lows: the page_sig of the page the search box was found on (where the direct OPEN was sent from). The saved TYPE of the retry keeps it. */
  directRetrySig?: string;
  /** The retry TYPE is in flight: settleAct saves it with `directRetrySig`. */
  retryBox?: string;
  /** A direct OPEN failed in this run: every search is typed from now on. */
  directFailed?: boolean;
  /** The user's hints when the cache rows were stored: a new hint empties the cache. */
  locHints?: string;
  /** EXT: the act decide() is about to send is a saved step of the skill an extend run plays (code's own act: no loop guard). */
  prefix?: boolean;
  /** D-pop7b: the act decide() is about to send is code's own press that closes an ordinary pop-up (popup.ts); its note for the explorer. */
  popup?: boolean;
  popupNote?: string;
  /** D-pop7b: pop-up closes already tried (page_sig + control), so one control is never pressed twice on a page. */
  popupTried?: Set<string>;
  /** D-pop7b: the address `popupTried` is for, and the presses made in this run (POPUP_MAX). */
  popupPath?: string;
  popupPresses?: number;
  /** D-pop7b: the explorer was told once that a pop-up is no reason to stop (then the owner is asked as before). */
  popupIgnored?: boolean;
  /** D-pop7b: the last act failed because another element covered its target (the extension's "occluded"). */
  occluded?: boolean;
  /** D-pop7c: the page on which a Submit was sent back because options the order names were not chosen (once per page). */
  choicesNudged?: string;
}

const g = globalThis as unknown as { orcheshTraining?: Map<string, Live> };
const lives = (g.orcheshTraining ??= new Map());

const db = <T>(l: { userId: string }, fn: (t: Tx) => Promise<T>) => withUser(appDb(), l.userId, fn);
/** #12: the password-manager lookup's own short transactions (the manager is asked between them, never inside one). */
const pmRun = (l: { userId: string }): PmRunner => (fn) => db(l, fn);
/** #12: the page a login value is for (the host decides the match; the path helps a manager's own URL filter). */
/** #12 (D-cc1): the login context when a password manager is connected (null: the vault path exactly as before). */
const loginCtxOf = (l: Live, host: string, snap: Snapshot | undefined) => loginCtxFor(pmRun(l), { runId: l.runId }, host, snap?.url_path);
const logErr = (what: string, runId: string, e: unknown) =>
  console.error(`training: ${what} failed for run ${runId}:`, e instanceof Error ? e.name : "error"); // never a value or frame

/** Runs `fn` after everything queued for the run (frames are handled one at a time, in order). */
function enqueue(l: Live, what: string, fn: () => Promise<void>) {
  l.chain = l.chain.then(fn).catch((e: unknown) => logErr(what, l.runId, e));
  return l.chain;
}

/** R11 (one reader, lib/gov.ts): may training act on this host? A government portal only with the switch on `fill`. */
const trainingMay = (host: string) => modeForHosts([host], "training") === "training"; // D-free (8 Dec): free mode never changes R12

/** Bare host of an http(s) URL the extension may open (CONTRACT §5.1 OPEN checks), else null. */
export function openHost(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.username || u.password) return null;
    const host = u.hostname.toLowerCase();
    if (u.protocol === "https:" || (u.protocol === "http:" && host === "localhost")) return host;
  } catch { /* not a URL */ }
  return null;
}

// ── Reading the run ────────────────────────────────────────────────────────

async function load(runId: string): Promise<Live | null> {
  // The gateway authenticated the socket for this run; its owner is looked up once on the jobs pool (A-36 pattern),
  // everything after runs under RLS as that owner.
  const [owner] = await dbFor("JOBS_DATABASE_URL").select({ userId: runs.userId }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!owner) return null;
  const run = await withUser(appDb(), owner.userId, async (t) =>
    (await t.select({ status: runs.status, mode: runs.mode, goal: runs.goal, sessionId: runs.sessionId, ls: runs.loopState }).from(runs).where(eq(runs.id, runId)))[0]);
  if (!run || run.mode !== "training" || isTerminal(run.status) || !run.ls.training) return null;
  return { runId, userId: owner.userId, sessionId: run.sessionId, goal: run.goal ?? "", sent: [], chain: Promise.resolve() };
}

async function current(l: Live) {
  return db(l, async (t) => {
    const [r] = await t.select({ status: runs.status, ls: runs.loopState }).from(runs).where(eq(runs.id, l.runId));
    const [open] = await t.select({ kind: gateEvents.kind }).from(gateEvents)
      .where(and(eq(gateEvents.runId, l.runId), isNull(gateEvents.closedAt))).limit(1);
    return r?.ls.training ? { status: r.status, ls: r.ls, tr: r.ls.training, openGate: open?.kind ?? null } : null;
  });
}

/** Moves the run to `to` when it is not there yet and the move is legal; tells the listeners after commit. */
async function moveTo(l: Live, t: Tx, to: (typeof S)[keyof typeof S]) {
  const [r] = await t.select({ status: runs.status }).from(runs).where(eq(runs.id, l.runId));
  if (!r || r.status === to || isTerminal(r.status)) return;
  if (r.status === S.queued && to !== S.running) await transition(t, l.runId, S.running);
  await transition(t, l.runId, to);
}

const notify = (l: Live) => db(l, async (t) => (await t.select({ status: runs.status }).from(runs).where(eq(runs.id, l.runId)))[0]?.status)
  .then((s) => { if (s && s !== S.running) runStatusChanged(l.runId, s); });

// ── Frames to the extension ────────────────────────────────────────────────

export { progressFrame };

/** Side panel text for a run that waits for values in the chat (no gate frame: the tab is not the user's turn). */
const WAITING_FOR_DATA = "waiting for data in the chat";

function sendProgress(l: Live, cur: { tr: TrainingLoopState; ls: RunLoopState; status: string; openGate: string | null }) {
  const tr = cur.tr;
  const current: ProgressStep | undefined = tr.inFlight ? { intent: tr.inFlight.reason, state: "working", method: "ai" }
    : tr.phase === "ask" ? { intent: WAITING_FOR_DATA, state: "next_gate" }
    : tr.phase === "rule" ? { intent: `waiting for your choice on ${tr.rule ?? "the new site"} in the chat`, state: "next_gate" }
    : tr.phase === "away" ? { intent: `your turn on ${tr.away?.host || "the outside page"}; I go on when the tab is back`, state: "next_gate" }
    : undefined;
  // Panel feature 5: the plan as a checklist; its ticks are planDone's (tab checks), never the model's words.
  const plan = planOf(cur.ls, planWaitOf({ status: cur.status, openGate: cur.openGate, phase: tr.phase, held: tr.held, stuck: tr.stuck }));
  sendToRun(l.runId, progressFrame(tr.steps, current, plan));
}

/** `do` WAIT 0: the extension answers with result + a fresh snapshot (no act runs). */
function askSnapshot(l: Live, waitMs = 0, extra: Record<string, unknown> = {}) {
  l.lookExtra = extra; // live run 10: a look that fails is asked again as it was (a screenshot look stays one)
  if (sendToRun(l.runId, { t: "do", act: { op: "WAIT", reason: "snapshot" }, value_ttl_ms: VALUE_TTL_MS }, { wait_ms: waitMs, ...extra })) l.sent.push("wait");
}

// ── Cards ──────────────────────────────────────────────────────────────────

const CHECKPOINT: Record<string, string> = { AADHAAR: "AADHAAR_OTP", GSK: "GSK_VISIT" };
const checkpointOf = (k: string) =>
  (["LOGIN", "CAPTCHA", "OTP", "DSC", "EVC", "PAYMENT", "SUBMIT"].includes(k) ? k : CHECKPOINT[k] ?? "OTHER");

const yourTurnCard = (runId: string, stepNo: number, kind: string, instructions: string[]) =>
  ({ t: "your_turn" as const, v: 1, data: { runId, stepNo, kind: checkpointOf(kind), instructions: instructions.map((i) => i.slice(0, 120)).slice(0, 6) } });

/** missing_data item type from a name (`file.x` -> file; validator word -> its type; else text). */
function missingType(name: string): string {
  if (name.startsWith("file.")) return "file";
  if (isSecretName(name)) return "password"; // M12 J4: masked input, never shown back
  const last = name.split(/[._]/).pop() ?? "";
  const map: Record<string, string> = { pan: "pan", gstin: "gstin", ifsc: "ifsc", tan: "tan", cin: "cin", din: "din", pin: "pincode", pincode: "pincode", email: "email", mobile: "phone", phone: "phone", date: "date", dob: "date" };
  return map[last] ?? "text";
}

const GATE_CONTROLS = new Set(["button", "link", "tab", "checkbox", "radio", "textbox", "combobox", "file"]);
/**
 * Dev log: why the detector opened a gate. One line per control that shows it: role + label (interface text, clipped
 * to 60); a secret field or a field without a kept label is named by role only. Never a value (fields carry none).
 */
function logGate(runId: string, snap: Snapshot, gate: DetectedGate) {
  for (const id of gate.elementIds) {
    const el = snap.els[id];
    if (!el || !GATE_CONTROLS.has(el.role)) continue;
    const label = el.secret || el.label === undefined ? "" : el.label.replace(/\s+/g, " ").slice(0, 60);
    console.log(`gate: run ${runId} kind ${gate.kind} by ${el.role}${el.icon ? " (icon)" : ""}${el.layer ? " (dialog)" : ""} "${label}"`);
  }
}

const plain = (intent: string) => `"${intent.slice(0, 80)}"`;

// ── The explore turn ───────────────────────────────────────────────────────

/**
 * Lean tab: `send` for the callers that go on as if an act was sent (they return, and the act's own result wakes the run). When
 * the act was held back by a failed step check nothing is in flight, so the run is woken with a fresh look here.
 */
async function sendWake(...a: Parameters<typeof send>): Promise<"again" | "done"> {
  const r = await send(...a);
  wakeIfHeld(a[0], r, () => askSnapshot(a[0]));
  return r;
}

/** The next thing to do for the run, after a fresh snapshot (or after a state change that may let it go on). */
async function advance(l: Live): Promise<void> {
  for (let guard = 0; guard < MAX_TRIES + 2; guard++) {
    l.heldNo = undefined;
    const cur = await current(l);
    if (!cur || isTerminal(cur.status)) return;
    const { tr, status } = cur;
    if (tr.phase !== "explore" || tr.held || tr.inFlight || cur.openGate) return;
    if (status === S.paused || status === S.ready_to_submit) return;
    const snap = l.snap;
    if (!snap && !l.noPage) return askSnapshot(l);
    // Run 4 (live, a video site: "Sign in to confirm you’re not a bot"): the site refuses automated browsing. Plain words and a stop, no
    // explorer call (it would press "Sign in" or hand the user "the next step"); never a try at the check. A page whose own gate
    // scan shows a gate (a CAPTCHA box) is that gate's, the user's, as always.
    const refusal = snap ? botWallRefusal(l, snap) : undefined;
    if (refusal) return siteRefused(l, refusal);
    // Live run 8 (video-play-l2): the asked song's plain result said "Video unavailable", and so did every video the site moved on to;
    // the run searched and clicked again for 8 minutes. The first such page: a note (try another plain result once). A page that
    // still or again says so after a later step: the site does not play videos to this browser, said plainly, and a stop.
    if (snap && playbackRefusedOf(snap)) {
      const n = tr.steps.length;
      // Live run 10 (video-play-l3): a video site's mix moves on to the next (unavailable) video by itself, with no step of the run;
      // another video's page that says so is the second one too, so the run stops there instead of waiting on the site.
      if (l.noPlayAt !== undefined && n === l.noPlayAt && l.noPlaySeen !== snap) { l.noPlaySeen = snap; l.noPlayLooks = (l.noPlayLooks ?? 0) + 1; }
      if (l.noPlayAt !== undefined && (n > l.noPlayAt || (l.noPlayLooks ?? 0) >= NO_PLAY_LOOKS)) {
        return siteRefused(l, { kind: "no_playback", why: "unavailable", message: playbackRefusedMessage(pageHost(l.host) ?? l.host ?? "This site") });
      }
      if (l.noPlayAt === undefined) {
        l.noPlayAt = n;
        l.noPlaySeen = snap;
        l.noPlayLooks = 1;
        await db(l, (t) => updateTraining(t, l.runId, (x) => { x.lastError = NO_PLAY_NOTE; }));
        continue; // read the run again: the explorer is asked with the note
      }
    }
    // Live run 5: a refusal said earlier (the user pressed resume and the page moved on) is no reason for a later stop.
    if (tr.refused) await db(l, (t) => updateTraining(t, l.runId, (x) => { x.refused = undefined; }));

    // CORE2-3 (RC-4): every learning run starts from its start page in a fresh state ("the chat is already open" in the
    // tab must not cut search and open out of the saved steps): the start page is reloaded once, before the first act.
    if (snap && !tr.reset) {
      // Lean tab: a tab that is already on the start page (same host and path) and loaded (the page shows its controls, the
      // document answered) is NOT reloaded: the reload cost ~34 s on a chat web app and rebuilt a heavy app for nothing.
      // A tab on another page of the site, or still loading, is reloaded as before.
      const onStart = tabIsOnStartPage({ startUrl: tr.startUrl, startHost: tr.startUrl ? openHost(tr.startUrl) : null, tabHost: l.host, urlPath: snap.url_path, controls: actionableCount(snap), minControls: LOAD_MIN_CONTROLS, status: l.status, sig: snap.page_sig, cleanSig: l.host ? knownStartSig(l.userId, l.host) : undefined });
      const url = tr.acts === 0 && tr.startUrl && l.host && openHost(tr.startUrl) === l.host && !onStart ? tr.startUrl : undefined;
      await db(l, (t) => updateTraining(t, l.runId, (x) => { x.reset = true; }));
      if (url) { await sendWake(l, snap, { op: "OPEN", url, reason: "start from the start page" }, "start from the start page"); return; }
    }

    // Lean tab: the start page as the reload (or the clean tab) left it is remembered, so the next run on a tab that shows the
    // same page needs no reload (start-reload.ts).
    if (snap && tr.reset && tr.steps.length === 0 && !tr.inFlight && !l.startNoted && l.host && tr.startUrl && openHost(tr.startUrl) === l.host
      && startPath(tr.startUrl) === snap.url_path && actionableCount(snap) >= LOAD_MIN_CONTROLS) {
      l.startNoted = true;
      noteStartSig(l.userId, l.host, snap.page_sig);
    }

    if (tr.acts >= MAX_ACTS) return finish(l, `Training stopped at the ${MAX_ACTS} step limit before the goal was reached.`);

    // Gate detector on every fresh snapshot (R4). A captcha-only page with ordinary fields is filled first.
    const scan = snap ? scanGates(snap) : undefined;
    // M12 J3: after "No, do this instead" the SUBMIT gate of that page waits until the AI asks to click it again.
    const shownGate = scan?.gates[0];
    // D-stop5 (live run 4: the practice form's Submit was pressed before the form was filled, then asked): where the stop list lets code press
    // a Send / Submit (an ordinary site, or the order names the act), a Submit button on the page is no gate of its own. The
    // explorer fills the form and CLICKs it when the form is ready; that click is pressed by code (no card). Only a control code can
    // find on the page is held (the explorer can click it); one code cannot find (an unnamed arrow) opens as before (pick_control).
    const holdSubmit = shownGate?.kind === "SUBMIT" && !!snap && (tr.declinedSig === snap.page_sig || (!!scan && !!submitControl(snap, scan) && (await submitAuto(l))));
    if (snap && shownGate && !scan.fillFirst && !holdSubmit) {
      logGate(l.runId, snap, shownGate);
      return void await openTrainingGate(l, shownGate.kind, { announce: true, ...(shownGate.kind === "SUBMIT" ? { target: submitControl(snap, scan) } : {}) });
    }

    // No page and no site yet: the site flow (find the site, allow it once, open it), never "do this step yourself" (D-101).
    // (Here `!snap` means the extension said the run has no tab: advance() asks for a snapshot first otherwise.)
    // D-pop7b: a cookie / consent banner is closed with its most private choice before the AI reads the page; any ordinary
    // pop-up is closed when it covered the last act's target or the last failed step was about a pop-up.
    if (snap && !tr.batch && !tr.extend) {
      const asked = !!l.occluded || (!!tr.lastError && POPUP_STEP.test(lastIntent(tr)));
      l.occluded = undefined;
      if (await closePopup(l, snap, asked ? "asked" : "consent")) return;
    }
    if (tr.tries >= MAX_TRIES) return !snap ? noSite(l, lastIntent(tr)) : humanStep(l, tr.lastError ? lastIntent(tr) : "the next step");

    // B1: a page that is still loading (fewer than 2 controls) gets no AI call. Code waits and looks again (back-off);
    // still nothing after ~40 s -> the user loads it. A page that stays the same with 1 control (a one-button page)
    // goes to the explorer once the wait is over (loadedSig), so it is never stuck.
    // M3 C3: the wait count is in loop_state (durable): a socket reconnect used to restart it, so run …4642 looked
    // again every 2 s / 4 s forever and stayed queued with no message. At its end, 0 controls -> the chat card.
    if (snap) {
      const controls = actionableCount(snap);
      const n = tr.loadWaits ?? 0;
      const d = loadDecision({ waits: n, controls, loadedSig: tr.loadedSig, sig: snap.page_sig, max: LOAD_BACKOFF_MS.length, min: LOAD_MIN_CONTROLS, doc: l.rawDoc });
      // Live run 6 (a shop site): an error document (HTTP 4xx / 5xx, no control) is the site's answer, not a page still loading.
      if ((d === "wait" || d === "cant_read") && siteErrorStop({ status: l.status, controls, waits: n, errorPage: siteErrorPageOf(snap) })) {
        console.log(`training: run ${l.runId} site error page (HTTP ${l.status ?? "?"}, 0 controls) on ${l.host ?? "the site"}: stopped`);
        // Live run 13: the kind is kept so the chat's last words name the site's error page (brain stopFact).
        await db(l, (t) => updateTraining(t, l.runId, (x) => { x.refused = "site_error"; }));
        return pauseWith(l, siteErrorMessage(pageHost(l.host) ?? l.host ?? "This site", l.status), "UNKNOWN");
      }
      // Live run 7 (shop-search-l1): the site kept this browser on its bot check's "request is being verified" page.
      if ((d === "wait" || d === "cant_read") && verifyWallStop({ verifying: verifyingPageOf(snap), controls, waits: n })) {
        return siteRefused(l, { kind: "bot_wall", why: "verifying", message: botWallMessage(pageHost(l.host) ?? l.host ?? "This site", "verifying") });
      }
      if (d === "go" && n) await db(l, (t) => updateTraining(t, l.runId, (x) => { x.loadWaits = undefined; }));
      if (d === "wait") {
        await db(l, async (t) => {
          await updateTraining(t, l.runId, (x) => { x.loadWaits = n + 1; });
          await moveTo(l, t, S.running); // queued -> running: the run is working, not "not started"
        });
        console.log(`training: run ${l.runId} page loading (${controls} controls), look again in ${LOAD_BACKOFF_MS[n]! / 1000} s (${n + 1}/${LOAD_BACKOFF_MS.length})`);
        l.snap = undefined; // a failed look goes to the "page did not load" retries in onResult
        return askSnapshot(l, LOAD_BACKOFF_MS[n]);
      }
      if (d === "cant_read") return humanStep(l, "load the page: I can't read it yet", { load: true });
      if (d === "few_ok") await db(l, (t) => updateTraining(t, l.runId, (x) => { x.loadedSig = snap.page_sig; x.loadWaits = undefined; }));
    }

    // CORE2-4 (PC-3): a postcondition failed on the last act: code heals it once (search, then the one row of the value).
    if (snap && tr.heal && (await healStep(l, snap, tr))) return;

    // B3: progress cap. Explorer calls in a row on the same page with no new saved step (OPEN / WAIT / refused acts
    // included): at MAX_IDLE_CALLS no more AI calls, the user does the step.
    // (No page yet: the site flow below is bounded by its own tries.)
    if (snap) {
      const sig = snap.page_sig;
      const idle = tr.idle && tr.idle.sig === sig && tr.idle.saved === tr.steps.length ? tr.idle.n : 0;
      if (idle >= MAX_IDLE_CALLS) {
        await db(l, (t) => updateTraining(t, l.runId, (x) => { x.steps = collapseRepeats(x.steps, protectOf(x)); x.recent = []; x.repeatWarnedAt = undefined; }));
        return humanStep(l, `the next step (the AI tried ${MAX_IDLE_CALLS} times and the page did not move on)`);
      }
    }

    // CORE3-A2 (owner decision, R7 changed): the rest of a list of safe acts the explorer sent in one call. Each entry is
    // resolved on the page as it is NOW (by role + label), checked like any act, and saved as its own step.
    if (snap && tr.batch) {
      const next = await takeBatched(l, snap, tr);
      if (next) {
        const decided = await decide(l, snap, next);
        if (decided === "again") continue;
        return;
      }
    }

    // CORE3-A2 (plan row 3): a failed click goes down the retry ladder in code before the model is asked again.
    let full = tr.ladder?.kind === "stuck" || !!l.indexReask; // the re-ask after a STUCK (or a bad index, D-fastA) also gets the full table
    let lastError = tr.lastError;
    if (snap && l.backNote) { lastError = [lastError, l.backNote].filter(Boolean).join(" ").slice(0, 400); l.backNote = undefined; } // run 4
    if (snap && tr.ladder?.go) {
      const r = await ladderStep(l, snap, tr);
      if (r === "sent" || r === "human") return;
      if (r === "again") continue;
      full = true; // "reask": the model gets the full table and the failure fact
      lastError = (await current(l))?.tr.lastError; // the note the ladder just stored (tr above is from before it)
    }

    // D-core3-b5c (N1): a direct search that did not land: code types the SAME search (same value tag) in the search box of the page
    // it is on; with no search box, once back to the start page. The explorer is asked only after that.
    if (snap && l.directRetry) {
      const name = l.directRetry;
      const box = searchBoxOf(snap);
      const act: ExploreAct = { op: "TYPE", target_id: box?.id, value: name, reason: `search the ${name.slice(8).replace(/_/g, " ")}` };
      if (box && box.search === true && (box.role === "textbox" || box.role === "combobox")) {
        const boxSig = l.directRetrySig;
        dropDirectRetry(l);
        l.retryBox = boxSig; // settleAct saves this TYPE with the page the box was first found on (the replay's page), not the page it was typed on
        const decided = await decide(l, snap, act);
        if (decided === "again") { l.retryBox = undefined; continue; } // the TYPE was not sent: the note must not stick to a later TYPE
        return;
      }
      if (!l.directRetryOpened && tr.startUrl) {
        l.directRetryOpened = true;
        const decided = await decide(l, snap, { op: "OPEN", url: tr.startUrl, reason: "back to the start page" });
        if (decided === "again") continue;
        return;
      }
      dropDirectRetry(l);
    }

    // EXT: an extend run plays the saved skill's steps first, as code acts (decide() -> send -> settleAct -> saveStep: the same
    // checks, gates, postconditions, records and labels). When they are done the explorer takes over with the same state.
    if (tr.extend?.keep) {
      const r = await extendTurn(l, snap, tr);
      if (r === "again") continue;
      if (r === "done") return;
    }

    // D-core3-b5: the plan's next item is "Search the <noun>", the site has a search template, the page has a search box and the
    // run holds that value: code does the search itself (decide() checks it like any act; send() fills the address). No model call.
    // M3: a user hint in the run (e.g. "not that one") ends the cache and the direct search: the model reads it.
    const hintsNow = (tr.hints ?? []).join("\n");
    if (l.locate && l.locHints !== hintsNow) { l.locate.clear(); l.locHints = hintsNow; }
    if (snap && !l.directTried && !l.directFailed && !hintsNow && !full && !tr.batch && !tr.ladder && !tr.lastError && tr.tries === 0) {
      const act = await directSearchAct(l, snap, cur.ls.plan?.slice(cur.ls.planDone ?? 0) ?? [], tr);
      if (act) {
        l.directTried = true;
        l.directAct = true;
        const decided = await decide(l, snap, act);
        l.directAct = undefined;
        if (decided === "again") continue;
        return;
      }
    }

    // D-core3-b5: the same-run locator cache. A hit is only a proposal: it goes through decide() (gate, loop guard, R1) like the
    // explorer's own act, on the element found in THIS snapshot. No model call. A refused hit is dropped, the explorer is asked.
    if (snap && !full && !tr.batch && !tr.ladder && !tr.lastError && tr.tries === 0 && l.locate) {
      // No plan item: the search-submit key (CORE3-B5 (7)), served only right after a TYPE into this page's search box.
      const planItem = cur.ls.plan?.[cur.ls.planDone ?? 0];
      const hit = cacheHit(l, snap, planItem ?? (typedSearchOn(tr.steps, snap.page_sig) && oneSearchButton(snap) ? SEARCH_INTENT : undefined));
      if (hit) {
        l.fromCache = true;
        const decided = await decide(l, snap, hit.act);
        l.fromCache = undefined;
        if (decided === "again") { l.locate.drop(snap.page_sig, hit.intent); continue; }
        return;
      }
    }

    // Lean tab: the held DONE is decided on the look that came back with its screenshot (no new explorer call).
    if (snap && l.doneAct) {
      const act = l.doneAct;
      l.doneAct = undefined;
      l.shotTries = 0;
      if (l.doneShotFor === snap.page_sig) {
        l.ownAct = true;
        let decidedDone: Awaited<ReturnType<typeof decide>>;
        try { decidedDone = await decide(l, snap, act); } finally { l.ownAct = undefined; }
        if (decidedDone === "again") continue;
        return;
      }
    }

    // Live run 7 (repo-file-l2): package.json was open and every plan item ticked, yet the explorer (the file's lines are
    // value-blind page text, the code box reads "disabled") tried "show file code view" 3 times and the user was asked.
    // When the plan is all done, code asks the final check itself once (planDoneProbe); a "no" costs no try.
    if (snap && !l.doneAct && planDoneProbe(l, cur.ls, tr, snap)) {
      const act: ExploreAct = { op: "DONE", reason: PROBE_REASON };
      l.probedAt = tr.steps.length;
      l.probeAct = act;
      const decided = await decide(l, snap, act);
      if (decided === "again") continue;
      return;
    }

    // Q6: a look that carries a masked screenshot (the extension covers every input and every echoed value). Lean tab: only
    // after a failure or a doubt (shot-policy.ts); the end-of-task check asks for its own (decide, DONE).
    // D-fastA: one call per step reads the table alone unless the table is not enough (an icon-only / image-only page).
    if (snap && (shotNeededForExplore(tr) || !leanShots() || (oneCallSteps() && tableThin(snap))) && (await wantShot(l, snap))) return;
    l.shotTries = 0;

    // B3 (CORE3-A2): only a MODEL call counts toward the idle cap. A code rung of the ladder or a batched entry is bounded by
    // its own state and must not use up the calls the re-ask needs.
    if (snap) {
      const sig = snap.page_sig;
      await db(l, (t) => updateTraining(t, l.runId, (x) => {
        const n = x.idle && x.idle.sig === sig && x.idle.saved === x.steps.length ? x.idle.n : 0;
        x.idle = { n: n + 1, sig, saved: x.steps.length };
      }));
    }

    // D-research1: web research once per learning run with no saved skill, before its first step (fail open, short timeout).
    if (!tr.research && !tr.steps.length && !tr.relearnOf && !tr.extend) await webResearch(l, tr, cur.ls.site ?? tr.domains[0]);

    // Q2: the plan (Opus), once, before the first act of a run that has none (the chat's own plan wins).
    if (qualityFirst() && !l.planTried && !cur.ls.plan?.length && !tr.steps.length) await quickPlan(l, tr);

    // One explorer call. Its ai_usage rows commit with the tx even when it fails (AiError is caught inside).
    if (l.dropped) { l.dropSteps = tr.steps.length; l.dropped = undefined; }
    const dropped = l.dropSteps !== undefined && l.dropSteps === tr.steps.length; // live run 6: until a new step, not one call
    if (!dropped) l.dropSteps = undefined;
    const res = await db(l, async (t) => {
      try {
        return await explore(t, {
          runId: l.runId, userId: l.userId, sessionId: l.sessionId, goal: withExtract(withPlan(l.goal, cur.ls.plan), cur.ls.orderAction), guide: guideWithHints(tr.guide, tr.hints),
          webNotes: webNotes(tr.research), // D-research1: information only, its own slot below the user's guide
          site: siteKey(cur.ls.site ?? tr.domains[0]) ?? undefined, // I6: the same key askKeepRule saves a rule under
          ...(l.host ? { tabHost: l.host } : {}), // D-sites: only the notes of the site the tab is on reach the explorer
          ...(full ? { full: true } : {}),
          ...(qualityFirst() && l.shot ? { shot: l.shot, ...(l.epoch !== undefined ? { shotEpoch: l.epoch } : {}) } : {}),
          done: tr.steps.map((s) => s.intent), lastError, snap: snap ?? null, before: dropped ? undefined : l.changedFrom, // live run 5: no false "nothing changed" after a drop
          note: [tr.domains.length ? undefined
            : "The site of the current tab is not known: start with OPEN on the https address of the site the goal names (allowed or not: the user is asked to allow a new site once).",
          dropped ? DROP_WORKED_NOTE : undefined,
          answeredLast(tr.submitAnswered, tr.steps.length, snap) ? SUBMIT_ANSWERED_NOTE : undefined, // live run 9 (form site)
          snap ? takeDialogNote(l) : undefined, // D-dialog1: the site's own box after the last act was answered (once)
          filesNote(tr.files)].filter(Boolean).join("\n") || undefined, // D-158: kept downloads, names and types only
        });
      } catch (e) {
        if (e instanceof AiError) return e;
        throw e;
      }
    });
    l.indexReask = undefined; // D-fastA: the one re-ask was made
    if (res instanceof AiError) {
      if (res.code === "cap_run" || res.code === "cap_month") {
        return pauseWith(l, res.code === "cap_run" ? "The AI token cap for this training run is reached." : "Your monthly AI token limit is reached.", "LIMIT_REACHED", { runCap: res.code === "cap_run" });
      }
      if (res.code === "cap_credits") return pauseWith(l, res.message, "LIMIT_REACHED", { credits: true }); // credits plan: the 90% ask
      if (res.code === "no_key") return pauseWith(l, "Add your Anthropic API key in Settings, then press done.", "KEY_FAILED");
      if (res.code === "no_credit") return creditStop(l); // D-r15: not a failed try; the run waits for credit
      if (res.code === "pii_blocked") return humanStep(l, "the next step (the page looked like it held personal data, so the AI did not see it)");
      await failTry(l, `The AI answer could not be used (${res.code}).`);
      continue;
    }
    const first = await planBatch(l, snap, res.acts.map(chooseAsSelect)); // D-choices: CHOOSE goes as a SELECT by value name
    l.ownAct = true; // CORE3-B5 (7): send() may turn the explorer's own search into the site's direct address
    let decided: Awaited<ReturnType<typeof decide>>;
    try { decided = await decide(l, snap, first); } finally { l.ownAct = undefined; }
    if (decided === "again") continue;
    return;
  }
}

/** Q6: ask the extension for a look with a masked screenshot. True = asked (advance() returns; the snapshot frame brings it back). */
async function wantShot(l: Live, snap: Snapshot): Promise<boolean> {
  if (!qualityFirst() || l.shot || (l.shotTries ?? 0) >= 2 || isGatePage(snap)) return false; // a gate page is never photographed for a model (R4)
  const tags = await db(l, (t) => sessionValueTags(t, l.runId));
  l.shotTries = (l.shotTries ?? 0) + 1;
  l.shotLook = true;
  askSnapshot(l, 0, { shot_ids: shotIds(snap, tags), shot_sig: snap.page_sig });
  return true;
}

/**
 * D-research1: the web research (lib/research), once per run: its note is saved on the run's training state (value-free; the
 * live report reads it) and kept in `tr` for this turn's plan and explorer call. Any failure is a note, never a stop.
 */
async function webResearch(l: Live, tr: TrainingLoopState, site: string | null | undefined) {
  let note: NonNullable<TrainingLoopState["research"]>;
  try {
    note = await db(l, async (t) => researchTask(t, { userId: l.userId, runId: l.runId, sessionId: l.sessionId, runTokenCap: await runTokenCap(t, l.userId) }, { site, order: l.goal }));
  } catch (e) {
    logErr("web research", l.runId, e);
    note = { status: "failed", reason: "error" };
  }
  tr.research = note;
  await db(l, (t) => updateTraining(t, l.runId, (x) => { x.research ??= note; }));
}

/** Q2: Opus writes a short plan from the order and the step labels so far; it shows on the run card as the checklist (code ticks it). */
async function quickPlan(l: Live, tr: TrainingLoopState) {
  l.planTried = true;
  // D-goal1: with no step yet, a run that learns a new site way of a saved goal gives the plan the goal's outline (labelled).
  const known = tr.steps.length ? tr.steps.map((s) => s.intent) : planKnown(tr.goalFrom?.outline);
  const steps = await db(l, (t) => qualityPlan(t, { userId: l.userId, runId: l.runId, sessionId: l.sessionId }, l.goal, known, webNotes(tr.research)));
  if (!steps?.length) return;
  await db(l, (t) => updateTraining(t, l.runId, (_tr, ls) => { if (!ls.plan?.length) { ls.plan = steps; ls.planDone = 0; } }));
  const now = await current(l);
  if (now) sendProgress(l, now);
}

/**
 * Q2: after a saved step that changed the page: did its intended effect happen? A step that ran and changed the page stays
 * saved whatever the check says: its act is done (it may be the step that reached this page), so it is never taken back out
 * and never asked for again (a second Save / Add / Next click would double it). The FINAL check of the whole task is the one
 * that blocks Done. "unsure" or no answer lets the run go on. Never called for a gate step.
 *
 * Lean tab: the check (Opus, 1.5-3 s) no longer blocks the next step. It starts here and runs while the explorer is asked
 * for the next act; `holdForCheck` waits for it before ANY act is sent (and before DONE). That is the safe order: a "no"
 * means the act that followed is never sent, so nothing past a failed check is done or saved; the explorer is asked again on
 * the page with the note. The answer is captured with the page, shot and step list of NOW (the run goes on while it runs).
 */
function startStepCheck(l: Live, job: { stepId: string; intent: string; after: Snapshot }): PendingCheck {
  const shot = l.shot;
  const epoch = l.epoch;
  const run = async () => {
    const cur = await current(l);
    if (!cur) return undefined;
    const v = await db(l, (t) => checkEffect(t, { userId: l.userId, runId: l.runId, sessionId: l.sessionId }, { intent: job.intent, snap: job.after, done: cur.tr.steps.map((s) => s.intent), shot, ...(epoch !== undefined ? { epoch } : {}) }));
    return { stepId: job.stepId, no: v.happened === "no", reason: v.reason };
  };
  return startCheck(run, (e) => console.warn(`training: run ${l.runId} step check failed to run (${e instanceof Error ? e.message.slice(0, 80) : "error"}), going on`));
}

/**
 * Lean tab: wait for the step check started by the last saved step. True = it said "no": the caller must NOT send its act. The
 * note for the explorer is written here (look first, do not repeat the done act) and the planned acts are dropped.
 */
async function holdForCheck(l: Live): Promise<boolean> {
  const v = await takeVerdict(l);
  if (!v?.no) return false;
  let noted = false;
  await db(l, (t) => updateTraining(t, l.runId, (tr) => {
    const st = tr.steps.find((s) => s.id === v.stepId);
    if (!st) return;
    tr.lastError = `"${st.intent}": the act was done and is saved, but the check did not see its effect (${v.reason.replace(/\s+/g, " ").slice(0, 120)}). Look at the page first. Do not repeat that act unless the page clearly still needs it.`.slice(0, 300);
    dropBatch(tr);
    noted = true;
  }));
  if (noted) l.heldNo = true;
  return noted;
}

/**
 * EXT: one turn of an extend run's own steps. "handover" = the saved steps are done: the explorer goes on; "again" = look again
 * (a step was skipped or not sent); "done" = an act left, or the run waits (a gate, a value, the owner).
 */
async function extendTurn(l: Live, snap: Snapshot | undefined, tr: TrainingLoopState): Promise<"handover" | "again" | "done"> {
  const ex = tr.extend!;
  // Steps that need no act (a sign-in the page does not show, an op code does not play) are skipped inside this one turn, so a
  // long run of them never uses up advance()'s few turns.
  for (let skipped = 0; skipped < 200; skipped++) {
    const next = nextExtendStep(ex);
    if (!next) {
      // The loop is over or there was none: the explorer takes over, and no cover outlives the loop.
      await db(l, async (t) => {
        await endCover(t, l.runId);
        await updateTraining(t, l.runId, (x) => { if (x.extend && x.extend.carried === undefined) x.extend.carried = x.steps.length; });
      });
      return "handover";
    }
    const st = next.step;
    if (!snap) {
      // No page yet: code opens the run's start page itself (the site flow), no model call.
      if (l.noPage && tr.startUrl && tr.tries < MAX_TRIES) { await noSite(l, "open the start page"); return "done"; }
      return "handover";
    }
    // R2: the words that go to the owner, the retry note and the explorer are the saved step's intent masked like a save does it.
    const tagOf = await db(l, (t) => tagsOfRun(t, l.runId));
    const reason = (normaliseSteps([st], tagOf)[0]?.intent ?? st.intent).slice(0, 120);
    // A failed saved step has been through the code's ladder and heal already (above). A plain miss (a stale target, a page still
    // moving) is tried again on the fresh page, like the explorer's own tries; after MAX_TRIES the owner is asked, never a new rule.
    if (tr.tries >= MAX_TRIES) { await humanStep(l, reason); return "done"; }
    if (next.phase === "body" && ex.iter === undefined) {
      ex.iter = 1; ex.bodyAt = 0;
      await db(l, (t) => updateTraining(t, l.runId, (x) => { if (x.extend) { x.extend.iter = 1; x.extend.bodyAt = 0; } }));
    }
    const skip = async () => {
      extendSaved(ex, { gate: null, by: st.gate ? "gate" : "ai" });
      await db(l, (t) => updateTraining(t, l.runId, (x) => { extendSaved(x.extend, { gate: null, by: st.gate ? "gate" : "ai" }); }));
    };
    // A saved gate step the page does not show now (already signed in): nothing to wait for. The detector opened every gate it saw.
    if (st.gate && st.gate !== "SUBMIT") { await skip(); continue; }
    const hashes = await db(l, (t) => paramHashes(t, l.runId, []));
    const asked = st.gate ? approveTargetOf(st) : undefined;
    const m = st.gate
      ? (asked ? snap.els.filter((e) => e.role === asked.role && !e.secret && (asked.label !== undefined ? e.label === asked.label : e.key === asked.key)) : [])
      : (() => { const r = strictMatch(st, snap, hashes); return r.el ? [r.el] : []; })();
    if (m.length !== 1) { await failTry(l, `"${reason}": its control is not on this page exactly once.`); return "again"; }
    const op = st.gate ? "CLICK" : st.op;
    if (op !== "CLICK" && op !== "TYPE" && op !== "SELECT" && op !== "UPLOAD") { await skip(); continue; }
    const act: ExploreAct = {
      op, target_id: m[0]!.id, reason,
      ...(op === "TYPE" || op === "SELECT" ? (st.value && st.value !== "UNBOUND" ? { value: st.value } : st.option !== undefined ? { option: st.option } : {}) : {}),
      ...(op === "UPLOAD" && st.file ? { file: st.file } : {}),
    };
    l.prefix = true;
    try { return (await decide(l, snap, act)) === "again" ? "again" : "done"; } finally { l.prefix = undefined; }
  }
  return "again";
}

/** EXT: the steps an extend run plays are never folded as repeats (the loop's iterations are the same step on purpose). */
const protectOf = (tr: TrainingLoopState): ReadonlySet<string> | undefined =>
  tr.extend ? new Set(tr.steps.slice(0, tr.extend.carried ?? tr.steps.length).map((s) => s.id)) : undefined;

/** Ops a list of acts may continue with after the first one: plain page acts, never a gate, a page open or a question. */
const BATCH_OPS = new Set<string>(["CLICK", "TYPE", "SELECT"]);

/**
 * CORE3-A2: the first act of the explorer's list is done now; the others are kept (durable) as role + label entries
 * for the next turns. Only CLICK / TYPE / SELECT of a labelled, non-secret element; the list ends at the first act that
 * is anything else. No snapshot, or a first act that is not a page act: no list.
 */
async function planBatch(l: Live, snap: Snapshot | undefined, acts: ExploreAct[]): Promise<ExploreAct> {
  const [first, ...rest] = acts as [ExploreAct, ...ExploreAct[]];
  const keep: NonNullable<TrainingLoopState["batch"]>["acts"] = [];
  if (snap && BATCH_OPS.has(first.op)) {
    for (const a of rest.slice(0, MAX_BATCH - 1)) {
      const el = a.target_id !== undefined ? snap.els.find((e) => e.id === a.target_id) : undefined;
      if (!BATCH_OPS.has(a.op) || !el || el.secret || el.label === undefined) break;
      keep.push({ op: a.op as "CLICK" | "TYPE" | "SELECT", role: el.role, label: el.label, ...(a.value ? { value: a.value } : {}), ...(a.option ? { option: a.option } : {}), reason: a.reason, ...(a.plan_step ? { plan_step: a.plan_step } : {}) });
    }
  }
  await db(l, (t) => updateTraining(t, l.runId, (tr) => { tr.batch = keep.length && snap ? { acts: keep, expect: tr.steps.length + 1, path: snap.url_path } : undefined; }));
  return first;
}

/**
 * CORE3-A2: the next entry of the kept list, as an act on THIS page, or undefined (the list is dropped) when anything
 * changed in between: a failed try, a retry in progress, another saved-step count (a human step, a gate), another
 * address, or the entry's element is not found exactly once.
 */
async function takeBatched(l: Live, snap: Snapshot, tr: TrainingLoopState): Promise<ExploreAct | undefined> {
  const b = tr.batch;
  if (!b) return undefined;
  const next = b.acts[0];
  const ids = next ? snap.els.filter((e) => e.role === next.role && e.label === next.label && !e.secret).map((e) => e.id) : [];
  const ok = !!next && tr.tries === 0 && !tr.ladder?.go && !tr.lastError && b.expect === tr.steps.length && b.path === snap.url_path && ids.length === 1;
  await db(l, (t) => updateTraining(t, l.runId, (x) => {
    if (!ok || !x.batch) { x.batch = undefined; return; }
    x.batch.acts.shift();
    x.batch.expect += 1;
    if (!x.batch.acts.length) x.batch = undefined;
  }));
  if (!ok || !next) return undefined;
  return { op: next.op, target_id: ids[0]!, ...(next.value ? { value: next.value } : {}), ...(next.option ? { option: next.option } : {}), reason: next.reason, ...(next.plan_step ? { plan_step: next.plan_step } : {}) };
}

const dropBatch = (tr: TrainingLoopState) => { tr.batch = undefined; };

/**
 * CORE3-B5 (6): the box the server may type a direct search into: a search box by markup, and the extension's own Enter rule
 * (shared `mayPressEnterOn`, sent as `SnapEl.enter`) allows Enter in it. Else the search is typed the normal way.
 */
export const directBoxOk = (e: Pick<SnapEl, "role" | "search" | "secret" | "enter" | "action"> | undefined, tplPath?: string): boolean =>
  !!e && e.search === true && !e.secret && (e.role === "textbox" || e.role === "combobox") && e.enter === true
  // CORE3-B5 (3): a search box whose form sends somewhere else than the template's own path (an orders search, a comment search) is typed.
  && (e.action === undefined || tplPath === undefined || e.action === tplPath || (tplPath !== "/" && e.action.startsWith(`${tplPath.replace(/\/$/, "")}/`)));

/** CORE3-B5 (7): the newest saved step is a TYPE (with Enter) into a search box of the page `sig`. */
const oneSearchButton = (snap: Snapshot): boolean => snap.els.filter((e) => isSearchSubmit(e) && !e.secret).length === 1;
const typedSearchOn = (steps: readonly RecipeStep[], sig: string | undefined): boolean => {
  const last = steps.at(-1);
  return !!last && sig !== undefined && last.op === "TYPE" && last.submit === true && last.page === sig;
};

/** The path of a template's results address (the slot filled with a stand-in), as the snapshot's `action` and `url_path` spell it. */
const templatePath = (template: string) => urlPattern(template.replace(/\{session\.[a-z0-9_]+\}/, "x"));

/** D-core3-b5: the TYPE of the plan's search item into the page's search box, when the site has a search template (else undefined). */
async function directSearchAct(l: Live, snap: Snapshot, undone: readonly string[], tr: TrainingLoopState): Promise<ExploreAct | undefined> {
  // The first plan item still open that is not an "Open ..." item must be the search (the page is already open when the run starts).
  const item = undone.find((x) => !/^open\b/i.test(x.trim()));
  const name = item ? searchItemName([item]) : undefined;
  if (!name || !l.host || !searchTemplateFor(l.host).ok || tr.steps.some((x) => x.op === "TYPE" && x.value === name)) return undefined;
  const box = searchBox(snap); // by markup (SnapEl.search), no label word
  const tp = searchTemplateFor(l.host);
  if (!box || !tp.ok || !directBoxOk(box, templatePath(tp.template))) return undefined;
  if (tr.valueRoles?.[name] === "message") return undefined; // owner 15 Dec: the message is never the search
  const had = (await db(l, (t) => runValueInfo(t, l.runId))).find((v) => v.name === name);
  // Not in the run yet: look in the order once (the same extraction decide() would do); a value that is not there is the explorer's to ask.
  if (!had?.filled && (await fromOrder(l, [{ name, label: labelOfName(name) }], undefined, { search: true })).length) return undefined;
  const known = (await db(l, (t) => runValueInfo(t, l.runId))).find((v) => v.name === name);
  // Owner 15 Dec (bug 3): only a value of THIS order's run goes into a search address (never a profile or another run's value).
  if (!known?.filled || !known.valid || known.scope !== "run") return undefined;
  return { op: "TYPE", target_id: box.id, value: name, reason: `search the ${name.slice(8).replace(/_/g, " ")}` };
}

/** D-core3-b5: a cached CLICK for this page_sig + plan item as an act on THIS snapshot (found by role + label, once, no gate, not just done). */
function cacheHit(l: Live, snap: Snapshot, intent: string | undefined): { act: ExploreAct; intent: string } | undefined {
  if (!intent || !l.locate) return undefined;
  const gates = scanGates(snap).controls;
  const hit = l.locate.find(snap, intent, (id) => gates.get(id) ?? (snap.els.find((e) => e.id === id)?.secret ? "LOGIN" : undefined));
  if (!hit) return undefined;
  return { act: { op: "CLICK", target_id: hit.id, reason: hit.row.reason }, intent };
}

/**
 * CORE3-A2 (plan row 3): the next rung after a failed click: other way to press it, the same label elsewhere, then the
 * model again with the full table. "sent" = a code act left; "again" = a rung was not usable, look again; "reask" = go on to
 * the explorer; "human" = every rung is used (the human step was opened).
 */
async function ladderStep(l: Live, snap: Snapshot, tr: TrainingLoopState): Promise<"sent" | "again" | "reask" | "human"> {
  const st = tr.ladder!;
  const m = /^[^|]*\|([^:]*):([\s\S]*)$/.exec(st.key);
  const role = m?.[1] ?? "";
  const label = m && m[2] !== "" ? m[2] : undefined;
  const on = label === undefined ? undefined : snap.els.find((e) => e.role === role && e.label === label);
  const failed: Failed = { id: on?.id ?? -1, role, ...(label !== undefined ? { label } : {}), ...(isSearchSubmit(on) ? { search: true } : {}) };
  const typed = [...tr.steps].reverse().find((s) => s.op === "TYPE" && s.value && (s.target?.role === "textbox" || s.target?.role === "combobox"));
  const intent = lastIntent(tr);
  const rung = nextClickRung({ snap, state: st, failed, searchValue: typed?.value, note: reaskNote(intent, (tr.lastError ?? "it had no effect").slice(0, 100)) });
  if (rung.do === "human") {
    await db(l, (t) => updateTraining(t, l.runId, (x) => { x.ladder = undefined; dropBatch(x); }));
    await humanStep(l, intent);
    return "human";
  }
  if (rung.do === "reask") {
    await db(l, (t) => updateTraining(t, l.runId, (x) => { if (x.ladder) { x.ladder.used.push("reask"); x.ladder.go = undefined; } x.lastError = rung.note; }));
    return "reask";
  }
  await db(l, (t) => updateTraining(t, l.runId, (x) => { if (x.ladder) { x.ladder.used.push(rung.rung); x.ladder.tried.push(rung.tried); x.ladder.go = undefined; } }));
  l.rung = true;
  const out = await decide(l, snap, rung.act);
  l.rung = undefined;
  return out === "again" ? "again" : "sent";
}

/** D-pop7b: pop-up closes code tries in one run (a site that keeps opening new ones goes on to the explorer / the owner). */
const POPUP_MAX = 8;

/**
 * D-pop7b (live run 7, weather-hyderabad: "A pop-up blocks the page. Close it in the tab"): code closes an ordinary pop-up
 * itself with its most private choice (popup.ts: Reject all / Necessary only, else Close / X / No thanks), as code's own
 * act (never saved, never a model try, never a gate control). `consent`: a cookie / consent banner on any page; `asked`:
 * the AI's step or the failed act was about a pop-up, or a pop-up covered the target. true = the press was sent.
 */
async function closePopup(l: Live, snap: Snapshot, mode: PopupMode): Promise<boolean> {
  if (l.prefix || isGatePage(snap)) return false;
  const pick = pickPopupClose(snap, mode);
  if (pick.do !== "press" || scanGates(snap).controls.has(pick.el.id)) return false;
  // Once per control per page load: a new address (the same banner comes back on the next page) may get it again.
  if (l.popupPath !== snap.url_path) { l.popupPath = snap.url_path; l.popupTried = new Set(); }
  const tried = (l.popupTried ??= new Set());
  const key = `${snap.page_sig}|${pick.el.role}:${pick.el.label ?? ""}`;
  if (tried.has(key) || (l.popupPresses ?? 0) >= POPUP_MAX) return false;
  tried.add(key);
  l.popupPresses = (l.popupPresses ?? 0) + 1;
  console.log(`training: run ${l.runId} closing a pop-up (${pick.kind}${pick.consent ? ", consent" : ""}, ${mode})`); // kinds only, no page text
  l.popup = true;
  l.popupNote = popupClosedNote(pick.el.label ?? "Close", pick.consent);
  try {
    return (await decide(l, snap, { op: "CLICK", target_id: pick.el.id, reason: "close a pop-up" })) === "done";
  } finally {
    if (l.popup) { l.popup = undefined; l.popupNote = undefined; } // not sent (refused before send): no note left behind
  }
}

/**
 * D-pop7b: before a step about a pop-up goes to the owner: code closes it, else (an ordinary pop-up code found no safe close
 * for) the explorer is told once that a pop-up is no reason to stop. A login / payment / captcha / bot-check pop-up stays the
 * owner's. true = handled (an act was sent or the explorer is asked again).
 */
async function popupBeforeHuman(l: Live, snap: Snapshot | undefined, intent: string): Promise<boolean> {
  if (!snap || !POPUP_STEP.test(intent)) return false;
  if (await closePopup(l, snap, "asked")) return true;
  if (l.popupIgnored || pickPopupClose(snap, "asked").do === "user") return false;
  l.popupIgnored = true;
  await db(l, (t) => updateTraining(t, l.runId, (tr) => { tr.lastError = POPUP_IGNORE_NOTE; tr.tries = Math.min(tr.tries, MAX_TRIES - 1); tr.ladder = undefined; dropBatch(tr); }));
  l.snap = undefined; // a fresh look, then the explorer is asked again with the note
  askSnapshot(l);
  return true;
}

/** Live run 7 (drag-drop): the drop fact still stands: the last checked act was a DRAG and no step was saved after it. */
const dropStands = (l: Live, tr: TrainingLoopState) => !!l.dropped || (l.dropSteps !== undefined && l.dropSteps === tr.steps.length);

const lastIntent = (tr: TrainingLoopState) => (tr.lastError?.match(/^"([^"]+)"/)?.[1] ?? "the next step");

async function failTry(l: Live, why: string) {
  await db(l, (t) => updateTraining(t, l.runId, (tr) => {
    tr.tries += 1;
    tr.lastError = why.slice(0, 300);
  }));
}

/**
 * Live run 5 (form-upload-l4 "ye file upload karo <form site>", file-upload-l4): the owner attached a file in the chat, yet the
 * explorer ASKed the owner for a new file slot ("File to upload"), following the plan's "you choose the file". Once per run,
 * an ASK for a file this run cannot serve while the session holds files the explorer may name is sent back with those names
 * (the same names its file list shows, never a value): it UPLOADs one, or asks again for a different file. Code never picks
 * the file for the model, and a second ASK goes to the owner as before. true = sent back (a failed try is counted).
 */
async function askAttached(l: Live, slot: string, intent: string): Promise<boolean> {
  if (l.fileNudged) return false;
  const names = await db(l, async (t) => {
    if (await hasFileSlot(t, { runId: l.runId, sessionId: l.sessionId, slot })) return [];
    const own = new Set((await sessionFileNames(t, l.sessionId)).map((f) => f.name));
    if (!own.size) return [];
    const listed = await fileSlotNames(t, l.sessionId, undefined, () => anyValueCheck(t, l.userId)); // the explorer's own list (H1, R2)
    return listed.filter((f) => own.has(f.name)).map((f) => f.name);
  });
  if (!names.length) return false;
  l.fileNudged = true;
  await failTry(l, `"${intent}": the owner attached ${names.slice(0, 5).join(", ")} for this work. UPLOAD that file into the page's file box; ASK for a file only when the order needs a different one.`);
  return true;
}

/**
 * Live run 9 (msg-send-l3): an ASK for a new value while the order's person / message values are still untyped goes back
 * to the explorer once per asked name, with those names (ask-order.ts). true = sent back (a failed try is counted).
 */
async function askOrderGiven(l: Live, asked: string): Promise<boolean> {
  const nudged = (l.orderNudged ??= new Set());
  if (nudged.has(asked)) return false;
  const tr = (await current(l))?.tr;
  if (tr?.valueRoles?.[asked]) return false; // the order's own value: askFor fills it or asks for it as before
  const left = untypedOrderValues(tr?.valueRoles, tr?.steps ?? [], asked);
  if (!left.length) return false;
  nudged.add(asked);
  await failTry(l, ORDER_VALUES_UNTYPED_NOTE(asked, left));
  return true;
}

/**
 * Live run 11 (msg-send-l1): an ASK for a name that only means "the message" takes the order's one untyped message value by a
 * code copy (ask-order.ts orderMessageFor, order-values.ts copyOrderValue): this run only, value-blind, and the copy keeps the
 * message role (never typed into a search box). true = copied; the explorer looks again with a note (no failed try).
 */
async function askOrderMessage(l: Live, asked: string): Promise<boolean> {
  const tr = (await current(l))?.tr;
  const from = orderMessageFor(tr?.valueRoles, tr?.steps ?? [], asked);
  if (!from || !(await db(l, (t) => copyOrderValue(t, { userId: l.userId, runId: l.runId }, from, asked)))) return false;
  console.log(`training: run ${l.runId} ASK ${asked} took the order's message ${from} (code copy)`); // names only
  await db(l, (t) => updateTraining(t, l.runId, (x) => {
    x.valueRoles = { ...(x.valueRoles ?? {}), [asked]: "message" };
    x.lastError = ORDER_MESSAGE_COPIED_NOTE(asked, from);
  }));
  return true;
}

/**
 * D-fastA: the explorer chose an element index that is not a real, usable node of this table. The first time for this step:
 * a failed try with the note (the re-ask gets the full table, and the failed try brings a masked screenshot: shot-policy.ts).
 * A second bad index for the same step: the owner does the step (no third guess).
 */
async function badIndexAgain(l: Live, intent: string, why: string): Promise<"again" | "done"> {
  const at = (await current(l))?.tr.steps.length ?? 0;
  console.log(`training: run ${l.runId} bad element index (${why.replace(/\d+/g, "#")})`); // code words and roles only
  if (l.badIndexAt === at) {
    l.badIndexAt = undefined;
    await humanStep(l, intent);
    return "done";
  }
  l.badIndexAt = at;
  l.indexReask = true;
  await failTry(l, badIndexNote(intent, why));
  return "again";
}

/**
 * Validates one explorer act and acts on it (TRAINING_LOOP §2 validate): op known (zod), target id in the snapshot,
 * value name known in the session (else ASK), OPEN only to a site with a confirmed allow rule (new site -> rule flow).
 * "again" = a failed try was counted; the caller asks the explorer once more.
 */
async function decide(l: Live, snap: Snapshot | undefined, act: ExploreAct): Promise<"again" | "done"> {
  const intent = act.reason.trim() || act.op.toLowerCase();
  if (!snap && act.op !== "OPEN" && act.op !== "ASK" && act.op !== "STUCK") {
    await failTry(l, `"${intent}": no page is open yet. Use OPEN on an allowed site first.`);
    return "again";
  }
  switch (act.op) {
    case "DONE": {
      if (!snap) return "again";
      // Live run 7: code's own look after the plan was all ticked (planDoneProbe): a refusal is no failed try and no note.
      const probe = act === l.probeAct;
      const refuse = async (why: string) => {
        if (!probe) return failTry(l, why);
        l.probeAct = undefined;
        console.log(`training: run ${l.runId} plan-done look: not done yet (${why.replace(/^"[^"]*": /, "").replace(/\s+/g, " ").slice(0, 60)})`);
      };
      if (await holdForCheck(l)) { if (probe) l.probeAct = undefined; return "again"; } // lean tab: the last step's check said no: not Done, look again
      const cur = await current(l);
      const errors = snap.els.filter((e) => e.role === "error").length;
      if (!cur?.tr.steps.length) { await refuse(`"${intent}": DONE refused, no step was done yet.`); return "again"; }
      if (errors) { await refuse(`"${intent}": DONE refused, the page shows ${errors} error(s).`); return "again"; }
      // Live run 13 (msg-send-l1): never done while the order's words to send never reached a box (a false done is the worst outcome).
      const unsent = messageNeverTyped(cur.tr.valueRoles, cur.tr.steps);
      if (unsent.length) { console.log(`training: run ${l.runId} DONE refused: the order's message was never typed (${unsent.join(", ")})`); await refuse(MESSAGE_NEVER_TYPED_NOTE(intent, unsent)); return "again"; }
      if (messageLeftInBox(cur.tr.steps, snap, l.goal)) { await refuse(`"${intent}": DONE refused, the message is still in the box and was never sent. CLICK the Send button next to it (or the page's submit button), then check it was sent.`); return "again"; }
      // Live run 7 (video-play-l2): the song opened (from a video site's "Mix"), then the Mix played on by itself and the run said done on
      // "Rihanna - Don't Stop The Music". For an order that plays an item, code checks the page now (no model): some heading
      // must hold one of the run's values (the song, the search words; by hash, case-free: no value is read). Once per run:
      // a title that words the item another way goes on to the final check at the next DONE.
      if (!l.playChecked && (cur.ls.orderAction === "play" || lastPlayPost(cur.tr.steps))) {
        const names = playNames(lastPlayPost(cur.tr.steps), await filledNames(l));
        const held = names.length ? await db(l, async (t) => { const page = await postPage(l, t, snap); return names.some((n) => checkPost({ kind: "play", title: `{${n}}` }, page).pass); }) : true;
        if (!held) {
          if (!probe) l.playChecked = true;
          console.log(`training: run ${l.runId} DONE refused: no heading holds the played item (${names.length} value(s) looked for)`);
          await refuse(PLAY_MOVED_NOTE(intent));
          return "again";
        }
      }
      const ref = snap.els.find((e) => (e.role === "text" || e.role === "heading") && e.label && /\b(arn|reference|acknowledg|order (id|no|number)|receipt)\b/i.test(e.label));
      if (ref?.label) await db(l, (t) => updateTraining(t, l.runId, (_tr, ls) => { ls.receiptRef = ref.label!.slice(0, 120); }));
      // Q2: "Done" only after a passed final check (Opus: does the page show the task's result?). A "no" or "unsure" is a failed try; 3 of them, then the user.
      // Run 3: the last saved step read the asked fact and showed it to the owner on its card (code fact): the result is that
      // card, not the page, and the check could never see it (the snapshot and the screenshot mask the value). No check then.
      // Live run 9 (form site): the last step is a Submit code pressed and this page answered it (new free text, no error). The answer
      // is value-blind page text (hidden from the check, and no screenshot is taken on a form page): with every plan item ticked (or
      // no plan) code's own reading is the proof, no model check; else the check is told the fact.
      const answered = answeredLast(cur.tr.submitAnswered, cur.tr.steps.length, snap);
      const planOpen = (cur.ls.plan?.length ?? 0) > (cur.ls.planDone ?? 0);
      if (answered && !planOpen) console.log(`training: run ${l.runId} DONE on a Submit the page answered (code's reading, no final check)`);
      if (qualityFirst() && !toldAnswer(cur.tr) && !(answered && !planOpen)) {
        // Lean tab: the final check looks at a masked screenshot of the page too, taken now (once per page). The DONE is held
        // while the look is made, then decided on the same act (advance()), with no new explorer call.
        if (!l.shot && l.doneShotFor !== snap.page_sig && doneLookAllowed(l.doneLooks ?? 0) && !isGatePage(snap)) {
          l.doneShotFor = snap.page_sig;
          l.doneLooks = (l.doneLooks ?? 0) + 1;
          l.doneAct = act;
          if (await wantShot(l, snap)) return "done";
          l.doneAct = undefined;
        }
        const fin = await db(l, (t) => checkEffect(t, { userId: l.userId, runId: l.runId, sessionId: l.sessionId }, { intent: finalIntent(l.goal, l.rawDoc, dropStands(l, cur.tr), answered), snap, done: cur.tr.steps.map((s) => s.intent), shot: l.shot, ...(l.epoch !== undefined ? { epoch: l.epoch } : {}) }));
        if (fin.reason === "no_credit") { await creditStop(l); return "done"; } // D-r15: the check could not run; not a refused DONE
        if (fin.happened !== "yes") {
          // Live runs 5 and 6 (repo-file at every level: the blob page was open, the run asked the user 3 times): the verdict and
          // the check's own short reason (model words from the value-blind table and masked shot; scrubbed again) go to the
          // server log, so the next live report shows why a DONE was refused.
          console.log(`training: run ${l.runId} DONE refused by the final check (${fin.happened}, shot ${l.shot ? "yes" : "no"}, ${snap.els.length} els): ${scrubPageText(fin.reason.replace(/\s+/g, " ").slice(0, 120)).text}`);
          await refuse(`"${intent}": DONE refused, the final check does not see the result on the page (${fin.reason.replace(/\s+/g, " ").slice(0, 120)}).`);
          return "again";
        }
      }
      if (probe) { l.probeAct = undefined; console.log(`training: run ${l.runId} plan-done look: done`); }
      await finish(l);
      return "done";
    }
    case "STUCK": {
      // State, not text: no page and no site yet -> the site flow, not a human step (D-101).
      if (!snap) { await noSite(l, intent); return "done"; }
      // Live run 5: the site refuses this browser (a locked "View source" box, a bot wall): said now, no re-ask, no hand-off.
      const refusal = handOffRefusal(l, snap);
      if (refusal) { await siteRefused(l, refusal); return "done"; }
      // M3 C5: STUCK right after "your act WORKED, the page changed" gets one more step (once), then the human step.
      const graced = await db(l, (t) => updateTraining(t, l.runId, (tr) => {
        if (!stuckGrace(tr)) return false;
        tr.repeatWorkedAt = undefined;
        tr.lastError = STUCK_GRACE_NOTE;
        return true;
      }));
      if (graced) return "again";
      // D-pop7b: STUCK on an ordinary pop-up: code closes it at once (no re-ask, no owner).
      if (POPUP_STEP.test(intent) && (await closePopup(l, snap, "asked"))) return "done";
      // CORE3-A2 (plan row 3): STUCK enters the ladder, not the human: one fresh look and a re-ask (full table, the
      // note that several fitting elements are not a reason to stop), then the human.
      // Two or more rows tagged only [starts with session.x] (the "Ram" of Ramesh and Ramya) are the user's pick (D-rev9(4)): no re-ask.
      const tags = await db(l, (t) => sessionValueTags(t, l.runId));
      const several = startsWithOnlyRows(withoutSessionText(snap, tags.exact, tags.prefix)) >= 2;
      const stuckState = (await current(l))?.tr.ladder;
      if (!several && nextStuckRung(stuckState?.kind === "stuck" && stuckState.key === ladderKey(snap.page_sig) ? stuckState : undefined) === "look_and_reask") {
        await db(l, (t) => updateTraining(t, l.runId, (tr) => {
          tr.ladder = { key: ladderKey(snap.page_sig), kind: "stuck", used: ["look"], tried: [] };
          tr.lastError = STUCK_REASK_NOTE;
          dropBatch(tr);
        }));
        l.snap = undefined; // the look rung: a fresh snapshot, then the explorer is asked again with the note
        askSnapshot(l);
        return "done";
      }
      await db(l, (t) => updateTraining(t, l.runId, (tr) => { tr.ladder = undefined; }));
      await humanStep(l, intent);
      return "done";
    }
    case "GATE":
      // D-stop: the model never decides a "final submit" (openTrainingGate `model`: "again" = it was no gate here, the explorer CLICKs).
      return (await openTrainingGate(l, act.gate!, { announce: true, intent, model: true })) === "again" ? "again" : "done";
    case "ASK": {
      const a = act.ask!;
      const name = a.name.startsWith("file.") ? nameFrom("file", a.name) : nameFrom("session", a.name);
      if (isSecretName(name)) return loginGate(l, intent); // D-stop: no refusal: the LOGIN gate opens and code fills the saved password
      if (name.startsWith("file.") && (await askAttached(l, name, intent))) return "again";
      if (name.startsWith("session.") && (await askOrderMessage(l, name))) return "again";
      if (name.startsWith("session.") && (await askOrderGiven(l, name))) return "again";
      // Filled from the order: the explorer looks again and now sees the name as filled.
      const asked = await db(l, (t) => cleanLabel(t, l.runId, name, a.label || labelOfName(name))); // R2: before any model sees it
      // D-choices R2: a fixed choice of the page is asked as a choice (one button per option the page shows).
      const choices = name.startsWith("session.") ? pageChoices(a.choices, snap) : undefined;
      return (await askFor(l, [{ name, label: asked, ...(choices ? { choices } : {}) }], intent)) ? "done" : "again";
    }
    case "OPEN": {
      // B2: never an OPEN of the page the tab is already on, or of the start page once the tab is on its host: that
      // reloads the page (the chat app loop). Treated as a wait: no act sent, a fresh look after 2 s (B1 if loading).
      if (snap && l.host && openHost(act.url ?? "") === l.host && (await reloads(l, snap, act.url!))) {
        await db(l, (t) => updateTraining(t, l.runId, (tr) => {
          tr.lastError = `The tab is already on ${l.host}${snap.url_path}: "${intent.slice(0, 60)}" was NOT done (it reloads the page). Act on the page as it is, or STUCK if nothing fits.`.slice(0, 300);
        }));
        l.snap = undefined;
        askSnapshot(l, 2_000);
        return "done";
      }
      const guard = await repeatGuard(l, snap, act, undefined, intent);
      return guard === "go" ? openStep(l, act, intent) : guard;
    }
    case "EXTRACT":
      return extractStep(l, snap!, act, intent);
    default:
      break;
  }

  // CLICK / TYPE / SELECT / UPLOAD / SCROLL / WAIT
  if (!snap) return "again";
  const cur = await current(l);
  if (!cur) return "done";
  if (!cur.tr.domains.length) { await failTry(l, `"${intent}": the site of this tab is not known. Start with OPEN on an allowed site.`); return "again"; }
  // D-fastA: the explorer's own act is checked first: its index must be a real, usable node of this table (asked again once).
  if (l.ownAct && oneCallSteps()) {
    const why = badIndex(snap, act);
    if (why) return badIndexAgain(l, intent, why);
  }
  const el = act.target_id !== undefined ? snap.els.find((e) => e.id === act.target_id) : undefined;
  if (act.target_id !== undefined && !el) { await failTry(l, `"${intent}": element ${act.target_id} is not on this page.`); return "again"; }
  if (el) {
    const kind = scanGates(snap).controls.get(el.id) ?? (el.secret ? "LOGIN" : undefined);
    // D-pop7c (order-form-submit): a Submit while a radio / checkbox the order names is not chosen is sent back once per page.
    if (kind === "SUBMIT" && act.op === "CLICK" && !l.prefix && l.choicesNudged !== snap.page_sig) {
      const miss = unchosenOrderChoices(l.goal, snap);
      if (miss.length) {
        l.choicesNudged = snap.page_sig;
        console.log(`training: run ${l.runId} Submit held: ${miss.length} option(s) the order names are not chosen`);
        await failTry(l, ORDER_CHOICES_NOTE(intent, miss));
        return "again";
      }
    }
    // R4: never act on a gate control. M12 J3: a SUBMIT control becomes the approve gate on this very element.
    if (kind) {
      return (await openTrainingGate(l, kind, { announce: true, intent, ...(kind === "SUBMIT" ? { target: el } : {}) })) === "again" ? "again" : "done";
    }
  }
  // Live run 7 (video-play-l2): the explorer clicked a video site's "Mix" result for the song; the Mix played on by itself and the
  // run said "I opened the song" on another artist's video. Once per run, a CLICK on a playlist link for an order that names
  // no list is sent back with the note (a second CLICK on one goes ahead: the page may offer nothing else).
  if (act.op === "CLICK" && el?.playlist && !l.prefix && !l.playlistNudged && !ASKS_FOR_LIST.test(l.goal)) {
    l.playlistNudged = true;
    await failTry(l, PLAYLIST_NOTE(intent, el.id));
    return "again";
  }
  // Live run 4: a DRAG drops onto another element of this table; never onto a gate control or a secret box (R4).
  if (act.op === "DRAG") {
    const drop = snap.els.find((e) => e.id === act.to_id);
    if (!drop) { await failTry(l, `"${intent}": element ${act.to_id} (where to drop) is not on this page.`); return "again"; }
    if (drop.secret || scanGates(snap).controls.has(drop.id)) { await failTry(l, `"${intent}": element ${drop.id} is a gate control; nothing is dropped there.`); return "again"; }
  }
  let file: string | undefined;
  if (act.op === "TYPE" || (act.op === "SELECT" && act.value)) {
    const name = nameFrom("session", act.value!);
    if (isSecretName(name)) return loginGate(l, intent); // D-stop: never typed by the AI: the LOGIN gate opens, code fills it
    // CORE3-VALS: the run id is a built-in for code-written recipe steps; an AI act never types it into a page (code fact).
    if (name === RUN_ID_NAME && !l.prefix) { await failTry(l, RUN_ID_NOTE(intent)); return "again"; }
    // Owner 15 Dec: the order's message is never typed into a search box (the contact is searched, then the chat opened).
    const searchBox = act.op === "TYPE" && !!el && (el.search === true || isSearchBox(el.role, el.label));
    if (searchBox && !l.prefix && cur.tr.valueRoles?.[name] === "message") { await failTry(l, MESSAGE_IN_SEARCH_NOTE(intent)); return "again"; }
    // D-order8: a send to a named person whose order gave ONE email: another email name the run needs takes that email (code copy, this run only).
    if (act.op === "TYPE" && Object.values(cur.tr.valueRoles ?? {}).includes("person")) await db(l, (t) => orderEmailAlias(t, { userId: l.userId, runId: l.runId }, l.goal, name));
    const known = (await db(l, (t) => runValueInfo(t, l.runId))).find((v) => v.name === name);
    const label = known?.label ?? el?.label ?? labelOfName(name);
    // #12: a connected password manager may hold the login's user name: code reads it when it types (a miss asks then).
    // D-stop: a login's user name saved for this site (Settings › Saved logins) makes `session.username` usable there too.
    const siteUser = name === PM_USERNAME_NAME && l.host ? (await db(l, (t) => runValueInfo(t, l.runId))).some((v) => v.name === usernameNameFor(pageHost(l.host)) && v.filled && v.valid) : false;
    const usable = (!!known?.filled && known.valid) || siteUser || (name === PM_USERNAME_NAME && (await db(l, (t) => hasPmSource(t))));
    // CORE2-1 (V-3): the run's own value first. A name the run does not hold yet is looked for in THIS run's order
    // before a profile value is used; a value the run lacks altogether is an ASK, never a block (CARRY_OVER §3).
    // Live run 5: a kind the order named but the chat could not keep ("[hidden email]") is asked, never the profile's own value.
    const hidden = known?.scope === "profile" && orderHidKind(l.goal, name);
    if (known?.scope !== "run" && known?.scope !== "built_in") {
      const left = await fromOrder(l, [{ name, label: hidden ? `${label} named in your order` : label }], intent, { search: searchBox });
      if (left.length && (!usable || hidden) && (await askFor(l, left, intent))) return "done";
    } else if (!usable && (await askFor(l, [{ name, label }], intent))) return "done";
    act = { ...act, value: name };
  }
  if (act.op === "UPLOAD") {
    const slot = nameFrom("file", act.file!);
    file = slot;
    // L5 / H2: a file the route can serve to THIS run now: the session's file, this run's own, or one the owner picked for it.
    // Another run's file in the slot is not used without the owner: the run asks and the card's picker lists it.
    const have = await db(l, (t) => hasFileSlot(t, { runId: l.runId, sessionId: l.sessionId, slot }));
    if (!have) { await askFor(l, [{ name: slot, label: el?.label ?? labelOfName(slot) }], intent); return "done"; }
  }
  if (act.op === "CLICK" && el?.row) {
    const typed = await searchBefore(l, snap, el);
    if (typed) return typed;
  }
  // CORE3-A2: a rung of the retry ladder is code's own act (its other way is the same TYPE as the one just before), so the
  // loop guard, which stops the MODEL repeating itself, does not apply to it.
  if (act.op !== "SCROLL" && act.op !== "WAIT" && !l.rung && !l.prefix && !l.popup) {
    const guard = await repeatGuard(l, snap, act, el, intent);
    if (guard !== "go") return guard;
  }
  return send(l, snap, { ...act, ...(file ? { file } : {}) }, intent);
}

/**
 * CORE2-3 (SPEC-5 §7.2 search-before-open, RC-4): a click on a list row whose name is a value of this order
 * ("chinnu") with no search for it yet: code types the value in the page's search box first, and the explorer then
 * looks at the filtered list. The saved steps are search, open, … as the replay needs them (a row found by its
 * position in an unfiltered list is the wrong chat on the next load). A row whose text is not yet a value of the run
 * but is a quote of the order is first looked up in the order (the name the plan searches for).
 */
async function searchBefore(l: Live, snap: Snapshot, el: SnapEl): Promise<"done" | "again" | undefined> {
  const cur = await current(l);
  if (!cur || !el.label) return undefined;
  let tagOf = await db(l, (t) => tagsOfRun(t, l.runId));
  let name = tagOf(textHash(el.label));
  if (!name && l.goal.toLowerCase().includes(el.label.trim().toLowerCase())) {
    const want = searchNameFrom(cur.ls.plan);
    await fromOrder(l, [{ name: want, label: labelOfName(want) }]);
    tagOf = await db(l, (t) => tagsOfRun(t, l.runId));
    if (isValueOf(el.label, want, tagOf)) name = want;
  }
  const first = searchFirst(snap, el, name, cur.tr.steps, cur.tr.searched);
  if (!first) return undefined;
  const words = labelOfName(first.name).toLowerCase();
  const act: ExploreAct = { op: "TYPE", target_id: first.boxId, value: first.name, reason: `search the ${words}` };
  // The loop guard covers code's own search too (it never reached repeatGuard): once per name, and never a repeat.
  const guard = await repeatGuard(l, snap, act, snap.els.find((e) => e.id === first.boxId), act.reason);
  if (guard !== "go") return guard;
  const row = textHash(el.label);
  await db(l, (t) => updateTraining(t, l.runId, (x) => { x.searched = [...(x.searched ?? []), row].slice(-20); }));
  await sendWake(l, snap, act, act.reason);
  return "done";
}

/**
 * Loop guard (code-owned, R7): the explorer proposes an act that already ran — the same op on the same target with
 * the same value name as the act just before, or as two acts of the last RECENT_KEEP. It is NOT sent again. First
 * time: the explorer is told in plain words what its act did to the page and asked for another act ("again", no
 * failed try). If it repeats within the next RECENT_KEEP acts: the human step, with duplicate saved steps collapsed.
 * A repeat that moved to another URL path (paging) is not a loop.
 */
async function repeatGuard(l: Live, snap: Snapshot | undefined, act: ExploreAct, el: { role: string; label?: string } | undefined, intent: string): Promise<"go" | "again" | "done"> {
  const cur = await current(l);
  if (!cur) return "done";
  const key = actKey(act, el as Parameters<typeof actKey>[1]);
  // D-choices R5: an act that made new elements appear (it opened a menu) is progress, not a repeat.
  const same = (cur.tr.recent ?? []).filter((r) => r.key === key && !r.moved && !r.grew);
  const last = cur.tr.recent?.at(-1);
  if (!(same.length >= 2 || (last?.key === key && !last.moved && !last.grew))) return "go";
  const opened = cur.tr.opened?.key === key ? cur.tr.opened : undefined;
  const warned = cur.tr.repeatWarnedAt !== undefined && cur.tr.acts - cur.tr.repeatWarnedAt <= RECENT_KEEP;
  if (!warned) {
    const d = snap && l.changedFrom ? diffSnapshots(l.changedFrom, snap) : undefined;
    // M3 C5: an act that changed the page is reported as WORKED (run …cc9d went STUCK after "it was NOT done again").
    // D-choices R5: an act that opened a choice says so: pick an option, do not press the control again.
    const note = opened ? { text: menuNote(intent, opened.options), worked: false } : repeatNote(intent, same.length, d ? { fresh: d.fresh.size, newPage: d.newPage } : undefined);
    await db(l, (t) => updateTraining(t, l.runId, (tr) => {
      tr.repeatWarnedAt = tr.acts;
      tr.repeatWorkedAt = note.worked ? tr.acts : undefined;
      tr.lastError = note.text;
    }));
    return "again";
  }
  await db(l, (t) => updateTraining(t, l.runId, (tr) => {
    tr.steps = collapseRepeats(tr.steps, protectOf(tr));
    tr.recent = [];
    tr.repeatWarnedAt = undefined;
    tr.opened = undefined;
    tr.lastError = opened ? `"${intent.slice(0, 80)}" opened the options but none was picked.` : `"${intent.slice(0, 80)}" was repeated with no progress.`;
  }));
  if (opened) {
    // D-choices R5: the honest stop: the real reason, one button per option (it tells the run to pick it), or the owner's hand.
    await humanStep(l, CHOICE_TERMS.menuNotPicked);
    await db(l, (t) => appendRunCard(t, l.userId, l.sessionId, {
      t: "text", v: 1,
      data: {
        markdown: CHOICE_TERMS.pickOrDo,
        buttons: opened.options.map((o) => ({ label: o.slice(0, 40), action: { type: "task_words" as const, runId: l.runId, as: "steer" as const, text: CHOICE_TERMS.chooseHint(o) } })),
      },
    }, l.runId));
    return "done";
  }
  await humanStep(l, `the step after "${intent.slice(0, 50)}" (the AI kept repeating it with no progress)`);
  return "done";
}

/** D-choices R5: the explorer's note when it presses a control that already opened its options. */
const menuNote = (intent: string, options: readonly string[]) =>
  `"${intent.slice(0, 60)}" already OPENED the options (${options.map((o) => `"${o}"`).join(", ").slice(0, 120)}). Pressing it again only opens or closes them. Pick one: CHOOSE with the value, or ASK the user with choices.`.slice(0, 300);

/** B2: does an OPEN of `url` only reload what the tab shows (same path, or the run's start page on this host)? */
async function reloads(l: Live, snap: Snapshot, url: string): Promise<boolean> {
  const path = (p: string) => p.replace(/\/+$/, "") || "/";
  if (path(urlPattern(url)) === path(snap.url_path)) return true;
  const start = (await current(l))?.tr.startUrl;
  return !!start && openHost(start) === l.host && path(urlPattern(start)) === path(urlPattern(url));
}

/** The page plus the table's place, caption and headers (names, never a value): what "the same table" means for the one-copy guard. */
const sourceKey = (pageSig: string, m: ExtractionMap) => `${pageSig}|${m.source.kind}|${m.source.index}|${m.source.caption ?? ""}|${m.source.headers.join("\u0001")}`;

/**
 * Feature #7 (D-ext1): EXTRACT. The explorer asked to copy the page's data into a file. Code does it end to end
 * (lib/extract/step.ts): scan -> the AI makes a map from labels and shapes only (R3) -> code reads every page (R2) ->
 * validate -> CSV / XLSX -> the file store. The map is saved as the step (`extract`), so the next run reads with no AI.
 */
// shortcut: the learning run awaits the whole extraction (all pages) inside the training chain; a Stop is seen by the run status only after it ends — upgrade: run it off the chain and re-enter with the result
/** Run 3: the last saved step is an EXTRACT whose card showed the values it read to the owner (`answeredOn`). */
const toldAnswer = (tr: TrainingLoopState) => !!tr.answeredOn && !!tr.steps[tr.steps.length - 1]?.extract;

async function extractStep(l: Live, snap: Snapshot, act: ExploreAct, intent: string): Promise<"again" | "done"> {
  const cur = await current(l);
  if (!cur) return "done";
  if (!cur.tr.domains.length) { await failTry(l, `"${intent}": the site of this tab is not known. Start with OPEN on an allowed site.`); return "again"; }
  const alive = async () => (await current(l))?.status === S.running;
  // W6: the retry state of THIS step (the next step number moves only when a step is saved), kept in the training state:
  // a reopened socket does not reset it, and neither does the explorer wording its reason another way on the retry.
  const key = stepIdOf(cur.tr.nextNo);
  const prev = cur.tr.extractTry?.key === key ? cur.tr.extractTry : { key, lost: 0 };
  const progress: { firstKey?: string; source?: string } = prev.firstKey ? { firstKey: prev.firstKey, ...(prev.source ? { source: prev.source } : {}) } : {};
  const copied = cur.tr.extractedOn ?? [];
  const r = await extractOnce({
    port: gatewayExtractPort(l.runId, { alive }), alive, db: (fn) => db(l, fn), progress,
    // L4: one copy of a source per run. The same table of the same page again would write the same file twice (and the explorer may be looping); another table on that page is fine.
    refuse: (m) => copied.includes(sourceKey(snap.page_sig, m)),
    userId: l.userId, runId: l.runId, sessionId: l.sessionId, goal: l.goal, ask: { reason: intent, ...(act.format ? { format: act.format } : {}) },
  });
  const clearTry = () => db(l, (t) => updateTraining(t, l.runId, (tr) => { tr.extractTry = undefined; }));
  if (!r.ok) {
    // Paused or stopped meanwhile: nothing is saved, no card, no try used. The resume or the stop owns what comes next.
    if (r.why === "stopped") return "done";
    // Live run 12 (weather-hyderabad): a failed EXTRACT is logged with what the map saw (counts, code words, scrubbed model reason).
    console.log(`training: run ${l.runId} EXTRACT failed (${r.why})${r.seen ? `: ${r.seen}` : ""}`);
    if (r.why === "duplicate") {
      await clearTry();
      await failTry(l, `"${intent}": this table was already copied into a file in this run. Use DONE, or go on to another table or page.`);
      return "again";
    }
    // The page did not answer (timeout, socket dropped or replaced): not a try (R7). A fresh look and the explorer decides
    // again; capped (the count is durable) so a page that never answers cannot loop for ever.
    if (r.why === "lost") {
      const lost = prev.lost + 1;
      if (lost < EXTRACT_LOST_MAX) {
        await db(l, (t) => updateTraining(t, l.runId, (tr) => { tr.extractTry = { key, lost, ...(progress.firstKey ? { firstKey: progress.firstKey } : {}), ...(progress.source ? { source: progress.source } : {}) }; }));
        l.snap = undefined;
        askSnapshot(l, 2_000);
        return "done";
      }
      await clearTry();
      await failTry(l, `"${intent}": the page did not answer when I tried to read it.`);
      return "again";
    }
    await clearTry();
    const e = r.aiError;
    if (e && (e.code === "cap_run" || e.code === "cap_month")) {
      return pauseWith(l, e.code === "cap_run" ? "The AI token cap for this training run is reached." : "Your monthly AI token limit is reached.", "LIMIT_REACHED", { runCap: e.code === "cap_run" }).then(() => "done" as const);
    }
    if (e?.code === "cap_credits") return pauseWith(l, e.message, "LIMIT_REACHED", { credits: true }).then(() => "done" as const); // credits plan
    if (e?.code === "no_key") return pauseWith(l, "Add your Anthropic API key in Settings, then press done.", "KEY_FAILED").then(() => "done" as const);
    if (e?.code === "no_credit") return creditStop(l).then(() => "done" as const); // D-r15
    await failTry(l, `"${intent}": no table or list could be read on this page (${r.why}).`);
    return "again";
  }
  await db(l, async (t) => {
    await updateTraining(t, l.runId, async (tr, ls) => {
      tr.extractTry = undefined;
      await saveStep(t, l, tr, ls, { id: stepIdOf(tr.nextNo), intent: intent.slice(0, 80), page: snap.page_sig, extract: { map: r.map }, by: "ai" }, "ai");
      tr.acts += 1; // L4: an EXTRACT counts toward MAX_ACTS like any act
      tr.extractedOn = [...(tr.extractedOn ?? []), sourceKey(snap.page_sig, r.map)].slice(-20);
      tr.answeredOn = r.answered ? snap.page_sig : undefined;
      tr.tries = 0;
      tr.lastError = undefined;
    });
    await appendRunCard(t, l.userId, l.sessionId, r.card, l.runId);
    // Round-6 MED-A: an order read as `download` that copied a table IS an extract task now: the run's stored action
    // follows what it did (a code fact), so later words read as `extract` ("make it xlsx") stay with this run.
    if (cur.ls.orderAction === "download") await setOrderAction(t, l.runId, "extract");
  });
  l.snap = undefined;
  askSnapshot(l);
  return "done";
}

async function openStep(l: Live, act: ExploreAct, intent: string): Promise<"again" | "done"> {
  const host = openHost(act.url ?? "");
  if (!host) { await failTry(l, `"${intent}": ${String(act.url).slice(0, 80)} is not an https address FINORCH may open.`); return "again"; }
  if (!trainingMay(host)) {
    await pauseWith(l, `Step ${plain(intent)}: ${host} is a government portal and automation is off. Use prepare mode for this task.`, "RULE_STOP");
    return "done";
  }
  const allowed = await db(l, (t) => allowedHosts(t));
  if (!allowed.includes(host)) {
    const state = await db(l, (t) => hostState(t, host));
    if (state === "stop") await pauseWith(l, `Step ${plain(intent)}: your site rule for ${host} is stop, so FINORCH does not open it. Change it in Settings → Site rules, then press done.`, "RULE_STOP");
    else if (state === "human") await pauseWith(l, `Step ${plain(intent)}: your site rule for ${host} is “you do it”, so FINORCH does not work there. Change it in Settings → Site rules to let training open it, then press done.`, "RULE_STOP");
    else await ruleFlow(l, host, act.url!, intent);
    return "done";
  }
  return send(l, l.snap, act, intent);
}

/**
 * D-101: the run has no page (the extension has no tab for it; state, not the explorer's words). The start page, else the site the
 * order names (one small-model call per run, lib/order-site.ts), goes through openStep: allowed -> OPEN; new site ->
 * the rule flow (the user allows it once, then the OPEN runs by itself). Bounded: after MAX_TRIES failed opens the
 * run pauses with plain words.
 */
async function noSite(l: Live, intent: string) {
  const cur = await current(l);
  if (!cur) return;
  let url = cur.tr.startUrl;
  if (!url && !cur.tr.siteTried) {
    await db(l, (t) => updateTraining(t, l.runId, (x) => { x.siteTried = true; }));
    const site = await db(l, async (t) => resolveOrderSite(t, { userId: l.userId, sessionId: l.sessionId, runId: l.runId, runTokenCap: await runTokenCap(t, l.userId) }, l.goal));
    url = site?.url;
  }
  if (!url) {
    return pauseWith(l, "I do not know which website this order is for. Stop this run and give the order again with the site's address (for example https://mail.google.com/).", "UNKNOWN");
  }
  const host = openHost(url) ?? url.slice(0, 80);
  if (cur.tr.tries >= MAX_TRIES) {
    await db(l, (t) => updateTraining(t, l.runId, (x) => { x.tries = 0; }));
    return pauseWith(l, `FINORCH could not open ${host}. Open it in a tab yourself, then press done: the run goes on from that page.`, "OPEN_FAILED");
  }
  wakeIfHeld(l, await openStep(l, { op: "OPEN", url, reason: `open ${host}`.slice(0, 120) }, intent === "the next step" ? `open ${host}` : intent), () => askSnapshot(l));
}

/**
 * Sends one act. The act is written as in flight (durable) in the same tx that checks the run is running with no gate
 * open (R4); the value (TYPE / SELECT by name) is read there too and leaves once in the `do` frame's `value` extra.
 */
async function send(l: Live, snap: Snapshot | undefined, act: ExploreAct, intent: string, o: { post?: Post; heal?: boolean; ladder?: boolean; back?: boolean; popup?: boolean } = {}): Promise<"again" | "done"> {
  if (await holdForCheck(l)) return "again"; // lean tab: the check of the last step said no: this act is not sent
  if (l.rung) { o = { ...o, ladder: true }; l.rung = undefined; }
  if (l.popup) { o = { ...o, popup: true }; l.popup = undefined; }
  // CORE3-A2 (plan row 2): a TYPE into a search box (by the page's markup) is followed by Enter, owned by code. Not a
  // Send: no Yes. The AI never names it.
  const tgt = act.target_id !== undefined ? snap?.els.find((e) => e.id === act.target_id) : undefined;
  const search = tgt?.search === true && !tgt.secret;
  const submit = act.op === "TYPE" && search && (tgt?.role === "textbox" || tgt?.role === "combobox");
  const clean = zRunAct.safeParse({
    op: act.op, reason: intent.slice(0, 120),
    ...(act.target_id !== undefined ? { target_id: act.target_id } : {}),
    ...(act.op === "DRAG" && act.to_id !== undefined ? { to_id: act.to_id } : {}),
    ...(act.value !== undefined ? { value: act.value } : {}),
    ...(act.option !== undefined && act.value === undefined ? { option: act.option } : {}),
    ...(act.file !== undefined ? { file: act.file } : {}),
    ...(act.url !== undefined ? { url: act.url } : {}),
    ...(submit ? { submit: true } : {}),
  });
  if (!clean.success) { await failTry(l, `"${intent}": the action was not complete (${clean.error.issues[0]?.message ?? "invalid"}).`); return "again"; }
  const a = clean.data;
  const extra: Record<string, unknown> = {};
  // CORE2-4 (SPEC-5 §5.3): what the page must show after this act (templates only); checked before the step is saved.
  // D-core3-b5: a TYPE of a session tag into a search box goes straight to the site's own search address when the site has a
  // template (data: search-template.ts) for the host the run is on. The AI named only the tag; the filled address lives in
  // this function (the frame) and nowhere else. The step stays the TYPE (the replay types), so inFlight has no url.
  // Only the act the direct search made (l.directAct) may go as an OPEN; the explorer's own TYPEs, ladder steps and retries are typed.
  // CORE3-B5 (7): the explorer's own TYPE into a search box (markup flag, a session tag as value) goes the same way when no direct search
  // was tried in this run: a run with no plan gets it too. (6): and only into a box the shared Enter rule allows.
  const own = l.ownAct === true && !l.directAct && !l.fromCache && !o.heal && !o.ladder && !l.directTried;
  const cand = (l.directAct || own) && !l.directFailed && a.op === "TYPE" && a.submit && a.value && l.host ? searchTemplateFor(l.host) : undefined;
  const tpl = cand && (!cand.ok || directBoxOk(tgt, templatePath(cand.template))) ? cand : undefined;
  if (own && tpl?.ok) l.directTried = true;
  l.directAct = undefined;
  l.ownAct = undefined;
  const direct: { url?: string } = {};
  const post = o.popup ? undefined : o.post ?? (await learnPost(l, snap, a)); // the direct path keeps the typed path's postcondition (and settleAct checks it shows the search, M1)
  let planItem: string | undefined;
  let sentId: string | undefined;
  // #12 (D-cc1): the AI named the login's user name: it comes from the source that wins (vault or password manager),
  // read before the transaction (a manager is a network call). The AI never sees it (R2).
  const loginHost = a.op === "TYPE" && a.value === PM_USERNAME_NAME ? pageHost(l.host) : undefined;
  // D-stop: with no manager, the user name saved for this site (Settings › Saved logins) when there is one (loginUserToType).
  const pmUser = loginHost ? await loginUserToType(pmRun(l), l.userId, { runId: l.runId }, loginHost, snap?.url_path) : undefined;
  let loginTyped: string | undefined;
  let capped = false;
  const sent = await db(l, async (t) => {
    const [run] = await t.select({ status: runs.status, ls: runs.loopState }).from(runs).where(eq(runs.id, l.runId)).for("update");
    const [open] = await t.select({ id: gateEvents.id }).from(gateEvents).where(and(eq(gateEvents.runId, l.runId), isNull(gateEvents.closedAt))).limit(1);
    if (!run || open || !(run.status === S.running || run.status === S.queued)) return false;
    if (run.status === S.queued) await transition(t, l.runId, S.running);
    if (a.op === "TYPE" || (a.op === "SELECT" && a.value)) {
      const v = pmUser !== undefined ? pmUser : await valueToType(t, { runId: l.runId }, a.value!);
      if (v === null) return "missing" as const;
      if (pmUser) await notePmValue(t, l.runId, pmUser); // #12 (R2): its hashes mask a page echo, like a vault value
      if (a.op === "TYPE" && snap?.els.some((e) => e.secret)) loginTyped = v; // #12: typed on a login page (any name)
      // Owner 15 Dec (bug 3): the search address holds only a value of THIS run (its order or the user's answer), never a
      // profile value and never the order's message; else the search is typed like any TYPE.
      const own = tpl?.ok ? (await runValueInfo(t, l.runId)).find((x) => x.name === a.value) : undefined;
      if (tpl?.ok && own?.scope === "run" && run.ls.training?.valueRoles?.[own.name] !== "message") direct.url = fillChecked(tpl.template, tpl.host, v);
      if (!direct.url) extra.value = v; // PRIVACY: in memory until the frame leaves, then dropped
    }
    // M12 J10: the "what I see" line (page heading, the control's label); OPEN leaves the page, so nothing of it.
    const held = snap && a.op !== "OPEN" ? await runValueHashes(t, l.runId) : undefined;
    const seen = held ? seenOf(snap, a.target_id, (s) => held.has(textHash(s))) : {};
    let actStep: string | undefined;
    const sentAt = await dbNowMs(t); // round 5 L1: the DB clock, as stored_files.created_at
    const sentOk = await updateTraining(t, l.runId, (tr, ls) => {
      // Fix allow-loop: the hard cap on EVERY path (advance() is skipped by a refused OPEN's retry, a rule's held OPEN, a ladder rung).
      if (tr.acts >= MAX_ACTS) { capped = true; return false; }
      const id = `a${tr.acts + 1}`;
      tr.acts += 1;
      actStep = stepIdOf(tr.nextNo);
      tr.inFlight = {
        id, op: a.op, reason: a.reason, beforeSig: snap?.page_sig, epoch: l.epoch, sentAt,
        ...(a.target_id !== undefined ? { targetId: a.target_id } : {}), ...(a.to_id !== undefined ? { toId: a.to_id } : {}), ...(a.value ? { value: a.value } : {}),
        ...(a.option !== undefined ? { option: a.option } : {}), ...(a.file ? { file: a.file } : {}), ...(a.url ? { url: a.url } : {}),
        ...(act.plan_step && ls.plan ? { planStep: Math.min(act.plan_step, ls.plan.length) } : {}),
        ...(post ? { post: post as { kind: string } } : {}), ...(o.heal ? { heal: true as const } : {}),
        ...(a.submit ? { submit: true as const } : {}), ...(search && tgt?.role === "button" ? { search: true as const } : {}), ...(o.ladder ? { ladder: true as const } : {}),
        ...(o.popup ? { popup: true as const } : {}),
      };
      planItem = ls.plan?.[ls.planDone ?? 0];
      sentId = id;
      if (act.plan_step && ls.plan) ls.planAt = Math.min(act.plan_step, ls.plan.length);
      tr.seen = seen;
      if (a.value) ls.valuesUsed = [...new Set([...(ls.valuesUsed ?? []), a.value])].slice(0, 200);
      ls.stepsExpected = Math.max(ls.stepsExpected ?? 0, tr.steps.length + 3);
      extra.step_id = stepIdOf(tr.nextNo);
      return true;
    });
    // fix7 (MED-1): a file still tagged with this step id is left from an earlier act (late, or after a lost reply): nothing carries over to the new act.
    if (sentOk && actStep) await detachStepFiles(t, l.runId, actStep);
    return sentOk;
  });
  // #12: the hash of a value code typed on a login page (only once the frame went), so the password follows that account.
  const typedHost = pageHost(l.host);
  if (sent && sent !== "missing" && loginTyped !== undefined && typedHost) noteLoginTyped(l.runId, typedHost, loginTyped);
  loginTyped = undefined;
  if (capped) { await finish(l, `Training stopped at the ${MAX_ACTS} step limit before the goal was reached.`); return "done"; }
  if (sent === "missing") { await askFor(l, [{ name: a.value!, label: labelOfName(a.value!) }], intent); return "done"; }
  if (!sent) return "done";
  if (a.target_id !== undefined && l.epoch !== undefined && !direct.url) extra.epoch = l.epoch;
  // CORE3-B5 (7): no plan item: a click on a search-submit button (markup flag) is remembered under the search key.
  const locIntent = planItem ?? (a.op === "CLICK" && isSearchSubmit(tgt) ? SEARCH_INTENT : undefined);
  l.loc = locIntent && snap && !o.heal && !o.ladder ? { sig: snap.page_sig, intent: locIntent, ...(l.fromCache ? { cached: true } : {}) } : undefined;
  if (a.op === "WAIT") extra.wait_ms = 1000;
  if (a.op === "OPEN" && o.back) extra.back = true; // run 4: the run's own away tab goes back to its site
  l.before = snap;
  l.result = undefined;
  l.relooks = 0;
  l.polls = 0;
  l.postVerdict = undefined;
  l.lastActOp = direct.url ? "OPEN" : a.op;
  const ok = sendToRun(l.runId, { t: "do", act: direct.url ? { op: "OPEN", reason: a.reason, url: direct.url } : a, value_ttl_ms: VALUE_TTL_MS }, extra);
  l.directSent = direct.url && tpl?.ok && sentId ? { id: sentId, host: tpl.host, path: urlPattern(tpl.template.replace(/\{session\.[a-z0-9_]+\}/, "x")), sig: snap?.page_sig ?? "" } : undefined;
  direct.url = undefined; // D-core3-b5: the filled address leaves once, like the value
  extra.value = undefined; // B4.4: the value leaves once
  if (ok) l.sent.push("act");
  if (!ok) {
    // No socket: nothing left this process. The reconnect (onOpen) clears the in-flight act and looks again.
    return "done";
  }
  const cur = await current(l);
  if (cur) sendProgress(l, cur);
  const id = cur?.tr.inFlight?.id;
  clearTimeout(l.timer);
  l.timer = setTimeout(() => void enqueue(l, "reply timeout", () => lostReply(l, id)), REPLY_MS);
  return "done";
}

/** The value names this run holds a filled, valid value for (names only). */
const filledNames = async (l: Live) => new Set((await db(l, (t) => runValueNames(t, l.runId))).filter((v) => v.filled).map((v) => v.name));

/**
 * CORE2-4 (SPEC-5 §5.3): the postcondition of one learning act, from what code knows (never from the model's words):
 * OPEN = the tab is on that host; TYPE / SELECT = the executor's read-back (search box: kind search); a CLICK on
 * a list row or a control whose label is a value of this run = open_item (the header is that value) or, on a link,
 * play (the heading holds it). A row with no value yet is the row of the plan's "Search the <noun>" item: that value
 * is looked up in the order first. Any other click: no extra check (its own expect check decides). Templates only.
 */
async function learnPost(l: Live, snap: Snapshot | undefined, a: { op: string; url?: string; target_id?: number }): Promise<Post | undefined> {
  if (a.op === "OPEN") { const h = openHost(a.url ?? ""); return h ? { kind: "open_url", url: `https://${h}/*` } : undefined; }
  const el = a.target_id === undefined ? undefined : snap?.els.find((e) => e.id === a.target_id);
  if (!el || el.secret) return undefined;
  // A field's own check is the executor's read-back (D-147, `not_typed`) and its state: no box name is kept (a renamed
  // box that a self-heal finds must still pass).
  if (a.op === "TYPE") return { kind: isSearchBox(el.role, el.label) ? "search" : "type" };
  if (a.op === "SELECT") return { kind: "select" };
  if (a.op !== "CLICK" || isChoiceControl(el.role)) return undefined; // live run 6: a radio / checkbox opens no item
  const tagOf = await db(l, (t) => tagsOfRun(t, l.runId));
  let param = el.label ? templateOf(el.label, tagOf).params[0] : undefined;
  if (!param && el.row) {
    const want = searchItemName((await current(l))?.ls.plan);
    if (want) {
      if (!(await filledNames(l)).has(want)) await fromOrder(l, [{ name: want, label: labelOfName(want) }]);
      if ((await filledNames(l)).has(want)) param = want.slice("session.".length);
    }
  }
  if (!param) return undefined;
  return el.role === "link" && !el.row ? { kind: "play", title: `{${param}}` } : { kind: "open_item", header: `{${param}}` };
}

/** The checks' view of the page: the snapshot, the tab's host and the run's value hashes (never a value). */
const postPage = async (l: Live, t: Tx, snap: Snapshot) => ({ snap, ...(l.host ? { host: l.host } : {}), hashes: await paramHashes(t, l.runId, []) });

/**
 * CORE2-4 (SPEC-5 §5.3): the in-flight act's postcondition on the snapshot after it. Not met yet: look again at
 * 100 / 250 / 500 / 1000 ms … (about 5 s in all: a page that draws later is not a failure); the act stays in flight.
 * True = another look was asked for. The verdict (pass, or fail after the last look) is left for settleAct.
 */
async function postPolled(l: Live, inf: NonNullable<TrainingLoopState["inFlight"]>, after: Snapshot): Promise<boolean> {
  l.postVerdict = undefined;
  const post = asPost(inf.post);
  if (!post || !l.result?.ok) return false;
  const v = await db(l, async (t) => checkPost(post, await postPage(l, t, after)));
  const n = l.polls ?? 0;
  if (v.pass || n >= POST_POLL_MS.length) { l.postVerdict = v; l.polls = 0; return false; }
  l.polls = n + 1;
  clearTimeout(l.timer);
  l.timer = setTimeout(() => void enqueue(l, "reply timeout", () => lostReply(l, inf.id)), REPLY_MS);
  askSnapshot(l, POST_POLL_MS[n]);
  return true;
}

/**
 * CORE2-4 (PC-3): code's one self-heal after an open_item postcondition failed (the explorer opened another chat, or
 * the chat did not open): the value is searched first when the page has a search box and no step searched it, then
 * the ONE row whose text is the value (by hash; two or none = no heal) is clicked, with the same check. Bounded: the
 * heal is cleared when its click is sent or no single row fits; R7's tries still count. True = an act was sent.
 */
async function healStep(l: Live, snap: Snapshot, tr: TrainingLoopState): Promise<boolean> {
  const h = tr.heal!;
  const param = h.name.slice("session.".length);
  const hashes = await db(l, (t) => paramHashes(t, l.runId, []));
  const set = hashes(param);
  const rows = set?.size ? snap.els.filter((e) => !e.secret && e.row && e.label !== undefined && set.has(textHash(e.label))) : [];
  const searched = tr.steps.some((s) => s.op === "TYPE" && s.value === h.name);
  const box = searchBoxOf(snap);
  if (h.kind === "open_item" && set?.size && !searched && box) {
    const words = labelOfName(h.name).toLowerCase();
    await sendWake(l, snap, { op: "TYPE", target_id: box.id, value: h.name, reason: `search the ${words}` }, `search the ${words}`);
    return true;
  }
  await db(l, (t) => updateTraining(t, l.runId, (x) => { x.heal = undefined; }));
  if (h.kind !== "open_item" || rows.length !== 1) return false;
  await sendWake(l, snap, { op: "CLICK", target_id: rows[0]!.id, reason: h.intent.slice(0, 120) }, h.intent, { post: { kind: "open_item", header: `{${param}}` }, heal: true });
  return true;
}

/** No reply in REPLY_MS: the act may have run. Never assumed done; the socket is re-synced (4001 -> reconnect). */
async function lostReply(l: Live, id: string | undefined) {
  const cur = await current(l);
  if (!cur?.tr.inFlight || cur.tr.inFlight.id !== id) return;
  await clearInFlight(l, `"${cur.tr.inFlight.reason}": no answer from the page. It may have run: look at the page before acting again.`, true);
  l.sent = [];
  closeRun(l.runId, CLOSE.badJwt); // shortcut: a lost reply re-syncs by closing the socket (the extension reconnects) — upgrade: echo a do id in result frames
}

/** D-core3-lows (B5): the code's retry of a direct search belongs to the page it was found on; a gate, a hint or a restart ends it. */
function dropDirectRetry(l: Pick<Live, "directRetry" | "directRetryOpened" | "directRetrySig" | "retryBox">) {
  l.directRetry = undefined;
  l.directRetryOpened = undefined;
  l.directRetrySig = undefined;
  l.retryBox = undefined;
}

async function clearInFlight(l: Live, why: string | undefined, countTry: boolean) {
  clearTimeout(l.timer);
  l.result = undefined;
  await db(l, (t) => updateTraining(t, l.runId, async (tr) => {
    if (tr.inFlight) await detachStepFiles(t, l.runId, stepIdOf(tr.nextNo)); // fix6 (M-2): the act is gone; so is the file's link to a step
    tr.inFlight = undefined;
    l.directSent = undefined; // N3: the act in flight is gone, so is the note that it was a direct OPEN
    dropDirectRetry(l); // D-core3-lows: a gate, a stop or a drop ends the retry; it must not type on the next page that has a box
    if (why) tr.lastError = why.slice(0, 300);
    if (countTry) tr.tries += 1;
  }));
}

// ── Results and the step saver (FX5.4) ─────────────────────────────────────

/**
 * D-dialog1: the site's own boxes the last act opened go to the run's step log (run_trail: kind, who, message length;
 * never the text) and, when FINORCH pressed OK on one, to the next explorer turn as a one-shot note.
 */
async function noteDialogs(l: Live, dialogs: Extract<TrainingInFrame, { t: "result" }>["dialogs"]) {
  if (!dialogs?.length) return;
  const tr = (await current(l))?.tr;
  const stepId = tr?.inFlight ? stepIdOf(tr.nextNo) : null; // the step the act in flight would be saved as
  await db(l, async (t) => { for (const row of dialogTrail(dialogs, stepId)) await writeTrail(t, l.runId, l.userId, row); });
  const note = dialogExplorerNote(dialogs);
  if (note) l.dialogNote = note;
  console.log(`training: run ${l.runId} site box ${dialogs.map((d) => `${d.kind}:${d.by}`).join(",")}`); // kinds only, never the text
}

/** D-dialog1: the explorer's one-shot note about an answered site box (read once, then gone). */
function takeDialogNote(l: Live): string | undefined {
  const n = l.dialogNote;
  l.dialogNote = undefined;
  return n;
}

async function onResult(l: Live, msg: Extract<TrainingInFrame, { t: "result" }>) {
  await noteDialogs(l, msg.dialogs);
  if (!msg.ok && msg.failure === "away") {
    // X13: the run tab is on a host outside the allow-list. Nothing ran there; not a failed try (D-99).
    l.sent.shift();
    if ((await current(l))?.tr.stuck?.done) await doneChecked(l, undefined); // M8 F3: the step led off the site
    const nowTr = (await current(l))?.tr;
    const inf = nowTr?.inFlight;
    // 9 Dec: site-made only from a positive signal. (a) An OPEN of ours is in flight: its redirect chain ended on this host.
    // (b) The run's own start-page load: the start URL is set and no snapshot was taken yet (tr.reset unset, no act).
    // Anything else (the owner typing a URL, a late redirect after our CLICK or TYPE, a WAIT) keeps the away wait.
    // shortcut: the extension does not send the redirect URL (only the host), so the rule's URL is https://<host>/ — upgrade: carry the URL in the away result.
    const siteMade = inf?.op === "OPEN" || (!inf && !!nowTr?.startUrl && !nowTr.reset && nowTr.acts === 0 && l.lastActOp === undefined);
    if (inf?.op === "OPEN") {
      // The OPEN did navigate: the site sent the tab on (Gmail -> accounts.google.com to sign in).
      const host = openHost(inf.url ?? "");
      await db(l, (t) => updateTraining(t, l.runId, (tr, ls) => {
        if (host && !tr.domains.includes(host)) tr.domains.push(host);
        tr.startUrl ??= inf.url;
        ls.site ??= host ?? undefined;
      }));
    }
    // Run 4: the run's own CLICK / TYPE / SELECT led the tab off the site (a link to another site), not the owner and not a redirect.
    const ownLeave = OWN_LEAVE_OPS.has(inf?.op ?? l.lastActOp ?? "");
    if (inf) await clearInFlight(l, undefined, false);
    return enterAway(l, msg.host, siteMade, ownLeave);
  }
  if (l.sent.shift() === "wait") {
    const was = await current(l);
    if (!msg.ok && was?.tr.phase === "stuck" && was.tr.stuck?.done) {
      // M8 F3: no page to compare (the tab is closed, loading or held): "done" still works; the step is saved as is.
      if (await doneChecked(l, undefined)) setTimeout(() => void enqueue(l, "retry snapshot", async () => askSnapshot(l)), NO_PAGE_RETRY_MS);
      return;
    }
    if (was?.tr.phase === "away") {
      if (!msg.ok) pollAway(l); // the tab is closed or loading: look again (the snapshot, if any, ends the away)
      return;
    }
    // The reply to a snapshot WAIT (its snapshot is a plain fresh one). `no_page`: the run has no tab yet (training
    // started without a start page): the explorer goes first with an OPEN on an allowed site.
    if (!msg.ok && msg.failure === "no_page" && !l.snap && !l.noPage) {
      l.noPage = true;
      await advance(l);
      return;
    }
    if (!msg.ok && !l.snap) {
      // The tab has no readable page (an error page, a site that refuses the browser): look again a few times, then
      // tell the user in plain words instead of waiting in "queued" with no message. M9 H2: a held tab (human step,
      // paused, taken over) or a gate is looked at again after 1 s and not counted; the card only while exploring.
      const cur = await current(l);
      const next = snapFailStep(msg.failure, l.snapFails ?? 0, cur ? { status: cur.status, phase: cur.tr.phase } : undefined);
      // Codes only (a known exec failure code or "unknown"), never page text or a value.
      console.log(`training: run ${l.runId} start page ${failureClass(msg.failure)} (${zExecFailure.safeParse(msg.failure).data ?? "unknown"}) -> ${next.do} ${next.fails}`);
      l.snapFails = next.fails;
      if (next.do === "relook" || next.do === "retry") {
        clearTimeout(l.timer);
        l.timer = setTimeout(() => void enqueue(l, "start page retry", async () => { if (!l.snap) askSnapshot(l); }), next.ms);
        return;
      }
      if (next.do === "quiet") return;
      const host = (cur?.tr.startUrl ? openHost(cur.tr.startUrl) : null) ?? "the site";
      // Live run 8 (shop-contact after shop-search): the site walled this browser a short while ago; its page that now does not load
      // is the same refusal, said plainly (no "safety rule" setup wait).
      if (recentWall(host)) return siteRefused(l, { kind: "bot_wall", why: "again", message: botWallAgainMessage(host) });
      return pauseWith(l, `The page of ${host} did not load in the run tab (the site may be down, or it refuses this browser). Reload the tab or open the page yourself, then press done.`, "OPEN_FAILED");
    }
    // Live run 10 (weather-hyderabad): a look failed while the run holds the page it read just before (the screenshot look after a
    // step; the weather site's ads kept the tab loading past the extension's 15 s wait). The reply was dropped here and nothing asked
    // again: the run sat on "running" with no word. Now it looks again twice, then goes on with the page it holds.
    if (!msg.ok) {
      const next = knownPageLook(msg.failure, l.knownLookFails ?? 0);
      if (next.do === "held") return; // the user's turn or a gate: the owner's answer (resume, continue) looks again
      l.knownLookFails = next.fails;
      // Codes only (a known exec failure code or "unknown"), never page text or a value.
      console.log(`training: run ${l.runId} look ${zExecFailure.safeParse(msg.failure).data ?? "unknown"} on a page it holds -> ${next.do}${next.do === "retry" ? ` ${next.fails}` : ""}`);
      if (next.do === "retry") {
        const extra = l.lookExtra ?? {};
        setTimeout(() => void enqueue(l, "look again", async () => askSnapshot(l, 0, extra)), next.ms);
        return;
      }
      l.shotLook = false;
      l.shotTries = 2; // no screenshot look for this explorer call: the page it holds is read from its table
      await advance(l);
    }
    return;
  }
  const cur = await current(l);
  const inf = cur?.tr.inFlight;
  if (!cur || !inf) return; // the reply to a snapshot WAIT
  const failure = msg.ok ? undefined : (zExecFailure.safeParse(msg.failure).data ?? "exec_error");
  const check = msg.check ? zCheck.safeParse(msg.check).data : undefined;
  l.result = { ok: msg.ok, failure, check };
  // D-core3-b5b (H1): the extension refused the direct OPEN (host not allowed / not granted / bad address / invalid act): not a
  // failed try. From now on the search is typed; a fresh look at the page, then the explorer.
  if (failure && l.directSent && inf.op === "TYPE" && (failure.startsWith("open_") || failure === "invalid_act")) {
    l.directSent = undefined;
    l.directFailed = true;
    await clearInFlight(l, undefined, false);
    l.snap = undefined;
    return askSnapshot(l);
  }
  if (!failure || !NO_SNAPSHOT.has(failure)) return; // the snapshot follows
  // No snapshot follows (CONTRACT §5.3): decide now.
  // The act did not run; the `gate` frame (sent before this result) opened the gate. D-core3-a1-2: no gate open means
  // the extension matched no gate (it never opens one by itself now): a failed try like any refusal, never a hand-over.
  if (failure === "gate" && (cur.openGate || cur.tr.phase === "gate" || cur.tr.phase === "review")) return clearInFlight(l, undefined, false);
  if (failure === "paused" || failure === "taken_over" || failure === "human_step") {
    // Never-stuck: the extension refused on its copy of the run's phase. The server's state decides: a run that runs with
    // no gate, no human step and no hold means the copy is old (a resume in the chat it missed). Tell it (state_changed),
    // count a try and look again after a pause; at MAX_TRIES the owner gets a card, never a silent wait.
    const stale = cur.status === S.running && !cur.openGate && cur.tr.phase !== "stuck" && !cur.tr.held;
    if (!stale) return clearInFlight(l, undefined, false);
    await clearInFlight(l, `"${inf.reason}" was refused: ${NEVER_STUCK_TERMS.stalePhase}`, true);
    sendToRun(l.runId, { t: "state_changed", facts: ["phase"], phase: "running" });
    const tries = (await current(l))?.tr.tries ?? 0;
    if (tries >= MAX_TRIES) {
      await db(l, (t) => updateTraining(t, l.runId, (x) => { x.tries = 0; }));
      return pauseWith(l, `${NEVER_STUCK_TERMS.stalePhase} ${NEVER_STUCK_TERMS.next}`, "OPEN_FAILED");
    }
    l.snap = undefined;
    setTimeout(() => void enqueue(l, "retry snapshot", async () => askSnapshot(l)), retryMs(tries));
    return;
  }
  if (failure === "dialog") {
    // D-dialog1: the act opened the site's own question box (a prompt: typed text). FINORCH never types into it: the user does
    // this one step (no failed try; the page is frozen until they answer, so no look is asked for now).
    return humanStep(l, PROMPT_INTENT, { box: true });
  }
  if (failure === "aborted") {
    // M12 J6: the user stopped this step (abort_step): not a failed try. Look again; the explorer gets the guidance.
    await clearInFlight(l, `"${inf.reason}" was stopped by the user before it finished. Look at the page and follow the user's latest guidance.`, false);
    l.snap = undefined;
    return askSnapshot(l);
  }
  if (failure === "open_not_allowed") {
    const host = openHost(inf.url ?? "");
    // Fix allow-loop (run 01a25c98): the app already allows this host, so the rule flow cannot help: the extension has an old
    // allow-list. A failed try (bounded by MAX_TRIES), a look again later; then the owner, with the one thing that fixes it.
    const hosts = host ? await db(l, (t) => allowedHosts(t)) : [];
    if (host && hosts.includes(host)) {
      // Never-stuck: the refusal names the copy that decided it (`ver`). The same version as the app's list = the extension
      // read the current list and still says no (not a stale copy): another try cannot help, the owner gets the card now.
      const current_ = msg.ver !== undefined && msg.ver === factVersion(hosts);
      await clearInFlight(l, `The extension refused to open ${host} although the app allows it.`, true);
      sendToRun(l.runId, { t: "allowlist_changed" });
      if (current_ || ((await current(l))?.tr.tries ?? 0) >= MAX_TRIES) {
        await db(l, (t) => updateTraining(t, l.runId, (x) => { x.tries = 0; }));
        return pauseWith(l, SKILL_MSG_TERMS.extensionCouldNotOpen(host), "OPEN_FAILED");
      }
      setTimeout(() => void enqueue(l, "retry snapshot", async () => askSnapshot(l)), retryMs((await current(l))?.tr.tries ?? 1));
      return;
    }
    await clearInFlight(l, undefined, false);
    return host ? ruleFlow(l, host, inf.url!, inf.reason) : undefined;
  }
  if (failure === "open_not_granted") {
    await clearInFlight(l, undefined, false);
    return pauseWith(l, `Step ${plain(inf.reason)}: press "allow" for ${openHost(inf.url ?? "") ?? "this site"} in the FINORCH side panel, then press done.`, "RULE_STOP");
  }
  // Never-stuck: a `gate` refusal with no gate open here is the extension's old copy of a gate: close it there too.
  if (failure === "gate") sendToRun(l.runId, { t: "gate_closed" });
  await clearInFlight(l, `"${inf.reason}" did not work: ${failure.replace(/_/g, " ")}.`, true);
  setTimeout(() => void enqueue(l, "retry snapshot", async () => askSnapshot(l)), retryMs((await current(l))?.tr.tries ?? 1));
}

/** Never-stuck: the pause before an automatic retry grows with the tries (3 s, 6 s, 10 s max: a bench short timer). */
const retryMs = (tries: number) => Math.min(NO_PAGE_RETRY_MS * 2 ** Math.max(0, tries - 1), 10_000);

/**
 * A click moved the address but the page under it is still the old one (a single-page app that draws the new page
 * later, or goes back): too early to judge. Keep the act in flight and look again a little later; the act is judged
 * on that later page. True = another look was asked for. After MAX_RELOOKS the act is judged on what is there.
 */
function lookAgain(l: Live, inf: NonNullable<TrainingLoopState["inFlight"]>, after: Snapshot): boolean {
  if (inf.op !== "CLICK" || !l.result?.ok || (l.relooks ?? 0) >= MAX_RELOOKS) return false;
  if (clickEffect(l.before, after, l.result.check, { search: isSearchSubmit(l.before?.els.find((e) => e.id === inf.targetId)) }) !== "unsettled") return false;
  l.relooks = (l.relooks ?? 0) + 1;
  clearTimeout(l.timer);
  l.timer = setTimeout(() => void enqueue(l, "reply timeout", () => lostReply(l, inf.id)), REPLY_MS);
  askSnapshot(l, RELOOK_MS);
  return true;
}

/** The snapshot after the in-flight act: expect check, then save the step or count a failed try. */
async function settleAct(l: Live, after: Snapshot) {
  clearTimeout(l.timer);
  const r = l.result;
  l.result = undefined;
  const pv = l.postVerdict;
  l.postVerdict = undefined;
  const before = l.before;
  l.changedFrom = before;
  let ask: { hint: string; host: string } | undefined;
  let checkJob: { stepId: string; intent: string; after: Snapshot } | undefined; // Q2: a saved step that changed the page
  // After a second look the extension's check is about the first one: the page facts come from this snapshot.
  if (r?.check && before && l.relooks) r.check = { ...r.check, page_changed: before.page_sig !== after.page_sig, url_changed: before.url_path !== after.url_path };
  // fix6 (M-2): a download button does not change the page. A file the site downloads while the click is in flight is the click's
  // effect: when the click showed none, wait a short while for the file (the extension uploads it a moment after) and let it pass.
  const flying = (await current(l))?.tr;
  const stepNow = flying ? stepIdOf(flying.nextNo) : undefined;
  const noEffect = flying?.inFlight?.op === "CLICK" && !!r && (r.failure === "no_effect"
    || (r.ok && ["none", "unsettled"].includes(clickEffect(before, after, r.check, { search: isSearchSubmit(before?.els.find((e) => e.id === flying.inFlight!.targetId)) }))));
  l.occluded = r?.failure === "occluded" || undefined; // D-pop7b: a cover over the target: the next look closes a pop-up first
  const downloaded = !!stepNow && noEffect && (await fileArrived(l.userId, l.runId, stepNow, undefined, { since: flying!.inFlight!.sentAt ?? Date.now(), slotted: true }));
  await db(l, async (t) => {
    await updateTraining(t, l.runId, async (tr, ls) => {
      let triedBefore = 0; // L2: failed tries of this act before it passed (for the step memory)
      const inf = tr.inFlight;
      if (!inf) return;
      tr.inFlight = undefined;
      const direct = l.directSent?.id === inf.id ? l.directSent : undefined; // N3: only for the act this note belongs to
      l.directSent = undefined;
      const retryPage = inf.op === "TYPE" ? l.retryBox : undefined; // D-core3-lows: the retry TYPE is saved for the page the box was found on
      l.retryBox = undefined;
      const clicked = before?.els.find((e) => e.id === inf.targetId);
      const effect = inf.op === "CLICK" && r?.ok ? clickEffect(before, after, r.check, { search: isSearchSubmit(clicked) }) : undefined;
      let verdict = r ? expectPasses(inf.op, r.ok, r.check, r.failure, effect) : { pass: false, why: "no result came back" };
      // fix6 (M-2): the click's effect was a file: it passes (its step gets `saves_file` at the end; replay checks the file, not the page).
      // fix7 (MED-1): never over a page or field error the click showed (r.check.new_error)
      const viaFile = downloaded && inf.op === "CLICK" && !verdict.pass && !r?.check?.new_error && (effect === "none" || effect === "unsettled" || r?.failure === "no_effect");
      if (viaFile) verdict = { pass: true };
      // D-pop7b: code's own press that closed an ordinary pop-up: never a saved step (the pop-up may not come back on the
      // next run), never a model try. It worked: the explorer is told and goes on. It did nothing: the explorer is told too.
      if (inf.popup) {
        tr.batch = undefined;
        if (verdict.pass) { tr.tries = 0; tr.ladder = undefined; tr.lastError = (l.popupNote ?? popupClosedNote("Close", false)).slice(0, 300); }
        else tr.lastError = `Code pressed the pop-up's close control, but the page did not change. ${POPUP_IGNORE_NOTE}`.slice(0, 300);
        l.popupNote = undefined;
        return;
      }
      // CORE2-4 (PC-1, PC-3): the act ran but the page does not show its postcondition: the step is NOT done (not
      // saved, no tick). An open_item that failed gets code's one self-heal next (healStep), once per step.
      const post = asPost(inf.post);
      const postFailed = verdict.pass && !viaFile && !!pv && !pv.pass;
      if (postFailed) verdict = { pass: false, why: `the page does not show it (${(pv as { reason: string }).reason})` };
      if (postFailed && post?.kind === "open_item" && !inf.heal && typeof post.header === "string") {
        const p = /^\{([a-z][a-z0-9_]{0,39})\}$/.exec(post.header);
        if (p) tr.heal = { name: `session.${p[1]}`, intent: inf.reason, kind: post.kind };
      }
      // D-core3-b5c (M1, N1): a direct search address passes when the tab landed on the template's own host and its own path and
      // the page shows no error element (structure and the extension's own check only, no words, no value). A page that does not:
      // not saved; code types the same search (same box tag) next. The page's result titles are not looked at.
      if (direct && verdict.pass) {
        const landed = !!l.host && sameSite(l.host, direct.host) && after.url_path === direct.path
          && !after.els.some((e) => e.role === "error") && !r?.check?.new_error
          && !statusNotLanded(l.status); // CORE3-B5 (8): a 401 / 403 / 3xx main document is a sign-in wall, not the results page
        if (!landed) {
          verdict = { pass: false, why: "the page after the search address is not the site's results page" };
          l.directFailed = true;
          l.directRetry = inf.value;
          l.directRetrySig = direct.sig || undefined;
        }
      }
      // A click that ran but showed no effect is not saved (no proof it worked), and it is remembered like an act
      // that ran: the loop guard then stops the explorer from pressing the same control again and again.
      const ran = !verdict.pass && (effect === "none" || effect === "unsettled" || r?.failure === "no_effect" || postFailed);
      if (!verdict.pass) {
        // fix6 (M-2): a file that came with an act that failed belongs to no step (the next act is saved under the same id).
        await detachStepFiles(t, l.runId, stepIdOf(tr.nextNo));
        // CORE3-A2: a failed act ends any batch; a rung of the ladder that failed is not a model try (the ladder counts it).
        tr.batch = undefined;
        if (!inf.ladder) tr.tries += 1;
        const search = inf.search === true && effect === "none";
        tr.lastError = `"${inf.reason}" did not work: ${verdict.why}.${search ? " The search has not run: no results appeared and the address did not change. Code will try another way." : ran ? " The click ran. Check that what it needs is on the page, or choose another action." : ""}`.slice(0, 300);
        // CORE3-A2 (plan row 3): a click that did nothing enters the code's retry ladder, not the human step.
        if (inf.op === "CLICK" && (effect === "none" || effect === "unsettled" || r?.failure === "no_effect" || r?.failure === "no_match") && before) {
          const f = before.els.find((e) => e.id === inf.targetId);
          const key = ladderKey(before.page_sig, f);
          const sameKey = tr.ladder?.key === key;
          tr.ladder = { key, kind: "click", go: true, used: sameKey ? tr.ladder!.used : [], tried: [...new Set([...(sameKey ? tr.ladder!.tried : []), ...(inf.targetId !== undefined ? [inf.targetId] : [])])] };
        }
        if (!ran) return;
      } else {
        triedBefore = tr.tries;
        tr.tries = 0;
        tr.lastError = undefined;
        if (!inf.ladder) tr.ladder = undefined; // a rung that worked keeps the ladder's memory (no second Enter rung)
        else if (tr.ladder) tr.ladder.go = undefined;
        // CORE3-A2: a list of acts goes on only while the page stays the same; a new address ends it.
        if (tr.batch && (after.url_path !== tr.batch.path || (inf.op === "CLICK" && before && after.page_sig !== before.page_sig))) tr.batch = undefined;
      }
      // CORE3-A2 (plan row 2): the loop guard remembers only an act with a VERIFIED effect, so a retry of an act that
      // did nothing (the first click only closed the suggestions) is never blocked as "repeating".
      if (verdict.pass && inf.op !== "SCROLL" && inf.op !== "WAIT") {
        // Loop guard memory: the act that ran, as a value-blind key (the same key decide() builds for the next proposal).
        const on = before?.els.find((e) => e.id === inf.targetId);
        const key = actKey({ op: inf.op, value: inf.value, option: inf.option, file: inf.file, url: inf.url, target_id: inf.targetId }, on);
        // B4: "moved" (paging, not a loop) only when the new path is neither the page it ran on nor the page before
        // that: a reload of the same page or a back-and-forth between two pages is still a repeat.
        const back = tr.recent?.at(-1)?.from;
        const moved = !!r?.check?.url_changed && !!before && after.url_path !== before.url_path && after.url_path !== back;
        // D-choices R5: an act after which new elements appeared on the same page (a menu opened) made progress.
        const fresh = before && !moved ? diffSnapshots(before, after) : undefined;
        // Only new CHOICE items count (a toast or a changing label that appears each time is no progress: the guard stays).
        const items = fresh && !fresh.newPage ? after.els.filter((e) => fresh.fresh.has(e.id) && (e.role === "radio" || e.role === "checkbox")) : [];
        const grew = items.length >= 2;
        if (grew) {
          const options = items.filter((e) => e.label && !/^\[.*\]$/.test(e.label)).map((e) => e.label!.slice(0, 80));
          if (options.length >= 2) tr.opened = { key, options: [...new Set(options)].slice(0, 8) };
        }
        tr.recent = [...(tr.recent ?? []), { key, ...(moved ? { moved: true } : {}), ...(grew ? { grew: true } : {}), ...(before ? { from: before.url_path } : {}) }].slice(-RECENT_KEEP);
      }
      if (!verdict.pass) return;
      if (inf.op === "DRAG") l.dropped = true; // the extension answers ok only when the drop changed the page (execute.ts drag)
      else l.dropSteps = undefined; // another act worked: the drop is no longer the last thing done
      // CORE2-4 (PC-1): the checklist ticks the item this checked act's words match (and every item before it), never
      // the item the model claimed (`plan_step` only marks what is worked on).
      if (ls.plan) ls.planDone = planDoneAfterAct(ls.plan, ls.planDone ?? 0, { op: inf.op, intent: inf.reason, ...(post ? { kind: post.kind } : {}) });
      if (inf.op === "OPEN") {
        const host = openHost(inf.url ?? "");
        if (host && !tr.domains.includes(host)) tr.domains.push(host);
        tr.startUrl ??= inf.url;
        ls.site ??= host ?? undefined;
        return;
      }
      if (inf.op !== "CLICK" && inf.op !== "TYPE" && inf.op !== "SELECT" && inf.op !== "UPLOAD" && inf.op !== "DRAG") return; // SCROLL / WAIT: not saved
      const found = before?.els.find((e) => e.id === inf.targetId);
      // R2: a label that is the text of a session value (the chat row "chinnu" found by searching the typed name) is
      // never saved in the recipe; the step keeps its other labels (key / position).
      const echo = found?.label !== undefined && (await runValueHashes(t, l.runId)).has(textHash(found.label));
      // CORE2-3 (RC-3): a label that is, or holds, a value of THIS run is saved as its template ("{contact}",
      // "{search_query} (official video)"), so the replay finds the row of its own value; another value: dropped.
      const tagOf = await tagsOfRun(t, l.runId);
      const label = savedLabel(found?.label, tagOf);
      const el = found && (echo || label !== found.label) ? { ...found, label } : found;
      const id = stepIdOf(tr.nextNo);
      const step = actionStep({
        id, intent: inf.reason, page: retryPage ?? inf.beforeSig ?? before?.page_sig ?? after.page_sig, role: el?.role ?? "button",
        labels: labelsOf(before, el ?? (inf.targetId !== undefined ? { id: inf.targetId, role: "button" } : undefined)),
        op: inf.op, value: inf.value, option: inf.option, file: inf.file,
        expect: viaFile ? {} : expectOf(inf.op, inf.beforeSig ?? "", after, r?.check), by: "ai",
        // Live run 4: the drop place is saved like a target (role + labels; a value's text is never kept, as above).
        ...(inf.op === "DRAG" ? { to: dropOf(before, inf.toId, await runValueHashes(t, l.runId), tagOf) } : {}),
      });
      if (inf.submit) step.submit = true; // CORE3-A2: the replay presses Enter after typing, as this run did
      // Replay-lists A2: a click on an item of a result list keeps its place in the list (markup only); toFormat4 keeps it
      // only for a value-dependent list (the results of a search this run typed), never for a row that IS the value.
      const listAt = inf.op === "CLICK" && before ? listTargetOf(before, found) : undefined;
      if (listAt && step.target) step.target.list = listAt;
      // CORE2-4 (PC-4): the checked postcondition goes with the step (templates only), so the replay checks the same.
      if (post && !viaFile) step.post = (await learntPost(t, l.runId, post, inf.value, before, after)) as NonNullable<RecipeStep["post"]>;
      await saveStep(t, l, tr, ls, step, "ai");
      // L2 (MED-2): in a savepoint: a failing memory write never aborts the transaction that saves the step.
      await t.transaction((sp) => learnSaved(sp, l.userId, tr.domains[0], step, before?.page_sig ?? after.page_sig, triedBefore + 1))
        .catch((e) => console.warn(`[learn] learnSaved skipped: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`)); // L2: site step memory (the page the element was on)
      if (qualityFirst() && !oneCallSteps() && before) { // D-fastA: one call per step: no per-step check (the final check stays)
        const d = diffSnapshots(before, after);
        if (d.fresh.size > 0 || d.gone > 0 || d.newPage) checkJob = { stepId: id, intent: inf.reason, after };
      }
      // D-core3-b5: a verified CLICK on a plain element is remembered for this page_sig + plan item (target only, never a value or a gate).
      // CORE3-B5 (7): the search-submit key is for the click that came right after the TYPE into THIS page's search box and moved the address.
      // Two search-flagged buttons on the page (Search and Clear) are ambiguous: not stored, not served.
      const searchKeyOk = l.loc?.intent !== SEARCH_INTENT || (typedSearchOn(tr.steps.slice(0, -1), inf.beforeSig) && !!before && after.url_path !== before.url_path && oneSearchButton(before));
      if (l.loc && !l.loc.cached && searchKeyOk && inf.op === "CLICK" && found && !echo && label === found.label && !inf.ladder && l.loc.sig === (inf.beforeSig ?? "")) {
        if (l.locate && l.locHints !== (tr.hints ?? []).join("\n")) l.locate.clear();
        l.locHints = (tr.hints ?? []).join("\n");
        (l.locate ??= new LocatorCache()).put(l.loc.sig, l.loc.intent, { op: "CLICK", role: found.role, label: found.label ?? "", reason: inf.reason }, before ? scanGates(before).controls.get(found.id) ?? (found.secret ? "LOGIN" : undefined) : "UNKNOWN");
      }
      l.loc = undefined;
      const hint = ruleAskDue(tr, Number(inf.id.slice(1)) || undefined); // I6: only an act sent after the hint
      const host = siteKey(ls.site ?? tr.domains[0]);
      if (hint && host) ask = { hint, host };
    });
    if (ask) await askKeepRule(t, l, ask);
  });
  if (checkJob) l.pendingCheck = startStepCheck(l, checkJob); // lean tab: not awaited; the next act (send) or DONE waits for it
}

/**
 * Live run 4: a DRAG step's drop place as the recipe keeps it: role + labels like a target, a label that is a value of this
 * run kept only as its template (savedLabel), another value dropped (R2).
 */
function dropOf(before: Snapshot | undefined, toId: number | undefined, held: ReadonlySet<string>, tagOf: Parameters<typeof savedLabel>[1]): { role: string; labels: string[] } {
  const found = toId === undefined ? undefined : before?.els.find((e) => e.id === toId);
  const echo = found?.label !== undefined && held.has(textHash(found.label));
  const label = echo ? undefined : savedLabel(found?.label, tagOf);
  const el = found ? { ...found, label } : toId !== undefined ? { id: toId, role: "text" as const } : undefined;
  return { role: el?.role ?? "text", labels: labelsOf(before, el) };
}

/**
 * CORE2-4: the postcondition as the saved step keeps it, with what the learning run saw (templates only): a search
 * that showed a row of its value names that row (`item`); an open_item names the box that showed up (`ready`).
 */
async function learntPost(t: Tx, runId: string, post: Post, value: string | undefined, before: Snapshot | undefined, after: Snapshot): Promise<Post> {
  const out: Post = { ...post };
  const hashes = await paramHashes(t, runId, []);
  if (post.kind === "search" && value?.startsWith("session.")) {
    const p = value.slice("session.".length);
    out.query = `{${p}}`;
    const set = hashes(p);
    if (set && after.els.some((e) => e.row && e.label !== undefined && set.has(textHash(e.label)))) out.item = `{${p}}`;
  }
  if (post.kind === "open_item" && !post.ready) {
    const had = new Set((before?.els ?? []).map((e) => `${e.role}:${e.label ?? ""}`));
    const tagOf = await tagsOfRun(t, runId);
    const box = after.els.find((e) => (e.role === "textbox" || e.role === "combobox") && !e.secret && e.label && !isSearchBox(e.role, e.label)
      && !had.has(`${e.role}:${e.label}`) && savedLabel(e.label, tagOf) === e.label);
    if (box) out.ready = { role: box.role, name: box.label! };
  }
  return out;
}

/**
 * M8 F5 (moved from the chat's hint reply, D-mem1): the hint led to a step that worked, so now the chat asks once
 * "That worked. Keep your hint as a rule for <host>?" with [keep this] / [forget] (a PROPOSED site rule). keepRule
 * refuses PII, a secret or a session value (nothing stored, no question).
 */
async function askKeepRule(t: Tx, l: Live, a: { hint: string; host: string }) {
  const kept = await keepRule(t, { id: l.userId }, { text: a.hint, scope: "site", scopeKey: a.host, status: "proposed", source: "correction" }, a.hint);
  if (!("id" in kept)) return;
  await appendRunCard(t, l.userId, l.sessionId, { t: "text", v: 1, data: { markdown: ruleAskWords(a.host), memory: { memoryId: kept.id, ask: "keep" } } }, l.runId);
}

/**
 * Appends one saved step AT ONCE (idempotent: the step id is taken from `nextNo` under the run row lock, and the
 * run_steps row is an upsert on (run_id, step_id), so a retried frame never saves a step twice).
 */
async function saveStep(t: Tx, l: Live, tr: TrainingLoopState, ls: RunLoopState, step: RecipeStep, by: "ai" | "you" | "gate") {
  if (tr.steps.some((s) => s.id === step.id)) return;
  tr.steps.push(step);
  tr.nextNo += 1;
  noteProgress(l.runId, "step"); // never-stuck: a step saved is progress
  // CORE3-VALS: the owner-facing name is code's (op + the value's label + the element's label); the AI intent stays beside it.
  const valueLabel = step.value ? (await runValueNames(t, l.runId)).find((v) => v.name === step.value)?.label : undefined;
  const label = by === "ai" ? stepLabel({ op: step.op, valueLabel, targetLabel: step.target?.label[0] }) : undefined;
  ls.stepInfo = { ...(ls.stepInfo ?? {}), [step.id]: { intent: step.intent, ...(label ? { label } : {}), by } };
  ls.stepsExpected = Math.max(ls.stepsExpected ?? 0, tr.steps.length + 2);
  if (step.value) ls.valuesUsed = [...new Set([...(ls.valuesUsed ?? []), step.value])].slice(0, 200);
  await recordSavedStep(t, l.runId, step.id, {
    pageSig: step.page, method: by === "ai" ? "ai" : "human", ok: true, failureClass: null, ms: 0, aiTurns: 0,
    position: tr.steps.length - 1, savedStepId: step.id,
  });
  // Lane rules #11: the run's audit trail (names and labels only).
  await writeTrail(t, l.runId, l.userId, trailOfStep(step, step.id, { ok: true, method: by === "ai" ? "ai" : "human", failureClass: null, ms: 0 }, await runValueHashes(t, l.runId)));
  if (by !== "ai" && ls.plan) ls.planDone = planDoneAfter(ls.plan, ls.planDone ?? 0, step.intent); // M12 J2: a gate / user step ticks the checklist too
  extendSaved(tr.extend, step); // EXT: an extend run's plan moves on (the prefix, then each send of the loop)
}

// ── ASK (missing_data) ─────────────────────────────────────────────────────

/**
 * Values the order already gives ("order on shopkart a pant" -> the search term "pant"): one extraction call for the
 * names not tried yet on this connection (lib/order-values.ts verifies every quote). Returns the items still missing.
 */
async function fromOrder<T extends { name: string; label: string }>(l: Live, items: T[], why?: string, o: { search?: boolean } = {}): Promise<T[]> {
  const tried = (l.orderTried ??= new Set());
  const todo = items.filter((i) => i.name.startsWith("session.") && !isSecretName(i.name) && !tried.has(i.name)); // J4: a password never goes to the extraction model
  if (!todo.length || !l.goal.trim()) return items;
  for (const i of todo) tried.add(i.name);
  const got = await db(l, async (t) => {
    // Owner 15 Dec: an item typed into a search box is never filled with the order's message (the AI's role says which piece it is).
    const f = await fillFromOrder(t, { userId: l.userId, sessionId: l.sessionId, runId: l.runId, runTokenCap: await runTokenCap(t, l.userId) }, l.goal, todo.map((i) => ({ ...i, why })),
      o.search ? { accept: (x) => x.role !== "message" } : {});
    for (const x of f) await appendRunCard(t, l.userId, l.sessionId, textCard(`Used “${x.quote}” from your order as ${x.label}.`), l.runId);
    await noteValueRoles(t, l.runId, f);
    return f;
  });
  const done = new Set(got.map((x) => x.name));
  return items.filter((i) => !done.has(i.name));
}

/** The card question for an asked value: the explorer's label in plain words, and why (TRAINING_LOOP §2 ASK). */
const askLabel = (label: string, name: string) => {
  const l = (label.trim() || labelOfName(name)).slice(0, 60);
  return `${l.charAt(0).toUpperCase()}${l.slice(1)}. The AI needs this to go on. Saved in this session only.`.slice(0, 120);
};

/**
 * D-choices R2: the options of a choice question, as the page shows them. Only labels of THIS page's choice items and
 * field options (page text the AI already saw, R3); a masked value tag or an unknown text is dropped. Fewer than two
 * left: not a choice (the card asks for text).
 */
function pageChoices(asked: readonly string[] | undefined, snap: Snapshot | undefined): string[] | undefined {
  if (!asked?.length || !snap) return undefined;
  const shown = new Set<string>();
  for (const e of snap.els) {
    // Only choice items (radio / checkbox, menu items) and a field's own options: never a button or a link label
    // (an "Actions" menu's Submit is an act, not a choice).
    if ((e.role === "radio" || e.role === "checkbox") && e.label && !/^\[.*\]$/.test(e.label)) shown.add(e.label.trim());
    for (const o of e.options ?? []) shown.add(o.trim());
  }
  const out = [...new Set(asked.map((c) => c.trim()).filter((c) => shown.has(c)))].slice(0, 50);
  return out.length >= 2 ? out : undefined;
}

/** ASK: values from the order first; the rest on a missing_data card (the run waits). True = the run waits. */
async function askFor(l: Live, all: { name: string; label: string; choices?: string[] }[], intent: string): Promise<boolean> {
  const items = await fromOrder(l, all, intent);
  if (!items.length) return false;
  let adopted: string[] = [];
  await db(l, async (t) => {
    // D-choices R1: a question this chat already asks (the brain's order-time ask, an earlier card) is not asked again:
    // its name is used (the run waits for THAT answer) and appendCard re-surfaces its card.
    const chatId = await chatOfRun(t, l.runId);
    if (chatId) {
      for (const it of items) {
        const q = await openQuestion(t, chatId, { name: it.name, label: it.label, runId: l.runId });
        if (q && q.key !== it.name) { adopted.push(q.key); it.name = q.key; }
      }
    }
    adopted = [...new Set(adopted)];
    // R2: an AI label that holds a value the run has is replaced by the name's own words (it goes to the field map).
    for (const it of items) if (it.name.startsWith("session.")) it.label = await cleanLabel(t, l.runId, it.name, it.label);
    for (const it of items) if (it.name.startsWith("session.")) await addAskedValue(t, { id: l.userId }, { runId: l.runId, name: it.name, label: it.label });
    await updateTraining(t, l.runId, (tr, ls) => {
      tr.phase = "ask";
      dropBatch(tr);
      tr.ask = [...new Set(items.map((i) => i.name))];
      // D-choices R1: the explorer is told which name holds the answer it asked for (asked once, under that name).
      tr.lastError = adopted.length ? `The value you asked for is ${adopted.join(", ")} (already asked once). Use that name.` : undefined;
      ls.valuesUsed = [...new Set([...(ls.valuesUsed ?? []), ...items.filter((i) => i.name.startsWith("session.")).map((i) => i.name)])].slice(0, 200);
    });
    await moveTo(l, t, S.waiting_human);
    await appendRunCard(t, l.userId, l.sessionId, {
      t: "missing_data", v: 1,
      data: { runId: l.runId, items: items.map((i) => ({ key: i.name, label: askLabel(i.label, i.name), ...(i.choices ? { type: "choice", choices: i.choices } : { type: missingType(i.name) }) })) },
    });
  });
  await notify(l);
  brainEventLater(l.userId, l.runId, "value", items.map((i) => i.name).join(",")); // M10 I8
  const cur = await current(l);
  if (cur) sendProgress(l, cur); // side panel: "waiting for data in the chat" (no frame of its own, CONTRACT §8 c)
  return true;
}

/** The goal with the chat's plan under it, numbered, so the explorer can say which item an act belongs to (`plan_step`). */
const withPlan = (goal: string, plan: readonly string[] | undefined) =>
  plan?.length ? `${goal}\n\nPlan (the user sees it as a checklist):\n${plan.map((p, i) => `${i + 1}. ${p}`).join("\n")}` : goal;

// ── Gates (FX7.1, TRAINING_LOOP §4) ────────────────────────────────────────

/**
 * Opens a gate: the run waits for the user (waiting_human), the AI is off (advance() returns while a gate row is open),
 * a your_turn card goes to the chat. A SUBMIT gate is preceded by field review (ready_to_submit, F-09) when the run
 * typed values. `announce`: the server found it (explorer GATE, a gate control, the detector) and tells the extension.
 */
async function openTrainingGate(l: Live, kind: HandoverKind, o: { announce: boolean; intent?: string; reviewed?: boolean; target?: SnapEl; model?: boolean }): Promise<"again" | void> {
  await clearInFlight(l, undefined, false);
  await db(l, (t) => updateTraining(t, l.runId, (tr) => { dropBatch(tr); tr.ladder = undefined; })); // CORE3-A2: a gate ends any list
  if (!isStepGate(kind)) return humanStep(l, o.intent ?? "the next step"); // BLOCKED / MISSING_DATA / PORTAL_DOWN: not a gate
  const snap = l.snap;
  const scan = snap ? scanGates(snap) : undefined;
  // M12 J4 (D-cc1): a login page's one password box is filled by code from the vault before the user signs in.
  const pw = snap && scan && (kind === "LOGIN" || kind === "CAPTCHA") && scan.gates.some((g) => g.kind === "LOGIN") ? passwordBox(snap, scan) : undefined;
  // D-rev12: the password is named by the login page's own host (never the run's first site): A's never goes to B.
  const host = pageHost(l.host);
  // #12 (D-cc1): the password comes from the source that wins (FINORCH vault or a password manager, Settings), read
  // BEFORE the transaction (a manager is a network call), from the same account as the user name typed before it.
  const pre = pw && host ? await loginCtxOf(l, host, snap).then((c) => (c ? loginPassword(pmRun(l), l.userId, c) : undefined)) : undefined;
  if (pre) await db(l, (t) => notePmValue(t, l.runId, pre)); // R2: a page that shows it back is masked too
  let review = false;
  let secret: string | null = null; // M12 J4: in memory only until the one secret_fill frame leaves
  let approveGate: string | undefined; // D-core2-2d: the approve card's gate id, for the side panel's [Yes]
  let coverGate: string | undefined; // EXT: this Send is covered by the owner's one Yes for the loop
  let freeGate = false; // D-free: coverGate was opened by free mode (approved by code, no card)
  let draftGate: string | undefined; // panel spec 4: a draft card waits for its own Send (the panel offers no approve)
  let draftPressed = false; // panel spec 4: coverGate is the user's Send on the edited draft (typed again, now sent once)
  // D-stop (15 Dec, owner): the FIXED stop list (lib/stop-policy.ts) decides, not the model and not free mode. A Send / Submit / File
  // is pressed by code (no card) unless the page is a stop site (government portal, net banking, unknown host) with the owner's
  // "Stop before final submit" ON and the order not naming the act. PAYMENT / DSC / EVC and a payment host always stop.
  const free = kind === "SUBMIT" && (await submitAuto(l));
  // Part A (send-word): a SUBMIT gate always asks for the page's Send control (the GATE answer of the explorer too). None found by
  // structure: in free mode the order's own words name it (AI id, checked by code); else the owner's words do, later (attachSendFromWords).
  if (kind === "SUBMIT" && !o.target && snap && scan) {
    const found = submitControl(snap, scan) ?? (free ? await db(l, (t) => pickSendControl(t, { userId: l.userId, runId: l.runId, sessionId: l.sessionId }, snap, l.goal)) : undefined);
    if (found) o = { ...o, target: found };
    // D-stop: the explorer called it a "final submit" on a site where nothing stops and no control fits: it is no gate here. The
    // explorer is told to CLICK the control itself (a failed try, counted); the user is never handed a step that is not theirs.
    else if (free && o.model) { await failTry(l, NOT_A_GATE_NOTE(o.intent ?? "the step")); return "again"; }
  }
  // D-stop5: code pressed this Send / Submit on this very page and nothing was done since: never a second press (no double send)
  // and never a question. The explorer reads the page (the result, or an error to fix first).
  if (free && snap && l.freePressed?.sig === snap.page_sig) {
    const steps = (await current(l))?.tr.steps.length ?? 0;
    if (steps <= l.freePressed.steps + 1) { await failTry(l, PRESSED_ONCE_NOTE(o.target?.label ?? o.intent ?? "Submit")); return "again"; }
  }
  await db(l, async (t) => {
    // D-rev12 (R2): an approve label that holds a session value is not kept (cards, saved step, signed script).
    const held = kind === "SUBMIT" && o.target?.label !== undefined ? await runValueHashes(t, l.runId) : new Set<string>();
    await updateTraining(t, l.runId, (tr, ls) => {
      tr.stuck = undefined;
      tr.manual = undefined;
      const sig = snap?.page_sig ?? tr.gate?.sig ?? "";
      const same = tr.gate?.kind === kind && tr.gate.sig === sig ? tr.gate : undefined;
      // M12 J3: the element a Yes clicks: the one the AI or the detector named, else the one named before review.
      const target = kind === "SUBMIT" ? (o.target ? approveTarget(o.target, (s) => held.has(textHash(s))) : same?.target) : undefined;
      tr.gate = {
        kind, sig, stepId: stepIdOf(tr.nextNo), ...(target ? { target } : {}), ...(free && target ? { auto: true as const } : {}),
        // Live run 9 (form site): the free text rows before the press (a count): more after it, same page, no error = its answer.
        ...(kind === "SUBMIT" && snap ? { texts: textRows(snap) } : {}),
        // D-integ-review2 (LOW-3): the live page host the gate opened on (approveCheck refuses a cover on a government host).
        ...(l.host ? { host: l.host } : {}),
        ...(same?.filled ? { filled: same.filled } : {}), ...(same?.captcha ? { captcha: true as const } : {}),
        // D-rev35: the page as the SUBMIT gate first opened (kept when the same gate is asked again).
        ...(kind === "SUBMIT" ? (() => { const seen = refreshSeen(same?.seen ?? (tr.gate?.kind === "SUBMIT" ? tr.gate.seen : undefined), handSeenOf(tr.steps, snap)); return seen ? { seen } : {}; })() : {}),
      };
      if (kind === "SUBMIT") tr.declinedSig = undefined;
      // D-free: no field-review card. Panel spec 4: a Send on a mail / chat app shows its words on the draft card (that is the review).
      review = !free && kind === "SUBMIT" && !isDraftGate(kind, l.host, target) && !o.reviewed && !tr.reviewed && tr.phase !== "review" && (ls.valuesUsed?.length ?? 0) > 0;
      tr.phase = review ? "review" : "gate";
    });
    const cur = (await t.select({ ls: runs.loopState }).from(runs).where(eq(runs.id, l.runId)))[0]!.ls;
    const stepNo = (cur.training?.steps.length ?? 0) + 1;
    if (review) {
      await moveTo(l, t, S.ready_to_submit);
      const names = (cur.valuesUsed ?? []).slice(0, 60);
      const labels = new Map((await runValueNames(t, l.runId)).map((v) => [v.name, v.label]));
      await appendRunCard(t, l.userId, l.sessionId, {
        t: "field_review", v: 1,
        data: { runId: l.runId, section: "Before you submit", fields: names.map((n) => ({ key: n, label: (labels.get(n) ?? labelOfName(n)).slice(0, 120) })) },
      });
      return;
    }
    const gate = await openGate(t, l.runId, { kind, stepId: cur.training?.gate?.stepId ?? null });
    const site = cur.site ?? cur.training?.domains[0];
    const g = cur.training?.gate;
    // M12 J3 (D-cc2): SUBMIT asks "Click <label> on <site>?" [Yes] [No, do this instead]. The user may still press it
    // in the site and say so (the continue / done words): the gate stays an ordinary SUBMIT gate on the server.
    if (mayApprove(kind) && g?.target) {
      // D-stop: the stop list lets code press it: no card, no panel button; the same check, frame and a "code" audit row follow below.
      // D-stop5: never a card on such a site (the owner: asking on a clear order is a bug). A second press of the same page with
      // nothing done since is refused above (freePressed), so a Send is never pressed twice.
      if (free) {
        l.freePressed = { sig: g.sig, steps: cur.training?.steps.length ?? 0 };
        coverGate = gate.id;
        freeGate = true;
        return;
      }
      // EXT / D-cc2 (7 Dec): a Send inside the loop an extend run plays. The first asks once for all N; a later one is approved by
      // the cover while it still holds (same run, step, count and values), else it is asked as usual.
      const ex = cur.training?.extend;
      const rp = ex?.repeat && ex.iter ? ex.repeat : undefined;
      // Only the loop's own Send (its saved step is the next planned one and its control is this gate's) is ever covered or asked as a loop.
      const loopSend = !!rp && loopSendOk(ex, g.target, 1);
      const body = rp ? (ex!.keep ?? []).filter((s) => rp.stepIds.includes(s.id)) : [];
      const sendId = rp?.stepIds.at(-1);
      // D-integ-review1 (L4): on a government portal (or with no host known) one Yes never covers N Submits: each is asked.
      const gov = govOrUnknownHosts([l.host, host, ...(cur.training?.domains ?? [])]);
      const taken = loopSend && !gov && ex!.iter! > 1 ? await takeCover(t, l.runId, { stepId: sendId!, count: rp!.count, names: coverNames(body) }) : "none";
      if (cur.training?.extend && (!loopSend || gov)) await endCover(t, l.runId); // a SUBMIT that is not the loop's Send (or is on a government portal) never rides a cover
      const fm = Object.fromEntries((await runValueNames(t, l.runId)).map((v) => [v.name, { label: v.label }]));
      const words = loopSend && !gov && rp!.count > 1 && ex!.iter === 1 ? coverWords({ steps: ex!.keep ?? [], repeat: { from: rp!.stepIds[0]!, to: sendId!, count: rp!.countName } }, fm as never) : undefined;
      if (taken === "covered") {
        coverGate = gate.id; // the owner's one Yes covers this Send: no card to answer, no panel button; its own audit row below
        return;
      }
      // EXT: the loop's one question for N sends keeps its own card ([Yes, N] [one at a time] [No]).
      if ((words && rp) || !/^[0-9a-f]{16}$/.test(g.sig)) {
        await settleGateCards(t, l.runId, "cancelled");
        await appendRunCard(t, l.userId, l.sessionId, approveCard(l.runId, gate.id, g.target, site, words && rp ? { count: rp.count, ...words } : undefined), l.runId);
        approveGate = gate.id;
        return;
      }
      // Panel spec 3 + 4: the approval card (this gate, this page), or the draft card for a Send on a mail / chat app.
      const names = draftNames(cur.training?.steps ?? [], cur.training?.valueRoles);
      const c = await writeGateCard(t, {
        runId: l.runId, gateId: gate.id, pageSig: g.sig, kind: "SUBMIT", target: g.target, site, host: l.host, stepNo,
        ...(names ? { names } : {}), scope: { runId: l.runId }, write: (card) => appendRunCard(t, l.userId, l.sessionId, card, l.runId),
      });
      if (c.pressed) { coverGate = gate.id; draftPressed = true; } // the user's Send on the edited draft: sent once, now
      else if (c.draft) draftGate = gate.id; // only the draft card's Send sends it: no panel approve button
      else approveGate = gate.id;
      return;
    }
    if (pw && host && g && !g.filled) {
      const name = secretNameFor(host);
      secret = pre !== undefined ? pre : await valueToType(t, { runId: l.runId }, name);
      const captcha = !!scan?.gates.some((x) => x.kind === "CAPTCHA");
      if (secret !== null) {
        await updateTraining(t, l.runId, (tr) => { if (tr.gate) { tr.gate.filled = "sent"; if (captcha) tr.gate.captcha = true; } });
        return; // the card follows the extension's answer (onSecretFilled)
      }
      // No saved password: ask ONCE in this run (masked input, "save for next time"); the user may also sign in
      // without it (the gate is open, auto-continue watches).
      const asked = await updateTraining(t, l.runId, (tr) => {
        if (tr.secretAsked?.includes(name)) return true;
        tr.secretAsked = [...(tr.secretAsked ?? []), name].slice(-20);
        return false;
      });
      if (!asked) {
        await appendRunCard(t, l.userId, l.sessionId, {
          t: "missing_data", v: 1, data: { runId: l.runId, items: [{ key: name, label: passwordLabel(host), type: "password" }] },
        });
      }
    }
    // Owner 15 Dec 2026 ("Switch it on"): PAYMENT / DSC / EVC get the user-step card ([Take control] [Not now]; the facts the page
    // shows) bound to this gate and page, in place of the older your-turn card. FINORCH never pays or signs: no approve button.
    if (isUserStepKind(kind) && g?.sig && /^[0-9a-f]{16}$/.test(g.sig)) {
      const own = scan?.gates.find((x) => x.kind === kind)?.elementIds ?? [];
      await writeUserStepCard(t, {
        runId: l.runId, gateId: gate.id, pageSig: g.sig, kind, site, facts: userStepFacts(snap, kind, own),
        write: (card) => appendRunCard(t, l.userId, l.sessionId, card, l.runId),
      });
      return;
    }
    await appendRunCard(t, l.userId, l.sessionId, gateTurnCard(l.runId, stepNo, kind, site, kind === "SUBMIT" && !g?.target));
  });
  await notify(l);
  if (!freeGate) brainEventLater(l.userId, l.runId, "gate", kind); // M10 I8. D-stop5: a code press is no wait for the owner: no words about a card
  if (coverGate) {
    // EXT: a covered Send has no [Yes] card and no panel approve button (no gate id, no focus): the worker only learns the gate is open.
    sendToRun(l.runId, { t: "gate", gate: kind });
  } else if (draftGate) {
    sendToRun(l.runId, { t: "gate", gate: kind, gate_id: draftGate, draft: true }); // panel spec 4: the panel points to the chat's card
    if (o.announce) sendToRun(l.runId, { t: "focus_tab" });
  } else if (!review && o.announce) {
    sendToRun(l.runId, approveGate ? { t: "gate", gate: kind, gate_id: approveGate, approve: true } : { t: "gate", gate: kind });
    sendToRun(l.runId, { t: "focus_tab" });
  } else if (approveGate) sendToRun(l.runId, { t: "gate", gate: kind, gate_id: approveGate, approve: true }); // D-core2-2d
  if (coverGate) {
    // EXT: the same check and the same frame as the owner's Yes, with its own audit row (every send is its own row).
    const frame = await db(l, async (t) => {
      const c = await approveCheck(t, l.runId, coverGate!);
      if (!c.ok) return null;
      if (draftPressed) await auditAs(t, { userId: l.userId, actor: "user" }, "run.approve_click", l.runId, `the draft card's Send (edited words, typed again): gate ${coverGate}`.slice(0, 200));
      else if (freeGate) await auditAs(t, { userId: l.userId, actor: FREE_ACTOR }, "run.approve_click", l.runId, `${STOP_DETAIL}: gate ${coverGate}`.slice(0, 200));
      else await auditAs(t, { userId: l.userId, actor: "system" }, "run.approve_click", l.runId, `covered by the owner's Yes for the loop: gate ${coverGate}`.slice(0, 200));
      return c.frame;
    });
    if (frame) sendToRun(l.runId, frame);
  }
  if (secret !== null && snap && host) {
    const value = secret;
    secret = null;
    await sendSecret(l, snap.page_sig, host, value);
  }
}

/**
 * D-stop (15 Dec, owner): may code press a Send / Submit / File on this page with no card? The fixed stop list (lib/stop-policy.ts)
 * over the live page host, the login page host, the run's domains and its start URL; the owner's "Stop before final submit" and the
 * order's own verb ("submit it") lift only the government / bank stop. Never a PAYMENT / DSC / EVC (those are other gate kinds).
 */
async function submitAuto(l: Live): Promise<boolean> {
  const cur = await current(l);
  const hosts = { page: l.host, more: [pageHost(l.host), ...(cur?.tr.domains ?? []), cur?.tr.startUrl ? openHost(cur.tr.startUrl) : null] };
  return !mustStop("SUBMIT", hosts, { stopFinal: await db(l, (t) => stopFinalOf(t, l.userId)), ordered: orderNamesFinal(l.goal) });
}

/** D-stop5: the explorer asked to press a Send / Submit that code already pressed on this page, with nothing done since. */
const PRESSED_ONCE_NOTE = (what: string) =>
  `"${what.slice(0, 40)}" was already pressed on this page and nothing changed since. Do NOT press it again. Read the page: DONE when it shows the result; else fix what it shows first.`;
/** D-stop5: code pressed the Send / Submit and the page looks the same (no new page, no receipt). */
const PRESSED_SAME_PAGE_NOTE = (what: string) =>
  `${what.slice(0, 40)} was pressed once; the page looks the same. Read it: DONE when it shows the result (a message, the values below the form). Do not press it again unless you change a field first.`;

/** D-stop: the explorer's note when it called a plain control a "final submit" on a site where nothing stops (it presses it itself). */
const NOT_A_GATE_NOTE = (intent: string) =>
  `"${intent.slice(0, 60)}": not a gate on this site. Nothing here waits for the user: CLICK the Send / Submit / Save control yourself (name its id). GATE only for a captcha, OTP, Aadhaar, signing, payment or a government / bank final filing.`;

/** The your_turn card of an open gate (one short line per kind, M8 F6: never "in the side panel"). */
const gateTurnCard = (runId: string, stepNo: number, kind: string, site: string | null | undefined, noButton = false) => yourTurnCard(runId, stepNo, kind, [
  // Part A (send-word): a Send / Submit with no control attached is a wait to press it in the tab, never a Yes / No it cannot act on.
  ...(noButton ? [SEND_TERMS.pressInTab] : []),
  // CORE2-5 RN-5: the chat says what the run waits for ("waiting for you: sign in to …"), never only "paused".
  `Waiting for you: ${waitingWhat({ gate: checkpointOf(kind), site })}.`,
  `Your turn in the site tab: ${kind.toLowerCase().replace(/_/g, " ")}.`,
  "FINORCH does not see or type this step.",
  handoffChatLine(site, handoffWords(kind, site).button), // M8 F6: never "in the side panel"
]);

/** CORE3-VALS: value_not_allowed: the AI named the run id as a value to type. The page never receives it. */
export const RUN_ID_NAME = "session.run_id";
const RUN_ID_NOTE = (intent: string) =>
  `value_not_allowed: "${intent.slice(0, 60)}": the run id is not a value to type on a page. Use a value from the list, or ASK for the one the step needs.`;

/**
 * Owner 15 Dec ("send hi to <person> on chatapp" typed "hi" into the contact search): a TYPE of the order's MESSAGE into a
 * search box. The page never receives it; the note says the flow (names only, no value).
 */
export const MESSAGE_IN_SEARCH_NOTE = (intent: string) =>
  `"${intent.slice(0, 60)}": search for the person, not the message: type the contact name in search, open the chat, then type the message in the message box.`;

/** Owner 15 Dec: who each order value is (person / message / other), by name, kept on the run (TrainingLoopState.valueRoles). Never a value. */
export async function noteValueRoles(tx: Tx, runId: string, filled: readonly { name: string; role?: ValueRole }[]): Promise<void> {
  const got = filled.filter((f): f is { name: string; role: ValueRole } => !!f.role);
  if (!got.length) return;
  await updateTraining(tx, runId, (tr) => { tr.valueRoles = { ...(tr.valueRoles ?? {}), ...Object.fromEntries(got.map((f) => [f.name, f.role])) }; });
}

/** M12 J4: the explorer's note when it named a password (ASK or TYPE): code fills it at the login gate. */
/**
 * D-stop (15 Dec, owner): the AI named a password (ASK or TYPE of a secret name). It is never typed or asked by the AI and its value
 * is never read here: the LOGIN gate opens, code fills the saved password into the page's one password box (openTrainingGate), and
 * presses Login when the page shows no captcha or OTP (onSecretFilled). No saved password: the missing_data card asks once.
 */
async function loginGate(l: Live, intent: string): Promise<"done"> {
  await openTrainingGate(l, "LOGIN", { announce: true, intent });
  return "done";
}

/** M12 J4: the login page's ONE password box (a secret LOGIN control); two (sign up) = none. */
function passwordBox(snap: Snapshot, scan: GateScan): SnapEl | undefined {
  const boxes = snap.els.filter((e) => e.secret && e.role === "textbox" && scan.controls.get(e.id) === "LOGIN");
  return boxes.length === 1 ? boxes[0] : undefined;
}

/** M12 J3: the element the approve gate clicks on Yes (D-rev12: button / link only; a label with a value: key only). */
const approveTarget = approveTargetFor;

/**
 * M12 J3 / Part A (send-word): the Send / Submit control of the page, by the one finder the pre-AI detector and the explorer's
 * GATE answer both use (@orchesh/snapshot findSendControl): a labelled Submit that opened the gate, a "Send", or an icon-only
 * send arrow right after a filled box. Never a payment, OTP, login or signing control.
 */
function submitControl(snap: Snapshot, scan: GateScan): SnapEl | undefined {
  return findSendControl(snap, scan);
}

/**
 * Part A (send-word): the owner said "send it" at a SUBMIT gate that holds no control. The AI names an element id from the
 * owner's words (labels and roles only), code checks it (sendControlOk) and, when it holds, attaches it to the gate. The owner's
 * words ARE the Yes: the caller presses it right after. false = nothing attached (no such gate, the page moved, no control fits).
 */
export async function attachSendFromWords(tx: Tx, runId: string, words: string): Promise<boolean> {
  const l = lives.get(runId);
  const snap = l?.snap;
  if (!l || !snap) return false;
  const [r] = await tx.select({ ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).limit(1);
  const tr = r?.ls.training;
  if (!tr || tr.phase !== "gate" || tr.gate?.kind !== "SUBMIT" || tr.gate.target || tr.gate.sig !== snap.page_sig) return false;
  const el = await pickSendControl(tx, { userId: l.userId, runId, sessionId: l.sessionId }, snap, words);
  if (!el) return false;
  const held = await runValueHashes(tx, runId);
  const target = approveTarget(el, (x) => held.has(textHash(x)));
  if (!target) return false;
  const attached = await updateTraining(tx, runId, (t) => {
    if (t.gate?.kind !== "SUBMIT" || t.gate.target || t.gate.sig !== snap.page_sig) return false;
    t.gate.target = target;
    return true;
  });
  if (attached) await cardForAttached(tx, l, tr, target, snap.page_sig, r?.ls.site ?? tr.domains[0]);
  return attached;
}

/**
 * Panel spec 3 + 4: the owner's words named the control; they never press it. The card for it (approval, or the draft for a Send on a
 * mail / chat app) is posted now, bound to this gate and page: only its own button presses.
 */
async function cardForAttached(tx: Tx, l: Live, tr: TrainingLoopState, target: NonNullable<TrainingLoopState["gate"]>["target"] & object, pageSig: string, site: string | null | undefined): Promise<void> {
  const [open] = await tx.select({ id: gateEvents.id }).from(gateEvents).where(and(eq(gateEvents.runId, l.runId), isNull(gateEvents.closedAt))).limit(1);
  if (!open) return;
  const names = draftNames(tr.steps, tr.valueRoles);
  const c = await writeGateCard(tx, {
    runId: l.runId, gateId: open.id, pageSig, kind: "SUBMIT", target, site, host: l.host, stepNo: tr.steps.length + 1,
    ...(names ? { names } : {}), scope: { runId: l.runId }, write: (card) => appendRunCard(tx, l.userId, l.sessionId, card, l.runId),
  });
  sendToRun(l.runId, c.draft ? { t: "gate", gate: "SUBMIT", gate_id: open.id, draft: true } : { t: "gate", gate: "SUBMIT", gate_id: open.id, approve: true });
}

/**
 * M12 J4: the one `secret_fill` frame: the value is its top-level extra (never in the schema, never logged) and is
 * dropped right after. No socket: the gate card says the user signs in as usual.
 */
async function sendSecret(l: Live, pageSig: string, host: string, value: string) {
  const extra: { value?: string } = { value };
  const sent = sendToRun(l.runId, { t: "secret_fill", page_sig: pageSig, host, value_ttl_ms: VALUE_TTL_MS }, extra);
  extra.value = undefined;
  if (!sent) await onSecretFilled(l, false);
}

/** M12 J4: the extension's answer to `secret_fill`: the card "I filled your login …" or the usual your-turn card. */
async function onSecretFilled(l: Live, ok: boolean) {
  const cur = await current(l);
  const g = cur?.tr.gate;
  if (!cur || !g || g.filled !== "sent" || !cur.openGate) return;
  const site = cur.ls.site ?? cur.tr.domains[0];
  // D-stop (login by code): a plain login page (no captcha / OTP / other gate, the user name filled, ONE password box and ONE Login
  // button right after it, on the gate's own page): code presses Login. The extension checks it all again on a fresh look.
  const snap = l.snap;
  const btn = ok && cur.openGate === "LOGIN" && !g.captcha && snap && snap.page_sig === g.sig ? findLoginControl(snap, scanGates(snap)) : undefined;
  const frame = await db(l, async (t) => {
    const held = btn?.label !== undefined ? await runValueHashes(t, l.runId) : new Set<string>();
    const target = btn ? approveTarget(btn, (s) => held.has(textHash(s))) : undefined;
    await updateTraining(t, l.runId, (tr) => {
      if (!tr.gate) return;
      tr.gate.filled = ok ? "ok" : "failed";
      if (target) { tr.gate.target = target; tr.gate.login = true; }
    });
    if (target) {
      const [open] = await t.select({ id: gateEvents.id }).from(gateEvents).where(and(eq(gateEvents.runId, l.runId), isNull(gateEvents.closedAt))).limit(1);
      const c = open ? await approveCheck(t, l.runId, open.id, { login: true }) : undefined;
      if (c?.ok) {
        await auditAs(t, { userId: l.userId, actor: FREE_ACTOR }, "run.login_click", l.runId, `${LOGIN_DETAIL}: gate ${open!.id}`.slice(0, 200));
        await appendRunCard(t, l.userId, l.sessionId, pressedLoginCard(site), l.runId);
        return c.frame;
      }
      await updateTraining(t, l.runId, (tr) => { if (tr.gate) tr.gate.login = undefined; });
    }
    await appendRunCard(t, l.userId, l.sessionId,
      ok ? filledLoginCard(l.runId, site, !!g.captcha) : gateTurnCard(l.runId, cur.tr.steps.length + 1, cur.openGate!, site), l.runId);
    return null;
  });
  if (frame) sendToRun(l.runId, frame);
}

/**
 * M12 J4: the user just saved the password (missing_data card) while the run waits at its login gate: fill it now.
 * Only on the gate's own page and only once per gate.
 */
async function fillOpenLogin(l: Live) {
  const cur = await current(l);
  const g = cur?.tr.gate;
  if (!cur || cur.tr.phase !== "gate" || !g || g.filled || (cur.openGate !== "LOGIN" && cur.openGate !== "CAPTCHA")) return;
  const snap = l.snap;
  if (!snap || snap.page_sig !== g.sig) return;
  const scan = scanGates(snap);
  const host = pageHost(l.host); // D-rev12: the login page's own host names the password
  if (!host || !passwordBox(snap, scan)) return;
  let secret = await db(l, (t) => valueToType(t, { runId: l.runId }, secretNameFor(host))); // the vault value the user just saved (review 2 MED-4)
  if (secret === null) return;
  const captcha = scan.gates.some((x) => x.kind === "CAPTCHA");
  await db(l, (t) => updateTraining(t, l.runId, (tr) => { if (tr.gate) { tr.gate.filled = "sent"; if (captcha) tr.gate.captcha = true; } }));
  const value = secret;
  secret = null;
  await sendSecret(l, snap.page_sig, host, value);
}

/**
 * M12 J4 (D-rev12): the missing_data card is about to save these values. Secret names are checked BEFORE the save:
 * only for a live training run that asked for that name (else refused: returned, and not saved). `keep` false (the
 * default): only for this run. Any secret asked or given in the run is cleared when it ends unless kept (task-end.ts).
 */
export async function secretsGiven(tx: Tx, runId: string | undefined, names: string[], keep: boolean): Promise<string[]> {
  const secrets = names.filter(isSecretName);
  if (!secrets.length) return [];
  const [r] = runId ? await tx.select({ mode: runs.mode, status: runs.status, ls: runs.loopState }).from(runs).where(eq(runs.id, runId)) : [];
  const run = r ? { mode: r.mode, status: r.status, asked: r.ls.training?.secretAsked } : undefined;
  const ok = secrets.filter((n) => secretSaveOk(run, n));
  if (ok.length && runId) {
    await updateTraining(tx, runId, (tr) => {
      const drop = new Set(tr.dropSecrets ?? []);
      const kept = new Set(tr.keepSecrets ?? []);
      for (const n of ok) {
        if (keep) { kept.add(n); drop.delete(n); } else { drop.add(n); kept.delete(n); }
      }
      tr.dropSecrets = drop.size ? [...drop].slice(0, 20) : undefined;
      tr.keepSecrets = kept.size ? [...kept].slice(0, 20) : undefined;
    });
  }
  return secrets.filter((n) => !ok.includes(n));
}

/** M12 J4: after the save committed: fill the open login gate of this run (no-op when it is not waiting there). */
export function fillLoginNow(runId: string) {
  const l = lives.get(runId);
  if (l) setTimeout(() => void enqueue(l, "secret fill", () => fillOpenLogin(l)), 300); // the caller's tx commits first
}

// ── M12 J3: the approve gate (D-cc2) ───────────────────────────────────────

/**
 * The extension's answer to `approve_click`. ok: it clicked; a `continue` follows (gateChecked saves the approve step).
 * Not ok: nothing was clicked (the page changed): the gate closes without a step and the run looks again, so the
 * detector or the AI asks once more on the page as it is now.
 */
async function onApproved(l: Live, ok: boolean) {
  const cur = await current(l);
  const g = cur?.tr.gate;
  // D-stop (login by code): code's Login press. Pressed: the LOGIN gate ends as a user's sign-in does (the extension's continue,
  // auto-continue watches the page). Not pressed: the user presses Login (the old card); the gate stays open.
  if (cur && cur.tr.phase === "gate" && cur.openGate === "LOGIN" && g?.login) {
    if (ok) return;
    const site = cur.ls.site ?? cur.tr.domains[0];
    await db(l, async (t) => {
      await updateTraining(t, l.runId, (tr) => { if (tr.gate) tr.gate.login = undefined; });
      await appendRunCard(t, l.userId, l.sessionId, filledLoginCard(l.runId, site, false), l.runId);
    });
    return;
  }
  if (!cur || cur.tr.phase !== "gate" || !mayApprove(cur.openGate) || !g?.target) return;
  const target = g.target;
  // D-stop5 (live run 4: "I clicked Submit." came before "Click Submit on forms.example.test?"): the press is only marked here. The chat
  // says "I clicked ..." once the page check after it is done (gateChecked), never before.
  if (ok) {
    await db(l, (t) => updateTraining(t, l.runId, (tr) => { if (tr.gate) tr.gate.clicked = true; }));
    return;
  }
  if (g.auto) l.freePressed = undefined; // D-stop5: nothing was pressed: the next press of this page is a first one
  const run = await db(l, async (t) => {
    await updateTraining(t, l.runId, (tr) => {
      tr.gate = undefined;
      tr.phase = "explore";
      tr.tries = 0;
      tr.idle = undefined;
      tr.lastError = undefined;
    });
    const r = await closeGate(t, l.runId);
    await endCover(t, l.runId); // EXT: the page is not as it was: the one Yes for the loop is over
    // Panel spec 3: the pressed card is cancelled in place (nothing was pressed); the run asks again with a new card.
    await settleGateCards(t, l.runId, "cancelled");
    // D-stop5: a code press asks nothing: the run looks again and presses when the explorer clicks it again.
    await appendRunCard(t, l.userId, l.sessionId, textCard(g.auto ? lookAgainWords(target) : reaskWords(target)), l.runId);
    return r;
  });
  sendToRun(l.runId, { t: "gate_closed" });
  runStatusChanged(run.id, run.status); // running: onRunning looks at the page again
}

/**
 * "No, do this instead" on the approve card (server action; the caller checked the gate id). The words steer the
 * run (steerRun: privacy checks as for any chat guidance); the SUBMIT gate closes WITHOUT a step and is not opened
 * again on this page until the AI asks to click it. Returns the run (the caller sends gate_closed and tells the
 * listeners after commit) and whether the words were taken.
 */
export async function declineSubmit(tx: Tx, runId: string, words: string | undefined): Promise<{ run: Awaited<ReturnType<typeof closeGate>>; steered: boolean; gateId: string | null } | null> {
  const [r] = await tx.select({ mode: runs.mode }).from(runs).where(eq(runs.id, runId));
  if (r?.mode !== "training") return null;
  const steered = words?.trim() ? (await steerRun(tx, runId, words)).took !== "no" : false;
  const ok = await updateTraining(tx, runId, (tr) => {
    if (tr.phase !== "gate" || tr.gate?.kind !== "SUBMIT") return false;
    tr.declinedSig = tr.gate.sig;
    tr.gate = undefined;
    tr.phase = "explore";
    tr.tries = 0;
    tr.idle = undefined;
    tr.lastError = "The user did not want to press submit now. Follow the user's latest guidance first.";
    return true;
  });
  if (!ok) return null;
  const [open] = await tx.select({ id: gateEvents.id }).from(gateEvents).where(and(eq(gateEvents.runId, runId), eq(gateEvents.kind, "SUBMIT"), isNull(gateEvents.closedAt))).limit(1);
  return { run: await closeGate(tx, runId), steered, gateId: open?.id ?? null }; // the gate id goes to the audit row (integ LOW 4)
}

// ── M12 J6: interrupt now (D-cc7) ──────────────────────────────────────────

/**
 * The user steered or said stop while a step runs: cut the act in flight now (`abort_step`). The extension replies
 * `aborted` (no snapshot); onResult then looks again and the explorer's next call has the guidance. True = sent.
 * For the brain lane ("stop that") and steerRun.
 */
export async function abortCurrentStep(tx: Tx, runId: string): Promise<boolean> {
  const [r] = await tx.select({ mode: runs.mode, status: runs.status, ls: runs.loopState }).from(runs).where(eq(runs.id, runId));
  if (!r || r.mode !== "training" || isTerminal(r.status) || !r.ls.training?.inFlight) return false;
  return sendToRun(runId, { t: "abort_step" });
}

/** Field review confirmed (the run page resumes the run): open the SUBMIT gate that waited for it. */
async function afterReview(l: Live) {
  const cur = await current(l);
  if (!cur || cur.tr.phase !== "review" || !cur.tr.gate) return;
  await db(l, (t) => updateTraining(t, l.runId, (tr) => { tr.phase = "gate"; tr.reviewed = true; }));
  await openTrainingGate(l, cur.tr.gate.kind as GateKind, { announce: true, reviewed: true });
}

async function onGateFrame(l: Live, kind: HandoverKind) {
  const cur = await current(l);
  if (!cur || isTerminal(cur.status)) return;
  if (cur.openGate === kind && cur.tr.phase === "gate") return; // re-sent after a reconnect
  if (cur.tr.phase === "review") return; // field review first; resume opens the gate
  const shown = l.snap ? scanGates(l.snap).gates.find((g) => g.kind === kind) : undefined;
  if (l.snap && shown) logGate(l.runId, l.snap, shown);
  else console.log(`gate: run ${l.runId} kind ${kind} by extension (refused act or guarded control)`);
  if ((await openTrainingGate(l, kind, { announce: false })) === "again") askSnapshot(l); // D-stop5: not pressed twice: the explorer looks again
}

/**
 * The user's "continue" (side panel or chat). M10 I5 (D-hands2): `auto` = the extension saw a LOGIN / OTP / CAPTCHA
 * gate finished on the page and went on by itself: only an open gate of such a kind is closed (never a stuck step,
 * never SUBMIT / PAYMENT: the user's own press is the signal there, D-108), and the chat says so in one line.
 */
async function onContinue(l: Live, auto?: boolean) {
  const cur = await current(l);
  if (auto) {
    if (!cur || cur.tr.phase !== "gate" || !mayAutoContinue(cur.openGate)) return;
    const kind = cur.openGate!;
    await db(l, async (t) => {
      await closeGate(t, l.runId);
      await appendRunCard(t, l.userId, l.sessionId, textCard(autoGoOnWords(kind)), l.runId);
    });
    // D-rev11: the ack. The extension keeps its gate (and the button) until this frame; an ignored auto continue
    // gets no frame, so both sides keep the gate. Then it sends a fresh snapshot: gateChecked() checks the page.
    sendToRun(l.runId, { t: "gate_closed" });
    return;
  }
  if (cur?.tr.phase === "stuck" && !cur.tr.stuck?.load) {
    // M8 F3: "i did it, continue" in the side panel with no recorded step: the same server path as "done" in the chat.
    const run = await db(l, (t) => humanDone(t, l.runId));
    if (run) runStatusChanged(run.id, run.status); // running: onRunning looks at the page (doneChecked)
    return;
  }
  if (!cur || cur.tr.phase !== "gate") return;
  await db(l, (t) => closeGate(t, l.runId));
  // The extension sends a fresh snapshot next: gateChecked() checks the page and saves the gate step.
}

/** The snapshot after continue: still a gate (or a new one) -> gate again; else save the gate step and go on. */
async function gateChecked(l: Live, snap: Snapshot) {
  const cur = await current(l);
  if (!cur?.tr.gate || cur.openGate) return;
  const g0 = cur.tr.gate;
  // D-stop5: code pressed this Send / Submit by the stop list (no card) and the extension did press it. The same page after it
  // (the practice form writes its answer as text: no control changes) is no reason to ask: the press is saved and the explorer reads the page.
  const auto = g0.kind === "SUBMIT" && g0.auto === true && g0.clicked === true;
  let unseen = false;
  // D-rev11: the gate's own page again (also as fill-first after a failed sign-in) = not done: no step is saved.
  const after = afterGate(g0, snap);
  if (after.shown) logGate(l.runId, snap, after.shown);
  if (after.t === "reopen" && !(auto && after.kind === "SUBMIT")) return void await openTrainingGate(l, after.kind, { announce: after.announce });
  // CORE2-4 (SPEC-5 §5.3, 6.1 WAIT_APPROVE): Send / Submit is done only when the page shows it (the message in the
  // chat and an empty box; a new page or a receipt). "I pressed Send" or a Yes click is not the proof.
  const post = g0.kind === "SUBMIT" ? sendPost(cur.tr, g0) : undefined;
  // D-rev30: a SUBMIT with no postcondition (the message was typed by hand: no value of the run to look for) is never
  // saved on words. D-rev33: a changed page signature alone is no proof either (a list reorder, a notification). Only the
  // user's Yes (the extension clicked, `clicked`) or a real send postcondition counts; else it is asked again.
  // D-rev35: unless the page proves a hand send, value-blind: the box was filled at the gate, is empty now, and the
  // count of outgoing items (geometry) grew.
  if (g0.kind === "SUBMIT" && !post && !g0.clicked && !handSent(cur.tr.steps, g0.seen, snap)) return notSent(l, "unknown", g0, snap);
  let answered = false;
  if (post) {
    const v = await db(l, async (t) => post.kind === "submit"
      ? (snap.page_sig !== g0.sig ? { pass: true as const } : checkPost(post, await postPage(l, t, snap)))
      : checkPost(post, await postPage(l, t, snap)));
    // Live run 9 (form site): a Submit code pressed that the same page answered (new free text, no error): read by code, value-blind.
    answered = !v.pass && post.kind === "submit" && auto && answeredOnPage(g0.texts, g0.sig, snap);
    const n = l.polls ?? 0;
    if (!v.pass && !answered && n < POST_POLL_MS.length) { l.polls = n + 1; askSnapshot(l, POST_POLL_MS[n]); return; }
    l.polls = 0;
    if (!v.pass && !answered && !auto) return notSent(l, post.kind, g0, snap);
    unseen = !v.pass && !answered;
    if (answered) console.log(`training: run ${l.runId} Submit answered on the same page (${textRows(snap) - (g0.texts ?? 0)} new text row(s), no error)`);
  }
  const still = after.t === "done" ? after.next : undefined;
  await db(l, async (t) => {
    await updateTraining(t, l.runId, async (tr, ls) => {
      if (isStepGate(g0.kind)) {
        const step = approveStep(gateStep(stepIdOf(tr.nextNo), g0.kind, g0.sig || snap.page_sig), g0);
        // D-stop5: a press the page did not prove keeps no postcondition (a replay must not wait for a result it never saw).
        // Live run 9: nor one the same page answered with text (a replay's receipt / page check would never pass there).
        await saveStep(t, l, tr, ls, post && !unseen && !answered ? { ...step, post: post as NonNullable<RecipeStep["post"]> } : step, "gate");
      }
      tr.gate = undefined;
      tr.phase = "explore";
      tr.tries = 0;
      tr.lastError = unseen ? PRESSED_SAME_PAGE_NOTE(controlWords(g0.target ?? {})) : undefined;
      tr.submitAnswered = answered ? { at: tr.steps.length, sig: snap.page_sig } : undefined;
      // Live run 11 (form site): the plan's own look at that answer ("Check the result below the form") is what code just read.
      if (answered && ls.plan) ls.planDone = resultLooksDone(ls.plan, ls.planDone ?? 0);
    });
    // Panel spec 3 + 4: the card of this Send / Submit now reads "Submitted" / "Sent to X" (in place; the page check passed). Owner 15 Dec:
    // a PAYMENT / DSC / EVC card reads "Done. I checked it on the page." only here, after the fresh look showed the step gone.
    const carded = g0.kind === "SUBMIT" || isUserStepKind(g0.kind) ? await settleGateCards(t, l.runId, "done") : 0;
    // D-stop5: the act is said once it happened and the page was looked at: the extension pressed it (`clicked`) and the step is saved.
    if (g0.kind === "SUBMIT" && g0.clicked && g0.target && !carded) await appendRunCard(t, l.userId, l.sessionId, textCard(clickedWords(g0.target)), l.runId);
    await moveTo(l, t, S.running);
  });
  const now = await current(l);
  if (now) sendProgress(l, now);
  if (still) return void await openTrainingGate(l, still, { announce: false }); // OTP after login: a new gate on a new page
  return advance(l);
}

/** CORE2-4: what this process holds of a live training run (checkWaitPostcondition reads it; never a value). */
export function trainingHeld(runId: string): {
  userId: string; page(): { snap?: Snapshot; host?: string }; look(ms: number): Promise<{ snap?: Snapshot; host?: string } | undefined>;
} | undefined {
  const l = lives.get(runId);
  if (!l) return undefined;
  const page = () => { const n = lives.get(runId) ?? l; return { ...(n.snap ? { snap: n.snap } : {}), ...(n.host ? { host: n.host } : {}) }; };
  return { userId: l.userId, page, look: (ms) => freshLook(runId, ms) };
}

/**
 * CORE2-4: one fresh snapshot of a live training run's tab after `ms` (a `do WAIT`; onSnapshot handles it as any
 * plain look). Undefined when no new snapshot came within `ms` + LOOK_GRACE_MS (no socket, tab away).
 */
function freshLook(runId: string, ms: number): Promise<{ snap?: Snapshot; host?: string } | undefined> {
  const l = lives.get(runId);
  if (!l) return Promise.resolve(undefined);
  const before = l.snap;
  askSnapshot(l, ms);
  let left = Math.ceil((ms + LOOK_GRACE_MS) / LOOK_TICK_MS);
  return new Promise((res) => {
    const tick = () => {
      const n = lives.get(runId);
      if (n?.snap && n.snap !== before) return res({ snap: n.snap, ...(n.host ? { host: n.host } : {}) });
      if (left-- <= 0) return res(undefined);
      setTimeout(tick, LOOK_TICK_MS);
    };
    tick();
  });
}
const LOOK_GRACE_MS = 3_000;
const LOOK_TICK_MS = 25;

/** CORE2-4: the postcondition of a training run's open gate: Send / Submit as `sendPost`; any other gate = it is gone. */
export function trainingGatePost(tr: TrainingLoopState, kind: string): Post | undefined {
  if (kind === "SUBMIT") return tr.gate ? sendPost(tr, tr.gate) : undefined;
  return { kind: "gate", gate: kind };
}

/**
 * CORE2-4: the postcondition of a SUBMIT gate. A Send (its control says send) = the value the run typed last outside a
 * search box is a text on the page and that box is empty again; any other submit = a new page or a receipt.
 */
function sendPost(tr: TrainingLoopState, g: NonNullable<TrainingLoopState["gate"]>): Post | undefined {
  if (!/\bsend\b/i.test(g.target?.label ?? "")) return { kind: "submit" };
  const typed = [...tr.steps].reverse().find((s) => s.op === "TYPE" && s.value?.startsWith("session.") && s.target && !isSearchBox(s.target.role, s.target.label[0]));
  if (!typed?.value) return undefined;
  const name = typed.target!.label[0]!;
  const made = /^(#|\w+ \d+$)/.test(name) || /[{}]/.test(name);
  return { kind: "send", contains: `{${typed.value.slice("session.".length)}}`, ...(made ? {} : { composer: { role: typed.target!.role, name } }) };
}

/**
 * CORE2-4 (6.1 WAIT_APPROVE, "I pressed Send"): the page does not show the Send / Submit done: no step is saved, no
 * tick, the run waits again at the same place (the user presses it in the site, then "I pressed Send" again).
 */
async function notSent(l: Live, kind: string, g0?: NonNullable<TrainingLoopState["gate"]>, snap?: Snapshot) {
  // D-rev30: an approve gate with a target is asked again ([Yes] works): one reply with the line that fits, then the card.
  if (g0?.kind === "SUBMIT" && g0.target) {
    const target = g0.target;
    // D-rev36: a Send that is not on the page (a chat app hides it while the box is empty): [Yes] cannot click it, so the line
    // says to send it in the tab.
    const shown = !snap || snap.els.some((e) => e.role === target.role && (target.label !== undefined ? e.label === target.label : e.key === target.key));
    await db(l, async (t) => {
      // Panel spec 4: the card says it was not done and keeps the draft; the gate is asked again with a new card below.
      await settleGateCards(t, l.runId, "failed", { note: kind === "send" ? "Not sent: I do not see the message in the chat. Your draft is kept." : "Not done: I do not see it done on the page." });
      await appendRunCard(t, l.userId, l.sessionId, textCard(CONTROL_TERMS.waitNotDone("SUBMIT", "approve", shown ? controlWords(target) : undefined, kind === "unknown")), l.runId);
    });
    return void await openTrainingGate(l, "SUBMIT", { announce: true, reviewed: true, target: target as unknown as SnapEl });
  }
  await db(l, async (t) => {
    await updateTraining(t, l.runId, (tr) => { tr.phase = "review"; });
    await moveTo(l, t, S.ready_to_submit);
    await appendRunCard(t, l.userId, l.sessionId, textCard(kind === "send"
      ? "I do not see the message sent in the chat yet: the message box still holds text, or the message is not there. Press Send in the site, then press “I pressed Send” again."
      : "I do not see the result page yet. Press Submit in the site, then press “I submitted” again."), l.runId);
  });
  await notify(l);
  const cur = await current(l);
  if (cur) sendProgress(l, cur);
}

// ── Human step (FX5.5, TRAINING_LOOP §5) ───────────────────────────────────

async function humanStep(l: Live, intent: string, o: { load?: boolean; box?: boolean } = {}) {
  await clearInFlight(l, undefined, false);
  // D-dialog1 (`box`): the site's own question box is open over a frozen page: no refusal check and no pop-up close (no act can run).
  const refusal = !o.load && !o.box && l.snap ? handOffRefusal(l, l.snap) : undefined;
  if (refusal) return siteRefused(l, refusal);
  if (!o.load && !o.box && (await popupBeforeHuman(l, l.snap, intent))) return; // D-pop7b: an ordinary pop-up is closed by code, not the owner
  await db(l, async (t) => { await endCover(t, l.runId); await updateTraining(t, l.runId, (tr) => { dropBatch(tr); tr.ladder = undefined; }); }); // EXT: the owner is asked, so no one-Yes cover goes on
  const text = intent.slice(0, 120) || "the next step";
  let tries = 0;
  let stepId = "";
  let site: string | undefined;
  // M8 F3: the page as it is now, so "done" with no recorded step can tell whether the user changed it.
  const before = l.snap ? pageMark(l.snap) : undefined;
  await db(l, async (t) => {
    await updateTraining(t, l.runId, (tr, ls) => {
      tries = tr.tries;
      stepId = stepIdOf(tr.nextNo);
      tr.phase = "stuck";
      tr.stuck = { intent: text, stepId, tries, ...(o.load ? { load: true as const } : {}), ...(before ? { before } : {}) };
      tr.idle = undefined;
      tr.loadWaits = undefined;
      tr.ruleAsk = undefined; // M8 F5: the last hint did not lead to a working step: no rule question for it
      site = ls.site ?? tr.domains[0];
    });
    await moveTo(l, t, S.waiting_human);
    // M3 C3: the page shows nothing readable: plain words and two buttons in the chat (the side panel shows the stuck step too).
    if (o.load) return appendRunCard(t, l.userId, l.sessionId, cantReadCard(l.runId));
    const cur = (await t.select({ ls: runs.loopState }).from(runs).where(eq(runs.id, l.runId)))[0]!.ls;
    await appendRunCard(t, l.userId, l.sessionId, yourTurnCard(l.runId, (cur.training?.steps.length ?? 0) + 1, "OTHER", [
      ...(o.box ? PROMPT_LINES : [`I could not do: ${text}.`, "Do this one step yourself in the site tab. I will save it."]),
      handoffChatLine(site, handoffWords("OTHER", site).button), // M8 F6: never "in the side panel"
    ]));
  });
  await notify(l);
  if (!o.load) brainEventLater(l.userId, l.runId, "stuck", stepId); // M10 I8
  sendToRun(l.runId, { t: "stuck", intent: text, step_id: stepId, tries: Math.min(10, tries), ...(o.load ? { load: true } : {}) });
}

/** `manual_step`: the user's one recorded action. Saved `by: "you"` when the snapshot after it arrives. */
async function onManualStep(l: Live, step: ManualStep) {
  const cur = await current(l);
  if (!cur || cur.tr.phase !== "stuck") return; // a late outbox copy: already saved
  const recorded = zSnapshot.safeParse(step.snapshot);
  const on = recorded.success ? recorded.data : undefined;
  const el = on?.els.find((e) => e.id === step.target_id) ?? { id: step.target_id, role: "button" as const };
  // R4: a label that is the text of a session value (the chat row "chinnu" the user clicked) is never saved, as in
  // settleAct; the intent then names the role only (manualIntent).
  const held = await db(l, (t) => runValueHashes(t, l.runId));
  const { labels, echo } = manualLabels(on, el, step.target.label, (s) => held.has(textHash(s)));
  let value: string | undefined;
  let file: string | undefined;
  const ask: { name: string; label: string }[] = [];
  if (step.op === "TYPE" || (step.op === "SELECT" && step.option === undefined)) {
    if (step.value) value = nameFrom("session", step.value);
    else {
      // unmatched: the typed value is in no session value. Name it after the field and ask the user for it
      // (missing_data); the step is saved with that name. It never blocks the run (CARRY_OVER §3).
      value = nameFrom("session", labels[0] ?? "value");
      ask.push({ name: value, label: labels[0] ?? labelOfName(value) });
    }
  }
  if (step.op === "UPLOAD") {
    const files = await db(l, (t) => sessionFileNames(t, l.sessionId));
    // fix5 M-1: the guard (user-wide check + the explorer's label masking) is built only when a slot is made from the label.
    // H1 / fix3 H-A: no value of the user in the slot name. Round 5 MED-A: the one session file's name is the owner's own
    // file name ("ramesh@corp.in statement.pdf"): it becomes the recipe's slot only when the full check finds no value in it.
    const guard = await db(l, (t) => slotGuard(t, l.userId, l.runId));
    file = manualUploadSlot(files, labels[0], guard, cur.tr.nextNo);
    const slot = file;
    if (!(await db(l, (t) => hasFileSlot(t, { runId: l.runId, sessionId: l.sessionId, slot })))) ask.push({ name: file, label: labels[0] ?? "File" });
  }
  await db(l, async (t) => {
    for (const a of ask) if (a.name.startsWith("session.")) await addAskedValue(t, { id: l.userId }, { runId: l.runId, name: a.name, label: a.label });
    await updateTraining(t, l.runId, (tr) => {
      tr.manual = {
        op: step.op, role: step.target.role || el.role, label: labels, pageSig: step.page_sig, ...(echo ? { echo: true as const } : {}),
        ...(value ? { value } : {}), ...(step.option !== undefined ? { option: step.option } : {}), ...(file ? { file } : {}),
      };
    });
    if (ask.length) {
      await appendRunCard(t, l.userId, l.sessionId, {
        t: "missing_data", v: 1,
        data: { runId: l.runId, items: ask.map((a) => ({ key: a.name, label: `${a.label}: what you entered, so I can type it next time`.slice(0, 120), type: missingType(a.name) })) },
      });
    }
  });
}

/** The snapshot after a manual step: save it `by: "you"`, the AI goes on from this page. */
async function manualChecked(l: Live, after: Snapshot | undefined) {
  await db(l, async (t) => {
    await updateTraining(t, l.runId, async (tr, ls) => {
      const m = tr.manual;
      if (!m) return;
      const step = actionStep({
        id: stepIdOf(tr.nextNo), // What the user did ("click New Registration"); never a session value (R4).
        intent: manualIntent(m, tr.stuck?.intent), page: m.pageSig, role: m.role,
        labels: m.label.length ? m.label : [`${m.role} 1`], op: m.op, value: m.value, option: m.option, file: m.file,
        // No `after` (the tab left the allowed sites right after the step): saved without an expect.
        expect: !after ? {} : m.op === "CLICK" ? (after.page_sig !== m.pageSig ? { next_page: after.page_sig } : {}) : expectOf(m.op, m.pageSig, after, undefined),
        by: "you",
      });
      await saveStep(t, l, tr, ls, step, "you");
      tr.recent = [];
      tr.repeatWarnedAt = undefined;
      tr.manual = undefined;
      tr.stuck = undefined;
      tr.phase = "explore";
      tr.tries = 0;
      tr.lastError = undefined;
    });
    await moveTo(l, t, S.running);
  });
  const cur = await current(l);
  if (cur) sendProgress(l, cur);
}

/**
 * M8 F3 ("done" always works): the user pressed the card's main button ("done" in the chat, a done word, "i did it,
 * continue" in the side panel with no recorded step) on a stuck step. A step the recorder sent (`manual`) is saved
 * as before (its after-snapshot comes). Else the step is marked `done` ("check", or "force" after "Continue anyway?")
 * and the run goes running: the caller calls runStatusChanged after commit, the gateway closes the panel's human
 * step (`gate_closed`) and onRunning asks for a snapshot, which doneChecked compares with the page before.
 * null: not a stuck step of a training run (the caller closes a gate instead), or the page-load card's step.
 */
// shortcut: from the chat, a step the recorder saw but the panel did not send yet is dropped (gate_closed) and the page compare saves "you did: …" — upgrade: a server -> extension "send your recorded step" frame before the compare
export async function humanDone(tx: Tx, runId: string, o: { force?: boolean; stepId?: string } = {}) {
  const [r] = await tx.select({ mode: runs.mode, status: runs.status }).from(runs).where(eq(runs.id, runId));
  if (!r || r.mode !== "training" || isTerminal(r.status)) return null;
  const ok = await updateTraining(tx, runId, (tr) => {
    // 9 Dec: [done] / a consent while the run waits on an outside page that is no sign-in: the loop adopts that host (onRunning).
    if (tr.phase === "away" && tr.away && !tr.away.kind) { tr.away.consent = true; return true; }
    if (tr.phase !== "stuck" || !tr.stuck || tr.stuck.load) return false;
    if (tr.manual) return true; // the recorded step is saved when its snapshot arrives
    // Review 6 Dec: "force" only answers the no-change question of THIS step; an old [yes] in the chat (another
    // step) only gets the page check.
    const forceOk = !!o.force && !!tr.stuck.noChange && !!o.stepId && o.stepId === tr.stuck.stepId;
    tr.stuck.done = forceOk ? "force" : "check";
    tr.stuck.noChange = undefined;
    return true;
  });
  if (!ok) return null;
  return r.status === S.waiting_human ? transition(tx, runId, S.running) : (await tx.select().from(runs).where(eq(runs.id, runId)))[0]!;
}

/**
 * D-152: "I pressed Send" (field review) or a done word on a learning run that waits at "check, then submit": the user
 * submitted already. The SUBMIT gate the review held is opened and closed at once, so the run goes on: gateChecked saves
 * the "you submit" step and the explorer sees the result (DONE → the result card with the name field and Save).
 * null: not a learning run at its field review (a saved run keeps the review page path).
 */
export async function userSubmitted(tx: Tx, runId: string) {
  const [r] = await tx.select({ mode: runs.mode, status: runs.status, ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).for("update");
  const tr = r?.mode === "training" ? r.ls.training : undefined;
  if (!r || r.status !== S.ready_to_submit || tr?.phase !== "review" || !tr.gate) return null;
  const gate = tr.gate;
  await updateTraining(tx, runId, (x) => { x.phase = "gate"; });
  await openGate(tx, runId, { kind: gate.kind as HandoverKind, stepId: gate.stepId ?? null });
  return closeGate(tx, runId);
}

/** True when the run waits on a stuck step that "done" can end (humanDone takes it). Read-only. */
export async function waitsOnHumanStep(tx: Tx, runId: string): Promise<{ noChange: boolean } | null> {
  const [r] = await tx.select({ mode: runs.mode, ls: runs.loopState }).from(runs).where(eq(runs.id, runId));
  const tr = r?.mode === "training" ? r.ls.training : undefined;
  return tr?.phase === "stuck" && tr.stuck && !tr.stuck.load ? { noChange: !!tr.stuck.noChange } : null;
}

/** The no-change question: [yes] = continue anyway (humanDone force), [no] = keep waiting. */
const noChangeCard = (runId: string, stepId: string): TemplateCardValue => ({ t: "text", v: 1, data: { markdown: NO_CHANGE_WORDS, doneAsk: { runId, stepId } } });

/**
 * M8 F3: the snapshot after "done" with no recorded step (`after` undefined: no page could be had). Page changed, no
 * page, or "force": the step is saved as "you did: <intent>" (humanDoneStep: replay hands it to the user) and the AI
 * goes on (true). Not changed: one question "I see no change on the page. Continue anyway?", the run waits again and
 * the side panel shows the step again (false).
 */
async function doneChecked(l: Live, after: Snapshot | undefined): Promise<boolean> {
  const cur = await current(l);
  const st = cur?.tr.stuck;
  if (!cur || cur.tr.phase !== "stuck" || !st?.done) return false;
  if (st.done === "check" && after && !pageChanged(st.before, after)) {
    await db(l, async (t) => {
      await updateTraining(t, l.runId, (tr) => {
        if (tr.stuck) {
          tr.stuck.done = undefined;
          tr.stuck.noChange = true;
        }
      });
      await moveTo(l, t, S.waiting_human);
      await appendRunCard(t, l.userId, l.sessionId, noChangeCard(l.runId, st.stepId), l.runId);
    });
    await notify(l);
    sendToRun(l.runId, { t: "stuck", intent: st.intent, step_id: st.stepId, tries: Math.min(10, st.tries) });
    return false;
  }
  await db(l, async (t) => {
    const isValue = await anyValueCheck(t, l.userId); // CORE2-1: any value the user holds (this run's, other runs', the profile's)
    await updateTraining(t, l.runId, async (tr, ls) => {
      const s = tr.stuck;
      if (!s) return;
      const step = humanDoneStep({
        id: stepIdOf(tr.nextNo), intent: doneIntent(s.intent, (w) => hintHasValue(w, isValue)),
        page: s.before?.sig ?? after?.page_sig ?? "", after,
      });
      await saveStep(t, l, tr, ls, step, "you");
      tr.recent = [];
      tr.repeatWarnedAt = undefined;
      tr.manual = undefined;
      tr.stuck = undefined;
      tr.phase = "explore";
      tr.tries = 0;
      tr.lastError = undefined;
    });
    await moveTo(l, t, S.running);
  });
  const now = await current(l);
  if (now) sendProgress(l, now);
  return true;
}

/**
 * M10 I3 (D-hands1): what `steerRun` did with the user's words. `resumed`: a stuck step took them as a hint and goes
 * on (`run` = the run after its hand-over closed). `kept`: kept for the rest of the run; the next explorer call uses
 * them (`state`: the run works now, waits for the user, or is paused). `no`: not taken: `not_live` (ended, finishing,
 * a replay run) or `refused` (empty, a secret, a session value, or too short on a page with a password field).
 */
/** What code changed in the run's order values because of the user's words (labels and quotes; the quote is the user's own text). */
export type ChangedValues = { name: string; label: string; quote: string }[];
/** `changed`: values code changed; `same`: named by the correction but already so; `redone`: labels of the typing steps that run again. */
export type Corrected = { changed: ChangedValues; same: ChangedValues; redone: string[] };
const NOT_CORRECTED: Corrected = { changed: [], same: [], redone: [] };

/** D-choices R4: why a steer was refused (each has one plain line: CHOICE_TERMS.steerRefused). */
export type SteerRefusal = "empty" | "secret" | "secret_page" | "value";

type SteerResult =
  | { took: "resumed"; run: Awaited<ReturnType<typeof closeGate>>; corrected: Corrected }
  | { took: "reopened"; run: Awaited<ReturnType<typeof transition>>; corrected: Corrected }
  | { took: "kept"; state: SteerState; corrected: Corrected }
  | { took: "no"; why: "not_live" | "refused"; /** D-choices R4: why it was refused, for the one plain line the owner reads. */ reason?: SteerRefusal };

/**
 * M3 C1 + M10 I3: chat words while a training run of the chat is live steer that run, in every live state (steerWay):
 * a stuck step takes them as a hint and goes on (D-119: tries reset, the hand-over closed like "continue"); any other
 * live state keeps them (keepHint). Privacy as before (the caller ran scanPii): hintHasSecret, no session value
 * unless it is in the order, and on a page with a password field only a sentence (hintOkOnSecretPage). Never logs the
 * words. The brain's `steer` tool calls this (or turnTraining).
 */
export async function steerRun(tx: Tx, runId: string, words: string, o: { resumeOnly?: boolean; redo?: boolean; userWords?: string } = {}): Promise<SteerResult> {
  const clean = cleanHint(words);
  if (!clean) return { took: "no", why: "refused", reason: "empty" };
  if (hintHasSecret(clean)) return { took: "no", why: "refused", reason: "secret" };
  let hint = clean;
  const [r] = await tx.select({ userId: runs.userId, mode: runs.mode, status: runs.status, sessionId: runs.sessionId, goal: runs.goal, ls: runs.loopState }).from(runs).where(eq(runs.id, runId));
  const [open] = await tx.select({ kind: gateEvents.kind }).from(gateEvents)
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
  if (!r || isTerminal(r.status)) return { took: "no", why: "not_live" };
  const openGate = open?.kind ?? null;
  const way = steerWay({ mode: r.mode, status: r.status, phase: r.ls.training?.phase, openGate });
  if (way === "no" || (o.resumeOnly && way !== "resume" && way !== "reopen")) return { took: "no", why: "not_live" };
  if (pageHasSecret(lives.get(runId)?.snap) && !hintOkOnSecretPage(hint)) return { took: "no", why: "refused", reason: "secret_page" };
  // CORE2-1: a value of this run, another run, the profile or an old session (bind hash, hashes only).
  const isValue = await anyValueCheck(tx, r.userId);
  if (hintHasValue(hint, isValue, r.goal)) {
    // D-choices R4: the value is replaced by its name (this run's or the profile's), never refused; the AI sees the name.
    const tags = await runValueTags(tx, runId);
    hint = hintWithNames(hint, isValue, (w) => tags.prefix.hashes.get(bindHash(tags.prefix.salt, w)), r.goal);
    if (hintHasValue(hint, isValue, r.goal)) return { took: "no", why: "refused", reason: "value" }; // backstop: never a value to the AI
  }
  await endCover(tx, runId); // EXT / D-cc2: a steer changes what the run does: the one-Yes cover ends, the next Send asks again
  // Owner 9 Dec: the user's OWN words may correct a value the order gave ("search for chinnu, not hi"; the brain's `hint`
  // holds no values). The AI call runs here, BEFORE the run row is locked (updateTraining); code writes the values and says so.
  const found = await correctOrderValues(tx, runId, r, o.userWords);
  const redoNote = (tr: TrainingLoopState, ls: RunLoopState): string[] => {
    // The last saved typing step of each changed value runs again (value-blind: the step's label only).
    const labels = found.changed.flatMap((c) => {
      const s = [...tr.steps].reverse().find((x) => x.value === c.name && (x.op === "TYPE" || x.op === "SELECT"));
      return s ? [ls.stepInfo?.[s.id]?.label ?? s.intent.slice(0, 80)] : [];
    });
    if (labels.length) {
      tr.lastError = `${tr.lastError ? `${tr.lastError} ` : ""}The value of "${labels.join('", "')}" changed. Do that step again with the new value: clear the box, type it once, check it.`.slice(0, 300);
    }
    return labels;
  };
  let redone: string[] = [];
  // Re-checked under the run lock: the phase may have moved since the read above (takeHint: only on a stuck step;
  // a pending user-recorded step is kept, R7).
  const done = await updateTraining(tx, runId, (tr, ls): SteerWay | "cancel" => {
    const now = steerWay({ mode: r.mode, status: r.status, phase: tr.phase, openGate });
    // D-rev22 (1): "type it again" at the "Click Send?" wait: the SUBMIT wait is cancelled and the step is done again
    // (then Send is asked again). Only a redo does this; other words at that wait are kept as a hint (R4).
    // 9 Dec: a changed value reopens the SUBMIT wait too (the typed text is stale), and every branch tells the explorer to type again.
    const atSubmit = tr.phase === "gate" && openGate === "SUBMIT";
    if ((o.redo || found.changed.length) && atSubmit && reopenHint(tr, hint, { atGate: true })) {
      if (ls.planDone) ls.planDone -= 1;
      redone = redoNote(tr, ls);
      return "cancel";
    }
    if (now === "resume") { if (!takeHint(tr, hint)) return "no"; redone = redoNote(tr, ls); return "resume"; }
    if (now === "reopen") {
      if (!reopenHint(tr, hint)) return "no";
      if (ls.planDone) ls.planDone -= 1; // the checklist un-ticks the last item: it is done again
      redone = redoNote(tr, ls);
      return "reopen";
    }
    if (now === "keep" && !o.resumeOnly) { keepHint(tr, hint); redone = redoNote(tr, ls); return "keep"; }
    return "no";
  });
  if (done !== "no") { const l = lives.get(runId); if (l) dropDirectRetry(l); } // D-core3-lows: a hint ends the code's search retry
  const corrected: Corrected = { ...found, redone };
  if (done === "resume") return { took: "resumed", run: await closeGate(tx, runId), corrected };
  if (done === "reopen") return { took: "reopened", run: await transition(tx, runId, S.running), corrected };
  if (done === "cancel") return { took: "reopened", run: await closeGate(tx, runId), corrected };
  if (done === "keep") {
    await abortCurrentStep(tx, runId); // M12 J6: the step that runs now is cut; the next one follows the words
    return { took: "kept", state: steerState(r.status), corrected };
  }
  return { took: "no", why: "not_live" };
}

/**
 * The run's order values re-read with the user's own words; one "Used “x” …" card per value that changed. Words that fail
 * the privacy checks (a personal number, a secret) are never read. A failure never stops the steer (logged by kind only).
 */
async function correctOrderValues(tx: Tx, runId: string, r: { userId: string; sessionId: string; goal: string | null }, userWords: string | undefined): Promise<Corrected> {
  const words = userWords?.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!words || !r.goal?.trim() || hintHasSecret(words) || scanPii([words]).length > 0) return NOT_CORRECTED;
  try {
    return await tx.transaction(async (sp) => {
      const f = await reapplyOrderValues(sp, { userId: r.userId, sessionId: r.sessionId, runId, runTokenCap: await runTokenCap(sp, r.userId) }, r.goal!, words);
      for (const x of f.changed) await appendRunCard(sp, r.userId, r.sessionId, textCard(`Used “${x.quote}” from your order as ${x.label}.`), runId);
      await noteValueRoles(sp, runId, f.changed);
      return { changed: f.changed, same: f.same, redone: [] };
    });
  } catch (e) {
    if (!(e instanceof AiError)) logErr("steer: order values", runId, e);
    return NOT_CORRECTED;
  }
}

/**
 * M3 C1: a chat message while a training run of the chat is open is a TURN of that run, never a new order. Kept for
 * callers (chat/actions.ts takeTurn, the brain's steer tool): `{ resumed }` (stuck step resumed), `{ noted: true }`
 * (kept; M10 I3: in every live state, `state` says where it waits), null: not taken. `took` (optional) names the case.
 * steerRun gives the reason for a null too.
 */
export async function turnTraining(tx: Tx, runId: string, words: string, o: { resumeOnly?: boolean; userWords?: string; /** D-choices R4: told why when the words were not used. */ refused?: (s: Extract<SteerResult, { took: "no" }>) => void } = {}) {
  const s = await steerRun(tx, runId, words, { ...(o.resumeOnly ? { resumeOnly: true } : {}), ...(o.userWords ? { userWords: o.userWords } : {}) });
  if (s.took === "resumed" || s.took === "reopened") return { resumed: s.run, took: s.took, corrected: s.corrected };
  if (s.took === "kept") return { noted: true as const, took: s.took, state: s.state, corrected: s.corrected };
  if (o.refused) o.refused(s);
  return null;
}

/** D-choices R4: the one plain line for a steer that was not used (why, and what to do). Never silent. */
export function steerRefusedWords(s: { why: "not_live" | "refused"; reason?: SteerRefusal }): string {
  if (s.why === "not_live") return CHOICE_TERMS.steerRefused.notLive;
  if (s.reason === "secret_page") return CHOICE_TERMS.steerRefused.secretPage;
  if (s.reason === "empty") return CHOICE_TERMS.steerRefused.empty;
  if (s.reason === "value") return CHOICE_TERMS.steerRefused.value;
  return CHOICE_TERMS.steerRefused.secret;
}

/**
 * M3 C3: a button on the "I can't read this page yet" card ([I opened it] / [try again]). Only a run on that stuck
 * load step: the load wait starts again and the run goes running (the caller calls runStatusChanged after commit:
 * onRunning looks at the page again). Returns the run, or null (the run is not waiting for its page).
 */
export async function pageLoadAgain(tx: Tx, runId: string) {
  const [r] = await tx.select({ mode: runs.mode, status: runs.status }).from(runs).where(eq(runs.id, runId));
  if (!r || r.mode !== "training" || r.status !== S.waiting_human) return null;
  const ok = await updateTraining(tx, runId, (tr) => {
    if (tr.phase !== "stuck" || !tr.stuck?.load) return false;
    tr.phase = "explore";
    tr.stuck = undefined;
    tr.manual = undefined;
    tr.tries = 0;
    tr.idle = undefined;
    tr.loadWaits = undefined;
    tr.loadedSig = undefined;
    tr.lastError = undefined;
    return true;
  });
  return ok ? transition(tx, runId, S.running) : null;
}

// ── Site rule (F-15) and pauses ────────────────────────────────────────────

/**
 * D-101: a site with no allow rule yet. The run waits (waiting_human, phase "rule", the OPEN held in `ruleUrl`); the
 * app checks the site's terms itself (A-88) and shows rule_confirm. The user's choice in the chat (siteRuleDecided)
 * moves the run on: allow -> the held OPEN runs by itself; stop -> the run stops. Not a failed try. Nothing opens
 * before the rule is confirmed: the OPEN is sent only when allowedHosts() has the host (onRunning).
 */
async function ruleFlow(l: Live, host: string, url: string, intent: string, o: { askOwner?: boolean } = {}) {
  await clearInFlight(l, undefined, false);
  // D-free (R5): free mode ON confirms the allow rule by code and goes on at once (the held OPEN runs as after an Allow).
  // The owner's own stop / "you do it" rule is never overridden (autoAllowSite false: the normal flow below).
  const auto = await db(l, async (t) => {
    // askOwner: a host only the owner's own "done" pointed at (not the site's redirect, not the AI's OPEN): always the card.
    if (o.askOwner || !(await freeMode(t, l.userId)) || isGovHost(host) || !(await autoAllowSite(t, { id: l.userId }, host))) return undefined;
    await updateTraining(t, l.runId, (tr) => { tr.phase = "rule"; tr.rule = host; tr.ruleUrl = url.slice(0, 500); tr.lastError = undefined; });
    await moveTo(l, t, S.waiting_human);
    return siteRuleDecided(t, { id: l.userId }, host, "allow");
  });
  if (auto) {
    for (const m of auto) runStatusChanged(m.id, m.status);
    return;
  }
  await db(l, async (t) => {
    await updateTraining(t, l.runId, (tr) => { tr.phase = "rule"; tr.rule = host; tr.ruleUrl = url.slice(0, 500); tr.lastError = undefined; });
    await moveTo(l, t, S.waiting_human);
    await appendRunCard(t, l.userId, l.sessionId, textCard(
      `FINORCH wants to work on ${host} for this run (step ${plain(intent)}). I am checking its terms; choose on the ${host} card that follows. After you allow it, the run opens ${host} by itself.`.slice(0, 400)), l.runId);
  });
  await notify(l);
  const cur = await current(l);
  if (cur) sendProgress(l, cur);
  // Own transaction: it may fetch the terms page and make one AI call; its rule_confirm card lands in the chat.
  void db(l, (t) => askForSiteRule(t, { id: l.userId }, host, l.runId)).catch((e: unknown) => logErr("site check", l.runId, e));
}

/**
 * After the user decided a site rule in the chat (rule_save / confirm_rule): the training runs held on that host go
 * on (allow, you do it) or stop (stop). Runs in the caller's RLS tx; the caller calls runStatusChanged after commit.
 */
export async function siteRuleDecided(tx: Tx, user: { id: string }, domain: string, verdict: RuleVerdict): Promise<{ id: string; status: RunStatus }[]> {
  const rows = await tx.select({ id: runs.id, ls: runs.loopState }).from(runs)
    .where(and(eq(runs.mode, "training"), inArray(runs.status, [S.waiting_human, S.paused])));
  const out: { id: string; status: RunStatus }[] = [];
  for (const r of rows) {
    if (r.ls.training?.phase !== "rule" || r.ls.training.rule !== domain.toLowerCase()) continue;
    const run = verdict === "stop"
      ? await controlRun(tx, { userId: user.id, actor: "user" }, r.id, "stop")
      : await transition(tx, r.id, S.running);
    out.push({ id: run.id, status: run.status });
  }
  return out;
}

// ── Leaving the allowed site (D-99, X13) ───────────────────────────────────

// shortcut: sign-in / payment pages are told apart by host name words; any other outside page is not saved as a gate step (gate_kind has no generic kind; no migration here) — upgrade: a generic OUTSIDE gate kind (enum + migration) so replay expects every outside page
const SIGN_IN_HOST = /(^|[.-])(accounts?|login|signin|sign-in|auth|sso|id|identity|oauth|passport)([.-]|$)/;

/** The gate an outside page is saved as: payment / sign-in host, or a sign-in control on the page it left. */
function awayKind(host: string, before: Snapshot | undefined): "LOGIN" | "PAYMENT" | undefined {
  if (isPayHost(host)) return "PAYMENT";
  if (SIGN_IN_HOST.test(host)) return "LOGIN";
  if (before && (before.els.some((e) => e.secret) || scanGates(before).gates.some((g) => g.kind === "LOGIN"))) return "LOGIN";
  return undefined;
}

/**
 * The run tab is on a host outside the allow-list (Gmail sends it to accounts.google.com; a shop to its payment
 * page). Not an error and not a failed try: the run waits (waiting_human, phase "away"), a your_turn card says what
 * to do, no AI call and no snapshot while away (the extension refuses there), a `do WAIT` every few seconds. The
 * first snapshot from an allowed host ends it (backFromAway), as does "i did it, continue" when the tab is back.
 */
/** The extension refuses or reports "away" for a host the app allows (an allow-list that predates the rule). Bounded by MAX_TRIES. */
async function staleExtension(l: Live, host: string) {
  sendToRun(l.runId, { t: "allowlist_changed" });
  const cur = await current(l);
  if (!cur || isTerminal(cur.status)) return;
  if (cur.tr.phase === "away") {
    await db(l, async (t) => {
      await updateTraining(t, l.runId, (tr) => { tr.phase = "explore"; tr.away = undefined; });
      await moveTo(l, t, S.running);
    });
  }
  await clearInFlight(l, `The extension does not know ${host} yet although the app allows it.`, true);
  if (((await current(l))?.tr.tries ?? 0) >= MAX_TRIES) {
    await db(l, (t) => updateTraining(t, l.runId, (x) => { x.tries = 0; }));
    return pauseWith(l, SKILL_MSG_TERMS.extensionCouldNotOpen(host), "OPEN_FAILED");
  }
  l.snap = undefined;
  setTimeout(() => void enqueue(l, "retry snapshot", async () => askSnapshot(l)), NO_PAGE_RETRY_MS);
}

async function enterAway(l: Live, rawHost: string | undefined, siteMade = false, ownLeave = false) {
  const host = (rawHost ?? "").toLowerCase().slice(0, 253);
  let cur = await current(l);
  if (!cur || isTerminal(cur.status)) return;
  // Fix allow-loop: the extension says the tab is "away" on a host the app already allows: its list is old (it never learned the
  // rule). Not a sign-in page, nobody to wait for: tell it to read the list again, count a try, then the reload card.
  if (host && (await db(l, (t) => allowedHosts(t))).includes(host)) return staleExtension(l, host);
  if (cur.tr.phase === "away") {
    // The owner said go on while the tab is on a page that is not a sign-in: it is the task's site now.
    // Only the host the owner was shown (tr.away.host): another host than the one the card named gets no consent.
    const consented = !!cur.tr.away?.consent && !cur.tr.away.kind;
    // Review (landing, M1): the owner's "done" says "I'm back", not "work there for good": a host with no rule yet gets the
    // R5 confirm card even in free mode (askOwner), never an allow rule written by code.
    if (consented && host && host === cur.tr.away?.host && !awayKind(host, undefined) && (await adoptRedirectHost(l, host, true))) return;
    if (consented) await db(l, (t) => updateTraining(t, l.runId, (tr) => { if (tr.away) tr.away.consent = undefined; }));
    if (cur.status === S.running) {
      await db(l, (t) => moveTo(l, t, S.waiting_human));
      await notify(l);
    }
    return pollAway(l);
  }
  // A human step whose one action led off the site: save it now (no page to check it on), then wait.
  if (cur.tr.phase === "stuck" && cur.tr.manual) {
    await manualChecked(l, undefined);
    cur = await current(l);
    if (!cur) return;
  }
  // Only from the plain loop or a gate the user just closed (sign in with Google from a login page).
  if (!(cur.tr.phase === "explore" || (cur.tr.phase === "gate" && !cur.openGate))) return;
  const site = cur.ls.site ?? cur.tr.domains[0] ?? (cur.tr.startUrl ? openHost(cur.tr.startUrl) : undefined) ?? "the allowed site";
  const kind = cur.tr.gate ? undefined : awayKind(host, l.snap);
  // 9 Dec: the site itself sent the tab to another host (teams.microsoft.com -> teams.cloud.microsoft) and it is no sign-in
  // or payment page: that host is the same task's site. Code adds it, the rule follows (free mode: by code; else one card).
  if (siteMade && !kind && !cur.tr.gate && host && (await adoptRedirectHost(l, host))) return;
  // Run 4 (live: www.encyclopedia.test -> en.encyclopedia.test after the search, code-host.test -> docs.code-host.test after a link): a host of the
  // run's own site (a subdomain or a sibling under its registrable domain, never through a shared suffix such as github.io or
  // co.in) is no outside page. It is adopted like the site's own redirect (free mode: the rule by code; else one confirm card).
  const runHosts = [cur.ls.site, ...cur.tr.domains, cur.tr.startUrl ? openHost(cur.tr.startUrl) : undefined, l.host].filter((h): h is string => !!h);
  if (!kind && !cur.tr.gate && host && runHosts.some((h) => sameRegistrableSite(h, host)) && (await adoptRedirectHost(l, host))) return;
  // Run 4: the run's OWN act (a click on a link to another site) took the tab off: the run takes its tab back itself and goes on.
  // Never from a sign-in or payment host, never off a page that shows a gate (the human's), never for a tab the owner moved.
  if (ownLeave && !kind && !cur.tr.gate && host && !(l.snap && scanGates(l.snap).gates.length > 0) && (await takeTabBack(l, host))) return;
  const where = host || "another site";
  await db(l, async (t) => {
    let stepNo = 1;
    await updateTraining(t, l.runId, (tr) => {
      tr.phase = "away";
      tr.away = { host, ...(kind ? { kind } : {}), sig: l.snap?.page_sig ?? "", stepId: stepIdOf(tr.nextNo) };
      tr.lastError = undefined;
      stepNo = tr.steps.length + 1;
    });
    await moveTo(l, t, S.waiting_human);
    await appendRunCard(t, l.userId, l.sessionId, yourTurnCard(l.runId, stepNo, kind ?? "OTHER", [
      `The page moved to ${where} (sign-in or an outside page).`,
      "Do what it asks there. FINORCH does not see or type on that page.",
      `I continue by myself when the tab is back on ${site}.`,
    ]));
  });
  await notify(l);
  brainEventLater(l.userId, l.runId, "gate", "away"); // M10 I8
  const now = await current(l);
  if (now) sendProgress(l, now);
  l.snap = undefined;
  pollAway(l);
}

/** Run 4: the acts whose page change is the run's own doing (a link it clicked, a search it typed, an option it chose). */
const OWN_LEAVE_OPS = new Set(["CLICK", "TYPE", "SELECT"]);
/** Run 4: trips back per run after its own act left the site; then the away wait as before (the owner decides). */
const OFFSITE_BACK_MAX = 2;

/**
 * Run 4 (live repo-file: a link to the code host's docs; the run then waited for the user with "Go back to code-host.test"): the run's own act
 * led the tab to an outside page that is no sign-in or payment page. The run opens its start page again (`back`: the extension
 * navigates the run's own away tab, never another one) and the explorer is told not to follow that link again. True = handled.
 */
async function takeTabBack(l: Live, host: string): Promise<boolean> {
  const cur = await current(l);
  if (!cur || (l.offsiteBacks ?? 0) >= OFFSITE_BACK_MAX) return false;
  const site = cur.ls.site ?? cur.tr.domains[0];
  const url = cur.tr.startUrl ?? (site ? `https://${site}/` : undefined);
  const to = url ? openHost(url) : null;
  if (!url || !to || to === host || !trainingMay(to) || !(await db(l, (t) => allowedHosts(t))).includes(to)) return false;
  l.offsiteBacks = (l.offsiteBacks ?? 0) + 1;
  console.log(`training: run ${l.runId} own act left the site for ${host}; back to ${to} (${l.offsiteBacks}/${OFFSITE_BACK_MAX})`);
  await db(l, async (t) => {
    await updateTraining(t, l.runId, (tr) => {
      tr.phase = "explore";
      tr.away = undefined;
      tr.lastError = `The last act led the tab off the site to ${host}. I opened ${to} again: go on from there and do not follow that link again (OPEN ${host} only if the task needs that site).`.slice(0, 300);
    });
    await moveTo(l, t, S.running);
  });
  l.snap = undefined;
  l.backNote = `The last act led the tab off the site to ${host}; I opened ${to} again. Do not follow that link again (OPEN ${host} only if the task needs that site).`;
  const intent = `back to ${to}`;
  const r = await send(l, undefined, { op: "OPEN", url, reason: intent }, intent, { back: true });
  if (!wakeIfHeld(l, r, () => askSnapshot(l)) && r === "again") askSnapshot(l); // not sent: a fresh look decides (bounded above)
  return true;
}

/**
 * 9 Dec: the host the site redirected to becomes one of the run's domains (and the run's site). Already allowed: the loop
 * looks at the page and goes on. No rule yet: the rule flow (free mode: auto-allow by code; else one confirm card), then
 * the run opens the host itself. The owner's stop / "you do it" rule for the host stands (false: the away wait as before).
 * True = handled (the run goes on or waits for the rule card).
 */
async function adoptRedirectHost(l: Live, host: string, askOwner = false): Promise<boolean> {
  if (!trainingMay(host)) return false;
  const state = await db(l, (t) => hostState(t, host));
  if (state === "stop" || state === "human") return false;
  await db(l, async (t) => {
    await updateTraining(t, l.runId, (tr, ls) => {
      if (!tr.domains.includes(host)) tr.domains.push(host);
      ls.site = host;
      tr.away = undefined;
      tr.phase = "explore";
      tr.tries = 0;
      tr.lastError = undefined;
    });
    await moveTo(l, t, S.running);
  });
  l.snap = undefined;
  if ((await db(l, (t) => allowedHosts(t))).includes(host)) {
    askSnapshot(l);
    return true;
  }
  await ruleFlow(l, host, `https://${host}/`, "continue on the page the site moved to", { askOwner });
  return true;
}

function pollAway(l: Live) {
  clearTimeout(l.awayTimer);
  // Never-stuck: the look at an away tab backs off (3 s for the first looks, then doubling every 5 looks, 60 s at most):
  // an owner who signs in at once is seen at once; a tab left away for hours is not looked at 20 times a minute.
  const n = (l.awayPolls = (l.awayPolls ?? 0) + 1);
  const ms = Math.min(AWAY_POLL_MS * 2 ** Math.floor((n - 1) / 5), 60_000);
  l.awayTimer = setTimeout(() => void enqueue(l, "away poll", async () => {
    const cur = await current(l);
    if (!cur || isTerminal(cur.status) || cur.tr.phase !== "away" || cur.tr.held || cur.status === S.paused) return;
    askSnapshot(l);
  }), ms);
}

/** The first snapshot from an allowed host after an outside page: save the gate step, then go on (or check the gate). */
async function backFromAway(l: Live, snap: Snapshot): Promise<"gate" | "go"> {
  clearTimeout(l.awayTimer);
  l.awayPolls = 0;
  const cur = await current(l);
  if (!cur || cur.tr.phase !== "away") return "go";
  const a = cur.tr.away;
  const gate = !!cur.tr.gate;
  await db(l, async (t) => {
    await updateTraining(t, l.runId, async (tr, ls) => {
      if (a?.kind && !tr.gate) await saveStep(t, l, tr, ls, gateStep(stepIdOf(tr.nextNo), a.kind, a.sig || snap.page_sig), "gate");
      tr.away = undefined;
      tr.phase = tr.gate ? "gate" : "explore";
      tr.tries = 0;
      tr.lastError = undefined;
    });
    if (!gate) await moveTo(l, t, S.running);
  });
  if (gate) {
    await gateChecked(l, snap);
    return "gate";
  }
  return "go";
}

/** Live run 7 (repo-file): the reason of code's own DONE act after the plan was all ticked (no model words). */
export const PROBE_REASON = "every plan item is done";
/** Orders whose end is not the page itself (an answer told, a file kept, a message or payment sent, a form sent): no probe. */
const NO_PROBE_ACTIONS: ReadonlySet<string> = new Set(["extract", "download", "send_message", "send_email", "pay", "fill_form"]);

/**
 * Live run 7 (repo-file-l2): code's own DONE look, once per saved-step count, when every item of the plan is ticked (ticks come
 * from checked acts, never the model's words) and the final check exists (quality mode). Not for an order whose end is an
 * answer, a file, a send, a payment or a form; not on a gate page, during a list of acts, a ladder rung or an extend run.
 */
function planDoneProbe(l: Live, ls: RunLoopState, tr: TrainingLoopState, snap: Snapshot): boolean {
  return shouldProbe({
    quality: qualityFirst(), plan: ls.plan?.length ?? 0, ticked: ls.planDone ?? 0, steps: tr.steps.length, probedAt: l.probedAt,
    action: ls.orderAction, told: toldAnswer(tr), busy: !!tr.batch || !!tr.ladder?.go || !!tr.extend || !!l.prefix || !!tr.inFlight, gate: isGatePage(snap),
    answered: answeredLast(tr.submitAnswered, tr.steps.length, snap),
  });
}

/**
 * The pure rule of planDoneProbe (tested). Live run 9 (form site): `answered` = the last step is a Submit code pressed and this same page
 * answered (submit-answer.ts): the form's end happened and code saw it, so the Submit button still on the page (a gate page) and a
 * form / send order are no reason to wait for the explorer.
 */
export function shouldProbe(f: { quality: boolean; plan: number; ticked: number; steps: number; probedAt?: number; action?: string | null; told: boolean; busy: boolean; gate: boolean; answered?: boolean }): boolean {
  return f.quality && f.plan > 0 && f.ticked >= f.plan && f.steps > 0 && f.probedAt !== f.steps && !f.told && !f.busy
    && (f.answered === true || (!(f.action && NO_PROBE_ACTIONS.has(f.action)) && !f.gate));
}

/** Live run 7: an order that itself asks for a list (a playlist, a Mix, an album): a playlist link is what it wants. */
export const ASKS_FOR_LIST = /\b(play\s*list|playlist|mix|radio|album|jukebox|queue)\b/i;
/** Live run 7 (video-play-l2): the note for a CLICK on a playlist / Mix link (`SnapEl.playlist`) when the order names one item. */
export const PLAYLIST_NOTE = (intent: string, id: number) =>
  `"${intent.slice(0, 80)}" was NOT done: element ${id} opens a playlist or Mix (marked opens-playlist): the site plays other items after the first by itself, so the one the order asks for would not stay open. CLICK the item's own plain result (no opens-playlist mark), the first one that matches.`;
/**
 * Live run 7: the last saved step's check when it is "play" (a heading holds the played item's value), as its stored post.
 * Only the last step: a later step (a channel opened, a box ticked) may rightly have left the video's page.
 */
export function lastPlayPost(steps: readonly { post?: unknown }[]): Post | undefined {
  const p = asPost(steps.at(-1)?.post);
  return p?.kind === "play" ? p : undefined;
}
/** Live run 7: the value names a played item's title may hold: the play step's own, then every filled value of the run (not secrets). */
export function playNames(play: Post | undefined, filled: ReadonlySet<string>): string[] {
  const own = [...(play?.title ?? "").matchAll(/\{([a-z][a-z0-9_]{0,39})\}/g)].map((m) => m[1]!);
  const rest = [...filled].filter((n) => n.startsWith("session.") && !isSecretName(n)).map((n) => n.slice("session.".length));
  return [...new Set([...own, ...rest])];
}
/** Live run 8 (video-play-l2): the explorer's note when the open page says its video does not play (code fact, no page text). */
/** Live run 10: fresh looks at an unavailable video with no new step (the note's look, the explorer's turn, one more) before the stop. */
const NO_PLAY_LOOKS = 3;
export const NO_PLAY_NOTE = "The video open now does not play in this browser: the page says it is unavailable. Go back to the search results and CLICK another plain result of the same item (no opens-playlist mark), once. Do not search again and do not answer DONE on this page.";

/** Live run 7: the note when the page now shows another item than the one the run played (a Mix or autoplay moved on). */
export const PLAY_MOVED_NOTE = (intent: string) =>
  `"${intent.slice(0, 80)}": DONE refused, the item open now is not the one you played: no title on the page holds the order's item (a playlist, Mix or autoplay may have moved on to another). Go back to the search results and CLICK the item's own plain result (no opens-playlist mark).`;

/** Live run 5 (drag-drop): the explorer's note after a DRAG the browser saw change the page (code fact, no page text). */
export const DROP_WORKED_NOTE = "Your DRAG worked: the browser saw the page change at the drop. The items' own text is hidden from you, so the table can look the same as before the drop: do not click, drag or read (EXTRACT) the items to check it: a plan item that only checks the swap is done by this drop. If the goal asked for this drag, answer DONE (code checks the page).";

/** Live run 5: the site itself refuses this browser, in code words (`kind`, for the chat's stop fact) and the card's plain words. */
type SiteRefusal = { kind: "bot_wall" | "edit_blocked" | "no_playback"; why: string; message: string };

/** Run 4: a bot wall (no gate of its own on the page: a CAPTCHA box stays the user's CAPTCHA gate), as a refusal. */
function botWallRefusal(l: Live, snap: Snapshot): SiteRefusal | undefined {
  const wall = botWallOf(snap);
  if (!wall || scanGates(snap).gates.length > 0) return undefined;
  return { kind: "bot_wall", why: wall, message: botWallMessage(pageHost(l.host) ?? l.host ?? "This site", wall) };
}

/**
 * Live run 5 (article-edit): the hand-off would ask the user to type in a box the SITE locked for this browser (an encyclopedia site: "View
 * source", "This IP address range has been globally blocked"). Asked only where the run would hand a step over, so a page
 * that merely shows a block (an order that reads the source) is never stopped by it.
 */
function handOffRefusal(l: Live, snap: Snapshot): SiteRefusal | undefined {
  const wall = botWallRefusal(l, snap);
  if (wall) return wall;
  const block = editBlockOf(snap, siteEditBlockPhrases(l.host)); // D-sites: the tab's own site's block sentences too
  return block ? { kind: "edit_blocked", why: block, message: editBlockMessage(pageHost(l.host) ?? l.host ?? "This site", block) } : undefined;
}

/**
 * Run 4 / live run 5: plain words and a stop, no explorer call and no hand-off (the site would refuse the user's own try in this
 * browser too); never a try at a bot check. The kind is kept so the chat's last words name it (brain stopFact), never "I do not know why".
 */
async function siteRefused(l: Live, r: SiteRefusal): Promise<void> {
  console.log(`training: run ${l.runId} ${r.kind} (${r.why}) on ${l.host ?? "the site"}: stopped`);
  if (r.kind === "bot_wall") noteWall(l.host); // live run 8: the next run's start page there that does not load is this refusal
  await db(l, (t) => updateTraining(t, l.runId, (tr) => { tr.refused = r.kind; }));
  return pauseWith(l, r.message, "UNKNOWN");
}

/**
 * D-r15 (live run 14): the AI account has no credit left. Not a failed try and not a site error: the run waits at a SETUP gate
 * (cause `~setup:credit`, the chat's reason AI_CREDIT_TERMS.stopFact) until the owner adds credit and presses done.
 */
function creditStop(l: Live): Promise<void> {
  console.log(`training: run ${l.runId} stopped: the AI account has no credit left`);
  return pauseWith(l, AI_CREDIT_TERMS.run, "KEY_FAILED", { credit: true });
}

async function pauseWith(l: Live, message: string, code: "LIMIT_REACHED" | "KEY_FAILED" | "RULE_STOP" | "OPEN_FAILED" | "UNKNOWN", o: SetupOpts = {}) {
  await db(l, async (t) => {
    if (waitKind(code) === "setup") {
      // CORE2-5 phase 2 (SPEC-5 A1): token cap / no key, a site rule, a page FINORCH could not open: the run waits
      // for the user (waiting_human, gate SETUP); continue on the card goes on. Never a plain "paused".
      await moveTo(l, t, S.running);
      await openGate(t, l.runId, { kind: "SETUP", stepId: setupStep(code, o) }); // D-core2-5g: the cause marker
      // D-rev21: one card while the cause stays the same (pressing done again does not add a card).
      if (!(await sameTurnCard(t, l.runId, setupLines(message)))) await appendRunCard(t, l.userId, l.sessionId, yourTurnCard(l.runId, 0, "OTHER", setupLines(message)));
      return;
    }
    await moveTo(l, t, S.paused);
    await appendRunCard(t, l.userId, l.sessionId, errorCard(l.runId, message, code === "OPEN_FAILED" ? "UNKNOWN" : code, true));
  });
  await notify(l);
  brainEventLater(l.userId, l.runId, "failed", undefined, { pause: code }); // M10 I8; D-rev10: none for a limit / key pause
}

// ── Finish (FX5.6) ─────────────────────────────────────────────────────────

async function finish(l: Live, note?: string) {
  await clearInFlight(l, undefined, false);
  const cur = await current(l);
  if (!cur || isTerminal(cur.status)) return;
  await db(l, (t) => updateTraining(t, l.runId, (tr) => { tr.phase = "finishing"; if (note) tr.note = note; }));
  const tr = cur.tr;
  if (!tr.steps.length) {
    await db(l, async (t) => {
      await moveTo(l, t, S.running);
      await transition(t, l.runId, S.failed);
      await appendRunCard(t, l.userId, l.sessionId, errorCard(l.runId, SKILL_MSG_TERMS.learnedNothing, "UNKNOWN", true));
    });
    brainEventLater(l.userId, l.runId, "failed"); // M10 I8
    return void runStatusChanged(l.runId, S.failed);
  }
  // EXT: an extend run keeps the skill's own steps byte for byte and tidies only the new ones (finishExtendRun).
  if (tr.extend?.keep && tr.extend.carried !== undefined) return finishExtendRun(l, tr, note);
  // A step the explorer repeated on the same page is saved once (the loop guard stops repeats; this covers old runs).
  // CORE2-3 (RC-3, RC-10): labels and intents that hold a value become {param} first, so the tidy model never sees one.
  const tagOf = await db(l, (t) => tagsOfRun(t, l.runId));
  // Feature #8: a step whose click the site answered with a download is saved with the file slot (`saves_file`) its file was stored under.
  const slots = await db(l, async (t) => {
    const all = await runFileSlots(t, l.runId);
    const check = all.size ? memoCheck(await anyValueCheck(t, l.userId)) : undefined; // fix5 M-1: only when a download slot exists
    for (const [id, slot] of all) if (check && slotHoldsValue(slot, check)) all.delete(id); // H1: a slot that holds a value is never saved in the recipe
    return all;
  });
  const all = normaliseSteps(collapseRepeats(slots.size ? tr.steps.map((s) => (slots.has(s.id) ? { ...s, saves_file: slots.get(s.id) } : s)) : tr.steps), tagOf);
  // Tidy (small model, forced tool). A failure keeps the untidied steps and says so on the card.
  const tidied = await db(l, async (t) => {
    try {
      return await tidy(t, { userId: l.userId, runId: l.runId, sessionId: l.sessionId }, all.map((s) => ({
        id: s.id, intent: s.intent, op: s.op, target: s.target, value: s.value, gate: s.gate ?? null, by: s.by,
      })));
    } catch (e) {
      if (e instanceof AiError) return null;
      throw e;
    }
  });
  let steps = all;
  const notes = [tr.note ?? note];
  if (all.length < tr.steps.length) notes.push(`${tr.steps.length - all.length} repeated step(s) were left out.`);
  if (tidied) {
    const by = new Map(tidied.steps.map((s) => [s.id, s]));
    // Merge only focus / scroll noise: never a gate step, a step you did, or a step that types or uploads.
    const drop = new Set(tidied.merge.filter((id) => {
      const s = all.find((x) => x.id === id);
      return s && !s.gate && s.by === "ai" && s.op === "CLICK";
    }));
    steps = all.filter((s) => !drop.has(s.id)).map((s) => {
      const t = by.get(s.id);
      if (!t) return s;
      return { ...s, intent: (t.intent.trim() || s.intent).slice(0, 80), ...(s.gate ? {} : { idempotent: t.idempotent }) };
    });
    if (!steps.length) steps = all;
  } else notes.push("The step names were not tidied (the tidy call failed).");
  // P3d (D-145): code check after tidy (no AI): gate controls become your turn, expects filled in, repeats dropped.
  const checked = checkSavedSteps(steps);
  steps = checked.steps;
  notes.push(...checked.notes);
  // CORE2-3: recipe v2 (file format 4): params, start, pages by URL pattern + landmarks, strict targets, kinds.
  const made4 = toFormat4({ steps, startUrl: tr.startUrl, host: tr.domains[0], pageOf: tr.pageOf ?? {}, tagOf });
  // Shortcut 288: the tidy call says which values are facts about the user; the params carry that as `fact`.
  const v4 = made4 && { ...made4, params: markFacts(made4.params ?? [], steps, tidied?.facts) };
  if (!tr.domains.length) {
    await db(l, (t) => updateTraining(t, l.runId, (x) => { x.phase = "explore"; }));
    return pauseWith(l, "FINORCH does not know which site this training ran on (no start page and no OPEN step). Stop it and train again with a start page.", "UNKNOWN");
  }
  try {
    await db(l, async (t) => {
      const labels = new Map((await runValueNames(t, l.runId)).map((v) => [v.name, v.label]));
      await writeDraft(t, {
        userId: l.userId, runId: l.runId, sessionId: l.sessionId, goal: l.goal, steps, domains: tr.domains,
        agentId: tr.agentId, name: tidied?.name, keywords: tidied?.keywords, labels, note: notes.filter(Boolean).join(" "),
        ...(v4 ? { v4 } : {}),
      });
    });
  } catch (e) {
    logErr("draft", l.runId, e);
    await pauseWith(l, SKILL_MSG_TERMS.notTurned, "UNKNOWN");
    await db(l, (t) => updateTraining(t, l.runId, (x) => { x.phase = "explore"; }));
    return;
  }
  // Live run 7: the done sentence names the page the tab shows. Live run 9: and says the page answered the Submit (code's reading).
  noteEndPage(l.runId, withAnswer(endPageOf(l.snap, l.host), answeredLast(tr.submitAnswered, tr.steps.length, l.snap)));
  lives.delete(l.runId);
  runStatusChanged(l.runId, S.done); // gateway closes the socket with 1000
  brainEventLater(l.userId, l.runId, "done"); // M10 I8
}

/**
 * EXT: the end of an extend run. The skill's own steps (the prefix, and the loop body once) are kept byte for byte; the steps the
 * explorer learned after them are normalised, tidied and checked like any learning run's; the recipe declares the loop. Nothing is
 * written as a skill yet: the owner chooses on the end card (finishExtend: update / new / none), so the run ends `done` with both
 * drafts' common content in `loopState.training.extend.draft`.
 */
async function finishExtendRun(l: Live, tr: TrainingLoopState, note?: string) {
  const ex = tr.extend!;
  const tagOf = await db(l, (t) => tagsOfRun(t, l.runId));
  const all = normaliseSteps(collapseRepeats(tr.steps.slice(ex.carried)), tagOf);
  let steps = all;
  let tidied: Awaited<ReturnType<typeof tidy>> | null = null;
  if (all.length) {
    tidied = await db(l, async (t) => {
      try {
        return await tidy(t, { userId: l.userId, runId: l.runId, sessionId: l.sessionId }, all.map((s) => ({ id: s.id, intent: s.intent, op: s.op, target: s.target, value: s.value, gate: s.gate ?? null, by: s.by })));
      } catch (e) {
        if (e instanceof AiError) return null;
        throw e;
      }
    });
    if (tidied) {
      const by = new Map(tidied.steps.map((s) => [s.id, s]));
      steps = all.map((s) => {
        const t = by.get(s.id);
        return t ? { ...s, intent: (t.intent.trim() || s.intent).slice(0, 80), ...(s.gate ? {} : { idempotent: t.idempotent }) } : s;
      });
    }
    steps = checkSavedSteps(steps).steps;
  }
  try {
    await db(l, async (t) => {
      const old = await t.transaction(async (sp) => (await loadVerifiedSkill(sp, ex.skillId)).recipe);
      const fresh = steps.length ? toFormat4({ steps, startUrl: tr.startUrl, host: tr.domains[0], pageOf: tr.pageOf ?? {}, tagOf }) : null;
      const recipe = mergeExtend(old, ex.keep!, { steps: fresh?.steps ?? steps, ...(fresh?.pages ? { pages: fresh.pages } : {}), ...(fresh?.params ? { params: markFacts(fresh.params, steps, tidied?.facts) } : {}) },
        { ...(ex.repeat ? { repeat: ex.repeat } : {}), domains: tr.domains, name: old.name });
      const checked = zRecipe.safeParse(recipe);
      if (!checked.success) throw new Error(`extend recipe: ${checked.error.issues[0]?.message ?? "invalid"}`);
      const labels = new Map((await runValueNames(t, l.runId)).map((v) => [v.name, v.label]));
      const files = skillFilesOf(recipe.steps, labels);
      await endExtend(t, { userId: l.userId, runId: l.runId }, {
        recipe, fieldmap: files.fieldmap, gates: files.gates, oldSteps: ex.keep!, newSteps: recipe.steps.slice(ex.keep!.length),
        name: old.name, ...(note ?? tr.note ? { note: (note ?? tr.note)! } : {}),
      });
    });
  } catch (e) {
    logErr("extend draft", l.runId, e);
    await pauseWith(l, SKILL_MSG_TERMS.notTurned, "UNKNOWN");
    await db(l, (t) => updateTraining(t, l.runId, (x) => { x.phase = "explore"; }));
    return;
  }
  noteEndPage(l.runId, endPageOf(l.snap, l.host)); // live run 7: the done sentence names the page the tab shows
  lives.delete(l.runId);
  runStatusChanged(l.runId, S.done);
  brainEventLater(l.userId, l.runId, "done");
}

// ── Controls (CONTRACT §8) ─────────────────────────────────────────────────

async function onControl(l: Live, action: ControlAction) {
  const who = { userId: l.userId, actor: "extension" };
  if (action === "skip") {
    const cur = await current(l);
    if (!cur || cur.tr.phase !== "stuck") return;
    const intent = cur.tr.stuck?.intent ?? "the step";
    await db(l, async (t) => {
      await updateTraining(t, l.runId, (tr) => {
        // B1: "i did it, continue" on a page that did not load (nothing to record) comes as skip: just look again.
        const load = tr.stuck?.load;
        tr.phase = "explore";
        tr.stuck = undefined;
        tr.manual = undefined;
        tr.tries = 0;
        tr.idle = undefined;
        tr.lastError = load ? undefined : `The user skipped "${intent}". Do not try it again; go on with the next step.`;
      });
      await moveTo(l, t, S.running);
    });
    return; // the extension sends a snapshot after skip
  }
  try {
    const run = await db(l, async (t) => {
      if (action === "pause" || action === "take_over") {
        await updateTraining(t, l.runId, (tr) => { tr.held = action === "pause" ? "pause" : "take_over"; });
        return controlRun(t, who, l.runId, "pause");
      }
      if (action === "stop") return controlRun(t, who, l.runId, "stop");
      // resume
      const tr = await updateTraining(t, l.runId, (x) => { x.held = undefined; return x; });
      const r = await controlRun(t, who, l.runId, "resume");
      if ((tr.phase === "stuck" || tr.phase === "ask") && r.status === S.running) return transition(t, l.runId, S.waiting_human);
      return r;
    });
    runStatusChanged(run.id, run.status);
  } catch {
    // late outbox frame on a finished run: nothing to do
  }
}

/** The run became running again (resume from the app, values given, rule confirmed): go on. */
async function onRunning(l: Live) {
  const cur = await current(l);
  if (!cur || isTerminal(cur.status)) return;
  const tr = cur.tr;
  if (tr.phase === "review") return afterReview(l);
  if (tr.phase === "finishing") return finish(l);
  if (tr.phase === "away" && tr.away?.consent && !tr.away.kind) {
    // The owner said go on: look at the tab; the answer ("away" with its host) is adopted in enterAway (consent).
    askSnapshot(l);
    return;
  }
  let open: string | undefined;
  if (tr.phase === "rule") {
    const ok = tr.rule ? (await db(l, (t) => allowedHosts(t))).includes(tr.rule) : false;
    if (ok) {
      open = tr.ruleUrl;
      sendToRun(l.runId, { t: "allowlist_changed" }); // fix allow-loop: the rule was just confirmed (free mode or a card): the extension reads its list now
    }
    await db(l, (t) => updateTraining(t, l.runId, (x) => {
      x.phase = "explore";
      x.rule = undefined;
      x.ruleUrl = undefined;
      x.tries = 0;
      if (!ok) x.lastError = `${tr.rule} has no confirmed allow rule (the user did not allow it): do not OPEN it.`;
    }));
  }
  if (tr.held) await db(l, (t) => updateTraining(t, l.runId, (x) => { x.held = undefined; }));
  if (open && openHost(open)) {
    // D-101: the rule was just allowed: the OPEN the run waited for goes now (no explorer call, not a failed try).
    const host = openHost(open)!;
    await sendWake(l, l.snap, { op: "OPEN", url: open, reason: `open ${host}`.slice(0, 120) }, `open ${host}`);
    return;
  }
  l.snap = undefined; // look at the page again
  askSnapshot(l);
}

// ── Gateway handler ────────────────────────────────────────────────────────

async function onOpen(runId: string) {
  const old = lives.get(runId);
  if (old) { clearTimeout(old.timer); await old.chain; dropDirectRetry(old); } // D-core3-lows: a restart starts with no retry (the new Live has none)
  const l = await load(runId);
  if (!l) return;
  lives.set(runId, l);
  await enqueue(l, "open", async () => {
    const cur = await current(l);
    if (!cur) return;
    // An act sent before the socket dropped (or before a restart) may have run: never assumed done (CONTRACT §8 h).
    // Never-stuck: a failed try (an act whose connection drops every time must reach the owner, not loop).
    if (cur.tr.inFlight) await clearInFlight(l, `"${cur.tr.inFlight.reason}": the connection dropped while it ran. Look at the page before acting again.`, true);
    const now = (await current(l))!;
    sendProgress(l, now);
    if (now.tr.phase === "stuck" && now.tr.stuck?.done) {
      // M8 F3: "done" was pressed before the socket dropped: the panel leaves its human step, the page is checked.
      sendToRun(runId, { t: "gate_closed" });
      return askSnapshot(l);
    }
    if (now.tr.phase === "stuck" && now.tr.stuck) {
      sendToRun(runId, { t: "stuck", intent: now.tr.stuck.intent, step_id: now.tr.stuck.stepId, tries: Math.min(10, now.tr.stuck.tries), ...(now.tr.stuck.load ? { load: true } : {}) });
      return;
    }
    if (now.openGate || now.tr.phase === "gate") return; // nothing while a gate is open (the panel shows it: the extension keeps its stored gate)
    // D-core3-a1-2: the server has no open gate in any phase from here (ask, away, paused, held, explore, finishing): a
    // gate the panel still shows (stored before a restart) is stale, close it. The extension never re-announces one.
    sendToRun(runId, { t: "gate_closed" });
    if (now.tr.phase === "finishing") return finish(l);
    // A run that waits on an ASK (e.g. from before "answer from the order"): try the order once on (re)connect.
    if (now.tr.phase === "ask" && now.tr.ask?.length && !now.tr.held && now.status === S.waiting_human) return askFromOrderAgain(l, now.tr.ask);
    if (now.tr.phase === "away" && !now.tr.held && now.status !== S.paused) return askSnapshot(l); // is the tab back?
    if (now.tr.phase !== "explore" || now.tr.held || now.status === S.paused) return;
    askSnapshot(l);
  });
}

/** The waiting ASK's names, looked for in the order; all found -> the run goes on as if the card was answered. */
async function askFromOrderAgain(l: Live, names: string[]) {
  const labels = new Map((await db(l, (t) => runValueNames(t, l.runId))).map((v) => [v.name, v.label]));
  const left = await fromOrder(l, names.map((n) => ({ name: n, label: labels.get(n) ?? labelOfName(n) })));
  if (left.length) return;
  await db(l, async (t) => {
    await updateTraining(t, l.runId, (tr) => {
      tr.ask = undefined;
      tr.phase = "explore";
      tr.tries = 0;
      tr.lastError = undefined;
    });
    await moveTo(l, t, S.running);
  });
  l.snap = undefined;
  askSnapshot(l);
}

async function onSnapshot(l: Live, raw: Record<string, unknown>) {
  const p = zSnapshotFrame.safeParse(raw);
  if (!p.success) {
    // M3 C3: never silent. Path and code of the first issue only (never a label or value); the next look asks again.
    const i = p.error.issues[0];
    console.warn(`training: run ${l.runId} snapshot refused (${i?.code ?? "invalid"} at ${(i?.path ?? []).join(".")})`);
    // Live run 6 (docs-three-pages): two refused looks and then nothing asked again: the run sat on "On it" with no word.
    // A refused look is asked once more; a second in a row stops the run in plain words (never a silent wait).
    l.refusedSnaps = (l.refusedSnaps ?? 0) + 1;
    if (snapRefusedNext(l.refusedSnaps) === "again") { askSnapshot(l, 2_000); return; }
    l.refusedSnaps = 0;
    const cur = await current(l);
    if (cur && !isTerminal(cur.status)) await pauseWith(l, SNAP_REFUSED_MESSAGE, "UNKNOWN");
    return;
  }
  l.refusedSnaps = 0;
  l.knownLookFails = 0;
  l.snap = p.data.snapshot;
  l.lastActOp = undefined;
  l.epoch = p.data.epoch;
  l.noPage = false;
  l.host = p.data.host;
  l.status = p.data.status;
  l.rawDoc = p.data.raw_doc === true;
  l.shot = p.data.shot; // Q6: only what the frame carried for THIS snapshot
  const cur = await current(l);
  if (!cur || isTerminal(cur.status)) return;
  if (p.data.host) await siteOf(l, cur.ls, cur.tr, p.data.host);
  if (p.data.host) await notePageSeen(l, p.data.host, p.data.snapshot);
  if (cur.tr.inFlight) {
    if (!l.result) return; // a snapshot without the act's result: wait for it (or the timeout)
    if (lookAgain(l, cur.tr.inFlight, p.data.snapshot)) return;
    if (await postPolled(l, cur.tr.inFlight, p.data.snapshot)) return;
    await settleAct(l, p.data.snapshot);
  } else {
    if (!l.shotLook) l.changedFrom = undefined; // a plain fresh look: no act of ours is behind this page (a screenshot look keeps what the last act changed)
    l.shotLook = false;
    if (cur.tr.manual) await manualChecked(l, p.data.snapshot);
    else if (cur.tr.phase === "stuck" && cur.tr.stuck?.done) { if (!(await doneChecked(l, p.data.snapshot))) return; }
    else if (cur.tr.phase === "away") { if ((await backFromAway(l, p.data.snapshot)) === "gate") return; }
    else if (cur.tr.phase === "gate") return gateChecked(l, p.data.snapshot);
  }
  const now = await current(l);
  if (now) sendProgress(l, now);
  await advance(l);
}

/** CORE2-3 (RC-5): what this page signature looks like (URL pattern + landmark candidates), once per signature. */
async function notePageSeen(l: Live, host: string, snap: Snapshot) {
  await db(l, async (t) => {
    const tagOf = await tagsOfRun(t, l.runId);
    await updateTraining(t, l.runId, (x) => {
      const seen = (x.pageOf ??= {});
      if (seen[snap.page_sig] || Object.keys(seen).length >= PAGES_MAX) return;
      seen[snap.page_sig] = pageSeen(host, snap, tagOf);
    });
  });
}

/**
 * X12: the tab's host. A host with a confirmed allow rule that the run is not on yet (a tab the user had open, a
 * link to another allowed site) becomes one of the recipe's domains; the run page shows the current site.
 * A host without a rule never gets here: the extension acts and snapshots only on allow-listed hosts.
 */
async function siteOf(l: Live, ls: RunLoopState, tr: TrainingLoopState, host: string) {
  if (host === "localhost") return;
  if (tr.domains.includes(host)) {
    if (ls.site !== host) await db(l, (t) => updateTraining(t, l.runId, (_x, s) => { s.site = host; }));
    return;
  }
  if (!(await db(l, (t) => allowedHosts(t))).includes(host) || !trainingMay(host)) return;
  await db(l, (t) => updateTraining(t, l.runId, (x, s) => {
    if (!x.domains.includes(host)) x.domains.push(host);
    s.site = host;
  }));
}

function onFrame(runId: string, msg: TrainingInFrame, raw: Record<string, unknown>) {
  const l = lives.get(runId);
  if (!l) return;
  switch (msg.t) {
    case "result": return enqueue(l, "result", () => onResult(l, msg));
    case "snapshot": return enqueue(l, "snapshot", () => onSnapshot(l, raw));
    case "gate": return enqueue(l, "gate", () => onGateFrame(l, msg.gate));
    case "continue": return enqueue(l, "continue", () => onContinue(l, msg.auto));
    case "manual_step": return enqueue(l, "manual step", () => onManualStep(l, msg.step));
    case "approved": return enqueue(l, "approved", async () => {
      await noteDialogs(l, msg.dialogs); // D-dialog1: the approved press's box (the user's Yes covers its OK)
      await onApproved(l, msg.ok);
      if (promptLeft(msg.dialogs)) await db(l, (t) => appendRunCard(t, l.userId, l.sessionId, { t: "text", v: 1, data: { markdown: PROMPT_LINES.join(" ") } }, l.runId));
    });
    case "secret_filled": return enqueue(l, "secret filled", () => onSecretFilled(l, msg.ok));
  }
}

/**
 * Never-stuck (ws/act-guard.ts): the guard stopped this run (a repeated act, no progress, the watchdog). Its acts are
 * blocked already; here the act in flight is dropped (a failed try) and the run waits for the owner with a card that
 * says what it tried and what blocked it (SETUP wait: done = look again and go on).
 */
setTripHandler("training", async (runId, trip) => {
  const l = lives.get(runId);
  if (!l) return releaseTrip(runId); // not driven here: no card can be posted, so no stop is kept
  await enqueue(l, "never stuck", async () => {
    const cur = await current(l);
    if (!cur || isTerminal(cur.status)) return;
    if (cur.status !== S.running) return holdTrip(runId); // a card is up already: the owner's answer lifts the stop
    await clearInFlight(l, trip.lines[0], true);
    l.snap = undefined;
    await pauseWith(l, trip.lines.join(" "), "OPEN_FAILED");
  });
});

setTrainingHandler({
  onOpen,
  onFrame,
  onControl: (runId, action) => {
    const l = lives.get(runId);
    return l ? enqueue(l, "control", () => onControl(l, action)) : undefined;
  },
});

// One status listener per process: server.ts and the Next bundle (server actions import api.ts -> this file) each
// load a copy of this module; the run state (`lives`) is shared on globalThis, so one listener is enough.
const hooked = globalThis as unknown as { orcheshTrainingHooked?: boolean };
if (!hooked.orcheshTrainingHooked) {
  hooked.orcheshTrainingHooked = true;
  onRunStatus((runId, status) => {
    const l = lives.get(runId);
    if (!l) return;
    if (isTerminal(status)) {
      sendToRun(runId, { t: "abort_step" }); // M12 J6: "stop" also cuts the act that runs now (no-op when the socket is gone)
      clearTimeout(l.timer); clearTimeout(l.awayTimer); lives.delete(runId); return;
    }
    // Review (landing): a resume is acted on only while the run is still running when its turn comes. A stale one (the run
    // went on to wait for a site rule meanwhile) would read the open rule phase as "decided" and drop it.
    if (status === S.running) later("training resume", () => enqueue(l, "resume", async () => { if ((await current(l))?.status === S.running) await onRunning(l); }));
  });
}

/**
 * Tells a live training run to look again after a change made in another transaction (values saved, rule confirmed).
 * The caller's tx may not have committed yet, so the run re-reads the state a few times.
 */
export function kickTraining(runId: string, status: (typeof S)[keyof typeof S] = S.running) {
  let n = 0;
  const tick = () => {
    const l = lives.get(runId);
    if (!l || n++ > 5) return;
    return enqueue(l, "kick", async () => {
      const cur = await current(l);
      if (!cur) return;
      if (cur.status !== status) { later("training kick", tick, 1000); return; }
      await onRunning(l);
    });
  };
  later("training kick", tick, 300);
}

"use server";

/**
 * Orchesh chat server actions (FX4.4). Every input is checked with zod; every card is built by server code or
 * checked by the template registry and enriched from the DB (T4–T6). Buttons never run AI text.
 *
 * - `giveOrder`: a reply while a run of the chat waits for one value saves that value (lib/chat-answer.ts; "/" or
 *   "order …" / "new order …" make it ordinary text). Every other message is the chat's first order, a turn of its
 *   run or its next run (M6 D-chat1, lib/chat-turn.ts); PII scan first (not stored, not routed).
 * - `newChat`: the rail's "new chat" button (M6 E1): a new order is a new chat.
 * - `runAction`: the one server side of every template button (zod union = v2.1 zChatAction ∪ zTemplateAction).
 */
import { randomUUID } from "node:crypto";
import { revalidate } from "@/lib/revalidate";
import { z } from "zod";
import { scanPii } from "@orchesh/ai-proxy";
import {
  and, approveMemory, chatHead, controllerEvents, chatOfRun, chatTaskStateOf, closeGate, createRun, currentChatId, desc, eq, updateTraining, forgetMemory, gateEvents, isNotNull, isNull, isTerminal, loadVerifiedSkill, nameChatOfRun, newOrderChat, putTaskState, rules, RunError, runs, runSteps, SessionError, SkillIntegrityError, skills,
  putRunValue, saveRunFeedback, openFeedbackAsk, saveFeedbackNote, setFeedbackAsk, activeRunForChat, claimEvent, chatAgentSkill, chatTab, setChatAgentSkill, setParkedRun, subagents, transition, workSessions, memories, messages, openHoldOf, runValueRows, sql, type Tx,
} from "@orchesh/db";
import {
  CONTROL_TERMS, SEND_TERMS, DECK_TERMS, EMAIL_HTTP_TERMS, GOV_SUBMIT_TERMS, EXTEND_TERMS, FIND_TERMS, LIST_TERMS, RELEARN_TERMS, FEEDBACK_TERMS, labelOfName, isSessionValueName, SAVE_SUBAGENT_TERMS, zRunFeedback, zRunMode, zRunStatus, type DispatchInput, type RuleVerdict, type RunStatus,
  SKILL_MSG_TERMS, CHOICE_TERMS, START_CARD_TERMS, FETCH_FLOW_TERMS, cleanChips, typedPlace,
} from "@orchesh/shared";
import { zTemplateAction, type TemplateAction } from "@/components/templates/actions";
import { gateCardOf, setGateCard, settleGateCards } from "@/lib/cards/gate-card-state";
import { GATE_CARD_TERMS, stateLine, userStepFacts } from "@/lib/engine/gate-cards";
import { writeUserStepCard } from "@/lib/engine/gate-card-write";
import { isUserStepCard, userStepVerdict, type UserStepPress } from "@/lib/cards/user-step-press";
import { writeReplayCard } from "@/lib/engine/replay-cards";
import { scanGates } from "@orchesh/snapshot";
import { holdDraftPress } from "@/lib/engine/draft-press";
import type { MissingDataData } from "@/components/templates/schemas";
import { auditAs } from "@/lib/audit";
import { agentPalettes, agentPalette } from "@/lib/cards/enrich";
import { dispatchPick } from "@/lib/dispatch-pick";
import { focusRunTab, retryRun, useThisTabForRun, saveGateInput, startDemoRun, startTrainingRun, takeOverRun, valuesProvided } from "@/lib/engine/api";
import { missingDataSaved, replayHeld } from "@/lib/engine/loop";
import { correctedWords, hintHasSecret, steerWords, stillWorkingWords } from "@/lib/engine/hints";
import { abortCurrentStep, attachSendFromWords, declineSubmit, fillLoginNow, humanDone, noteValueRoles, pageLoadAgain, secretsGiven, siteRuleDecided, steerRefusedWords, steerRun, trainingHeld, turnTraining, userSubmitted } from "@/lib/engine/training";
import { redoReplayStep } from "@/lib/engine/replay-redo";
import { approveCheck } from "@/lib/engine/approve";
import { checkWaitPostcondition } from "@/lib/engine/wait-post";
import { relearnGuideOf, relearnStartOf, relearnState } from "@/lib/engine/relearn";
import { claimForYes, closedWords, connectorDeps, declineConnector, DECLINED_WORDS, finishClaimed, runClaimed } from "@/lib/connections/server";
import { approveSteps, useConnector } from "@/lib/connections/run-tool";
import { fetchBus, fetchSinkFor } from "@/lib/fetch-flow/bus";
import { answerOwnerAskLocked } from "@/lib/workflows/owner-ask";
import { retryBlock } from "@/lib/workflows/engine";
import { declinedWords } from "@/lib/engine/hands-cards";
import { hasSocket, sendToRun } from "@/lib/ws/gateway";
import { dropPlace, placeHeldSince, placeNoCard, placeStart, planForHeld, takePlace } from "@/lib/browser/start-place";
import { setDefaultWhere } from "@/lib/browser/task-settings";
import { needsStartAgain } from "@/lib/ws/socket-gone";
import { handoffChatLine, handoffWords } from "@/components/templates/handoff";
import { chatTurn, keptGoal, nextRunSite, siteStartUrl } from "@/lib/chat-turn";
import { checkSiteUrl, siteCandidates, sureSite, type SiteCandidate } from "@/lib/order-site";
import { applyRunMode, isGovHost, modeForHosts } from "@/lib/gov";
import { ownerSubmitPressed } from "@/lib/owner-submit";
import { runName } from "@/lib/list-format";
import { fillFromOrder, proposeFromOrder } from "@/lib/order-values";
import { extendCard, knownCard } from "@/lib/known-subagent";
import { askCard, closePickCards, resolvePick } from "@/lib/skills/find/ask";
import { notePhrasing } from "@/lib/skills/find/store";
import { attachGoalHint } from "@/lib/skills/goal";
import { beginExtend, canExtend, setRepeatCount } from "@/lib/engine/extend";
import { REPEAT_COUNT_NAME, REPEAT_MAX } from "@/lib/engine/extend-types";
import { repeatCountOf } from "@/lib/engine/repeat";
import { finishExtendFlow, liveSkillId, prepareExtendStart } from "@/lib/extend-flow";
import { routeSkill, savedSkillList } from "@/lib/route-skill";
import { cancelList, controlList, nextRow, offerList, startList } from "@/lib/list/driver";
import { orderHost, ROUTE_ACTIONS, sameTaskFor, type RouteAction, type RouteExtra, type RouteFit } from "@/lib/route-skill-check";
import { setOrderAction, skillOrderAction } from "@/lib/order-action";
import { tryWorkflowOrder } from "@/lib/workflows/chat";
import { errorCard, route } from "@/lib/orchestrator";
import { learnFromOrder, talkedInsteadOfWork } from "@/lib/route-pick";
import { optionOf, waitingAsk } from "@/lib/chat-answer";
import { appendCard, chatOf, textCard, userSession } from "@/lib/orchestrator-chat";
import { brainOn, brainTurn, modelThink, replyWithTools } from "@/lib/brain/brain";
import { parkRun } from "@/lib/brain/park";
import { brainSummaryLater } from "@/lib/brain/summary-later";
import { runIsOpen } from "@/lib/brain/context";
import { loadBrainFacts, type LoadedFacts } from "@/lib/brain/load";
import { choiceCard, type BrainButton, type BrainCall, type BrainHands } from "@/lib/brain/tools";
import { controllerText } from "@/lib/controller/brain-context";
import { setChatEntry } from "@/lib/controller/chat-entry";
import { claimVia, handleUserEvent, type EffectOut, type Effects, type Handled, type HandleDeps, type ReplyButton, type RuleAnswer, type UserEvent } from "@/lib/controller/handle";
import { bare, type Intent } from "@/lib/controller/intent";
import { loadControllerFacts } from "@/lib/controller/load";
import { loadReview, ReviewError } from "@/lib/review";
import { autoAllowSite, confirmRule, RuleError } from "@/lib/rules";
import { freeMode } from "@/lib/policy";
import { controlRun, runStatusChanged } from "@/lib/runs";
import { saveCardResult, saveDraft, SaveRefused, updateFromDraft, zSave } from "@/lib/save-subagent";
import { withRequestUser } from "@/lib/session";
import { takeFeedbackNote } from "@/lib/message-feedback";
import { chatContext, siteKey } from "@/lib/memory/memory";
import { keepRule, userTextsOf, valueCheck } from "@/lib/memory/server";
import { SessionActionError, addAskedValue, filledValueNames, saveOrderValues } from "@/lib/sessions";
import { scopeRunValues } from "@/lib/start-values";
import { putSessionText, submitMissingData } from "@/lib/sessions-api";
import { cleanHost, extractHosts, MAX_HOSTS, ruleCardAgain, siteCards, savedSkillHosts } from "@/lib/site-check";
import { guessStartUrl, subagentStartUrl, trainingStartUrl } from "@/lib/start-url";
import type { ExtStart } from "@/lib/tell-extension";
import { dropHeldStarts, hasHeldStartIn, heldStart, holdStart, sameStartAgain, takeHeldStart } from "@/lib/held-start";
import { settingsHref } from "../settings/sections";

/**
 * `checking`: hosts whose terms check the page now starts with POST /api/site-check (A-88).
 * `start`: the client sends the extension this v3 `start` message. `redirect`: the page to open.
 */
export type ChatResult = {
  /** `inChat`: the error is already a card in the chat (refuse), so the page does not show it a second time (M8 F6). */
  error?: string; inChat?: true; status?: string; redirect?: string; start?: ExtStart; checking?: string[]; chatId?: string;
  /** loop 7.2: the router's pick for this order (ids and names only), drawn above the live line on Home. */
  dispatch?: DispatchInput;
};

const zId = z.uuid();
/** `chatId` (M6 E4): the chat open on Home (`/?chat=<id>`); without it, the newest chat. */
const zWhere = z.strictObject({ sessionId: zId.optional(), chatId: zId.optional(), messageId: zId.optional() }).optional();
const zOrder = z.strictObject({
  text: z.string().trim().min(1, "Type an order.").max(400, "Keep the order under 400 characters."),
  agentId: zId.optional(),
  sessionId: zId.optional(),
  chatId: zId.optional(),
  /** D-rev22 (5): the order box's id for this submit (the user message id; a resubmit is the same event). */
  messageId: zId.optional(),
});
type Where = { sessionId?: string; chatId?: string; messageId?: string };
/** D-rev22 (5): the stable id of a card press: the card's message id + the action (+ its gate); a fresh id without one. */
const pressId = (messageId: string | undefined, what: string) => (messageId ? `c:${messageId}:${what}` : `b:${randomUUID()}`);
const who = (user: { id: string }) => ({ userId: user.id, actor: "user" });
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const paths = (r: ChatResult) => {
  revalidate("/");
  return r;
};

/** A chat id from the page that is not the caller's (or gone): an error, never a card (there is no chat to put it in). */
class ChatNotFound extends Error {}

/**
 * M6 E4: the chat a message or a button belongs to: the chat named by the page (RLS: only the caller's own; another
 * user's id is "not found"), else the session's chat or the newest chat (chatOf).
 */
async function chatFor(tx: Tx, user: { id: string }, w: Where): Promise<string> {
  if (!w.chatId) return chatOf(tx, user.id, w.sessionId);
  const c = await chatHead(tx, w.chatId);
  if (!c) throw new ChatNotFound("This chat was not found. Open it again from Agents.");
  return c.id;
}

// ── order ──────────────────────────────────────────────────────────────────

/**
 * Stores the message and the reply card (M6 D-chat1: the chat's first order, a turn of its run, or its next run).
 * Then the site rule cards for hosts linked in the order or used by the suggested subagent (lib/site-check.ts); hosts
 * with no rule yet are returned in `checking`.
 */
export async function giveOrder(input: unknown): Promise<ChatResult> {
  return orderWords(input, false);
}

/** Typed words, or a reply chip's words (`chip`: panel feature 1, never an approval: controller/chip-words.ts). */
async function orderWords(input: unknown, chip: boolean): Promise<ChatResult> {
  const p = zOrder.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Invalid order." };
  const { text, agentId, sessionId, chatId } = p.data;
  // D-rev22 (5): the event id is the user message's id (the order box sends one per submit; a resubmit is one event).
  const msgId = p.data.messageId ?? randomUUID();
  // Panel feature 2: typed words right after a 👎 question are its note (kept, answered, never passed on as an order).
  const noted = chip ? null : await feedbackNote({ sessionId, chatId }, text, msgId);
  if (noted) return paths({ chatId: noted });
  // D-startcard3: a short typed answer to the chat-start card acts like its press (a chip's words never: they are the brain's offer).
  const placed = chip ? null : await typedPlaceAnswer({ sessionId, chatId }, text, msgId);
  if (placed) return paths(placed);
  return controlChat({ sessionId, chatId }, () => ({ via: "words", id: `w:${msgId}`, text, ...(chip ? { chip: true as const } : {}) }), { agentId, msgId });
}

/**
 * Panel feature 2: when the chat's newest message is a 👎 question, these words are the note (lib/message-feedback.ts).
 * The words event is claimed, so a resubmit of the same message is not taken as an order. The chat id, or null.
 */
async function feedbackNote(where: Where, text: string, msgId: string): Promise<string | null> {
  try {
    return await withRequestUser(async (tx, user) => {
      const c = await chatFor(tx, user, where);
      const said = await takeFeedbackNote(text, {
        open: () => openFeedbackAsk(tx, c),
        save: (id, note) => saveFeedbackNote(tx, id, note),
        appendUser: (t) => appendCard(tx, user.id, "user", textCard(t), { chatId: c, id: msgId }),
        reply: (t, id) => appendCard(tx, user.id, "assistant", textCard(t), { chatId: c, by: "code", id }),
        setAsk: (id, askId) => setFeedbackAsk(tx, id, askId),
      });
      if (!said) return null;
      await claimEvent(tx, c, `w:${msgId}`);
      return c;
    });
  } catch (e) {
    if (e instanceof ChatNotFound) return null; // controlChat says so in the usual way
    throw e;
  }
}

/** loop 7.2: the dispatch event of the router's pick (agents, the picked agent's subagents; ids and names only). */
async function dispatchFor(tx: Tx, pick: Parameters<typeof dispatchPick>[0]): Promise<DispatchInput | undefined> {
  if ("t" in pick) return undefined;
  const subs = await tx.select({ id: subagents.id, agentId: subagents.agentId, name: subagents.name }).from(subagents);
  return dispatchPick(pick, await agentPalettes(tx), subs) ?? undefined;
}

const NOT_KEPT_ORDER = "(Order not kept: it looked like personal data.)";
const PII_WORDS = "This looks like personal data. Do not type PAN, Aadhaar, OTP, passwords or bank numbers here; they come from your session.";

type OrderOut = {
  chatId: string; checking: string[]; site?: ChatResult; dispatch?: DispatchInput; start?: ExtStart; resumed?: { id: string; status: RunStatus };
  /** Live test L1: the order ended on the router's error card (its model call failed): nothing started. Its words. */
  failed?: string;
};

// ── CORE2-2: the one controller (lib/controller/handle.ts, SPEC-5 §6, D-core2-2b) ─────────────────────────────

/**
 * What the controller's effects did for one event, read after commit: run status moves (runStatusChanged), the
 * extension `start`, site cards, values saved from an answer, and the chat the page shows next (a new chat, A7).
 */
type ControlOut = {
  userId: string; chatId: string; agentId?: string; sessionId?: string; runId: string | null;
  checking: string[]; ended: { id: string; status: RunStatus }[]; after: (() => void)[];
  start?: ExtStart; site?: ChatResult; dispatch?: DispatchInput; answer?: { runId: string; saved: string[] }; plan?: string[]; tok: number;
  /** D-rev22 (5): the user message id of a words event (= its event id). */
  msgId?: string;
  /**
   * D-core2-2d: a side panel event. Its continue / control effect is the run loop's own frame handler (training.ts
   * onContinue / onControl, loop.ts onContinue): the effect marks `toLoop` and the gateway hands the frame on after
   * the commit, so the panel keeps its loop behaviour while the controller decides whether it is allowed.
   */
  panel?: { toLoop: boolean };
  /** D-startcard1: this act posted the chat-start card; the start waits for its press (the skill page then opens the chat). */
  placeHeld?: true;
};

/** M10 / CORE2-2: honest lines when an effect could not do what the intent asked (never a canned refusal). */
const STEER_WAITS_FOR_YOU = "The task waits for you now: do your step in the card above (or under \"your turn\"). Then I go on.";
const RULE_REFUSED = "I did not keep that rule: it looked like personal data or a secret.";
const RULE_KEPT_ALREADY = "I follow this rule already.";
const RULE_CARD_OPEN = "The rule card above is still open: press keep this or forget.";
/** D-rev24 (3): the order words of [run it] when the card carries none (the skill id names the task). */
const RUN_SAVED = "run the saved task";
const REVIEW_PRESSED = "Thanks. I check the page, then you name and save the agent.";
const REVIEW_NOT_SEEN = "I see no sent message on the page yet. Check the values on the card; then I ask you before I click Send.";
const VALUE_STILL_ASKED = (label: string) => `I still need the ${label}. Type it here, or fill the card above.`;
/** retry_step: the words the training hands get to do the last step again (TYPE: clear, type, read back). */
const REDO_WORDS = "Do the last step again: clear the field first, type the text once, then check it.";

/** One user act through the controller: words, a card button or a side panel frame (`ev` gets the chat id). */
async function controlChat(
  where: Where, ev: (chatId: string) => UserEvent,
  o: { agentId?: string; msgId?: string; panel?: { toLoop: boolean }; handled?: (h: Handled) => void } = {},
): Promise<ChatResult> {
  let out: ControlOut;
  try {
    out = await withRequestUser(async (tx, user) => ({
      userId: user.id, chatId: await chatFor(tx, user, where), ...(o.agentId ? { agentId: o.agentId } : {}), ...(where.sessionId ? { sessionId: where.sessionId } : {}),
      runId: null, checking: [], ended: [], after: [], tok: 0, ...(o.msgId ? { msgId: o.msgId } : {}), ...(o.panel ? { panel: o.panel } : {}),
    }));
  } catch (e) {
    return refuse(e, where.chatId);
  }
  const chatId = out.chatId;
  let h: Handled;
  try {
    h = await handleUserEvent(chatId, ev(chatId), liveDeps(out));
    o.handled?.(h);
  } catch (e) {
    if (e instanceof SessionActionError) return { error: e.message };
    return refuse(e, chatId);
  }
  for (const r of out.ended) runStatusChanged(r.id, r.status); // after commit: the loop looks again
  for (const f of out.after) f();
  const a = out.answer;
  if (a?.saved.length) {
    // After commit, like the card's "save and continue": close a replay MISSING_DATA hold; a training ASK goes on.
    await missingDataSaved(out.userId, a.runId);
    await withRequestUser((tx, user) => valuesProvided(tx, user, { runId: a.runId, names: a.saved }));
  }
  if (ev(chatId).via === "words") brainSummaryLater(out.userId, chatId); // M12 J9: after commit
  // D-rev20 (review 1) + CORE2-5 phase 2: this chat's run has no socket (another chat's run took the browser, or it
  // waits for the browser): any act here sends its `start` again with its pinned tab, so it takes the browser back.
  const start = out.start ?? out.site?.start ?? await withRequestUser(async (tx) => {
    const run = await activeRunForChat(tx, out.chatId);
    return run ? startAgain(tx, run.id) : undefined;
  }).catch(() => undefined);
  const status = out.placeHeld ? START_CARD_TERMS.status : h.reply || out.site?.status;
  return paths({
    chatId: out.chatId, ...(out.site ?? {}), ...(status ? { status } : {}), ...(start ? { start } : {}),
    ...(out.checking.length || out.site?.checking?.length ? { checking: [...out.checking, ...(out.site?.checking ?? [])] } : {}),
    ...(out.dispatch ? { dispatch: out.dispatch } : {}),
    ...(!h.ok && ev(chatId).via !== "words" && h.reply ? { error: h.reply } : {}),
  });
}

/** A controller reply button as the card action it sends back (the same path again: runAction -> the controller). */
/**
 * D-choices R1: the chat's task run while it is live (not ended) AND it asks for one of `keys` (it holds that value
 * name, asked and empty or given), or null: an answer for another order of the chat still waits in the chat.
 */
async function liveRunOfChat(tx: Tx, chatId: string, keys: readonly string[]): Promise<string | null> {
  const runId = (await chatTaskStateOf(tx, chatId))?.runId;
  if (!runId) return null;
  const [r] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!r || ["done", "failed", "stopped"].includes(r.status)) return null;
  const names = new Set((await runValueRows(tx, runId)).filter((v) => v.scope === "run").map((v) => v.name));
  return keys.some((k) => names.has(k)) ? runId : null;
}

function replyAction(b: ReplyButton, runId: string | null): BrainButton | null {
  if (!runId) return null;
  // D-rev28: [for this task] / [new task]: the user's words again, with the choice (task_words: the controller again).
  if (b.words) return { label: b.label, action: { type: "task_words", runId, as: b.words.as, text: b.words.text } };
  if (b.intent.intent === "confirm_done") return { label: b.label, action: { type: "continue", runId } };
  if (b.intent.intent === "stop") return { label: b.label, action: { type: "run_stop", runId } };
  return null;
}

/** The controller's deps for one act: facts, the locked transaction, the brain, the chat writes. */
function liveDeps(out: ControlOut): HandleDeps {
  // D-rev22 (4): the site question or a start held for its rule card: both are "starting" (answer allowed).
  const startAsk = (userId: string, chatId: string) => siteAsks.has(askKey(userId, chatId)) || hasHeldStartIn(userId, chatId);
  return {
    facts: (chatId) => withRequestUser(async (tx, user) => {
      const f = await loadControllerFacts(tx, chatId, { startAsk: startAsk(user.id, chatId) });
      out.runId = f.run?.id ?? null;
      return f;
    }),
    transaction: async (chatId, fn) => {
      const saved = { ...out, checking: [...out.checking], ended: [...out.ended], after: [...out.after] };
      try {
        return await withRequestUser(async (tx, user) => {
          // D-rev19: one act at a time per chat: the chat's task row is locked, the state is read again under it.
          await tx.execute(sql`select 1 from chat_task_state where chat_id = ${chatId} for update`);
          const facts = await loadControllerFacts(tx, chatId, { startAsk: startAsk(user.id, chatId) });
          // D-rev22 (6): the brain's card tools, in this locked transaction (the run and session read here).
          const sessionOf = async () => (await loadBrainFacts(tx, chatId)).sessionId ?? (await userSession(tx, user.id)).id;
          // D-choices R1: an ask in the order's own transaction is the run's that this order just made (facts were read
          // before the start), else the chat's open run.
          const openRun = () => out.start?.run_id ?? out.site?.start?.run_id ?? (facts.run && !["done", "failed", "stopped"].includes(facts.run.status) ? facts.run.id : null);
          const cardTools = (calls: readonly unknown[], reply: string) =>
            replyWithTools(reply, calls as BrainCall[], cardHands(tx, user, chatId, { sessionOf, openRun }));
          return fn({ facts, claim: claimVia(claimEvent, tx, chatId), effects: liveEffects(tx, user, chatId, out), cardTools });
        });
      } catch (e) {
        Object.assign(out, saved); // the transaction rolled back: nothing it collected happened
        throw e;
      }
    },
    brainOn: brainOn(),
    engineLive: (runId) => !!trainingHeld(runId) || !!replayHeld(runId), // D-rev30
    waitPost: checkWaitPostcondition, // CORE2-2f: before the locked transaction
    sendWord: (runId, words) => withRequestUser(async (tx) => { await attachSendFromWords(tx, runId, words); }), // Part A (send-word): before the locked transaction
    classify: (chatId, text, view) => withRequestUser(async (tx, user) => {
      let loaded: LoadedFacts | null = null;
      const facts = async () => (loaded ??= await loadBrainFacts(tx, chatId));
      const sessionOf = async () => (await facts()).sessionId ?? (await userSession(tx, user.id)).id;
      const openRun = () => (loaded && runIsOpen(loaded.facts.run) ? loaded.runId : null);
      let failCode: string | undefined;
      const pick = await brainTurn(text, {
        // D-rev10: + the value names the session already holds (a typed value never replaces one without claim words).
        facts: async () => {
          const f = await facts();
          // CORE2-1: the open run's own values, else the profile's (CORE2-1b: + this chat's waiting values).
          const filled = new Set(await filledValueNames(tx, user.id, openRun(), chatId));
          return { ...f, filled };
        },
        // I4: a value typed in plain chat: the same vault path and checks as the missing_data card ("save and continue").
        saveValues: async (found) => {
          const runId = openRun() ?? undefined;
          const at = { sessionId: await sessionOf(), runId, ...(runId ? {} : { chatId }) };
          const vals = (fs: typeof found) => fs.map((f) => ({ key: f.name, value: f.value }));
          const mine = found.filter((f) => !f.runOnly);
          // D-order7: a value the order named by its field ("email x@y.in") is this order's run's only, never the profile.
          const once = found.filter((f) => f.runOnly);
          const r = mine.length ? await submitMissingData(tx, user, { ...at, values: vals(mine), fileKeys: [] }) : { filled: [] as string[] };
          const o = once.length ? await saveOrderValues(tx, user, { ...at, values: vals(once) }) : { filled: [] as string[] };
          const filled = [...r.filled, ...o.filled];
          if (runId && filled.length) out.answer = { runId, saved: filled };
          return filled;
        },
        appendUser: (t, o) => appendCard(tx, user.id, "user", textCard(t), { chatId, ...(o.order ? { order: true as const } : {}), ...(out.msgId ? { id: out.msgId } : {}) }),
        // CORE3 A3: the open run's id is in ctx so the ai_usage row names the run (R11), but brain chat calls never
        // charge the run's token cap (call.ts): they have their own daily budget (BRAIN_DAY_CAP).
        think: async (vars, allowed) => {
          const runId = openRun();
          return modelThink({ tx, userId: user.id, sessionId: await sessionOf(), ...(runId ? { runId } : {}) })(vars, allowed);
        },
        onThinkFail: (code) => { failCode = code; },
      }, { controller: controllerText(view.state, view.allowed), allowed: view.allowed });
      if (!pick) return failCode ? { failed: failCode } : null;
      out.plan = pick.steps;
      out.tok = pick.tok;
      return { intent: pick.intent, reply: pick.reply, tools: pick.tools, ...(pick.action ? { action: pick.action } : {}), ...(pick.site ? { site: pick.site } : {}), ...(pick.chips.length ? { chips: pick.chips } : {}) };
    }),
    appendUser: (chatId, text) => withRequestUser((tx, user) => appendCard(tx, user.id, "user", textCard(text), { chatId, ...(out.msgId ? { id: out.msgId } : {}) })),
    // D-rev28: the brain's task_action / site of words for the live run vs the run's stored order action and site.
    // The site check comes first ("search ravi on chatapp" while a video site plays is another task). Actions are
    // ROUTE_ACTIONS (route-skill-check.ts), compared by code; no second model call.
    sameTask: (chatId, said) => withRequestUser(async (tx) => {
      const task = await chatTaskStateOf(tx, chatId);
      const here = task?.site ? orderHost(siteStartUrl(task.site) ?? task.site) : null;
      // D-rev32 (3): a site NAME ("ChatApp") is placed among the hosts the app knows (its site rules); one it cannot
      // place is asked about, never skipped. Owner 15 Dec: the user's own words are read against the same hosts.
      const known = (await tx.select({ d: rules.domain }).from(rules)).map((r) => r.d);
      const [run] = task?.runId ? await tx.select({ ls: runs.loopState }).from(runs).where(eq(runs.id, task.runId)).limit(1) : [];
      const runHosts = [...(run?.ls?.training?.domains ?? []), ...(run?.ls?.training?.startUrl ? [run.ls.training.startUrl] : [])];
      return sameTaskFor({ said, here, runHosts, known, prev: await chatOrderAction(tx, chatId), ok: await runSameTaskOk(tx, chatId) });
    }),
    runName: (chatId) => withRequestUser(async (tx) => {
      const runId = (await chatTaskStateOf(tx, chatId))?.runId;
      if (!runId) return null;
      const [r] = await tx.select({ goal: runs.goal }).from(runs).where(eq(runs.id, runId)).limit(1);
      return r ? runName({ goal: r.goal }) : null;
    }),
    reply: (chatId, text, buttons, chips) => withRequestUser(async (tx, user) => {
      const bs = (buttons ?? []).map((b) => replyAction(b, out.runId)).filter((b): b is BrainButton => !!b);
      const tok = out.tok;
      out.tok = 0;
      // Panel feature 1: the brain's chips (checked by the controller) go on its text card; a card with buttons has none.
      const cs = bs.length ? [] : cleanChips(chips);
      await appendCard(tx, user.id, "assistant", { t: "text", v: 1, data: { markdown: text.slice(0, 1200), ...(bs.length ? { buttons: bs } : {}), ...(cs.length ? { chips: cs } : {}) } }, { chatId, by: tok ? "ai" : "code", tok });
    }),
  };
}

/** The brain's card tools (a value box, a choice, a connector): they post their own card. */
function cardHands(tx: Tx, user: { id: string }, chatId: string, o: { sessionOf: () => Promise<string>; openRun: () => string | null }): BrainHands {
  return {
    askValue: async (v) => {
      const runId = o.openRun();
      // CORE2-1: an ask of the open run is that run's value; with no run open the answer goes to the profile.
      if (runId) await addAskedValue(tx, user, { runId, name: v.name, label: v.label.slice(0, 120) });
      const label = `${v.label}${v.why ? `: ${v.why}` : ""}`.slice(0, 120);
      // D-choices R1: by "ai": the brain's own ask (open-question.ts matches the explorer's later ask for it by its words).
      await appendCard(tx, user.id, "assistant", { t: "missing_data", v: 1, data: { ...(runId ? { runId } : {}), items: [{ key: v.name, label, type: "text" }] } }, { chatId, by: "ai" });
      return { ok: true };
    },
    // M12 J8 (D-cc5): the question with one `say` button per checked option (built by code: choiceCard).
    askChoice: async (c) => {
      await appendCard(tx, user.id, "assistant", choiceCard(c.question, c.options), { chatId, by: "code" });
      return { ok: true };
    },
    // C1 (D-conn1): a tool of a connected app. Its card (value-blind result, or "Send …?" for a send tool, D-cc2).
    useConnector: async (tool, input) => {
      // D-fetchflow1: a read tool shows its fetch in the user's own panel (fetch events; never to the AI).
      const deps = { ...connectorDeps(tx, user.id, { chatId, sessionId: await o.sessionOf(), runId: o.openRun() }), fetchFlow: fetchSinkFor(user.id) };
      const r = await useConnector(deps, { tool, input });
      if (!r.ok) return { ok: false, note: r.note };
      await appendCard(tx, user.id, "assistant", r.card, { chatId, by: "code" });
      await auditAs(tx, who(user), r.asked ? "connector.ask" : "connector.use", tool.slice(0, 200), r.stored.map((x) => x.name).join(" ").slice(0, 500));
      return { ok: true };
    },
  };
}

/**
 * The effects, bound to the controller's transaction (`tx` holds the chat lock). Each calls the existing function
 * that did this before CORE2-2 (named in handle.ts `Effects`); status moves go to `out.ended` (runStatusChanged after
 * commit). A RunError of a refused move is a failed effect in a savepoint (the transaction goes on).
 */
function liveEffects(tx: Tx, user: { id: string }, chatId: string, out: ControlOut): Effects {
  const ok = (say?: string): EffectOut => (say ? { ok: true, say } : { ok: true });
  const fail = (say?: string): EffectOut => (say ? { ok: false, say } : { ok: false });
  const moved = (r: { id: string; status: RunStatus } | null | undefined) => {
    if (r) out.ended.push({ id: r.id, status: r.status });
  };
  /**
   * D-rev22 (4), A8: the site rule card's choice as the controller's `answer` (was runAction confirm_rule / rule_save).
   * Saves the verdict once; a training run waiting for the site goes on or stops (D-101); "stop" also stops the held
   * run of the card; "allow" starts the held training start (D-97).
   */
  const ruleAnswer = async (c: string, a: RuleAnswer): Promise<EffectOut> => {
    const verdict = a.verdict as RuleVerdict;
    const domain = a.domain?.toLowerCase();
    const [row] = a.ruleId
      ? await tx.select({ id: rules.id, domain: rules.domain }).from(rules).where(eq(rules.id, a.ruleId)).limit(1)
      : domain && a.action
        ? await tx.select({ id: rules.id, domain: rules.domain }).from(rules).where(and(eq(rules.domain, domain), eq(rules.action, a.action as never))).limit(1)
        : [];
    if (!row) return fail(domain ? `No proposal for ${domain} to confirm. Check the site in Settings → Site rules.` : "That rule is not here any more.");
    // A3: a card whose rule is saved already: no error, the card shows its buttons off (facts).
    if (await ruleIsConfirmed(tx, row)) return ok("This rule is saved already.");
    await confirmRule(tx, user, row.id, verdict);
    const ms = await siteRuleDecided(tx, user, row.domain, verdict);
    for (const m of ms) moved(m);
    if (verdict === "stop") {
      if (a.runId && !ms.some((m) => m.id === a.runId)) moved(await controlRun(tx, who(user), a.runId, "stop"));
      return ok(ruleSavedWords(ms.length > 0, verdict));
    }
    const resumed = await resumeHeldStart(tx, user, c, row.domain);
    if (resumed) {
      out.site = resumed;
      return ok(resumed.status ?? "Rule saved. Training starts.");
    }
    return ok(ruleSavedWords(ms.length > 0, verdict));
  };
  const toLoop = (): EffectOut => {
    out.panel!.toLoop = true;
    return ok();
  };
  const merge = (o: OrderOut) => {
    if (o.start) out.start = o.start;
    if (o.site) out.site = o.site;
    if (o.dispatch) out.dispatch = o.dispatch;
    if (o.resumed) moved(o.resumed);
    out.checking.push(...o.checking);
  };
  /** Owner 6 Dec 2026: the plan the reply showed becomes the run card's live checklist (words only, checked in tools.ts). */
  const planOn = async (runId: string | undefined) => {
    if (!out.plan?.length || !runId) return;
    const [r] = await tx.select({ ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).for("update");
    if (r) await tx.update(runs).set({ loopState: { ...(r.ls ?? {}), plan: out.plan.slice(0, 8), planDone: 0 } }).where(eq(runs.id, runId));
  };
  const savepoint = async <T>(fn: (sp: Tx) => Promise<T>): Promise<T | RunError> => {
    try {
      return await tx.transaction(fn);
    } catch (e) {
      if (e instanceof RunError) return e;
      throw e;
    }
  };
  /**
   * The error card's words when the order ended on it and nothing started (live test L1), else null. `started` (D-stop5): a run
   * started: only then is the brain's "On it. My plan:" true (a site question, a rule card or a saved-skill offer starts none).
   */
  const startIn = async (c: string, order: string): Promise<{ failed: string | null; started: boolean }> => {
    const task = await chatTaskStateOf(tx, c);
    const chatRun = task?.runId ? await runOfChat(tx, user, task.runId, out.ended) : null;
    const turn = chatTurn({ text: order, hosts: extractHosts(order), task, chatRun });
    const since = Date.now(); // D-startcard1: a chat-start card this order posts holds its start from now
    // An open run here is parked already (park_and_start): the order is a new task in this chat (J7).
    const o = turn.kind === "next"
      ? await nextRun(tx, user, c, { text: order, agentId: out.agentId, site: turn.site, newSite: turn.newSite, prevGoal: turn.prevGoal, echo: false })
      : await firstOrder(tx, user, c, { text: order, agentId: out.agentId, sessionId: out.sessionId, echo: false });
    merge(o);
    const runId = ("start" in o ? o.start?.run_id : undefined) ?? out.site?.start?.run_id;
    await planOn(runId);
    if (!runId && (await placeHeldSince(tx, user.id, c, since))) out.placeHeld = true;
    if (!runId) await planForHeld(tx, user.id, c, out.plan, since); // D-startcard1: the chat-start card holds the task: its run gets the plan on the press
    return { failed: "failed" in o && typeof o.failed === "string" ? o.failed : null, started: !!runId || ("resumed" in o && !!o.resumed) };
  };
  const statusOf = async (runId: string) => (await tx.select({ status: runs.status, mode: runs.mode, goal: runs.goal, ls: runs.loopState, skillId: runs.skillId }).from(runs).where(eq(runs.id, runId)).limit(1))[0];
  const openGateOf = async (runId: string) => (await tx.select({ id: gateEvents.id, kind: gateEvents.kind }).from(gateEvents)
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1))[0];
  const startFrame = async (runId: string): Promise<ExtStart> => {
    const [n] = await tx.select({ mode: runs.mode, ls: runs.loopState, subagentId: skills.subagentId, tabId: runs.tabId, tabOrigin: runs.tabOrigin }).from(runs)
      .leftJoin(skills, eq(skills.id, runs.skillId)).where(eq(runs.id, runId)).limit(1);
    const url = trainingStartUrl(n?.ls) ?? (n?.subagentId ? await subagentStartUrl(tx, n.subagentId) : undefined);
    return { run_id: runId, mode: n?.mode ?? zRunMode.enum.prepare, ...(url ? { start_url: url } : {}), ...(n && n.tabId !== null ? { tab_id: n.tabId, ...(n.tabOrigin ? { tab_origin: n.tabOrigin } : {}) } : {}) };
  };
  const retryOf = async (c: string, runId: string): Promise<EffectOut> => {
    const r = await savepoint((sp) => retryRun(sp, user, { runId }));
    if (r instanceof RunError) return fail(r.message);
    // Review fix 4: a message is a turn only of the chat task's run, so the new run of a retry becomes that run.
    const task = r.runId !== runId ? await chatTaskStateOf(tx, c) : null;
    if (task?.runId === runId) await putTaskState(tx, { userId: user.id, chatId: c, runId: r.runId, goal: task.goal, site: task.site, status: "open" });
    out.start = await startFrame(r.runId);
    const [n] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, r.runId)).limit(1);
    if (n) moved({ id: r.runId, status: n.status });
    return ok();
  };
  return {
    start: async (c, order) => {
      // Live test L1 (I8): the error card above is the reply; the brain's fallback words ("so I start your task as
      // you wrote it") would be a false promise, so an empty say replaces them. The order and the card stay (ok).
      const { failed, started } = await startIn(c, order);
      if (failed !== null) return { ok: true, say: "", noStart: failed };
      // D-stop5 (live run 4, novice-no-site): no run started (the start asks which site, waits for a site rule, offers a saved
      // skill): the card is the question, so the brain's "On it. My plan:" (a plan with no run) is not said.
      if (!started) return { ok: true, say: "" };
      return ok();
    },
    newChat: async (order) => {
      const c = await newOrderChat(tx, { userId: user.id });
      out.chatId = c;
      await firstOrder(tx, user, c, { text: order, agentId: out.agentId, echo: true }).then(merge);
      return ok();
    },
    parkRun: async (c, runId) => {
      const r = await savepoint((sp) => parkRun(sp, who(user), c, runId));
      if (r instanceof RunError) return fail(r.message);
      moved(r);
      return ok();
    },
    unparkRun: async (c, runId) => {
      const r = await savepoint((sp) => unparkRun(sp, user, c, runId));
      if (r instanceof RunError) return fail(r.message);
      out.start = r;
      return ok();
    },
    controlRun: async (runId, action) => {
      if (out.panel) return toLoop();
      const r = await savepoint((sp) => controlRun(sp, who(user), runId, action));
      if (r instanceof RunError) return fail(r.message);
      moved(r);
      return ok();
    },
    runSkill: async (c, subagentId, order, orderAction, repeatCount) => {
      // D-rev24 (3): [run it] on "I know this one" (the router's offer): this saved skill, in this chat.
      const since = Date.now();
      const r = await savepoint((sp) => startSubagentRun(sp, user, c, subagentId, order, undefined, orderAction, undefined, repeatCount ? { repeatCount } : {}));
      if (r instanceof RunError) return fail(r.message);
      if (r) out.start = r; // null: the skill needs re-learning; its [learn again] card is in the chat (D-rev25)
      else if (await placeHeldSince(tx, user.id, c, since)) out.placeHeld = true; // or the chat-start card holds it (D-startcard1)
      // D-fixg: the card's count goes to the run THIS press started (its own id), never to another run; a refused start writes nothing.
      if (r && repeatCount) await applyRepeatCount(tx, user, r.run_id, repeatCount);
      return ok();
    },
    takeOver: async (runId) => {
      if (out.panel) return toLoop();
      const r = await savepoint((sp) => takeOverRun(sp, user, runId));
      if (r instanceof RunError) return fail(r.message);
      return ok("The run is yours now.");
    },
    dropStart: async (c) => {
      siteAsks.delete(askKey(user.id, c));
      dropHeldStarts(user.id, c);
      await dropPlace(tx, user.id, c);
      return ok();
    },
    humanDone: async (runId, force) => {
      if (out.panel && !force) return toLoop(); // training.ts onContinue: humanDone on the stuck step
      const r = await humanDone(tx, runId, force ? { force: true, stepId: force } : {});
      if (!r) return null;
      moved(r);
      await auditAs(tx, who(user), "run.continue", r.id, r.status);
      return ok();
    },
    pageLoadAgain: async (runId) => {
      if (out.panel) return toLoop();
      const r = await pageLoadAgain(tx, runId);
      if (!r) return fail();
      moved(r);
      out.start = await startFrame(runId); // the same run id: the extension reconnects, no second tab
      return ok();
    },
    steerRun: async (runId, words, repeatCount, userWords) => {
      // EXT: a checked count from the brain's steer ("stop after 5") changes the run's loop; the cover ends (setRepeatCount), the next Send asks again.
      // A refusal (no loop, fewer than already done) is said in plain words; the words still go on as a hint.
      let refused: string | undefined;
      if (repeatCount !== undefined) {
        try { await tx.transaction((sp) => setRepeatCount(sp, runId, repeatCount)); } catch (e) { if (e instanceof RunError) refused = e.message; else throw e; }
      }
      // D-choices R4: a steer that was not used says why and what to do, in one plain line (never silent).
      let why: string | undefined;
      const t = await turnTraining(tx, runId, words, { ...(userWords ? { userWords } : {}), refused: (s) => { why = steerRefusedWords(s); } });
      if (!t) return fail(why ?? CHOICE_TERMS.steerRefused.notLive);
      if (t.resumed) moved({ id: t.resumed.id, status: t.resumed.status });
      // Owner 2026-12-06: the run waits for the user (or is paused): the hands do nothing now. Code says so.
      // Owner 9 Dec: what code changed in the run's order values is said by code (it overrides the brain's words), so the
      // reply never promises a value change code did not make.
      const changedSay = correctedWords(t.corrected);
      const pre = [refused, changedSay].filter(Boolean).join(" ");
      const preSp = pre ? `${pre} ` : "";
      if (t.noted && t.state === "waiting") return ok(`${preSp}${steerWords("waiting")} ${STEER_WAITS_FOR_YOU}`);
      if (t.noted && t.state === "paused") return ok(`${preSp}${steerWords("paused")}`);
      return ok(changedSay ? `${preSp}${steerWords("running")}` : refused);
    },
    abortCurrentStep: (runId) => abortCurrentStep(tx, runId),
    approveClick: async (runId, gateId, cover, card) => {
      // D-cc2: only the open SUBMIT gate this card names; the extension clicks the saved control only if it still matches.
      // EXT: `cover` = [Yes, N]: one Yes for the N sends of the run's loop (the count is the run's own, never the click's).
      // Panel spec 4: a gate with a draft card is sent ONLY by that card's own Send (its words as shown), never by the panel's [Yes].
      const shown = await gateCardOf(tx, runId, gateId);
      if (shown?.draft && !card?.draft) return fail(GATE_CARD_TERMS.draftOnly);
      // Panel spec 3: the approval card's press is bound to its gate and its page.
      const c = await approveCheck(tx, runId, gateId, { cover: cover === true, ...(card?.pageSig ? { pageSig: card.pageSig } : {}) });
      if (!c.ok) return fail(c.why === "closed" ? CONTROL_TERMS.oldQuestion : c.why === "changed" ? GATE_CARD_TERMS.pageChanged : SEND_TERMS.noButton);
      await setGateCard(tx, runId, gateId, "pressed", { from: ["open"] }); // the card updates in place: "Pressing it now…" / "Sending to X…"
      await auditAs(tx, who(user), "run.approve_click", runId, gateId);
      if (!hasSocket(runId)) return fail("The FINORCH extension is not connected. Open the run's tab, or press the button yourself.");
      out.after.push(() => sendToRun(runId, c.frame));
      return ok();
    },
    confirmReview: async (runId) => {
      // The values are right: the run goes on to its approve card ("Click Send?", D-cc2). A learning run resumes
      // (training.ts onRunning -> afterReview opens the SUBMIT gate); a replay checks its review first.
      const r = (await statusOf(runId))?.mode === zRunMode.enum.training
        ? await savepoint((sp) => controlRun(sp, who(user), runId, "resume"))
        : await savepoint((sp) => confirmFieldReview(sp, user, runId));
      if (r instanceof RunError) return fail(r.message);
      moved(r);
      return ok();
    },
    declineSubmit: async (runId, instead) => {
      await settleGateCards(tx, runId, "declined", { from: ["open"] }); // panel spec 3 + 4: "Not now", in place; nothing is pressed
      const pii = !!instead && (scanPii([instead]).length > 0 || hintHasSecret(instead));
      const d = await declineSubmit(tx, runId, pii ? undefined : instead);
      if (!d) return ok("OK, I will not click it. Press it yourself in the tab when you want, or stop the run.");
      moved(d.run);
      await auditAs(tx, who(user), "run.reject_click", runId, d.gateId ?? undefined);
      out.after.push(() => sendToRun(d.run.id, { t: "gate_closed" }));
      return ok(declinedWords(d.steered));
    },
    answer: async (c, _runId, words, option, rule) => {
      // A8: the site rule card is the open question's answer (confirm_rule by id, rule_save by site + action).
      if (rule) return ruleAnswer(c, rule);
      // The open question: the site question of a start, else the value a run asks for (lib/chat-answer.ts).
      const site = await answerSite(tx, user, c, words, option);
      if (site) {
        out.site = site;
        return ok(site.status);
      }
      const w = await waitingAsk(tx, c);
      if (!w) return fail();
      const r = await answerValue(tx, user, w, words);
      if (r.saved.length) out.answer = { runId: w.runId, saved: r.saved };
      return r.saved.length ? ok(r.status) : fail(r.status);
    },
    fillLogin: async (runId) => {
      fillLoginNow(runId); // D-cc1: the saved user name and password typed again (the user types the captcha)
      return ok();
    },
    runAgain: async (c, runId) => {
      // V-4: the chat's skill (no run), or the run's skill again, else a retry of the run with its own values.
      const skill = runId
        ? (await tx.select({ subagentId: skills.subagentId }).from(runs).innerJoin(skills, eq(skills.id, runs.skillId))
          .where(and(eq(runs.id, runId), eq(skills.status, "approved"))).limit(1))[0]?.subagentId ?? null
        : (await chatAgentSkill(tx, c))?.subagentId ?? null;
      if (skill) {
        // CORE2-1 V-4: run again with the source run's own values (keepRunId).
        const start = await startSubagentRun(tx, user, c, skill, undefined, runId ?? undefined);
        if (start) out.start = start; // null: re-learn due, its card is in the chat (D-rev25)
        return ok();
      }
      return runId ? retryOf(c, runId) : fail();
    },
    sendStart: async (runId) => {
      out.start = (await startAgain(tx, runId)) ?? (await startFrame(runId));
      return ok();
    },
    repost: async (c, runId) => {
      // Show the open question again: the value card, else what the run waits for.
      const w = await waitingAsk(tx, c);
      if (w) {
        await appendCard(tx, user.id, "assistant", { t: "missing_data", v: 1, data: { runId: w.runId, items: w.items } }, { chatId: c });
        return ok();
      }
      const g = runId ? await openGateOf(runId) : undefined;
      const r = runId ? await statusOf(runId) : undefined;
      if (!g || !r) return fail();
      return ok(waitingStepWords(runName({ goal: r.goal }), r.ls.site ?? r.ls.training?.domains[0], g.kind));
    },
    keepRule: async (c, rule) => {
      const site = siteKey((await chatTaskStateOf(tx, c))?.site);
      const kept = await keepRule(tx, user, { text: rule, scope: site ? "site" : "me", scopeKey: site, status: "proposed", source: "correction" }, rule);
      if (!("id" in kept)) return fail(RULE_REFUSED);
      // C8 (owner 6 Dec: the same rule card twice): a rule kept already, or one whose card is open in this chat, gets no new card.
      const [mem] = await tx.select({ status: memories.status }).from(memories).where(eq(memories.id, kept.id)).limit(1);
      if (mem?.status === "approved") return ok(RULE_KEPT_ALREADY);
      const [open] = await tx.select({ id: messages.id }).from(messages)
        .where(and(eq(messages.chatId, c), sql`${messages.card}->'data'->'memory'->>'memoryId' = ${kept.id}`)).limit(1);
      if (open) return ok(RULE_CARD_OPEN);
      await appendCard(tx, user.id, "assistant", { t: "text", v: 1, data: { markdown: `Keep this as a rule for next time? ${rule}`.slice(0, 1200), memory: { memoryId: kept.id, ask: "keep" } } }, { chatId: c });
      return ok();
    },
    saveSkill: async (runId, name) => {
      // The [Save] of this run's result card, with the name the user said (lib/save-subagent.ts saveDraft).
      const r = await statusOf(runId);
      if (!r?.skillId || r.status !== zRunStatus.enum.done) return fail();
      const input = zSave.safeParse({ draftSkillId: r.skillId, name: name.slice(0, 40), place: { kind: "new", name: name.slice(0, 40) } });
      if (!input.success) return fail(SAVE_SUBAGENT_TERMS.invalid);
      const saved = await savepoint(async (sp) => {
        try {
          return await saveDraft(sp, user.id, input.data);
        } catch (e) {
          if (e instanceof SaveRefused) throw new RunError("conflict", e.message);
          throw e;
        }
      });
      if (saved instanceof RunError) return fail(saved.message);
      await nameChatOfRun(tx, runId, input.data.name);
      await setChatAgentSkill(tx, chatId, { subagentId: saved.subagentId });
      return ok(saveCardResult(saved, input.data.name).status);
    },
    summary: async (runId) => {
      // REVIEW / ENDED: the run's end from the DB (never "Run not found").
      const r = await statusOf(runId);
      if (!r) return ok(CONTROL_TERMS.done.summary);
      const name = runName({ goal: r.goal });
      return ok(r.status === zRunStatus.enum.done ? CONTROL_TERMS.endDone(name) : r.status === zRunStatus.enum.stopped ? CONTROL_TERMS.endStopped(name) : CONTROL_TERMS.endFailed(name));
    },
    checkPost: async (runId, of, o) => {
      // CORE2-4 hook: the postcondition registry replaces this check. Until then: a gate the user does closes on
      // their word (R1, as [done] did); a Send is never taken as done on words (the approve card clicks it, D-cc2).
      const g = await openGateOf(runId);
      // D-rev29: at a Send / Submit wait [done] and a typed done close the wait like the panel's continue (the user sent it
      // by hand); the engine then checks for a seen send (replay gatePost / training gateChecked) and reopens with a
      // "not sent" reply if there is none. Never a click on Send here (D-cc2: only [Yes]).
      // D-152: the learning field review card's "I pressed Send" (the press, never words) goes on as before.
      if (o?.pressed && (await statusOf(runId))?.status === zRunStatus.enum.ready_to_submit) {
        const r = await confirmFieldReview(tx, user, runId);
        moved(r);
        return ok(REVIEW_PRESSED);
      }
      // D-152's "I pressed Send" at the field review is not taken on words either: nothing is marked sent unseen.
      if ((await statusOf(runId))?.status === zRunStatus.enum.ready_to_submit) return fail(REVIEW_NOT_SEEN);
      const w = await waitingAsk(tx, chatId);
      if (w?.runId === runId) return fail(VALUE_STILL_ASKED(w.label));
      if (out.panel) return toLoop(); // the loop's onContinue closes the gate (or does the stuck step) after commit
      if (!g) {
        const r = await humanDone(tx, runId, {});
        if (r) {
          moved(r);
          return ok();
        }
        const now = await statusOf(runId);
        const still = stillWorkingWords({ status: now?.status ?? "running", phase: now?.ls.training?.phase });
        return of === "step" ? ok(still) : fail(still);
      }
      const r = await closeGate(tx, runId);
      await auditAs(tx, who(user), "run.continue", r.id, r.status);
      moved(r);
      return ok();
    },
    redoStep: async (runId) => {
      const r = await statusOf(runId);
      if (!r) return fail();
      if (r.mode === zRunMode.enum.training) {
        // TYPE: clear, type, read back; at the approve card the step reopens, then Send is asked again (steerRun reopen).
        const s = await steerRun(tx, runId, REDO_WORDS, { redo: true });
        if (s.took === "no") return fail();
        if (s.took === "resumed" || s.took === "reopened") moved(s.run);
        return ok();
      }
      // Replay: the last typing step runs again (its mark goes back; the extension clears, types, reads back).
      const run = await redoReplayStep(tx, runId);
      if (!run) return fail();
      moved(run);
      return ok();
    },
    heal: async (runId, hint) => {
      // CORE2-3 RC-8 owns the self-heal; until then one more try = resume the replay (its resolver looks again).
      if (hint) await steerRun(tx, runId, hint);
      return retryOf(chatId, runId);
    },
    repairNote: async (runId) => {
      // The user did the step on the page: the run goes on from the next step (CORE2-3 keeps the repair note).
      const r = await humanDone(tx, runId, {});
      if (r) {
        moved(r);
        return ok();
      }
      return retryOf(chatId, runId);
    },
    endRecording: async (runId) => controlRunEnd(runId),
    recordAgain: async (runId) => retryOf(chatId, runId),
    stepByYou: async (runId) => {
      const r = await humanDone(tx, runId, {}) ?? await closeGate(tx, runId).catch(() => null);
      if (!r) return fail();
      moved(r);
      return ok();
    },
    showCopyCard: async (runId) => {
      const r = await statusOf(runId);
      if (!r) return fail();
      await appendCard(tx, user.id, "assistant", { t: "run_progress", v: 1, data: { runId } }, { chatId });
      return ok();
    },
  };

  /** Demo: the recording ends (the user stops it; the trace becomes the draft, engine/demo.ts, on the run's end). */
  async function controlRunEnd(runId: string): Promise<EffectOut> {
    const r = await savepoint((sp) => controlRun(sp, who(user), runId, "stop"));
    if (r instanceof RunError) return fail(r.message);
    moved(r);
    return ok();
  }
}

/** M10: a value typed as the answer to the open ask: the card's "save and continue" path, no cards (the controller replies). */
async function answerValue(tx: Tx, user: { id: string }, w: NonNullable<Awaited<ReturnType<typeof waitingAsk>>>, text: string): Promise<{ saved: string[]; status: string }> {
  const one = w.items.length === 1 ? w.items[0]! : null;
  if (!one || one.type === "file") return { saved: [], status: `Run ${w.runName} waits for more than one value. Fill the card above.` };
  // D-choices R2: a typed reply to a choice card is mapped to one of its options by code (exact label, any case).
  const pick = one.type === "choice" ? optionOf(text, one.choices ?? []) : text;
  if (pick === null) return { saved: [], status: CHOICE_TERMS.notAnOption(one.choices ?? []) };
  const r = await submitMissingData(tx, user, { sessionId: w.sessionId, runId: w.runId, values: [{ key: one.key, value: pick }], fileKeys: [] });
  if (r.filled.length) return { saved: r.filled, status: `Saved as ${w.label}. The run goes on.` };
  return { saved: [], status: `Not saved as ${w.label}: ${r.errors[0]?.error ?? "The value could not be saved."} Type it again, or fill the card above.` };
}

/** M6 E2: the chat's first order: the new-order path (router, "I know this one", site check, learning) in THIS chat. */
/**
 * D-rev27 (B): the order's action (route_skill's reading) is kept with the run it starts (runs.loop_state.orderAction,
 * no migration): the chat's next site-less order is compared with it in code (checkRoutePick `prev`), never with a
 * second model guess, and words for a live run are checked against it (handle.ts `sameTask`, D-rev28).
 */
async function noteOrderAction(tx: Tx, out: { start?: { run_id?: string }; site?: ChatResult }, action: RouteAction | undefined) {
  const runId = out.start?.run_id ?? out.site?.start?.run_id;
  if (runId && action) await setOrderAction(tx, runId, action);
}

/** The chat's stored order action (its current run's), or null. */
/** CORE3 A3: loop_state.sameTaskOk, set by [for this task]; read for the chat's live run. */
async function runSameTaskOk(tx: Tx, chatId: string): Promise<boolean> {
  const runId = (await chatTaskStateOf(tx, chatId))?.runId;
  if (!runId) return false;
  const [r] = await tx.select({ ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).limit(1);
  return (r?.ls as { sameTaskOk?: boolean } | null)?.sameTaskOk === true;
}
async function rememberSameTask(tx: Tx, runId: string): Promise<void> {
  await tx.execute(sql`update runs set loop_state = jsonb_set(coalesce(loop_state, '{}'::jsonb), '{sameTaskOk}', 'true'::jsonb, true) where id = ${runId}`);
}

async function chatOrderAction(tx: Tx, chatId: string): Promise<RouteAction | null> {
  const runId = (await chatTaskStateOf(tx, chatId))?.runId;
  if (!runId) return null;
  const [r] = await tx.select({ ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).limit(1);
  const a = (r?.ls as { orderAction?: string } | null)?.orderAction;
  return a && (ROUTE_ACTIONS as readonly string[]).includes(a) ? (a as RouteAction) : null;
}

/** FIND: the start page of the site the finder read, for [Learn new] (none when it read no site). */
const startUrlOf = (site: string | null | undefined): { startUrl?: string } => {
  const u = site ? siteStartUrl(site) : undefined;
  return u ? { startUrl: u } : {};
};

async function firstOrder(tx: Tx, user: { id: string }, chatId: string, o: { text: string; agentId?: string; sessionId?: string; echo: boolean }) {
  const noted: { action?: RouteAction } = {};
  const out = await firstOrderRouted(tx, user, chatId, o, noted);
  await noteOrderAction(tx, out as never, noted.action);
  return out;
}

async function firstOrderRouted(tx: Tx, user: { id: string }, chatId: string, o: { text: string; agentId?: string; sessionId?: string; echo: boolean }, noted: { action?: RouteAction }) {
  const { text, agentId, sessionId } = o;
  siteAsks.delete(askKey(user.id, chatId)); // a new order closes an open site question of this chat
  const pii = scanPii([text]).length > 0;
  if (o.echo) await appendCard(tx, user.id, "user", textCard(pii ? NOT_KEPT_ORDER : text), { chatId, order: true });
  if (pii) {
    await appendCard(tx, user.id, "assistant", errorCard("UNKNOWN", PII_WORDS), { chatId });
    return { chatId, checking: [] as string[] };
  }
  const session = sessionId ? { id: sessionId } : await userSession(tx, user.id);
  // CORE2-5 RN-1 / D-rev21 (SPEC-5 A7): known skill first. The model picks the saved skill (route_skill), code checks
  // the pick (real id, the order's site is the skill's site, same action). A new chat owns no skill, so a known skill
  // is only offered ("I know this one": [run it] [learn again], D-rev20); it never runs unasked. A learning start goes
  // under the chat's agent (RN-2).
  const chatAgent = (await chatAgentSkill(tx, chatId))?.agentId ?? null;
  // #5: an order that is one of the owner's workflows (by meaning of its name and block labels) starts that workflow.
  if (await tryWorkflowOrder(tx, user, chatId, text, (t2, words) => appendCard(t2, user.id, "assistant", textCard(words), { chatId }).then(() => undefined))) return { chatId, checking: [] as string[] };
  // D-rev27 (B): read even with no saved skill (needSite), so the order's action is kept with the run it starts.
  const pick = await routeSkill(tx, { userId: user.id, sessionId: session.id }, text, { needSite: true });
  noted.action = pick.action;
  if (pick.ask) {
    // FIND (layer 4): not sure which saved skill this order means: ask (also in free mode; the owner chose to be asked).
    await appendCard(tx, user.id, "assistant", askCard(pick.ask, { taskText: text, ...(agentId ?? chatAgent ? { agentId: agentId ?? chatAgent! } : {}), ...(startUrlOf(pick.site)), ...(pick.action ? { orderAction: pick.action } : {}), ...askMore(pick) }), { chatId });
    return { chatId, checking: [] as string[] };
  }
  if (pick.skill) {
    // D-rev25 (1, RC-9): a due skill is learned again here too (a new chat), never offered with [run it].
    const r = await relearnRoute(tx, user, chatId, pick.skill.id, { taskText: text, agentId: agentId ?? chatAgent ?? undefined, site: pick.site });
    if (r) return { chatId, checking: [] as string[], site: r };
  }
  if (pick.skill && pick.eachRow) {
    // #6: "do X for every client in clients.xlsx": the list card (the sheet mapped by code + headers-only model call); no run before [Start].
    await offerListCard(tx, user, chatId, { id: pick.skill.id, name: pick.skill.name }, pick.eachRow, { orderText: text, sessionId: session.id });
    return { chatId, checking: [] as string[] };
  }
  if (pick.skill && pick.fit === "extends" && !pick.skill.repeats) {
    // EXT: the order asks for more than the skill does: the extend card (never a run by itself).
    const started = await offerExtend(tx, user, chatId, pick, { taskText: text, agentId: agentId ?? chatAgent ?? undefined });
    return { chatId, checking: [] as string[], dispatch: await dispatchFor(tx, { subagentId: pick.skill.id }), ...(started ? { site: started } : {}) };
  }
  if (pick.skill) {
    const k = { subagentId: pick.skill.id, agentId: pick.skill.agentId, name: pick.skill.name, score: 0 };
    await appendCard(tx, user.id, "assistant", knownCard(k, { taskText: text, ...(agentId ?? chatAgent ? { agentId: agentId ?? chatAgent! } : {}), ...(await startOf(tx, k.subagentId)), ...(pick.action ? { orderAction: pick.action } : {}), ...countOf(pick) }, pick.site ?? pick.skill.sites[0]), { chatId });
    return { chatId, checking: [] as string[], dispatch: await dispatchFor(tx, { subagentId: k.subagentId }) };
  }
  const routed = await route(tx, user.id, { message: text, sessionId: session.id, agentId: agentId ?? chatAgent ?? undefined });
  const linked = extractHosts(text);
  // Live run 12 (order-form-submit-l1): the router's model only talked about a saved skill; an order to do work starts learning.
  const reply = "card" in routed && talkedInsteadOfWork(routed.card, text, { action: pick.action, hosts: linked })
    ? { ...learnFromOrder(text, agentId ?? chatAgent), by: routed.by, tok: routed.tok }
    : routed;
  if ("card" in reply) await appendCard(tx, user.id, "assistant", reply.card, { by: reply.by, tok: reply.tok, chatId });
  const fromSkill = ("run" in reply ? await savedSkillHosts(tx, reply.run.subagentId) : []).filter((h) => !linked.includes(h));
  const hosts = [...linked.map((host) => ({ host, linked: true })), ...fromSkill.map((host) => ({ host, linked: false }))].slice(0, MAX_HOSTS);
  // loop 9.5 (D-136): no saved subagent = learning starts now, no teach card. startTraining checks the site first
  // (a new site gets its ONE rule card and the start is held until allow), so no rule card is asked for here.
  const ask = !("learn" in reply);
  const checking = await siteCards(tx, user.id, hosts, chatId, { ask });
  const dispatch = await dispatchFor(tx, "run" in reply ? reply.run : "learn" in reply ? reply : reply.card);
  if ("learn" in reply) {
    // Live run 10: the router's words are the run's goal; the site is read from the user's own words (`own`).
    const learn = { ...reply.learn, taskText: reply.learn.taskText || text, own: text, ...(pick.action ? { orderAction: pick.action } : {}) };
    // D-rev21: a saved skill that does this was already asked for above (route_skill); no word-overlap guess here.
    const r = await startTraining(tx, user, chatId, learn);
    return { chatId, checking: [] as string[], dispatch, site: { ...r, checking: [...checking, ...(r.checking ?? [])] } };
  }
  // Live test L1: the router could not place the order (its model call failed): its error card is the answer.
  if (!("run" in reply)) return { chatId, checking, dispatch, ...("card" in reply && reply.card.t === "error" ? { failed: String((reply.card.data as { message?: unknown }).message ?? "") } : {}) };
  // D-rev21 (D-rev20 rule): the router's keyword pick in a new chat is offered too ("I know this one"), never run
  // unasked: only the chat that owns a skill replays it without asking (nextRun).
  // D-rev26: the keyword router's pick (route_skill picked none, or failed) is checked for RC-9 too.
  const due = await relearnRoute(tx, user, chatId, reply.run.subagentId, { taskText: text, agentId: agentId ?? chatAgent ?? undefined, site: linked[0] ?? null });
  if (due) return { chatId, checking, dispatch, site: due };
  const [sub] = await tx.select({ name: subagents.name }).from(subagents).where(eq(subagents.id, reply.run.subagentId)).limit(1);
  const k = { subagentId: reply.run.subagentId, agentId: reply.run.agentId, name: sub?.name ?? "a saved skill", score: 0 };
  await appendCard(tx, user.id, "assistant", knownCard(k, { taskText: text, ...(agentId ?? chatAgent ? { agentId: agentId ?? chatAgent! } : {}), ...(await startOf(tx, k.subagentId)), ...(pick.action ? { orderAction: pick.action } : {}) }, (await savedSkillHosts(tx, k.subagentId))[0]), { chatId });
  return { chatId, checking, dispatch };
}

/** M3 C1: run statuses that have not ended: a message then is a turn of that run. */
const ACTIVE_STATUSES = ["queued", "running", "waiting_human", "paused", "ready_to_submit", "needs_repair"] as const;
const isActive = (status: string) => (ACTIVE_STATUSES as readonly string[]).includes(status);

/**
 * Review fix 2: a run the extension never picked up (queued, never started, no step: the same test as createRun's
 * neverStarted) can never connect; it is failed here (true) and its id goes to `ended` (runStatusChanged after commit).
 */
async function failIfUnstarted(tx: Tx, user: { id: string }, r: { id: string; status: string; startedAt: Date | null }, ended: { id: string; status: RunStatus }[]) {
  if (r.status !== zRunStatus.enum.queued || r.startedAt) return false;
  const [step] = await tx.select({ id: runSteps.id }).from(runSteps).where(eq(runSteps.runId, r.id)).limit(1);
  if (step) return false;
  const failed = await transition(tx, r.id, zRunStatus.enum.failed);
  await auditAs(tx, who(user), "run.fail", r.id, "the extension never took the run; a chat message came");
  ended.push({ id: failed.id, status: failed.status });
  return true;
}

/** M6 E2: this chat's run (its task's run) and its status; `unstarted` when it never started (it is failed now). */
async function runOfChat(tx: Tx, user: { id: string }, runId: string, ended: { id: string; status: RunStatus }[]) {
  const [r] = await tx.select({ id: runs.id, status: runs.status, startedAt: runs.startedAt }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!r) return null;
  return { id: r.id, status: r.status as string, unstarted: isActive(r.status) && (await failIfUnstarted(tx, user, r, ended)) };
}

/**
 * M6 E2: the next run of this chat's agent after its last run ended (any time later): a training run with the message
 * as its goal, on the task's site (its open tab), or on a host the message names (that host's start page). No
 * routing, no "I know this one", no site picker when the site is known. Explorer context: the earlier goal, the
 * chat's summary and recent messages (lib/memory chatContext, each checked), and the taught rules (training reads them).
 */
async function nextRun(
  tx: Tx, user: { id: string }, chatId: string,
  n: { text: string; agentId?: string; site: string | null; newSite: boolean; prevGoal: string; echo: boolean },
) {
  const noted: { action?: RouteAction } = {};
  const out = await nextRunRouted(tx, user, chatId, n, noted);
  await noteOrderAction(tx, out as never, noted.action);
  return out;
}

async function nextRunRouted(
  tx: Tx, user: { id: string }, chatId: string,
  n: { text: string; agentId?: string; site: string | null; newSite: boolean; prevGoal: string; echo: boolean },
  noted: { action?: RouteAction },
) {
  // M5 C2: the chat so far (read before this message is added): summary + the last user messages, each checked.
  const before = await userTextsOf(tx, chatId);
  const summary = (await chatTaskStateOf(tx, chatId))?.summary ?? null;
  const pii = scanPii([n.text]).length > 0 || hintHasSecret(n.text);
  if (n.echo) await appendCard(tx, user.id, "user", textCard(pii ? NOT_KEPT_ORDER : n.text), { chatId });
  if (pii) {
    await appendCard(tx, user.id, "assistant", errorCard("UNKNOWN", PII_WORDS), { chatId });
    return { chatId, checking: [] as string[] };
  }
  // CORE2-5 RN-3: the next order of this chat routes "known skill first": the chat's own skill (same intent, new
  // values) replays; never a new learning run for a task the chat already saved.
  // D-rev21 (SPEC-5 A7): the model reads the order once (route_skill): the saved skill that does it (code-checked:
  // real id, the skill's site, same action) and the order's site. The site is where the order says the task is done,
  // never a word of the message body ("message ravi saying check shopkart" stays in the chat's site).
  const chat = await chatAgentSkill(tx, chatId);
  if (await tryWorkflowOrder(tx, user, chatId, n.text, (t2, words) => appendCard(t2, user.id, "assistant", textCard(words), { chatId }).then(() => undefined))) return { chatId, checking: [] as string[] };
  const pick = await routeSkill(tx, { userId: user.id }, n.text, { needSite: true, chatSite: n.newSite ? null : n.site, prev: await chatOrderAction(tx, chatId) });
  noted.action = pick.action;
  if (pick.ask) {
    // FIND (layer 4): not sure which saved skill this order means: ask before anything runs (also in free mode).
    await appendCard(tx, user.id, "assistant", askCard(pick.ask, { taskText: n.text, ...(n.agentId ?? chat?.agentId ? { agentId: n.agentId ?? chat!.agentId! } : {}), ...(startUrlOf(pick.site)), ...(pick.action ? { orderAction: pick.action } : {}) , ...askMore(pick) }), { chatId });
    return { chatId, checking: [] as string[] };
  }
  if ((pick.askApp || (pick.failed && n.site)) && !n.newSite) {
    // D-rev26/27: no site named, no saved skill does it, and it is not this chat's stored action (or the route failed,
    // or the action is unclear): one question with code-built options; never typed into this chat's site.
    await appendCard(tx, user.id, "assistant", await whichAppCard(tx, n.text, n.site), { chatId });
    return { chatId, checking: [] as string[] };
  }
  n = { ...n, ...nextRunSite({ site: n.site, newSite: !!n.newSite }, pick.site) }; // D-core2-2g
  if (pick.skill) {
    // D-core2-2e / D-rev25 (CORE2-3 RC-9): the picked skill (this chat's own or another) whose last 2 replays needed
    // repair is learned again (or, after a re-learn that was not saved, asked about once), never replayed or offered.
    const context = chatContext({ prevGoal: n.prevGoal, summary, newestFirst: before, isValue: await valueCheck(tx), order: n.text });
    const r = await relearnRoute(tx, user, chatId, pick.skill.id, { taskText: n.text, agentId: n.agentId ?? chat?.agentId ?? undefined, site: n.site, context });
    if (r) return { chatId, checking: [] as string[], site: r };
  }
  if (pick.skill && pick.eachRow) {
    // #6: a list order (also while this chat owns the skill): the list card first, never a run before [Start].
    await offerListCard(tx, user, chatId, { id: pick.skill.id, name: pick.skill.name }, pick.eachRow, { orderText: n.text });
    return { chatId, checking: [] as string[] };
  }
  if (pick.skill && pick.fit === "extends" && !pick.skill.repeats) {
    // EXT: more than the skill does ("ten times"): the extend card first, even for the chat's own skill; no run before the press.
    const started = await offerExtend(tx, user, chatId, pick, { taskText: n.text, agentId: n.agentId ?? chat?.agentId ?? undefined });
    return { chatId, checking: [] as string[], ...(started ? { site: started } : {}) };
  }
  if (pick.skill && pick.skill.id === chat?.subagentId && !n.newSite) {
    // RN-3: the chat's own skill (same task, new values) replays; never a new learning run for it.
    if (!(await sitesAllowed(tx, pick.skill.sites))) {
      await appendCard(tx, user.id, "assistant", textCard(DECK_TERMS.allowSiteFirst), { chatId });
      return { chatId, checking: [] as string[] };
    }
    const start = await startSubagentRun(tx, user, chatId, pick.skill.id, n.text, undefined, pick.action, undefined, pick.repeatCount ? { repeatCount: pick.repeatCount } : {});
    if (start && pick.repeatCount) await applyRepeatCount(tx, user, start.run_id, pick.repeatCount); // D-fixg: a skill that loops keeps the count
    return { chatId, checking: [] as string[], ...(start ? { start } : {}) };
  }
  if (pick.skill) {
    // D-rev20: a skill this chat does not own is offered ("I know this one"), never replayed unasked.
    const learn = { taskText: n.text, ...(n.agentId ?? chat?.agentId ? { agentId: n.agentId ?? chat!.agentId! } : {}), ...(pick.action ? { orderAction: pick.action } : {}), ...countOf(pick) };
    await appendCard(tx, user.id, "assistant", knownCard({ subagentId: pick.skill.id, agentId: pick.skill.agentId, name: pick.skill.name, score: 0 }, { ...learn, ...(await startOf(tx, pick.skill.id)) }, pick.site ?? pick.skill.sites[0]), { chatId });
    return { chatId, checking: [] as string[] };
  }
  // D-rev27 (A): route_skill picked no skill, so the order is not the chat's skill's action: a plain learning run
  // (never a re-learn of the chat's skill, which would save another task as its next version).
  const routed = { agentId: chat?.agentId ?? null };
  const startUrl = n.site ? siteStartUrl(n.site) : undefined;
  const context = chatContext({ prevGoal: n.prevGoal, summary, newestFirst: before, isValue: await valueCheck(tx), order: n.text });
  // The task's own site: the open tab is used (no start_url). A newly named host: its start page opens.
  const r = await startTraining(tx, user, chatId, { taskText: n.text, agentId: n.agentId ?? routed.agentId ?? undefined, startUrl, context, followUp: !!startUrl && !n.newSite, ...(pick.action ? { orderAction: pick.action } : {}) });
  return { chatId, checking: [] as string[], site: r };
}


/** M8 F6: never "in the side panel": the site's tab, and the card's own button here (or a done word, F4). */
const waitingStepWords = (name: string, site: string | null | undefined, kind: string) =>
  `The run ${name} waits for one step from you. ${handoffChatLine(site, handoffWords(kind, site).button)}`;


// ── new chat ───────────────────────────────────────────────────────────────

/**
 * M6 E1: the rail's "new chat" button. One transaction: the chat open now (the page's, else the newest) drops its open
 * site question and held starts (as review fix 8 did for "new task"), then a new empty chat (newOrderChat: the
 * user's session points at it). Home then shows it (the newest chat). A run of the old chat goes on there.
 */
export async function newChat(input?: unknown): Promise<{ chatId?: string; error?: string }> {
  const open = zWhere.safeParse(input ?? {}).data?.chatId; // a bad id only skips the drop below
  const chatId = await withRequestUser(async (tx, user) => {
    const olds = new Set([await currentChatId(tx), open].filter((x): x is string => !!x));
    for (const old of olds) {
      siteAsks.delete(askKey(user.id, old));
      dropHeldStarts(user.id, old);
      await dropPlace(tx, user.id, old);
    }
    return newOrderChat(tx, { userId: user.id });
  });
  revalidate("/");
  revalidate("/agents");
  return { chatId };
}

/**
 * The menu's home icon with a chat open: home is "the chat", and it shows the newest chat, so when the open chat is the
 * newest one a plain link to "/" changes nothing. Home must show a fresh order box: a new empty chat is made unless the
 * newest chat is already empty (clicking home twice makes one chat, not two). `from` is the newest chat before this
 * call, so the page can put the chat's own address (`/?chat=`) in the history first and back returns to it.
 */
export async function openHome(input?: unknown): Promise<{ from?: string; error?: string }> {
  const open = zWhere.safeParse(input ?? {}).data?.chatId;
  const from = await withRequestUser(async (tx, user) => {
    const newest = await currentChatId(tx);
    const used = newest ? (await tx.select({ n: sql<number>`count(*)::int` }).from(messages).where(eq(messages.chatId, newest)))[0]!.n > 0 : false;
    if (newest && !used) return undefined;
    for (const old of new Set([newest, open].filter((x): x is string => !!x))) {
      siteAsks.delete(askKey(user.id, old));
      dropHeldStarts(user.id, old);
      await dropPlace(tx, user.id, old);
    }
    await newOrderChat(tx, { userId: user.id });
    return newest ?? undefined;
  });
  revalidate("/");
  revalidate("/agents");
  return { from: from ?? undefined };
}

// ── refusals ───────────────────────────────────────────────────────────────

const EXPECTED = [RunError, RuleError, SessionError, ReviewError] as const; // TrainingRefusedError is a RunError

/** Expected refusal → an error card in the chat + the message for the live region. Anything else is rethrown. */
async function refuse(e: unknown, chatId: string | undefined): Promise<ChatResult> {
  if (e instanceof ChatNotFound) return { error: e.message };
  if (!EXPECTED.some((E) => e instanceof E)) throw e;
  const message = (e as Error).message;
  // A refusal is not a run failure: the error card titled it "run <no> failed, unknown" while the run went on.
  await withRequestUser((tx, user) => appendCard(tx, user.id, "assistant", textCard(message), { chatId }));
  return paths({ error: message, inChat: true });
}

// ── runs ───────────────────────────────────────────────────────────────────

/**
 * M6: the user's one session points at the chat that starts a run, so a card written by session (a run that has no
 * chat task yet) lands in this chat, not in the newest one.
 */
async function sessionHere(tx: Tx, user: { id: string }, chatId: string) {
  const session = await userSession(tx, user.id);
  if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
  return session;
}

/**
 * M3 D1: the chat's working memory at a run start (open; the end is marked by lib/task-end.ts). The goal is the
 * user's order words after the PII + secret scan ("(not kept)" otherwise); the site is a host (an origin for the dev
 * simulator). A missing site keeps the one the chat had.
 */
async function rememberTask(tx: Tx, user: { id: string }, chatId: string, runId: string, goal: string, site: string | null) {
  const risky = scanPii([goal]).length > 0 || hintHasSecret(goal);
  await putTaskState(tx, { userId: user.id, chatId, runId, goal: keptGoal(goal, risky), site, status: "open" });
}

/**
 * M12 J7 (D-cc4): back to the chat's parked run: [resume] on "Back to …?" (run_retry) or the brain's resume. Refused
 * while the side run is still open (one active run per chat and session). Unparks, makes it the chat's task again,
 * resumes it (retryRun: paused -> running / waiting_human, the loop looks again after commit) and returns the
 * extension's start (same run id: the extension reconnects it, no second tab).
 */
async function unparkRun(tx: Tx, user: { id: string }, chatId: string, runId: string): Promise<ExtStart> {
  const task = await chatTaskStateOf(tx, chatId);
  if (task?.parkedRunId !== runId) throw new RunError("not_found", "That task is not waiting here any more.");
  const [p] = await tx.select({ status: runs.status, goal: runs.goal, mode: runs.mode, ls: runs.loopState, subagentId: skills.subagentId, tabId: runs.tabId, tabOrigin: runs.tabOrigin }).from(runs)
    .leftJoin(skills, eq(skills.id, runs.skillId)).where(eq(runs.id, runId)).limit(1);
  if (!p || isTerminal(p.status)) {
    await setParkedRun(tx, chatId, null);
    throw new RunError("conflict", "That task has ended. Give the order again to start it new.");
  }
  if (task.runId && task.runId !== runId) {
    const [side] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, task.runId)).limit(1);
    if (side && !isTerminal(side.status)) throw new RunError("conflict", "Finish or stop the side task first, then resume.");
  }
  await setParkedRun(tx, chatId, null);
  await rememberTask(tx, user, chatId, runId, p.goal ?? "", p.ls.site ?? p.ls.training?.domains[0] ?? null);
  if (p.status === zRunStatus.enum.paused) await retryRun(tx, user, { runId });
  const url = trainingStartUrl(p.ls) ?? (p.subagentId ? await subagentStartUrl(tx, p.subagentId) : undefined);
  // CORE2-5 A2 / A4: a reconnect on demand of the parked run: its pinned tab, never another one.
  return { run_id: runId, mode: p.mode, ...(url ? { start_url: url } : {}), ...(p.tabId !== null ? { tab_id: p.tabId, ...(p.tabOrigin ? { tab_origin: p.tabOrigin } : {}) } : {}) };
}

/**
 * D-rev20 (review 1): the `start` that reconnects an open run with no socket (another chat's run took the browser):
 * its pinned tab and the pin's site, never another tab. undefined: the run has its socket, or does not wait for one.
 */
async function startAgain(tx: Tx, runId: string): Promise<ExtStart | undefined> {
  const [r] = await tx.select({ status: runs.status, mode: runs.mode, tabId: runs.tabId, tabOrigin: runs.tabOrigin }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!r || !needsStartAgain(r.status, hasSocket(runId))) return undefined;
  return { run_id: runId, mode: r.mode, ...(r.tabId !== null ? { tab_id: r.tabId, ...(r.tabOrigin ? { tab_origin: r.tabOrigin } : {}) } : {}) };
}

/**
 * D-rev26: "Which app should I use?" with code-built options: the user's saved skills' sites and allowed sites, the
 * chat's own site last. Each option says the order again with "on <site>" (`say`: the same path as typing it).
 */
async function whichAppCard(tx: Tx, order: string, chatSite: string | null) {
  const start = chatSite ? siteStartUrl(chatSite) : undefined;
  const here = start ? cleanHost(new URL(start).hostname) : null;
  const saved = (await savedSkillList(tx)).flatMap((s) => s.sites);
  const allowed = (await tx.selectDistinct({ domain: rules.domain }).from(rules).where(and(eq(rules.verdict, "allow"), isNotNull(rules.approvedAt)))).map((r) => r.domain);
  const hosts = [...new Set([...saved, ...allowed].map((h) => cleanHost(h)).filter((h): h is string => !!h && h !== here))].slice(0, here ? 3 : 4);
  const options = [...hosts, ...(here ? [here] : [])];
  const text = order.replace(/\s+/g, " ").trim().slice(0, 300);
  return {
    t: "text" as const, v: 1 as const,
    data: {
      markdown: RELEARN_TERMS.whichApp,
      ...(options.length ? { buttons: options.map((h) => ({ label: h.slice(0, 40), action: { type: "say" as const, text: `${text} on ${h}` } })) } : {}),
    },
  };
}

/** D-rev25: "<name>: its steps stopped working … Learn it again?" with [learn again] (teach_start, relearn) and [stop]. */
function relearnAskCard(name: string, subagentId: string, taskText: string, state: "due" | "tried", agentId?: string) {
  const learn = { type: "teach_start" as const, mode: "training" as const, taskText: taskText || name, relearn: subagentId, ...(agentId ? { agentId } : {}) };
  return {
    t: "text" as const, v: 1 as const,
    data: {
      markdown: state === "tried" ? RELEARN_TERMS.ask(name) : RELEARN_TERMS.due(name),
      buttons: [{ label: RELEARN_TERMS.learnAgain, action: learn }, { label: RELEARN_TERMS.stop, action: { type: "dismiss" as const } }],
    },
  };
}

/**
 * D-rev25 (CORE2-3 RC-9 in routing): null when the skill is not due. Due: a learning run of the order from the old
 * recipe's start page (origin + path; else the order's site) with the old steps as the guide, after one line that
 * says why. Tried (a re-learn after the failed replays was not saved): ask once, never re-learn by itself.
 */
async function relearnRoute(
  tx: Tx, user: { id: string }, chatId: string, subagentId: string,
  o: { taskText: string; agentId?: string; site?: string | null; context?: string },
): Promise<ChatResult | null> {
  const state = await relearnState(tx, subagentId);
  if (state === "none") return null;
  const [s] = await tx.select({ name: subagents.name, agentId: subagents.agentId }).from(subagents).where(eq(subagents.id, subagentId)).limit(1);
  if (!s) return null;
  if (state === "tried") {
    await appendCard(tx, user.id, "assistant", relearnAskCard(s.name, subagentId, o.taskText.slice(0, 200), "tried", o.agentId ?? s.agentId), { chatId });
    return { status: RELEARN_TERMS.ask(s.name) };
  }
  return relearnStart(tx, user, chatId, subagentId, s.name, o, "code");
}

async function relearnStart(
  tx: Tx, user: { id: string }, chatId: string, subagentId: string, name: string,
  o: { taskText: string; agentId?: string; site?: string | null; context?: string },
  by?: "code",
): Promise<ChatResult> {
  await appendCard(tx, user.id, "assistant", textCard(RELEARN_TERMS.start(name)), { chatId });
  const startUrl = (await relearnStartOf(tx, subagentId)) ?? (o.site ? siteStartUrl(o.site) : undefined);
  return startTraining(tx, user, chatId, { taskText: o.taskText, agentId: o.agentId, startUrl, ...(o.context ? { context: o.context } : {}), relearn: subagentId, ...(by ? { startedBy: by } : {}) });
}

/**
 * Replay (or prepare, R11) run of a saved soldier in the user's default session (loop 11.2), with a run_progress card. `order`: the order
 * text that started it (stored as runs.goal): the soldier's values are first taken from it (a new order wins over a
 * value an earlier order gave; a value the user typed is kept), one extraction call (lib/order-values.ts).
 */
async function startSubagentRun(
  tx: Tx, user: { id: string }, chatId: string, subagentId: string, order?: string, keepRunId?: string, action?: string, row?: { values: Record<string, string> },
  /** D-startcard1: `where` = the place the chat-start card's press chose; `repeatCount` = kept with a start the card holds. */
  o: { where?: "local" | "server"; repeatCount?: number } = {},
): Promise<ExtStart | null> {
  // A skill merged into another is retired: no run starts on it (round 2, MED-2).
  const [s] = await tx.select({ name: subagents.name, agentId: subagents.agentId }).from(subagents).where(and(eq(subagents.id, subagentId), isNull(subagents.mergedInto))).for("share").limit(1); // FOR SHARE: a merge (FOR UPDATE) and a start cannot race
  if (!s) throw new RunError("not_found", SKILL_MSG_TERMS.notFound);
  // D-rev25 (2, RC-9): [run it], the skill page's [Run], [run again]: a skill whose last 2 replays needed repair is not
  // replayed a third time. One line with [learn again] (carrying the skill) and [stop]; no run.
  const due = await relearnState(tx, subagentId);
  if (due !== "none") {
    await appendCard(tx, user.id, "assistant", relearnAskCard(s.name, subagentId, (order ?? s.name).slice(0, 200), due, s.agentId), { chatId });
    return null;
  }
  // D-startcard1: where the run's browser is: the card asks (the start is held until its press) or one line tells. D-startcard5:
  // a list's row run (row) has no card: it goes where the list's first row run went (`o.where`, kept on list_runs); the first
  // row goes where Settings > Tasks says with no card (placeNoCard, as an API run).
  let where: "local" | "server" = o.where ?? "local";
  if (!o.where && row) where = await placeNoCard(tx, user.id, { subagentId, order: order ?? s.name });
  else if (!o.where) {
    const held: PlaceHeld = { kind: "replay", subagentId, ...(order ? { order } : {}), ...(keepRunId ? { keepRunId } : {}), ...(action ? { action } : {}), ...(o.repeatCount ? { repeatCount: o.repeatCount } : {}) };
    const p = await placeStart(tx, user, chatId, { subagentId, order: order ?? s.name, start: held });
    if ("held" in p) return null;
    where = p.where;
  }
  const session = await sessionHere(tx, user, chatId);
  // The order is checked again here (a card button sends it back): one that looks like PII is not kept or used.
  const goal = order && !scanPii([order]).length ? order.replace(/\s+/g, " ").trim().slice(0, 500) : undefined;
  const created = await createRun(tx, { userId: user.id, sessionId: session.id, chatId, mode: zRunMode.enum.replay, subagentId, goal, where });
  // D-rev28: the run's order action from creation: the router's reading, else the source run's or the skill's own.
  await setOrderAction(tx, created.id, action ?? (await skillOrderAction(tx, subagentId, keepRunId)));
  // CORE2-1 (V-1, V-2): the run's values are its own: filled from this order below, else recipe default / profile / asked.
  // V-4: "run again" (`keepRunId`) copies the source run's values (source `copied`), as retry does.
  await scopeRunValues(tx, { sessionId: session.id, runId: created.id, keepRunId: keepRunId ?? null, chatId, ...(row ? { values: row.values, noChat: true } : {}) }); // CORE2-1b: + the chat's waiting values; #6: a list row's cells (typed by code)
  const mode = await applyRunMode(tx, created);
  await auditAs(tx, who(user), "run.create", created.id, `session ${session.id} · subagent ${subagentId} · ${mode}`);
  await appendCard(tx, user.id, "assistant", { t: "run_progress", v: 1, data: { runId: created.id } }, { chatId });
  if (goal && created.skillId && !row) { // #6: a list row takes its values from its cells only, never from the list order's words
    const items = await skillValueItems(tx, created.skillId);
    const filled = await fillFromOrder(tx, { userId: user.id, sessionId: session.id, runId: created.id }, goal, items, { replace: true });
    for (const x of filled) {
      await appendCard(tx, user.id, "assistant", textCard(`Used “${x.quote}” from your order as ${x.label}.`), { chatId });
    }
    // FIND (layer 1): this order ran this skill: its template (every value named, none left; verified by code) is remembered.
    // A savepoint: a refusal or a failure here never stops the run.
    await tx.transaction((sp) => notePhrasing(sp, { userId: user.id, subagentId, runId: created.id, order: goal, quotes: filled.map((f) => ({ name: f.name, quote: f.quote })), items })).catch(() => null);
  }
  // The page the soldier's training started on: the extension opens it when no tab of the site is open.
  const startUrl = await subagentStartUrl(tx, subagentId);
  await rememberTask(tx, user, chatId, created.id, goal ?? s.name, startUrl && URL.canParse(startUrl) ? new URL(startUrl).host : null);
  await nameChatOfRun(tx, created.id, s.name, { onlyEmpty: true }); // M6 E5: a chat that runs a saved subagent takes its name once
  // CORE2-5 R-6: a chat with no skill yet owns the skill it runs (and its agent), so its next order replays it (RN-3).
  if (!(await chatAgentSkill(tx, chatId))?.subagentId) await setChatAgentSkill(tx, chatId, { subagentId });
  // CORE2-5 A4: the chat's kept tab first, only when the run has no start page (phase 2: a replay starts on its own
  // start page, as it was recorded; the kept tab may be on another page of the site, e.g. a portal's result page).
  await closeKnownCards(tx, chatId); // a run started: the chat's open offers are over (also [run it])
  const hint = startUrl ? null : await chatTab(tx, chatId);
  return {
    run_id: created.id, mode, title: clip(s.name, 80), who: await agentPalette(tx, s.agentId), ...(startUrl ? { start_url: startUrl } : {}), where,
    ...(hint !== null ? { tab_hint: hint } : {}),
  };
}

/** `session.x` names (with labels) the skill's steps type or choose. A skill that does not verify gives none (the loop fails it). */
async function skillValueItems(tx: Tx, skillId: string): Promise<{ name: string; label: string }[]> {
  try {
    const sk = await tx.transaction((sp) => loadVerifiedSkill(sp, skillId)); // savepoint: a failure keeps the tx usable
    const out = new Map<string, string>();
    for (const st of sk.recipe.steps) {
      const v = (st.op === "TYPE" || st.op === "SELECT") ? st.value : undefined;
      if (v && isSessionValueName(v) && !out.has(v)) out.set(v, sk.fieldmap[v]?.label || st.target?.label[0] || labelOfName(v));
    }
    return [...out].map(([name, label]) => ({ name, label }));
  } catch (e) {
    if (e instanceof SkillIntegrityError) return [];
    throw e;
  }
}

/** loop 9.4: every non-government host has a confirmed rule that is not `stop` (a government host runs as Prepare, R11). */
async function sitesAllowed(tx: Tx, hosts: string[]): Promise<boolean> {
  for (const h of hosts) if (!isGovHost(h) && (await hostRule(tx, h)).kind !== "ok") return false;
  return true;
}

/** The rule state of a host for a training start (R9, F-15): confirmed rows win and are never re-checked. */
async function hostRule(tx: Tx, host: string) {
  const rows = await tx.select().from(rules).where(eq(rules.domain, host));
  const confirmed = rows.filter((r) => r.approvedAt);
  if (confirmed.length) return { kind: confirmed.some((r) => r.verdict === "stop" && r.action === "*") ? "stop" as const : "ok" as const };
  const open = rows.find((r) => r.action === "*") ?? rows[0];
  return open ? { kind: "proposal" as const, row: open } : { kind: "none" as const };
}

/** D-startcard1: a start the chat-start card holds until its press (the press starts it again at the chosen place). */
type PlaceHeld =
  | { kind: "training"; input: TrainInput }
  | { kind: "replay"; subagentId: string; order?: string; keepRunId?: string; action?: string; repeatCount?: number };

/**
 * D-startcard1: the card's press. The held start is started again with the chosen place (no card again): the run row is made
 * with runs.where set, so the hold at start prices that place. The brain's plan for the task goes on the run as planOn does.
 */
async function startPlaced(tx: Tx, user: { id: string }, chatId: string, held: PlaceHeld, where: "local" | "server", plan?: readonly string[]): Promise<ChatResult> {
  let out: ChatResult;
  if (held.kind === "training") out = await startTraining(tx, user, chatId, { ...held.input, where });
  else {
    const start = await startSubagentRun(tx, user, chatId, held.subagentId, held.order, held.keepRunId, held.action, undefined, { where });
    if (start && held.repeatCount) await applyRepeatCount(tx, user, start.run_id, held.repeatCount);
    out = start ? { start } : {};
  }
  const runId = out.start?.run_id;
  if (runId && plan?.length) {
    const [r] = await tx.select({ ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).for("update");
    if (r) await tx.update(runs).set({ loopState: { ...(r.ls ?? {}), plan: plan.slice(0, 8), planDone: 0 } }).where(eq(runs.id, runId));
  }
  return out;
}

/**
 * D-startcard1: the chat-start card's answer, pressed or typed (D-startcard3). The card row is locked (a double press waits, then
 * finds it picked); the place must be one the card drew on (never one it drew off for credits); the held start is taken once
 * and started there. A start that is refused (credits, a slot) throws: the caller's transaction rolls back, the take with it,
 * so the hold (start_holds) stays and the card stays open for another press.
 */
async function pickPlace(tx: Tx, user: { id: string }, c: string, messageId: string, a: { where: "local" | "server"; remember?: true }): Promise<ChatResult> {
  const [m] = await tx.select({ card: messages.card }).from(messages).where(and(eq(messages.id, messageId), eq(messages.chatId, c))).for("update").limit(1);
  const d = (m?.card as { data?: WhereCardData } | undefined)?.data;
  const part = d?.where;
  if (!part || part.picked || part.closed) return { error: START_CARD_TERMS.closed };
  if (part.off?.includes(a.where) || !d?.buttons?.some((b) => b.action?.type === "where_pick" && b.action.where === a.where)) return { error: "Invalid action." };
  const taken = await takePlace(tx, user.id, c, messageId);
  if (!taken) {
    await tx.execute(sql`update messages set card = jsonb_set(card, '{data,where,closed}', 'true'::jsonb) where id = ${messageId}`);
    return { error: START_CARD_TERMS.closed };
  }
  const out = await tx.transaction(async (sp) => {
    if (a.remember) await setDefaultWhere(sp, user.id, a.where);
    await sp.execute(sql`update messages set card = jsonb_set(card, '{data,where}', (card->'data'->'where') || ${JSON.stringify({ picked: a.where, ...(a.remember ? { remembered: true } : {}) })}::jsonb) where id = ${messageId}`);
    await auditAs(sp, who(user), "run.where_pick", messageId, `${a.where}${a.remember ? " · remembered" : ""}`);
    return startPlaced(sp, user, c, taken.start as PlaceHeld, a.where, taken.plan);
  });
  return { ...out, ...(out.start ? {} : out.error ? {} : { status: a.remember ? START_CARD_TERMS.remembered : START_CARD_TERMS.picked(a.where) }) };
}

type WhereCardData = { where?: { off?: string[]; picked?: string; closed?: boolean }; buttons?: { label?: string; action?: { type?: string; where?: string } }[] };

/** Thrown inside the typed answer's transaction to roll back its writes (the user's words) when the pick is refused. */
class TypedPickRefused extends Error {
  constructor(readonly result: ChatResult) { super("typed pick refused"); }
}

/**
 * D-startcard3 (SHORTCUTS 414 closed): typed words while the chat-start card waits. A short answer that plainly picks a place
 * ("my chrome", "use chrome", "live browser", "live", "cloud", the card's own labels; any letter case: shared typedPlace) is the
 * card's answer: the words are kept as the user's message and pickPlace runs, as the press does (same checks; "Remember my
 * choice" is a tick on the card only). "stop" / "cancel" drop the held start and say so in one line. Anything else: null (the
 * words go to the brain as before). A refused pick writes nothing (the order box gets its words back with the reason).
 */
async function typedPlaceAnswer(w: Where, text: string, msgId: string): Promise<ChatResult | null> {
  try {
    return await withRequestUser(async (tx, user) => {
      const c = await chatFor(tx, user, w);
      const hold = await openHoldOf(tx, { userId: user.id, chatId: c });
      if (!hold) return null;
      const [m] = await tx.select({ card: messages.card }).from(messages).where(and(eq(messages.id, hold.messageId), eq(messages.chatId, c))).limit(1);
      const d = (m?.card as { data?: WhereCardData } | undefined)?.data;
      if (!d?.where || d.where.picked || d.where.closed) return null;
      const buttons = (d.buttons ?? []).flatMap((b) => (b.action?.type === "where_pick" && (b.action.where === "local" || b.action.where === "server") && b.label ? [{ label: b.label, where: b.action.where as "local" | "server" }] : []));
      const said = typedPlace(text, buttons);
      if (!said) return null;
      if (!(await claimEvent(tx, c, `w:${msgId}`))) return { chatId: c }; // a resubmit of the same words: done already
      await appendCard(tx, user.id, "user", textCard(text), { chatId: c, id: msgId });
      if (said === "stop") {
        await dropPlace(tx, user.id, c);
        await tx.execute(sql`update messages set card = jsonb_set(card, '{data,where,closed}', 'true'::jsonb) where id = ${hold.messageId}`);
        await appendCard(tx, user.id, "assistant", textCard(START_CARD_TERMS.dropped), { chatId: c, by: "code" });
        await auditAs(tx, who(user), "run.where_drop", hold.messageId, "typed");
        return { chatId: c, status: START_CARD_TERMS.dropped };
      }
      if (d.where.off?.includes(said)) throw new TypedPickRefused({ error: START_CARD_TERMS.lowBalance(said) });
      const r = await pickPlace(tx, user, c, hold.messageId, { where: said });
      if (r.error) throw new TypedPickRefused({ error: r.error });
      return { ...r, chatId: c };
    });
  } catch (e) {
    if (e instanceof TypedPickRefused) return e.result;
    if (e instanceof ChatNotFound) return null; // controlChat says so in the usual way
    throw e;
  }
}

type TrainInput = {
  taskText: string;
  /**
   * Live run 10 (article-open-l4): the user's OWN order words when `taskText` is the router's rewording. The start site is
   * read from these (a URL, a site name, the site resolver), never from words the router added ("channel" -> a video site).
   */
  own?: string; agentId?: string; startUrl?: string; guide?: { text: string; fileName: string };
  /** "demo" = "i will show you" (F-03 b): the user does the task, the extension records it. Default training. */
  mode?: "training" | "demo";
  /** M3 C1: explorer context of a follow-up (the earlier goal, summary and recent messages of this chat; lib/memory chatContext, M5 C2). */
  context?: string;
  /** M3 C1: a follow-up on the site the chat works on: the extension uses the open tab (no start_url, no second tab). */
  followUp?: boolean;
  /** D-core2-2e: a re-learn of this skill (subagent id): its old steps become the run's guide (relearnGuideOf). */
  relearn?: string;
  /** D-rev28: the order's action (ROUTE_ACTIONS), stored on the run at creation; carried by a held start. */
  orderAction?: string;
  /** EXT: an extend run: the saved skill's steps first, then the extra (engine/extend.ts beginExtend). The count is checked by the caller. */
  extend?: { extendOf: string; repeatCount?: number };
  /** Audit cause of the run start: "code" = a re-learn that was due or a held start resumed; default "user". */
  startedBy?: "user" | "code";
  /** D-startcard1: the place the chat-start card's press chose (no card again); absent = ask or tell now (placeStart). */
  where?: "local" | "server";
};

/**
 * #6 loop over a list: the list card for a picked skill and a named sheet ("upload": the sheet is not attached yet: one line).
 * offerList parses the sheet, checks the cap and maps the columns (the model sees headers and value names only); a refusal is
 * one plain line. The card carries the list id only; its rows, counts and map are facts read from the DB.
 */
async function offerListCard(
  tx: Tx, user: { id: string }, chatId: string, skill: { id: string; name: string }, each: { fileId: string } | "upload",
  o: { orderText: string; sessionId?: string },
): Promise<void> {
  if (each === "upload") {
    await appendCard(tx, user.id, "assistant", textCard(LIST_TERMS.noUpload), { chatId });
    return;
  }
  const r = await offerList(tx, user, { chatId, subagentId: skill.id, fileId: each.fileId, orderText: o.orderText, ...(o.sessionId ? { sessionId: o.sessionId } : {}) });
  if (!r.ok) {
    await appendCard(tx, user.id, "assistant", textCard(r.why), { chatId });
    return;
  }
  await appendCard(tx, user.id, "assistant", { t: "text", v: 1, data: { markdown: LIST_TERMS.offer(skill.name.slice(0, 80), r.rows, r.fileName.slice(0, 80)), list: { listId: r.listId } } }, { chatId });
}

/**
 * EXT: posts the extend card for a picked skill whose order asks for more (route_skill `fit: extends`). The kinds of "more" and
 * the count are the checked ones (route-skill-check.ts); the card starts nothing (extend_start does, after the press).
 */
async function offerExtend(
  tx: Tx, user: { id: string }, chatId: string,
  pick: { skill: { id: string; agentId: string; name: string; repeats?: boolean } | null; action?: RouteAction; extra?: RouteExtra[]; repeatCount?: number },
  o: { taskText: string; agentId?: string },
): Promise<Awaited<ReturnType<typeof startTraining>> | null> {
  const k = { subagentId: pick.skill!.id, agentId: pick.skill!.agentId, name: pick.skill!.name, score: 0 };
  // D-fixg: "do it more times" with no count the code can read: ask for the number. A card whose main button can only refuse
  // (and whose [Just replay] ran the order once) lost the count the owner said.
  if (pick.extra?.includes("repeat") && pick.repeatCount === undefined) {
    await appendCard(tx, user.id, "assistant", textCard(EXTEND_TERMS.askCountAgain(REPEAT_MAX)), { chatId });
    return null;
  }
  const start = await startOf(tx, k.subagentId);
  // D-fixg: free mode starts the extend run at once, with no card (the same start the card's [Use skill + learn the extra] does).
  if (await freeMode(tx, user.id) && (await canExtend(tx, k.subagentId, pick.repeatCount)).ok) {
    return startTraining(tx, user, chatId, {
      taskText: o.taskText, agentId: o.agentId, startUrl: start.startUrl, ...(pick.action ? { orderAction: pick.action } : {}),
      extend: { extendOf: k.subagentId, ...(pick.repeatCount !== undefined ? { repeatCount: pick.repeatCount } : {}) },
    });
  }
  await appendCard(tx, user.id, "assistant", extendCard(k, {
    taskText: o.taskText, ...(o.agentId ? { agentId: o.agentId } : {}), ...start,
    ...(pick.action ? { orderAction: pick.action } : {}), extra: pick.extra ?? [], ...(pick.repeatCount !== undefined ? { repeatCount: pick.repeatCount } : {}),
    ...(await liveSkillId(tx, k.subagentId).then((id) => (id ? { skillId: id } : {}))),
  }), { chatId });
  return null;
}

/** FIND round 2: what the ask card keeps of the model's reading (fit, kinds of "more", count, site), so [Yes] behaves as the known card does. */
const askMore = (pick: { fit?: RouteFit; extra?: RouteExtra[]; repeatCount?: number; site?: string | null }) => ({
  ...(pick.fit ? { fit: pick.fit } : {}), ...(pick.extra ? { extra: pick.extra } : {}),
  ...(pick.repeatCount !== undefined ? { repeatCount: pick.repeatCount } : {}), ...(pick.site ? { site: pick.site } : {}),
});

/** D-fixg: the known card carries the count the router read (2 or more), so [run it] never loses it. */
const countOf = (pick: { repeatCount?: number }) => (pick.repeatCount !== undefined && pick.repeatCount > 1 ? { repeatCount: pick.repeatCount } : {});

/** D-fixg: the skill's live recipe declares a loop (`repeat`): its replay reads the count from `session.repeat_count`. */
async function skillLoops(tx: Tx, subagentId: string): Promise<boolean> {
  const [live] = await tx.select({ id: skills.id }).from(skills)
    .where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved"), isNotNull(skills.kmsSignature))).orderBy(desc(skills.version)).limit(1);
  if (!live) return false;
  return tx.transaction(async (sp) => !!(await loadVerifiedSkill(sp, live.id)).recipe.repeat).catch(() => false);
}

/** D-fixg: a replay of a skill that already loops gets the order's count as the run's value (the loop reads `session.repeat_count`). */
async function applyRepeatCount(tx: Tx, user: { id: string }, runId: string, count: number): Promise<void> {
  const c = repeatCountOf(String(count));
  if (c.ok) await putRunValue(tx, { userId: user.id, runId, name: REPEAT_COUNT_NAME, value: String(c.count), source: "order", label: "How many times" });
}

/** CORE3-VALS: the skill's own start page, for the known card's [learn again] (learning starts on the skill's site and page). */
async function startOf(tx: Tx, subagentId: string): Promise<{ startUrl?: string }> {
  const url = await subagentStartUrl(tx, subagentId);
  return url && URL.canParse(url) && /^https?:$/.test(new URL(url).protocol) ? { startUrl: url } : {};
}

/** CORE3-VALS: a run started in this chat, so its open "I know this one" cards are over (buttons hidden). */
async function knownClosed(tx: Tx, messageId: string | undefined): Promise<boolean> {
  if (!messageId) return false;
  const [m] = await tx.select({ closed: sql<boolean>`coalesce((${messages.card}->'data'->'known'->>'closed')::boolean, false)` }).from(messages).where(eq(messages.id, messageId)).limit(1);
  return !!m?.closed;
}
const OFFER_CLOSED = "This offer is closed: a run already started from it.";

async function closeKnownCards(tx: Tx, chatId: string): Promise<void> {
  await tx.execute(sql`update messages set card = jsonb_set(card, '{data,known,closed}', 'true'::jsonb)
    where chat_id = ${chatId} and card->'data'->'known' is not null and card->'data'->'known'->'closed' is null`);
  await closePickCards(tx, chatId); // FIND: the ask card is the same kind of offer
  // EXT: the extend card is the same kind of offer: once a run started here it is over (a second press is refused).
  await tx.execute(sql`update messages set card = jsonb_set(card, '{data,extend,closed}', 'true'::jsonb)
    where chat_id = ${chatId} and card->'data'->'extend' is not null and card->'data'->'extend'->'closed' is null`);
}

/**
 * D-97 (replaces D-56 / D-90): a training start held for a new site's rule confirm, keyed by user + host
 * (lib/held-start.ts). The `rule_save` / `confirm_rule` handler of the same chat continues it by itself once the rule
 * is confirmed (not `stop`): the confirm stays the user's decision, only the second "start training" press is gone.
 */
/** A start page on http(s)://localhost (not the app itself) outside production: the dev simulator. */
function localStart(url: string): boolean {
  if (process.env.NODE_ENV === "production") return false;
  try {
    const u = new URL(url);
    return u.hostname === "localhost" && (u.protocol === "http:" || u.protocol === "https:") && u.host !== new URL(process.env.APP_URL ?? "http://x").host;
  } catch {
    return false;
  }
}

/**
 * The first http(s) address written in the order ("… on http://localhost:4000/login: …"), when it is a start page this
 * app may use (a public host, or the dev simulator). A card without a start page ("teach a new one") lost it before.
 */
function urlInOrder(text: string): string | undefined {
  const raw = /\bhttps?:\/\/[^\s"'<>()]+/i.exec(text)?.[0]?.replace(/[.,:;!?]+$/, "");
  if (!raw || !URL.canParse(raw)) return undefined;
  return localStart(raw) || cleanHost(new URL(raw).hostname) ? raw.slice(0, 500) : undefined;
}

/** The words a training start's site is read from: the user's own order when the router reworded it. */
const siteWords = (t: { taskText: string; own?: string }): string => t.own ?? t.taskText;

const PENDING_MS = 30 * 60_000;

/** After a confirmed rule for `host`: run the start held for it in this chat, once. null = nothing held. */
async function resumeHeldStart(tx: Tx, user: { id: string }, chatId: string, host: string): Promise<ChatResult | null> {
  const held = takeHeldStart(user.id, host, chatId); // once: a second confirm does not start a second run
  return held ? startTraining(tx, user, chatId, { ...(held.input as TrainInput), startedBy: "code" }) : null;
}

/** missing_data item keys of the site question (not session values: never stored, only checked as a site). */
const SITE_PICK = "site_pick";
const SITE_KEY = "site_address";

/**
 * A training start that waits for its site (no host known yet), per user + chat, in server memory with the order text
 * so far (follow-up replies are added to it), the options shown and how many replies named no site.
 */
// shortcut: the site question lives in server memory per user + chat (lost on restart) — upgrade: keep it in the chat thread's state (SHORTCUTS 207)
type SiteAsk = { input: TrainInput; at: number; options: SiteCandidate[]; misses: number };
const gs = globalThis as unknown as { orcheshSiteAsks?: Map<string, SiteAsk> };
const siteAsks = (gs.orcheshSiteAsks ??= new Map());
const askKey = (userId: string, chatId: string) => `${userId}|${chatId}`;
const openAsk = (userId: string, chatId: string): SiteAsk | null => {
  const a = siteAsks.get(askKey(userId, chatId));
  return a && a.at + PENDING_MS >= Date.now() ? a : null;
};
const optionLabel = (c: SiteCandidate) => `${c.name} — ${c.host}${c.allowed ? " (allowed)" : ""}`.slice(0, 80);

/** Hosts of the user's confirmed allow rules (context for the site resolver; host names only). */
async function allowedHosts(tx: Tx): Promise<string[]> {
  const rows = await tx.selectDistinct({ domain: rules.domain }).from(rules).where(and(eq(rules.verdict, "allow"), isNotNull(rules.approvedAt)));
  return rows.map((r) => r.domain.toLowerCase()).filter((d) => d !== "localhost" && !isGovHost(d)).slice(0, 40);
}

/**
 * Where should this training run? One resolver call (order text so far + the reply, the user's allowed hosts):
 * one sure site -> "Opening <name> (<host>)" and the normal start (site check, rule card for a new site, held start);
 * else ONE card with up to 3 site buttons (allowed ones first) and an "another site" field. A follow-up that names no
 * site is added to the order and the card is not repeated.
 */
async function pickSite(tx: Tx, user: { id: string }, chatId: string, t: TrainInput, reply?: string): Promise<ChatResult> {
  const key = askKey(user.id, chatId);
  const before = openAsk(user.id, chatId);
  const input = reply ? { ...t, taskText: `${t.taskText} — ${reply}`.slice(0, 500), ...(t.own ? { own: `${t.own} — ${reply}`.slice(0, 500) } : {}) } : t;
  const cands = await siteCandidates(tx, { userId: user.id }, siteWords(input), await allowedHosts(tx));
  const sure = sureSite(cands);
  if (sure) {
    siteAsks.delete(key);
    await appendCard(tx, user.id, "assistant", textCard(`Opening ${sure.name} (${sure.host}) for this order.`), { chatId });
    return startTraining(tx, user, chatId, { ...input, startUrl: sure.url });
  }
  const misses = (before?.misses ?? 0) + (cands.length ? 0 : 1);
  const same = !!before && cands.length > 0 && cands.length === before.options.length && cands.every((c, i) => c.host === before.options[i]?.host);
  const options = cands.length ? cands : (before?.options ?? []);
  siteAsks.set(key, { input, at: Date.now(), options, misses });
  if (reply && (same || !cands.length)) {
    const msg = !cands.length && misses >= 2
      ? "I could not find that site. Paste its web address (for example https://mail.google.com)."
      : options.length ? "Pick one of the sites on the card above, or type another site's name." : "Type the site's name (for example gmail) or paste its address.";
    await appendCard(tx, user.id, "assistant", textCard(msg), { chatId });
    return { status: msg };
  }
  const items: MissingDataData["items"] = options.length
    ? [
      { key: SITE_PICK, label: "Where should I do this?", type: "choice", choices: options.map(optionLabel) },
      { key: SITE_KEY, label: "Another site: type its name or paste its address", type: "text" },
    ]
    : [{ key: SITE_KEY, label: "Which website is this for? Type its name or paste its address.", type: "text" }];
  await appendCard(tx, user.id, "assistant", { t: "missing_data", v: 1, data: { items } }, { chatId });
  return { status: options.length ? "Where should I do this? Pick a site on the card." : "Which website is this for? Type its name or paste its address." };
}

/**
 * A reply (order box or the card) while a training start waits for its site: the card's option label, the brain's
 * `answer {option}` (1-based; CORE2-2 phase 2: no ordinal word list), an option's name or host in the reply, or an
 * address; else the resolver with the order so far. null when nothing waits in this chat. A reply that looks like
 * personal data is not sent to the AI.
 */
async function answerSite(tx: Tx, user: { id: string }, chatId: string, reply: string, option?: number): Promise<ChatResult | null> {
  const ask = openAsk(user.id, chatId);
  if (!ask) return null;
  const r = reply.trim().slice(0, 300);
  const low = r.toLowerCase();
  const opt = ask.options.find((o) => optionLabel(o) === r)
    ?? (option !== undefined ? ask.options[option - 1] : undefined)
    ?? ask.options.find((o) => {
      const n = o.name.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
      return low.includes(o.host) || (n.length >= 2 && new RegExp(`\\b${n}\\b`).test(low));
    });
  const host = opt ? null : extractHosts(r)[0];
  const typed = host ? checkSiteUrl(/^https:\/\//i.test(r) && URL.canParse(r) ? r : `https://${host}/`) : null;
  if (opt || typed) {
    siteAsks.delete(askKey(user.id, chatId));
    await appendCard(tx, user.id, "user", textCard(opt ? opt.name : typed!.host), { chatId });
    return startTraining(tx, user, chatId, { ...ask.input, startUrl: opt ? opt.url : typed!.url });
  }
  if (scanPii([r]).length) {
    await appendCard(tx, user.id, "user", textCard("(Reply not kept: it looked like personal data.)"), { chatId });
    const msg = "Type the site's name (for example gmail) or paste its address.";
    await appendCard(tx, user.id, "assistant", textCard(msg), { chatId });
    return { status: msg };
  }
  await appendCard(tx, user.id, "user", textCard(r), { chatId });
  return pickSite(tx, user, chatId, ask.input, r);
}

/**
 * `teach_start` (F-02, TRAINING_LOOP §2): site check first (new site → rule_confirm, A-88), then startTrainingRun
 * (or startDemoRun for "i will show you"), a run_progress card, and the extension `start` message for the client.
 * Start page: the card's, else a URL in the order, else the confirmed site the order names ("order on shopkart ...").
 */
async function startTraining(tx: Tx, user: { id: string }, chatId: string, t: TrainInput): Promise<ChatResult> {
  const demo = t.mode === "demo";
  // Round 2 (MED-2): a skill merged into another is retired. No re-learn and no extend of it (its next version would come back).
  for (const id of [t.relearn, t.extend?.extendOf]) {
    if (!id) continue;
    const [m] = await tx.select({ into: subagents.mergedInto }).from(subagents).where(eq(subagents.id, id)).for("share").limit(1);
    if (m?.into) throw new RunError("not_found", FIND_TERMS.gone);
  }
  const words = siteWords(t);
  const named = extractHosts(words)[0] ?? null;
  const startUrl = t.startUrl ?? urlInOrder(words) ?? (named ? `https://${named}/` : await guessStartUrl(tx, words));
  if (!startUrl) {
    // No address and no allowed site named: rank sites (resolver + the user's allowed sites); open the sure one, else
    // ONE options card. The same order again while its card is open: no second card.
    const open = openAsk(user.id, chatId);
    if (open && open.input.taskText.startsWith(t.taskText)) {
      const msg = "Pick a site on the card above, or type its name.";
      await appendCard(tx, user.id, "assistant", textCard(msg), { chatId });
      return { status: msg };
    }
    return pickSite(tx, user, chatId, t);
  }
  // The simulator on localhost is always on the allow-list outside production (allowlist route, engine `checkStart`);
  // `cleanHost` refuses localhost, which dropped the start page, so the run began with no tab.
  const local = !!startUrl && localStart(startUrl);
  const host = local ? "localhost" : startUrl ? cleanHost(new URL(startUrl).hostname) : null;
  const free = await freeMode(tx, user.id); // D-free: one switch (lib/policy.ts)
  if (host && !local) {
    if (isGovHost(host)) {
      // R11: no AI typing on a government portal while the switch is off. "i will show you" (the user types) is fine.
      if (!demo && modeForHosts([host], zRunMode.enum.training) !== zRunMode.enum.training) {
        const msg = `${host} is a government portal and government automation is off (R11): training cannot type there. Do this order yourself on ${host}.`;
        await appendCard(tx, user.id, "assistant", textCard(msg), { chatId });
        return { error: msg };
      }
    } else {
      const rule = await hostRule(tx, host);
      if (rule.kind === "stop") {
        await appendCard(tx, user.id, "assistant", errorCard("RULE_STOP", `The site rule for ${host} is stop. Change it in Settings → Site rules.`), { chatId });
        return { error: `The site rule for ${host} is stop.` };
      }
      if ((rule.kind === "proposal" || rule.kind === "none") && free && (await autoAllowSite(tx, user, host))) {
        // D-free (R5): the allow rule is confirmed by code: no card, no hold. A stop / "you do it" rule of the owner never gets here.
      } else if (rule.kind === "proposal" || rule.kind === "none") {
        // A2: ONE rule card per site and chat for a repeat click on the same "start training" (same task, seconds apart).
        // D-118: a new order for the same undecided site gets the card again below it, so the newest card is the one
        // to use. The start held is the newest one; an older card then says "saved already" (ruleIsConfirmed).
        const open = sameStartAgain(heldStart(user.id, host, chatId), t.taskText);
        holdStart(user.id, host, chatId, t);
        if (open) {
          const msg = `${host} is a new site. Choose on its card above; after allow, ${demo ? "the recording" : "training"} starts.`;
          await appendCard(tx, user.id, "assistant", textCard(msg), { chatId });
          return { status: msg };
        }
        const what = demo ? "the recording" : "training";
        if (rule.kind === "proposal") {
          await appendCard(tx, user.id, "assistant", textCard(`${host} is a new site. Choose on the card below; after allow, ${what} opens ${host}.`), { chatId });
          await appendCard(tx, user.id, "assistant", await ruleCardAgain(tx, rule.row, undefined, true), { chatId });
          return { status: `Choose a rule for ${host}. ${demo ? "The recording" : "Training"} then starts by itself.` };
        }
        await appendCard(tx, user.id, "assistant", textCard(`${host} is a new site. I am reading its terms; then choose on the ${host} card. After allow, ${what} opens ${host}.`), { chatId });
        return { status: `Reading the terms of ${host}.`, checking: [host] };
      }
    }
  }
  // D-startcard1: where the run's browser is. The card "How should I do this?" asks (the start is held until its press: no run,
  // no hold yet) or one line tells; "i will show you" (demo) records in the user's own Chrome.
  let where: "local" | "server" = t.where ?? "local";
  if (!t.where && !demo) {
    const p = await placeStart(tx, user, chatId, { subagentId: t.relearn ?? t.extend?.extendOf ?? null, order: t.taskText, start: { kind: "training", input: t } satisfies PlaceHeld });
    if ("held" in p) return { status: p.held.status };
    where = p.where;
  }
  const session = await sessionHere(tx, user, chatId);
  const input = { sessionId: session.id, chatId, goal: t.taskText, agentId: t.agentId, startUrl: host ? startUrl : undefined };
  const guideText = [t.context, t.guide?.text].filter(Boolean).join("\n\n") || undefined;
  const { runId } = demo ? await startDemoRun(tx, user, input) : await startTrainingRun(tx, user, { ...input, guideText, where, ...(t.startedBy ? { startedBy: t.startedBy } : {}) });
  await closeKnownCards(tx, chatId);
  await rememberTask(tx, user, chatId, runId, t.taskText, local && startUrl ? new URL(startUrl).origin : host);
  // D-rev28: every run keeps its order's action from creation (a re-learn: the skill's own action).
  await setOrderAction(tx, runId, t.orderAction ?? (t.relearn ? await skillOrderAction(tx, t.relearn) : null));
  // CORE2-5 R-6: the chat's first learning run sets the chat's agent when the order named one.
  if (t.agentId && !(await chatAgentSkill(tx, chatId))?.agentId) await setChatAgentSkill(tx, chatId, { agentId: t.agentId });
  // CORE2-1 (V-1, V-2): the run's values are its own. Training reads them from this order or asks; another order's
  // value is never typed ("husn song" bug): it belongs to that order's run.
  await scopeRunValues(tx, { sessionId: session.id, runId, keepRunId: null, chatId }); // CORE2-1b: + the chat's waiting values
  // CORE3-VALS: the order's own values (contact, message, count, search term) are saved before step 1, not one by one when
  // the explorer happens to name them. An AI failure leaves the run as it was (the explorer still asks for a missing one).
  if (!demo && !t.relearn) { // a re-learn fills its values through the skill's own items
    const proposed = await proposeFromOrder(tx, { userId: user.id, sessionId: session.id, runId }, t.taskText);
    await noteValueRoles(tx, runId, proposed); // owner 15 Dec: who each value is (names and roles only): decide() keeps the message out of a search box
    for (const x of proposed) {
      await appendCard(tx, user.id, "assistant", textCard(`Used “${x.quote}” from your order as ${x.label}.`), { chatId });
    }
    // FIND (layer 1): an extend order is a phrasing of the skill it extends (kind "extends": the model still reads it).
    if (t.extend) {
      const [live] = await tx.select({ id: skills.id }).from(skills).where(and(eq(skills.subagentId, t.extend.extendOf), eq(skills.status, "approved"))).limit(1);
      const items = live ? await skillValueItems(tx, live.id) : [];
      await tx.transaction((sp) => notePhrasing(sp, { userId: user.id, subagentId: t.extend!.extendOf, runId, order: t.taskText, quotes: proposed.map((f) => ({ name: f.name, quote: f.quote })), items, fit: "extends" })).catch(() => null);
    }
  }
  // EXT: after the values are filled (as the re-learn does): the plan of the saved steps, the loop, the explorer's guide.
  if (t.extend && !demo) await beginExtend(tx, user, runId, t.extend);
  if (t.guide) await putSessionText(tx, user, { sessionId: session.id, name: "file.guide", fileName: t.guide.fileName, text: t.guide.text });
  if (t.relearn && !demo) {
    // D-core2-2e: after the run's values are scoped, so they are masked out of the old intents (R2).
    const old = await relearnGuideOf(tx, t.relearn, runId);
    await updateTraining(tx, runId, (tr) => {
      tr.relearnOf = t.relearn; // D-rev25 (3): a save is the next version of that skill
      if (old) tr.guide = [tr.guide, old].filter(Boolean).join("\n\n").slice(0, 4000);
    });
  }
  // D-goal1 (two-part skills): a saved goal of this order's kind with no way on this host yet: the run learns only the site
  // way, with the goal's site-free outline as a labelled hint (lib/skills/goal.ts). A re-learn or an extend has its own skill.
  if (!demo && !t.relearn && !t.extend) await attachGoalHint(tx, { runId, action: t.orderAction, host, order: t.taskText });
  await auditAs(tx, who(user), "run.create", runId, `session ${session.id} · ${demo ? "demo" : "training"}${t.guide ? " · guide" : ""}`);
  await appendCard(tx, user.id, "assistant", { t: "run_progress", v: 1, data: { runId } }, { chatId });
  const hint = await chatTab(tx, chatId);
  return {
    start: {
      run_id: runId, mode: demo ? "demo" : "training", title: clip(t.taskText, 80), where,
      // M3 C1: a follow-up works in the site's open tab (a chat app in a second tab says "open in another window").
      // CORE2-5 A4: the chat's kept tab (chat_task_state.tab_id, from its last run's pin) is the extension's first choice.
      ...(host && startUrl && !t.followUp ? { start_url: startUrl } : {}),
      // CORE2-5 phase 2: an order for another site (a start page is sent) opens its own tab; the chat's tab stays.
      ...(hint !== null && !(host && startUrl && !t.followUp) ? { tab_hint: hint } : {}),
      ...(t.agentId ? { who: await agentPalette(tx, t.agentId) } : {}),
    },
  };
}

/** "Approve and hand over for submit" (field_review): same checks as the run review page (R1: the user submits). */
async function confirmFieldReview(tx: Tx, user: { id: string }, runId: string) {
  const [locked] = await tx.select({ status: runs.status, skillId: runs.skillId }).from(runs).where(eq(runs.id, runId)).for("update");
  if (!locked) throw new ReviewError("Run not found.");
  // D-152: a learning run has no saved skill (no review page): its button says the user pressed Send, so the run goes on.
  if (!locked.skillId) {
    const run = await userSubmitted(tx, runId);
    if (!run) throw new ReviewError(`This run is ${locked.status.replaceAll("_", " ")}, not waiting for your check.`);
    await auditAs(tx, who(user), "run.continue", runId, "user submitted");
    return run;
  }
  if (locked.status !== zRunStatus.enum.ready_to_submit) throw new ReviewError(`This run is ${locked.status.replaceAll("_", " ")}, not ready to submit.`);
  const review = await loadReview(tx, runId);
  if (review.summary.failing > 0) throw new ReviewError("Fix the failing values in the session first.");
  await auditAs(tx, who(user), "run.review.approve", runId, `${review.summary.filled}/${review.summary.total} filled`);
  return controlRun(tx, who(user), runId, "resume");
}

/** A3: the rule row is confirmed already (an old card clicked again). */
async function ruleIsConfirmed(tx: Tx, r: { id: string }): Promise<boolean> {
  const [row] = await tx.select({ at: rules.approvedAt, review: rules.reviewNeeded }).from(rules).where(eq(rules.id, r.id)).limit(1);
  return !!row?.at && !row.review;
}

/** A3: words after a rule card with no start held for it: a run that waited goes on; else nothing starts by itself. */
const ruleSavedWords = (moved: boolean, verdict: string) =>
  verdict === "stop" ? "Rule saved." : moved ? "Rule saved. The run goes on." : "Rule saved. Press start training.";

/**
 * The extension did not take a run the chat just started (no extension, not paired, refused: `startInExtension`
 * ok false). Such a run can never connect, so it ends here as failed, with an error card that says why. Only a run
 * that is still queued with no step is ended (a resumed or connected run is left alone).
 */
export async function endUnstartedRun(input: unknown): Promise<ChatResult> {
  const p = z.strictObject({ runId: zId, why: z.string().trim().min(1).max(200) }).safeParse(input);
  if (!p.success) return { error: "Invalid run." };
  const ended = await withRequestUser(async (tx, user) => {
    const [r] = await tx.select({ status: runs.status, sessionId: runs.sessionId }).from(runs).where(eq(runs.id, p.data.runId)).for("update");
    if (!r || r.status !== zRunStatus.enum.queued) return null;
    const [step] = await tx.select({ id: runSteps.id }).from(runSteps).where(eq(runSteps.runId, p.data.runId)).limit(1);
    if (step) return null;
    const run = await transition(tx, p.data.runId, zRunStatus.enum.failed);
    await auditAs(tx, who(user), "run.fail", run.id, "the extension did not take the run");
    const chatId = (await chatOfRun(tx, run.id)) ?? (await chatOf(tx, user.id, r.sessionId)); // M6 E4: the run's own chat
    await appendCard(tx, user.id, "assistant", errorCard("UNKNOWN", `The run did not start and is ended: ${p.data.why.charAt(0).toLowerCase()}${p.data.why.slice(1)}`.slice(0, 200), { runId: run.id }), { chatId });
    return run;
  });
  if (ended) runStatusChanged(ended.id, ended.status);
  return paths({});
}

// ── uploads ────────────────────────────────────────────────────────────────

/**
 * The session a chat upload goes into ("attach file" in the order box, files of a `missing_data` card): the run's
 * session, the session named by the client, or the user's default session (loop 11.2). The client then posts the file
 * to POST /api/sessions/:id/files.
 */
/**
 * D-fetchflow1: the panel's retry chip on a failed connector read. Runs the same read again through the same path as
 * the brain's call (useConnector: connected app, input checked again, value names only), in the same chat and work
 * session, and posts its card there like the first try. Only the user's own failed fetch, within 15 minutes.
 */
export async function retryFetch(input: unknown): Promise<ChatResult> {
  const p = z.strictObject({ fetchId: z.string().regex(/^[A-Za-z0-9_-]{6,64}$/) }).safeParse(input ?? {});
  if (!p.success) return { error: "Invalid action." };
  return withRequestUser(async (tx, user) => {
    const rec = fetchBus().retryOf(user.id, p.data.fetchId);
    if (!rec) return { error: FETCH_FLOW_TERMS.retryGone };
    const deps = { ...connectorDeps(tx, user.id, { chatId: rec.chatId, sessionId: rec.sessionId, runId: rec.runId ?? null }), fetchFlow: fetchSinkFor(user.id, { retryOf: p.data.fetchId }) };
    const r = await useConnector(deps, { tool: rec.tool, input: rec.input });
    if (!r.ok) return { error: r.note.replace(/^\(|\)$/g, "") };
    await appendCard(tx, user.id, "assistant", r.card, { chatId: rec.chatId, by: "code" });
    await auditAs(tx, who(user), r.asked ? "connector.ask" : "connector.use", rec.tool.slice(0, 200), r.stored.map((x) => x.name).join(" ").slice(0, 500));
    return paths({ status: FETCH_FLOW_TERMS.done });
  });
}

export async function uploadSession(input: unknown): Promise<{ sessionId?: string; chatId?: string; error?: string }> {
  const p = z.strictObject({ sessionId: zId.optional(), runId: zId.optional(), chatId: zId.optional() }).safeParse(input ?? {});
  if (!p.success) return { error: "Invalid upload." };
  return withRequestUser(async (tx, user) => {
    if (p.data.runId) {
      const [run] = await tx.select({ sessionId: runs.sessionId }).from(runs).where(eq(runs.id, p.data.runId)).limit(1);
      if (run) return { sessionId: run.sessionId };
    }
    // Shortcut 287: the chat the file is for is made (or found) BEFORE the upload, so a file attached before a brand-new
    // chat has an id still belongs to an order: it is the chat `giveOrder` will use (the same `chatFor`: the named chat,
    // else the session's chat, else the newest chat).
    let chatId: string;
    try {
      chatId = await chatFor(tx, user, { ...(p.data.chatId ? { chatId: p.data.chatId } : {}), ...(p.data.sessionId ? { sessionId: p.data.sessionId } : {}) });
    } catch (e) {
      if (e instanceof ChatNotFound) return { error: e.message };
      if (e instanceof SessionError) return { error: "This session was not found." }; // a session that is not the caller's
      throw e;
    }
    if (p.data.sessionId) return { sessionId: p.data.sessionId, chatId };
    return { sessionId: (await userSession(tx, user.id)).id, chatId };
  });
}

// ── template buttons ───────────────────────────────────────────────────────

/** Server side of every card button. `place`: the chat open on the page (`chatId`) or the session whose chat is open. */
/**
 * CORE2-2 (A10): a card button of `runId` through the controller, in the run's own chat. The button names its run;
 * when that is not the chat's run now (`other`, else an old card) the controller does not act on another run.
 */
async function runButton(runId: string, where: Where, intent: Intent, o: { id?: string; other?: () => Promise<ChatResult>; force?: string; takeOver?: true; text?: string; draft?: true } = {}): Promise<ChatResult> {
  const at = await withRequestUser(async (tx) => {
    const chatId = await chatOfRun(tx, runId);
    const [r] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)).limit(1);
    return chatId ? { chatId, run: (await chatTaskStateOf(tx, chatId))?.runId ?? null, status: r?.status } : null;
  });
  // A run with no chat (made by the API, a Prepare run) is stopped or paused by its own button as before (main).
  if (!at) return o.other ? o.other() : { error: "This task is not in a chat any more." };
  if (at.run !== runId) return o.other ? o.other() : { error: CONTROL_TERMS.oldQuestion };
  // D-rev24 (4): take over on a run paused already: no new pause, only its reason (held = take_over), as before.
  if (o.takeOver && at.status === zRunStatus.enum.paused && o.other) return o.other();
  return controlChat({ ...where, chatId: at.chatId }, () => ({ via: "button", id: o.id ?? pressId(where.messageId, `${runId}:${intent.intent}`), intent, ...(o.force ? { force: o.force } : {}), ...(o.takeOver ? { takeOver: true as const } : {}), ...(o.text ? { text: o.text } : {}), ...(o.draft ? { draft: true as const } : {}) }));
}

/**
 * Panel spec 4: the draft card's Send. Only the OPEN draft of this gate, for the page it was made for; once (one dedupe id per gate:
 * a second press, the same or another press id, runs nothing). The words AS SHOWN are sent: unchanged words go straight to the
 * approve path (the extension clicks Send; the card says "Sent to X" only once the send check passes). Edited words are saved as
 * the message value and typed again first; the press is held (draft-press.ts) and sends once the run asks again with exactly them.
 */
async function draftSend(a: Extract<TemplateAction, { type: "draft_send" }>, where: Where): Promise<ChatResult> {
  const pre = await withRequestUser(async (tx) => {
    const card = (await gateCardOf(tx, a.runId, a.gateId))?.draft;
    if (!card || card.state !== "open") return { error: CONTROL_TERMS.oldQuestion };
    if (card.pageSig !== a.pageSig) return { error: GATE_CARD_TERMS.pageChanged };
    const body = a.body ?? card.body;
    if (!body.trim()) return { error: GATE_CARD_TERMS.draftEmpty };
    const subject = card.subject !== undefined ? a.subject ?? card.subject : undefined;
    const same = body.trim() === card.body.trim() && (subject ?? "").trim() === (card.subject ?? "").trim();
    return { card, body, subject, same };
  });
  if ("error" in pre) return { error: pre.error };
  const id = `draft:${a.gateId}`;
  if (pre.same) return runButton(a.runId, where, { intent: "approve", gateId: a.gateId, pageSig: a.pageSig }, { id, draft: true });
  // Edited: save the words the user wrote (their own value, source "you"), then the run types them again (retry_step = redo).
  const saved = await withRequestUser(async (tx, user) => {
    const [r] = await tx.select({ userId: runs.userId }).from(runs).where(eq(runs.id, a.runId)).limit(1);
    if (!r || r.userId !== user.id) return false;
    await putRunValue(tx, { userId: user.id, runId: a.runId, name: pre.card.names.body, value: pre.body, source: "you" });
    if (pre.subject !== undefined && pre.card.names.subject && pre.subject.trim()) {
      await putRunValue(tx, { userId: user.id, runId: a.runId, name: pre.card.names.subject, value: pre.subject, source: "you" });
    }
    return true;
  }).catch(() => false);
  if (!saved) return { error: CONTROL_TERMS.failed };
  const r = await runButton(a.runId, where, { intent: "retry_step" }, { id });
  if (r.error) return r;
  holdDraftPress(a.runId, pre.card.names.body, pre.body, a.pressId ?? id);
  await withRequestUser((tx) => setGateCard(tx, a.runId, a.gateId, "pressed", { from: ["open"], words: { body: pre.body, ...(pre.subject !== undefined ? { subject: pre.subject } : {}) } }));
  return r;
}

/** The page the server last read of a live run's tab (training or replay), or undefined (no live engine holds the run). */
const livePage = (runId: string) => (trainingHeld(runId) ?? replayHeld(runId))?.page();

/**
 * Owner 15 Dec 2026 ("Switch it on"): the verdict for a press of a PAYMENT / DSC / EVC card's own button (user-step-press.ts). A press
 * for another page cancels the card and shows a new one for the page as it is now. Undefined: the gate has no such card (the press
 * is another card's: the caller keeps its own path).
 */
async function userStepPress(runId: string, press: UserStepPress, messageId?: string): Promise<{ error?: string; card?: true } | undefined> {
  return withRequestUser(async (tx, user) => {
    const newest = await gateCardOf(tx, runId, press.gateId);
    const card = newest?.approval;
    if (!isUserStepCard(card)) return undefined;
    // Only the card the press came from acts, and only while it is its gate's newest card (an older card of the gate is cancelled).
    if (messageId && newest!.messageId !== messageId) return { error: CONTROL_TERMS.oldQuestion };
    const [gate] = await tx.select({ id: gateEvents.id, kind: gateEvents.kind }).from(gateEvents).where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
    const page = livePage(runId);
    const v = userStepVerdict(card, press, { gate: gate ?? null, pageSig: page?.snap?.page_sig });
    if (v.ok) return { card: true as const };
    if (v.why === "away") return { error: "The FINORCH extension is not connected. Open the run's tab, then press Take control again." };
    if (v.why === "old") return { error: CONTROL_TERMS.oldQuestion };
    // Another page: this card is cancelled in place and the open gate gets a new card for the page as it is now.
    await setGateCard(tx, runId, card.gateId, "cancelled");
    const snap = page?.snap;
    if (gate && gate.id === card.gateId && snap && /^[0-9a-f]{16}$/.test(snap.page_sig)) {
      const own = scanGates(snap).gates.find((g) => g.kind === card.kind)?.elementIds ?? [];
      await writeUserStepCard(tx, {
        runId, gateId: gate.id, pageSig: snap.page_sig, kind: card.kind, site: page?.host ?? null, facts: userStepFacts(snap, card.kind, own),
        write: (c) => writeReplayCard(tx, user.id, null, c, runId),
      });
    }
    return { error: GATE_CARD_TERMS.pageChanged };
  });
}

/**
 * [Take control] on a PAYMENT / DSC / EVC card: the tab is the user's (takeOverRun through the controller: the run pauses as taken over,
 * the extension refuses every act in the tab) and the card updates in place ("The tab is yours …", [Hand back]). Nothing is pressed on
 * the page: paying, signing and verifying stay the user's own acts.
 */
async function userStepTakeControl(a: Extract<TemplateAction, { type: "gate_take_control" }>, where: Where): Promise<ChatResult> {
  const pre = await userStepPress(a.runId, { type: a.type, gateId: a.gateId, pageSig: a.pageSig }, where.messageId);
  if (!pre) return { error: CONTROL_TERMS.oldQuestion };
  if (pre.error) return { error: pre.error };
  const r = await runButton(a.runId, where, { intent: "pause" }, {
    takeOver: true, id: `take:${a.gateId}`,
    // A run paused already (the user's own pause): only its reason changes to taken over, as the run card's take over does.
    other: async () => {
      await withRequestUser((tx, user) => takeOverRun(tx, user, a.runId));
      return {};
    },
  });
  if (r.error) return r;
  const moved = await withRequestUser((tx) => setGateCard(tx, a.runId, a.gateId, "pressed", { from: ["open"] }));
  if (moved) sendToRun(a.runId, { t: "focus_tab" }); // the run's tab in front: the user does the step there
  return { ...r, status: "The tab is yours. Press Hand back on the card when you are done." };
}

/**
 * [Hand back] on a PAYMENT / DSC / EVC card the user took control from: the user's own "done" through the controller (a taken-over run:
 * resume, then the gate closes; a run handed back in the side panel already: the gate closes). The agent then reads the tab FIRST (the
 * extension's look guard, the engine's fresh look) and ticks the step only when the page shows it done; else a new card asks again.
 */
async function userStepHandBack(a: Extract<TemplateAction, { type: "gate_hand_back" }>, where: Where): Promise<ChatResult> {
  const pre = await userStepPress(a.runId, { type: a.type, gateId: a.gateId, pageSig: a.pageSig }, where.messageId);
  if (!pre) return { error: CONTROL_TERMS.oldQuestion };
  if (pre.error) return { error: pre.error };
  // In place first ("Handed back. I am reading the page …"): the page check that follows the close writes "Done" or a new card.
  if (!(await withRequestUser((tx) => setGateCard(tx, a.runId, a.gateId, "handed", { from: ["pressed"] })))) return { error: CONTROL_TERMS.oldQuestion };
  const r = await runButton(a.runId, where, { intent: "confirm_done" }, { id: `handback:${a.gateId}` });
  if (r.error) await withRequestUser((tx) => setGateCard(tx, a.runId, a.gateId, "pressed", { from: ["handed"] })); // nothing closed: the tab is still the user's
  return r.error ? r : { ...r, status: "Handed back. I am reading the page to check it." };
}

/**
 * D-cloudrun7: [Continue in my Chrome] on a DSC card met in the FINORCH live browser. The run pauses (through the controller), the
 * live browser stops, and the run moves to the user's own Chrome, where their DSC token is; the card says so in place. Nothing is
 * pressed on the page: signing stays the user's own act.
 */
async function userStepUseMyChrome(a: Extract<TemplateAction, { type: "gate_use_my_chrome" }>, where: Where): Promise<ChatResult> {
  const pre = await userStepPress(a.runId, { type: a.type, gateId: a.gateId }, where.messageId);
  if (!pre) return { error: CONTROL_TERMS.oldQuestion };
  if (pre.error) return { error: pre.error };
  if (!(await withRequestUser((tx) => setGateCard(tx, a.runId, a.gateId, "pressed", { from: ["open"] })))) return { error: CONTROL_TERMS.oldQuestion };
  const r = await runButton(a.runId, where, { intent: "pause" }, { id: `chrome:${a.gateId}` });
  if (r.error) {
    await withRequestUser((tx) => setGateCard(tx, a.runId, a.gateId, "open", { from: ["pressed"] }));
    return r;
  }
  const { handToMyChrome } = await import("@/lib/browser/live");
  await withRequestUser(async (_tx, user) => handToMyChrome(user.id, a.runId));
  return { ...r, status: GATE_CARD_TERMS.dscLiveMoved };
}

/** [Not now] on a PAYMENT / DSC / EVC card: the card says so in place; the gate stays open (the step is still the user's). Nothing is pressed. */
async function userStepNotNow(a: Extract<TemplateAction, { type: "reject_click" }>, where: Where): Promise<ChatResult | undefined> {
  const pre = await userStepPress(a.runId, { type: "reject_click", gateId: a.gateId }, where.messageId);
  if (!pre) return undefined; // not a user-step card: the approval / draft card's own "Not now"
  if (pre.error) return { error: pre.error };
  return withRequestUser(async (tx, user) => {
    const card = (await gateCardOf(tx, a.runId, a.gateId))?.approval;
    if (!(await setGateCard(tx, a.runId, a.gateId, "declined", { from: ["open"] }))) return { error: CONTROL_TERMS.oldQuestion };
    await auditAs(tx, who(user), "run.reject_click", a.runId, a.gateId);
    return { status: card ? stateLine({ approval: card }, "declined") : "Not now." };
  });
}

/**
 * CORE2-2 phase 2: the run page's buttons (pause, resume, stop, "I did it", confirm the values) as controller events.
 * The run must be its chat's current run; otherwise `notCurrent` and the run page keeps its own path (an old run, or a
 * run with no chat). The intent decides nothing alone: the controller checks it against the chat's state.
 */
const zRunControl = z.strictObject({
  runId: zId, intent: z.enum(["pause", "resume", "stop", "confirm_done", "approve", "take_over"]),
  /** D-rev24 (4): the client's id of this press (the extension's HTTP pause / stop): the same id runs once. */
  pressId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/).optional(),
});
export async function runControlEvent(input: unknown): Promise<ChatResult & { notCurrent?: true }> {
  const p = zRunControl.safeParse(input);
  if (!p.success) return { error: "Invalid action." };
  const { runId, intent, pressId: press } = p.data;
  const mine = await withRequestUser(async (tx) => {
    const chatId = await chatOfRun(tx, runId);
    const [r] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)).limit(1);
    return chatId && r ? r.status : null;
  });
  if (!mine) return { notCurrent: true };
  // D-rev24 (4): the same press again (a double press, a retried request): it ran once already; answer as before.
  if (press) {
    const id = `press:${runId}:${intent}:${press}`;
    const seen = await withRequestUser(async (tx) => (await tx.select({ e: controllerEvents.eventId }).from(controllerEvents).where(eq(controllerEvents.eventId, id)).limit(1)).length > 0);
    if (seen) return {};
  }
  // The run page's confirm is the field review only; never a click on Send from here (D-cc2: the chat's [Yes]).
  if (intent === "approve" && mine !== zRunStatus.enum.ready_to_submit) return { notCurrent: true };
  // approve here = the field-review confirm (wait:review): no gate id, so the oldCard check cannot hold an open gate.
  // D-core2-2d (A1): take over = `pause` with the reason take_over.
  return runButton(runId, {}, (intent === "take_over" ? { intent: "pause" } : { intent }) as Intent, {
    other: async () => ({ notCurrent: true }) as ChatResult,
    ...(intent === "take_over" ? { takeOver: true as const } : {}),
    ...(press ? { id: `press:${runId}:${intent}:${press}` } : {}),
  });
}

// D-rev24 (5): the side panel's entry (lib/controller/panel.ts) is not a server action: it reaches controlChat here.
setChatEntry({ controlChat: (where, ev, o) => controlChat(where, ev, o) });


export async function runAction(input: unknown, place?: unknown): Promise<ChatResult> {
  const p = zTemplateAction.safeParse(input);
  const w = zWhere.safeParse(place);
  if (!p.success || !w.success) return { error: "Invalid action." };
  const a = p.data;
  // Card ids are plain strings in the template schemas; every id this server looks up is a uuid.
  for (const [k, v] of Object.entries(a)) if (/Id$/.test(k) && typeof v === "string" && !zId.safeParse(v).success) return { error: "Invalid action." };
  if (a.type === "subagent_save" && a.place.kind === "agent" && !zId.safeParse(a.place.agentId).success) return { error: "Invalid action." };
  const sessionId = w.data?.sessionId;
  const where: Where = w.data ?? {};
  let chatId: string | undefined;
  const inChat = <T>(fn: (tx: Tx, user: { id: string }, chatId: string) => Promise<T>) =>
    withRequestUser(async (tx, user) => {
      chatId = await chatFor(tx, user, where);
      return fn(tx, user, chatId);
    });

  try {
    switch (a.type) {
      // navigation (the page usually does these itself; answered here too so every action has one server meaning)
      case "open_run": return { redirect: `/runs/${a.runId}` };
      case "open_review": return { redirect: `/runs/${a.runId}` };
      case "open_evidence": return { redirect: `/api/evidence/${a.evidenceId}` };
      case "open_settings": return { redirect: settingsHref(a.page === "keys" ? "api-key" : "sites") };
      case "check_site": return { redirect: settingsHref("sites", a.domain) };
      case "teach": return { redirect: "/" };
      case "edit_steps": return { redirect: `/runs/${a.runId}` };
      case "file_open":
      case "file_download": return { redirect: `/files?file=${encodeURIComponent(a.fileId)}` };
      case "open_draft":
      case "draft_discard": return { redirect: "/" };
      case "dismiss": return {};
      case "vault_reveal": return { error: "Values stay hidden here. Check them on the session page." };
      case "teach_upload_guide": return { error: "Give the order again: the AI learns the steps itself." };

      case "subagent_save": {
        // loop 4.2: one click saves and signs with the name on the card; the user stays in the chat (no redirect).
        const input = zSave.safeParse({ draftSkillId: a.draftSkillId, name: a.name, place: a.place });
        if (!input.success) return { error: SAVE_SUBAGENT_TERMS.invalid };
        try {
          const saved = await withRequestUser(async (tx, user) => {
            const r = await saveDraft(tx, user.id, input.data);
            // M6 E5: the chat whose run made this draft takes the subagent's name (its header and the chat list).
            const [run] = await tx.select({ id: runs.id }).from(runs).where(eq(runs.skillId, input.data.draftSkillId)).orderBy(desc(runs.createdAt)).limit(1);
            if (run) await nameChatOfRun(tx, run.id, input.data.name);
            // CORE2-5 R-6: the chat owns the saved skill (and its agent): its next matching order replays it (RN-3).
            const chat = run ? await chatOfRun(tx, run.id) : null;
            if (chat) await setChatAgentSkill(tx, chat, { subagentId: r.subagentId });
            return r;
          });
          revalidate("/agents");
          revalidate("/runs");
          return paths(saveCardResult(saved, input.data.name));
        } catch (e) {
          if (e instanceof SaveRefused) return { error: e.message };
          if (e instanceof SkillIntegrityError) return { error: SAVE_SUBAGENT_TERMS.checkFailed };
          throw e;
        }
      }

      case "subagent_update": {
        // D-fixg: [Update <skill>]: the learning run's draft is the next version of the saved skill of the same site and action.
        try {
          const saved = await withRequestUser(async (tx, user) => {
            const r = await updateFromDraft(tx, user.id, { draftSkillId: a.draftSkillId, subagentId: a.subagentId });
            const [run] = await tx.select({ id: runs.id }).from(runs).where(eq(runs.skillId, r.skillId)).orderBy(desc(runs.createdAt)).limit(1);
            if (run) await nameChatOfRun(tx, run.id, r.name);
            const chat = run ? await chatOfRun(tx, run.id) : null;
            if (chat) await setChatAgentSkill(tx, chat, { subagentId: r.subagentId });
            return r;
          });
          revalidate("/agents");
          revalidate("/runs");
          return paths({ status: SAVE_SUBAGENT_TERMS.updated(saved.name, saved.version) });
        } catch (e) {
          if (e instanceof SaveRefused) return { error: e.message };
          if (e instanceof SkillIntegrityError) return { error: SAVE_SUBAGENT_TERMS.checkFailed };
          throw e;
        }
      }

      case "start_run":
      case "run_start": {
        if (where.messageId && (await inChat((tx) => knownClosed(tx, where.messageId)))) return { error: OFFER_CLOSED };
        // D-rev24 (3, A10): [run it] is the controller's new_order for that skill (the state decides; idle: it runs).
        const order = a.type === "run_start" ? a.taskText : undefined;
        // D-fixg: a known card that carries a count (read from the STORED card, never the client): a skill that does not loop is
        // offered the extend card with that count (never a plain replay that loses it); a skill that loops replays with the count set.
        const counted = a.type === "run_start" && where.messageId ? await inChat(async (tx, user, c) => {
          const [m] = await tx.select({ card: messages.card }).from(messages).where(and(eq(messages.id, where.messageId!), eq(messages.chatId, c))).for("update").limit(1);
          const k = (m?.card as { data?: { known?: { subagentId?: string; repeatCount?: number; orderAction?: RouteAction; closed?: boolean } } } | undefined)?.data?.known;
          if (!k || k.subagentId !== a.subagentId || !k.repeatCount || k.repeatCount < 2) return null;
          if (k.closed) return { closed: true as const }; // a second press (a double click) waits on the row lock, then sees the card closed
          const [s] = await tx.select({ name: subagents.name, agentId: subagents.agentId }).from(subagents).where(eq(subagents.id, a.subagentId)).limit(1);
          if (!s) return null;
          const can = await canExtend(tx, a.subagentId, k.repeatCount);
          if (!can.ok) {
            // Only a skill that already loops replays (with the count). Any other refusal starts nothing and says why.
            if (await skillLoops(tx, a.subagentId)) return { replay: k.repeatCount };
            await appendCard(tx, user.id, "assistant", textCard(EXTEND_TERMS.cantRepeat(can.reason)), { chatId: c });
            return { refused: true as const };
          }
          await closeKnownCards(tx, c);
          await offerExtend(tx, user, c, { skill: { id: a.subagentId, agentId: s.agentId, name: s.name }, extra: ["repeat"], repeatCount: k.repeatCount, ...(k.orderAction ? { action: k.orderAction } : {}) }, { taskText: a.taskText ?? s.name });
          return { offered: true as const };
        }) : null;
        if (counted && "closed" in counted) return { error: OFFER_CLOSED };
        if (counted && ("offered" in counted || "refused" in counted)) return paths({});
        const started = await controlChat(where, () => ({
          via: "button", id: pressId(where.messageId, `${a.type}:${a.subagentId}`),
          intent: { intent: "new_order", order: (order ?? "").trim() || RUN_SAVED },
          skill: { subagentId: a.subagentId, ...(order ? { order } : {}), ...(a.type === "run_start" && a.orderAction ? { orderAction: a.orderAction } : {}), ...(counted && "replay" in counted ? { repeatCount: counted.replay } : {}) },
        }));
        return started;
      }

      case "result_feedback": {
        // loop 8.5: codes only, stored under RLS, never sent to the AI.
        const f = zRunFeedback.safeParse({ runId: a.runId, vote: a.vote, reason: a.reason });
        if (!f.success) return { error: "Invalid action." };
        await withRequestUser((tx, user) => saveRunFeedback(tx, user.id, f.data));
        return { status: FEEDBACK_TERMS.thanks };
      }

      case "run_again": {
        // D-rev24 (3, A10): [run again] on the chat's current (ended) run = the controller's retry_step (run_again,
        // with the source run's values). An older card keeps the path below.
        const old = async (): Promise<ChatResult> => paths({ start: (await inChat(async (tx, user, c) => {
          const [r] = await tx.select({ subagentId: skills.subagentId }).from(runs)
            .innerJoin(skills, eq(skills.id, runs.skillId)).where(eq(runs.id, a.runId)).limit(1);
          if (!r) throw new RunError("not_found", SKILL_MSG_TERMS.noSavedToRunAgain);
          return startSubagentRun(tx, user, c, r.subagentId, undefined, a.runId); // CORE2-1 V-4: the source run's values
        })) ?? undefined });
        return runButton(a.runId, where, { intent: "retry_step" }, { other: old });
      }

      case "continue":
        // R1 / M8 F3 + A10: the card's main button = confirm_done through the controller (the same path as "its done").
        return runButton(a.runId, where, { intent: "confirm_done" });
      case "done_anyway":
        // M8 F3: "I see no change. Continue anyway?" [yes]: the stuck step is saved as the user's (humanDone force). D-rev22
        // (4): through the controller; at any other wait it is a plain check (never a closed SUBMIT wait).
        return runButton(a.runId, where, { intent: "confirm_done" }, { force: a.stepId });

      case "open_chat": return { redirect: `/?chat=${a.chatId}` };

      case "memory_forget":
      case "memory_keep": {
        // M5 D3: the rule card's [forget] / [keep this]. RLS: only the caller's rule. Audit: id and scope only (D6).
        const done = await withRequestUser(async (tx, user) => {
          const m = a.type === "memory_forget" ? await forgetMemory(tx, a.memoryId) : await approveMemory(tx, a.memoryId);
          if (m) await auditAs(tx, who(user), a.type === "memory_forget" ? "memory.forget" : "memory.approve", a.memoryId, m.scope);
          // CORE2-2: the result is in the chat, not only in the browser: after a reload the card asks no more.
          // Kept: the card offers [forget] now; forgotten: the card is plain words.
          if (m) {
            await tx.update(messages).set({
              card: a.type === "memory_keep"
                ? sql`jsonb_set(${messages.card}, '{data,memory,ask}', '"forget"')`
                : sql`${messages.card} #- '{data,memory}'`,
            }).where(sql`${messages.card}->'data'->'memory'->>'memoryId' = ${a.memoryId}`);
          }
          return !!m;
        });
        if (!done) return { error: "That rule is not kept any more." };
        revalidate("/settings");
        return { status: a.type === "memory_forget" ? "Forgotten." : "Kept. I will follow it next time." };
      }

      case "load_retry":
      case "load_opened":
        // M3 C3: the "I can't read this page yet" card. D-rev22 (4): "I opened it" = confirm_done, "try again" =
        // retry_step at wait:stuck (stuckLoad): pageLoadAgain, and "try again" sends the run's start again.
        return runButton(a.runId, where, { intent: a.type === "load_opened" ? "confirm_done" : "retry_step" });

      case "run_pause":
      case "run_stop":
        return runButton(a.runId, where, { intent: a.type === "run_pause" ? "pause" : "stop" }, { other: async () => {
          // A run that is not the chat's run now (a parked one, an old card): its own button still controls it.
          const run = await inChat((tx, user) => controlRun(tx, who(user), a.runId, a.type === "run_pause" ? "pause" : "stop"));
          runStatusChanged(run.id, run.status);
          return paths({ status: run.status === "paused" ? "Paused." : "Stopped." });
        } });

      case "field_review_confirm": {
        // D-rev22 (4): a learning run's card says "I pressed Send" (confirm_done, the press); a saved skill's card
        // confirms the values (approve at wait:review = confirm_review, then "Click Send?").
        const mode = await inChat(async (tx) => (await tx.select({ mode: runs.mode }).from(runs).where(eq(runs.id, a.runId)).limit(1))[0]?.mode);
        return runButton(a.runId, where, mode === zRunMode.enum.training ? { intent: "confirm_done" } : { intent: "approve" });
      }

      case "take_over":
        // D-core2-2d (A1): take over = the controller's `pause` with the reason take_over (takeOverRun is its effect).
        // A run that is not its chat's run now keeps the old path (it pauses only that run).
        return runButton(a.runId, where, { intent: "pause" }, {
          takeOver: true,
          other: async () => {
            await inChat((tx, user) => takeOverRun(tx, user, a.runId));
            return paths({ status: "The run is yours now." });
          },
        });
      case "gate_input_save":
        await inChat((tx, user) => saveGateInput(tx, user, { runId: a.runId, stepNo: a.stepNo, value: a.value }));
        return paths({ status: "Saved." });
      case "focus_tab":
        await inChat((tx, user) => focusRunTab(tx, user, a.runId));
        return {};
      case "use_tab": {
        // CORE2-5 phase 2 (start path): [use this tab] re-pins a held run to the tab in front (its own `start`).
        const start = await inChat((tx, user) => useThisTabForRun(tx, user, a.runId));
        return paths({ start, status: "Using the tab in front." });
      }
      case "task_words": {
        // D-rev28: the user chose: a new task (new_order, A7) or words for the running task (steer / answer), as a press.
        // D-rev32 (2): the words are checked again as a typed order is (R2/I4): personal data or a secret runs nothing.
        if (scanPii([a.text]).length || hintHasSecret(a.text)) return { error: PII_WORDS };
        const intent: Intent = a.as === "new" ? { intent: "new_order", order: a.text }
          : a.as === "answer" ? { intent: "answer" } : { intent: "steer", hint: a.text.slice(0, 200) };
        // D-rev32 (6): [new task] after the run ended: the words are a plain order of this chat (the say path).
        const asOrder = async (): Promise<ChatResult> => {
          const d = zOrder.safeParse({ text: a.text, ...(where.chatId ? { chatId: where.chatId } : {}), ...(where.sessionId ? { sessionId: where.sessionId } : {}) });
          return d.success ? giveOrder(d.data) : { error: "Invalid action." };
        };
        // CORE3 A3: [for this task] is remembered on the run (loop_state.sameTaskOk).
        if (a.as !== "new") await inChat((tx) => rememberSameTask(tx, a.runId));
        return runButton(a.runId, where, intent, { text: a.text, ...(a.as === "new" ? { other: asOrder } : {}) });
      }

      case "say": {
        // M12 J8 (D-cc5): an ask_choice option = the user's own message, through the controller (same checks).
        // Panel feature 1: a reply chip or an option is chip words: never an approval (the server decides, not the page).
        const d = zOrder.safeParse({ text: a.text, ...(where.chatId ? { chatId: where.chatId } : {}), ...(where.sessionId ? { sessionId: where.sessionId } : {}) });
        if (!d.success) return { error: "Invalid action." };
        return orderWords(d.data, true);
      }

      case "run_retry": {
        // M12 J7: [resume] on "Back to …?": the chat's parked run goes on in this chat (no run page).
        // CORE2-2 phase 2: the [resume] is the controller's `resume` at "parked" (unparkRun is its bound effect).
        const parked = await inChat(async (tx, _user, c) => (await chatTaskStateOf(tx, c))?.parkedRunId === a.runId);
        if (parked && chatId) return controlChat({ ...where, chatId }, () => ({ via: "button", id: pressId(where.messageId, `${a.runId}:resume`), intent: bare("resume") }));
        // D-rev22 (4): [retry] on the chat's current run = the controller's retry_step (run again / one more try). A
        // retry from a named step, or of an older run, keeps the run page's path below.
        const oldRetry = async (): Promise<ChatResult> => {
          const start = await inChat(async (tx, user, c): Promise<ExtStart> => {
            const { runId } = await retryRun(tx, user, { runId: a.runId, fromStep: a.fromStep });
            // Review fix 4: a message is a turn only of the chat task's run, so the new run of a retry becomes that run.
            const task = runId !== a.runId ? await chatTaskStateOf(tx, c) : null;
            if (task?.runId === a.runId) await putTaskState(tx, { userId: user.id, chatId: c, runId, goal: task.goal, site: task.site, status: "open" });
            const [n] = await tx.select({ mode: runs.mode, ls: runs.loopState, skillId: runs.skillId, subagentId: skills.subagentId }).from(runs)
              .leftJoin(skills, eq(skills.id, runs.skillId)).where(eq(runs.id, runId)).limit(1);
            const url = trainingStartUrl(n?.ls) ?? (n?.subagentId ? await subagentStartUrl(tx, n.subagentId) : undefined);
            return { run_id: runId, mode: n?.mode ?? zRunMode.enum.prepare, ...(url ? { start_url: url } : {}) };
          });
          // The extension (re)connects the run (same run id after a resume: no second tab), then the run page.
          return paths({ start, redirect: `/runs/${start.run_id}` });
        };
        return a.fromStep ? oldRetry() : runButton(a.runId, where, { intent: "retry_step" }, { other: oldRetry });
      }

      case "confirm_rule":
      case "rule_save": {
        // D-rev22 (4), A8: the rule card is the controller's `answer` at the wait it asks (ruleAnswer is the effect).
        const rule: RuleAnswer = a.type === "confirm_rule"
          ? { ruleId: a.ruleId, verdict: a.verdict }
          : { domain: a.domain, action: a.action, verdict: a.verdict, ...(a.runId ? { runId: a.runId } : {}) };
        const c = await inChat(async (_tx, _user, id) => id);
        return controlChat({ ...where, chatId: c }, () => ({ via: "button", id: pressId(where.messageId, `rule:${a.type}:${a.verdict}`), intent: bare("answer"), rule }));
      }

      case "field_edit": {
        if (!isSessionValueName(a.key)) return { error: "Unknown value name." };
        await inChat(async (tx, user, c) => {
          const data: MissingDataData = { runId: a.runId, items: [{ key: a.key, label: labelOfName(a.key).slice(0, 120), type: "text" }] };
          await appendCard(tx, user.id, "assistant", { t: "missing_data", v: 1, data }, { chatId: c });
        });
        return paths({});
      }

      case "missing_data_submit": {
        const siteAnswer = !a.runId ? a.values.find((v) => (v.key === SITE_PICK || v.key === SITE_KEY) && v.value.trim())?.value : undefined;
        if (siteAnswer !== undefined) {
          // The site card (no run yet): a button or a typed name / address = the controller's `answer` at starting
          // (the same path as a reply in the order box). Closed question: the controller refuses (not starting).
          const c = await inChat(async (_tx, user, id) => (openAsk(user.id, id) ? id : null));
          // The card's own question is closed: its words never answer another wait (a value the run asks now).
          if (!c) return { error: "This question is closed. Give the order again." };
          return controlChat({ ...where, chatId: c }, () => ({ via: "button", id: pressId(where.messageId, "site"), intent: bare("answer"), text: siteAnswer.slice(0, 300) }));
        }
        const r = await inChat(async (tx, user, c) => {
          // D-choices R1: a card with no run (asked before the run existed) answered while the chat's run is live: the
          // value is that run's (it asks for it), never a chat value the run does not read.
          const liveId = a.runId ?? (await liveRunOfChat(tx, c, a.values.map((v) => v.key))) ?? undefined;
          const [run] = liveId ? await tx.select({ sessionId: runs.sessionId, mode: runs.mode }).from(runs).where(eq(runs.id, liveId)).limit(1) : [];
          const sid = run?.sessionId ?? sessionId ?? (await userSession(tx, user.id)).id;
          const runId = run ? liveId : undefined;
          // M12 J4 (D-rev12): a password is checked BEFORE it is saved: only for a live training run that asked for it
          // (refused ones are not saved); kept only when "save for next time" is ticked, else cleared at the run end.
          const refusedSecrets = await secretsGiven(tx, runId, a.values.map((v) => v.key), a.keep === true);
          const values = a.values.filter((v) => !refusedSecrets.includes(v.key));
          const saved = await submitMissingData(tx, user, { sessionId: sid, runId, ...(runId ? {} : { chatId: c }), values, fileKeys: a.fileKeys, keep: a.keep === true });
          for (const k of refusedSecrets) saved.errors.push({ key: k, error: "a password is saved only while its run waits at the login" });
          return { saved, runId, userId: user.id };
        });
        const n = r.saved.filled.length;
        const refused = r.saved.errors.map((e) => `${e.key}: ${e.error}`).join(" ");
        if (r.runId && n) {
          // Replay run waiting on a MISSING_DATA hold: close it so the step runs again (no-op without a hold).
          await missingDataSaved(r.userId, r.runId);
          fillLoginNow(r.runId); // M12 J4: a password saved while the run waits at its login gate is filled now
          // Training run waiting on an ASK: goes on once every asked name has a value (no-op for other modes).
          await withRequestUser((tx, user) => valuesProvided(tx, user, { runId: r.runId!, names: r.saved.filled }));
          if (!refused) return paths({ status: `Saved ${n} ${n === 1 ? "item" : "items"} to the session. The run goes on.` });
        }
        if (!n && refused) return { error: refused };
        return paths({ status: `Saved ${n} ${n === 1 ? "item" : "items"} to the session.${refused ? ` Not saved: ${refused}` : ""}` });
      }

      // ── M12 hands lane (J3, D-cc2): the approve gate ──
      case "approve_click":
        // D-cc2: [Yes] = approve with its gate id, through the controller (an old card's gate is refused there).
        // EXT: `cover` (a boolean) = [Yes, N]. One dedupe id per gate: the first press of [Yes] or [Yes, N] wins.
        // Panel spec 3: the approval card's button names its page too (a press on another page is refused).
        return runButton(a.runId, where, { intent: "approve", gateId: a.gateId, ...(a.cover === true ? { cover: true as const } : {}), ...(a.pageSig ? { pageSig: a.pageSig } : {}) }, { id: `approve:${a.gateId}` });
      case "draft_send":
        return draftSend(a, where);
      case "gate_take_control":
        return userStepTakeControl(a, where);
      case "gate_hand_back":
        return userStepHandBack(a, where);
      case "gate_use_my_chrome":
        return userStepUseMyChrome(a, where);
      case "reject_click": {
        // Owner 15 Dec: "Not now" on a PAYMENT / DSC / EVC card (the step stays the user's; nothing closes, nothing is pressed).
        const own = await userStepNotNow(a, where);
        if (own) return own;
      }
        // No, do this instead: decline with the words (checked like any guidance); the gate closes unclicked.
        return runButton(a.runId, where, { intent: "decline", gateId: a.gateId, ...(a.words?.trim() ? { instead: a.words.trim().slice(0, 200) } : {}) }, { id: `decline:${a.gateId}` });

      // ── C1 connectors (D-conn1, D-cc2): "Send <what> with <app>?" ──
      case "approve_tool": {
        // Yes (D-rev13): three transactions. 1: the one-time call id is taken (pending -> running) under RLS and
        // committed; a replayed Yes finds nothing, an old call expires, changed values are refused. 2: the app is
        // called outside any transaction. 3: done / failed + the card + the audit row.
        let me = "";
        const out = await approveSteps({
          claim: () => inChat(async (tx, user, c) => {
            me = user.id;
            if (c !== a.chatId) return { why: "closed" as const };
            const r = await claimForYes(tx, c, a.callId);
            if ("why" in r && r.why !== "closed") await appendCard(tx, user.id, "assistant", textCard(closedWords(r.why)), { chatId: c, by: "code" });
            return r;
          }),
          run: (call) => runClaimed((fn) => withRequestUser((tx) => fn(tx)), me, call),
          finish: (ok, card) => withRequestUser(async (tx, user) => {
            await finishClaimed(tx, a.callId, ok);
            await appendCard(tx, user.id, "assistant", card, { chatId: a.chatId, by: "code" });
            await auditAs(tx, who(user), "connector.approve", a.callId);
          }),
        });
        if ("why" in out) return out.why === "closed" ? { error: closedWords("closed") } : paths({ status: closedWords(out.why) });
        return paths({ status: "Done." });
      }
      case "reject_tool": {
        const out = await inChat(async (tx, user, c) => {
          if (c !== a.chatId || !(await declineConnector(tx, c, a.callId))) return null;
          const pii = !!a.words && (scanPii([a.words]).length > 0 || hintHasSecret(a.words));
          if (a.words) await appendCard(tx, user.id, "user", textCard(pii ? "(Message not kept: it looked like personal data or a secret.)" : a.words), { chatId: c });
          await appendCard(tx, user.id, "assistant", textCard(DECLINED_WORDS), { chatId: c });
          await auditAs(tx, who(user), "connector.reject", a.callId);
          return DECLINED_WORDS;
        });
        if (!out) return { error: "This question is closed." };
        return paths({ status: out });
      }

      case "where_pick": {
        // D-startcard1: the chat-start card's answer (D-startcard3: a typed answer takes the same path, pickPlace).
        if (!where.messageId) return { error: "Invalid action." };
        const messageId = where.messageId;
        return paths(await inChat((tx, user, c) => pickPlace(tx, user, c, messageId, { where: a.where, ...(a.remember ? { remember: true } : {}) })));
      }

      case "skill_pick": {
        // FIND (layer 4): the answer to "Use <skill>?". The order, the candidate and the list come from the stored card; the
        // client sent only its choice and one id (checked against the card's own list). [Yes] / [Other skill] run it as [run it]
        // does (the run writes the phrasing, so the same words never ask again); [Learn new] starts training.
        if (!where.messageId) return { error: "Invalid action." };
        const messageId = where.messageId;
        // The choice is read (the card row is locked FOR UPDATE) and, for [Learn new] and for "the skill plus more", acted on in the SAME
        // transaction: a double press waits on the lock and then finds the card closed (round 2, LOW-5). A start that is refused leaves it open.
        const r = await inChat(async (tx, user, c) => {
          const p = await resolvePick(tx, c, messageId, a);
          if (!p.ok) return { error: p.why === "closed" ? FIND_TERMS.closed : FIND_TERMS.gone };
          if (p.run === null) {
            return { done: await startTraining(tx, user, c, {
              taskText: p.offer.taskText, agentId: p.offer.agentId, startUrl: p.offer.startUrl, ...(p.offer.orderAction ? { orderAction: p.offer.orderAction } : {}),
            }) };
          }
          // Round 2 (MED-1): [Yes] on "msg chinnu hi 10 times" does what the known card does: the extend offer (a skill that does not
          // loop), or a replay with the count (one that does). Read from the STORED card; [Other skill] is a different skill: no count.
          if (p.run === p.offer.subagentId && p.offer.fit === "extends") {
            const [sk] = await tx.select({ name: subagents.name, agentId: subagents.agentId }).from(subagents).where(and(eq(subagents.id, p.run), isNull(subagents.mergedInto))).limit(1);
            if (!sk) return { error: FIND_TERMS.gone };
            if (await skillLoops(tx, p.run)) return { run: p.run, offer: p.offer, count: p.offer.repeatCount };
            await closeKnownCards(tx, c);
            const started = await offerExtend(tx, user, c, { skill: { id: p.run, agentId: sk.agentId, name: sk.name }, extra: p.offer.extra ?? [], ...(p.offer.repeatCount !== undefined ? { repeatCount: p.offer.repeatCount } : {}), ...(p.offer.orderAction ? { action: p.offer.orderAction } : {}) }, { taskText: p.offer.taskText, agentId: p.offer.agentId });
            return { done: started ?? ({} as ChatResult) };
          }
          return { run: p.run, offer: p.offer };
        });
        if ("error" in r) return { error: r.error };
        if ("done" in r) return paths(r.done ?? {});
        const run = r.run;
        return controlChat(where, () => ({
          via: "button", id: pressId(messageId, `skill_pick:${run}`),
          intent: { intent: "new_order", order: r.offer.taskText },
          skill: { subagentId: run, order: r.offer.taskText, ...(r.offer.orderAction ? { orderAction: r.offer.orderAction } : {}), ...("count" in r && r.count !== undefined && r.count > 1 ? { repeatCount: r.count } : {}) },
        }));
      }

      // ── #14 (D-wf1): a workflow's email / web-address block asked about a NEW recipient or URL ──
      case "wf_ask_answer": {
        // One transaction under RLS: the one-time ask id is taken, the answer is stored per workflow, and then the engine's
        // `retryBlock` is called HERE (H1: not through a hook that another module copy might not have). Another user's ask,
        // or a second press, finds nothing.
        const out = await withRequestUser(async (tx, user) => {
          const r = await answerOwnerAskLocked(tx, user.id, a.askId, a.yes);
          if (!r) return null;
          // MED-1: every run that waited on this question. Each in its own savepoint: an unexpected throw in one run rolls back
          // only that run's step, never the answer or the other runs (the name of the error is logged, nothing else).
          for (const x of [r, ...r.also]) {
            try {
              await tx.transaction((sp) => retryBlock(sp, x.workflowRunId, x.blockId));
            } catch (e) {
              console.error("workflows: a run could not be resumed after the answer:", e instanceof Error ? e.name : "error");
            }
          }
          await auditAs(tx, who(user), a.yes ? "workflow.ask_yes" : "workflow.ask_no", a.askId);
          return a.yes ? EMAIL_HTTP_TERMS.answeredYes : EMAIL_HTTP_TERMS.answeredNo;
        });
        return out ? paths({ status: out }) : { error: EMAIL_HTTP_TERMS.closed };
      }

      // ── D-integ-review2 (closes SHORTCUTS 378): the owner's word on an ended government run that still owes the Submit ──
      case "owner_submit": {
        // Owner only (RLS), once (a second press finds nothing), audited; a workflow held for this run goes on in the same transaction.
        const out = await withRequestUser((tx, user) => ownerSubmitPressed(tx, user.id, a.runId, a.submitted));
        if (out && "live" in out) return { error: GOV_SUBMIT_TERMS.notEnded };
        return out ? paths({ status: a.submitted ? GOV_SUBMIT_TERMS.answeredSubmitted : GOV_SUBMIT_TERMS.answeredNothing }) : { error: GOV_SUBMIT_TERMS.closed };
      }

      case "extend_start": {
        // EXT: [Use skill + learn the extra]. The order, the kinds of "more" and the count come from the stored card, checked here
        // BEFORE any model call (a refusal rolls back no ai_usage row, I10); then training starts as the re-learn does, and
        // startTraining plans the saved steps (beginExtend). A closed card refuses a second press.
        const r = await inChat(async (tx, user, c) => {
          const read = await prepareExtendStart(tx, c, a.subagentId);
          if (!read.ok) {
            await appendCard(tx, user.id, "assistant", textCard(read.why), { chatId: c });
            return { error: read.why };
          }
          const { offer } = read;
          const start = await startOf(tx, offer.subagentId);
          return startTraining(tx, user, c, {
            taskText: offer.taskText, agentId: offer.agentId, startUrl: start.startUrl ?? offer.startUrl, ...(offer.orderAction ? { orderAction: offer.orderAction } : {}),
            extend: { extendOf: offer.subagentId, ...(read.repeatCount !== undefined ? { repeatCount: read.repeatCount } : {}) },
          });
        });
        return paths(r);
      }

      case "extend_finish": {
        // EXT: the end card: finishExtend writes (update / new) or nothing (none) once; a second press, or a run with no draft, is a plain message.
        const r = await inChat((tx, user) => finishExtendFlow(tx, a.runId, a.choice, a.name, user.id));
        return r.ok ? paths({ status: r.status }) : { error: r.error };
      }

      case "list_start":
      case "list_next": {
        // #6 loop over a list: [Start] (ready -> running) then the next row; list_next = the card asking for the next row while
        // the list runs and no row is live. The row's run starts like [run it], with that row's cells as its own values (R2).
        const r = await inChat(async (tx, user, c) => {
          if (a.type === "list_start") {
            const s0 = await startList(tx, user, a.listId, { stopOnFail: a.stopOnFail === true });
            if (!s0.ok) return { error: s0.why };
          }
          const n = await nextRow(tx, user, a.listId, (t, u, rowChat, o) => startSubagentRun(t, u, rowChat ?? c, o.subagentId, o.order, undefined, undefined, { values: o.values }, o.where ? { where: o.where } : {}));
          if (n.ended) await appendCard(tx, user.id, "assistant", textCard(n.status), { chatId: c });
          return n.start ? { start: n.start, status: n.status } : { status: n.status };
        });
        return "error" in r ? { error: r.error } : paths(r);
      }

      case "list_control": {
        // #6: [Pause] / [Resume] / [Stop] / [Cancel] of a list. The live row's run gets the same control through controlRun
        // (its own gate, cover and audit rules). A list resumed between rows asks for its next row (the card's list_next).
        const r = await inChat(async (tx, user) => {
          if (a.control === "cancel") {
            const x = await cancelList(tx, user, a.listId);
            return x.ok ? { status: LIST_TERMS.statusLine("stopped") } : { error: x.why };
          }
          const x = await controlList(tx, user, a.listId, a.control);
          if (!x.ok) return { error: x.why };
          const run = x.run;
          if (run && !isTerminal(run.status)) {
            const want = a.control === "pause" ? (run.status === "paused" ? null : "pause") : a.control === "stop" ? "stop" : run.status === "paused" ? "resume" : null;
            if (want) {
              const moved = await tx.transaction((sp) => controlRun(sp, who(user), run.id, want)).catch((e: unknown) => { if (e instanceof RunError) return null; throw e; });
              if (moved) return { status: LIST_TERMS.statusLine(x.status), moved: { id: moved.id, status: moved.status } };
            }
          }
          return { status: LIST_TERMS.statusLine(x.status) };
        });
        if ("error" in r) return { error: r.error };
        if ("moved" in r && r.moved) runStatusChanged(r.moved.id, r.moved.status);
        return paths({ status: r.status });
      }

      case "teach_start": {
        if (where.messageId && (await inChat((tx) => knownClosed(tx, where.messageId)))) return { error: OFFER_CLOSED };
        // "i will show you" (F-03 b) = a demo run keyed by run id: the extension records, the trace becomes a draft.
        const r = await inChat(async (tx, user, c) => {
          // D-rev25: [learn again] on a skill that stopped working: the user's explicit re-learn (asked or not).
          if (a.relearn && a.mode === "training") {
            const [s] = await tx.select({ name: subagents.name, merged: subagents.mergedInto }).from(subagents).where(eq(subagents.id, a.relearn)).limit(1);
            if (s?.merged) throw new RunError("not_found", FIND_TERMS.gone); // a merged-away skill is not learned again (round 2, MED-2)
            if (s) return relearnStart(tx, user, c, a.relearn, s.name, { taskText: a.taskText, agentId: a.agentId, site: a.startUrl ?? null });
          }
          return startTraining(tx, user, c, { taskText: a.taskText, agentId: a.agentId, startUrl: a.startUrl, mode: a.mode, ...(a.orderAction ? { orderAction: a.orderAction } : {}) });
        });
        return paths(r);
      }
    }
  } catch (e) {
    return refuse(e, chatId);
  }
}

/**
 * CORE2-2 (SPEC-5 §6, DECISIONS_LOG D-core2-2a): the ONE entry for what a user does in a chat: typed words, a card
 * button, a side panel frame. It derives the chat's state (state.ts), gets ONE intent (a button / frame names it; words
 * go to the brain with the allowed list only; "/" commands are explicit syntax), decides (table.ts) and runs the action
 * through the existing effect functions (`Effects`). Every chat message gets exactly one reply, written after the action
 * result is known, so it never promises what did not happen (I8).
 *
 * D-rev19: the effects of one event run in ONE transaction that locks the chat's task row; the state is derived again
 * under that lock (words picked on an older view run nothing when it moved), and each event id runs once (a double
 * click does nothing). A multi-step action (park, then start) rolls back as a whole.
 *
 * Phase 1: the effects, the lock and the brain come in as `HandleDeps` (unit tests pass fakes). Phase 2 binds them to
 * the real functions named on each `Effects` member and moves the call sites here (loop/DECISIONS.md, CORE2-2 phase 2
 * list). No word list decides an action here.
 */
import { scanPii } from "@orchesh/ai-proxy";
import { CONTROL_TERMS, type ControlAction } from "@orchesh/shared";
import { looksLikeSecretReply, SECRET_NOT_KEPT } from "../brain/context";
import { hintHasSecret } from "../engine/hints";
import { dropBadCount } from "./brain-context";
import { bare, zIntent, type Intent, type IntentName } from "./intent";
import { checkWait, waitFacts, type CheckWait } from "./check-wait";
import { deriveState, stateKey, type ControllerFacts, type ControllerState } from "./state";
import { allowedIntents, decide, type Action, type ActionKind } from "./table";
import { orderNamesFinal } from "../stop-policy";
import { chipIntents, replyChips } from "./chip-words";
import { GATE_CARD_TERMS, isUserStepKind } from "../engine/gate-cards";

/** The side panel frames that carry a user act (packages/shared ext-protocol.ts zClientFrame). */
export type PanelFrame = { t: "continue"; auto?: true } | { t: "control"; action: ControlAction } | { t: "approve"; gateId: string };

/**
 * One user act. `id`: its idempotency key (the stored message id; the card's message id + its action for a button;
 * the frame's run id + seq for the panel): the same id runs once.
 */
export type UserEvent =
  /** `chip`: a reply chip's tap (panel feature 1): the words are the user's, but never an approval (chip-words.ts). */
  | { via: "words"; id: string; text: string; chip?: true }
  /** A card button: the card names the intent (zod-checked here; a bad one runs nothing). [Yes] / [No] carry their gate id. */
  | {
    via: "button"; id: string; intent: unknown;
    /**
     * CORE2-2 phase 2: a card's typed answer (the site card's name or address) for `answer`. Never a value of the
     * session: a value card (missing_data with a run) saves through its data path, in any state (R2, a password at
     * a login wait); only the site question of a start is a controller `answer`.
     */
    text?: string;
  } & ButtonExtra
  | { via: "panel"; id: string; frame: PanelFrame };

/** A site rule card's choice (A8: the rule card is an `answer`). By id (confirm_rule) or by site + action (rule_save). */
export type RuleAnswer = { ruleId?: string; domain?: string; action?: string; verdict: string; runId?: string };

/** D-rev22 (4): what a card button carries besides its intent. */
export type ButtonExtra = {
  /** "Continue anyway?" [yes] on a stuck step: that step id (humanDone force; never at a SUBMIT wait). */
  force?: string;
  /** The site rule card's choice. */
  rule?: RuleAnswer;
  /** D-core2-2d (A1): "take over" = `pause` with the reason take_over (the AI is off, the user works by hand). */
  takeOver?: true;
  /** Panel spec 4: the press is the draft card's own Send (the only press that sends a message to another person). */
  draft?: true;
  /** D-rev24 (3, A10): [run it] on "I know this one" = `new_order` for that saved skill (its id; the order's words). */
  skill?: { subagentId: string; order?: string; orderAction?: string; /** D-fixg: the known card's count (read from the stored card): the effect writes it for THIS press's run only. */ repeatCount?: number };
};

/** A button under the controller's own reply (phase 2 maps it to a card action that sends this intent back). */
/**
 * A reply button: an intent the user presses. D-rev28: `words` = the user's message again, as words for the run
 * (`as` steer / answer) or as a new order (`new`): the "for this task" / "new task" question.
 */
export type ReplyButton = { label: string; intent: Intent; words?: { as: "steer" | "answer" | "new"; text: string } };

/** What one effect did. `say`: a code line that replaces the brain's words (a fact the user must read). */
/** `noStart` (live test L1): a start that ended on an error card and started nothing; the card's words. */
export type EffectOut = { ok: boolean; say?: string; noStart?: string };

/**
 * The effects, named after the existing functions that phase 2 binds (file:line on 05ff5a4). A member marked "new"
 * has no function today: CORE2-3 / CORE2-4 add it; until then phase 2 binds the named fallback.
 */
export interface Effects {
  /** RN-1 route + start in this chat: chat/actions.ts firstOrder:410 / nextRun:531 (CORE2-1 startRun, CORE2-5 routing). */
  start(chatId: string, order: string): Promise<EffectOut>;
  /** A7: a new chat with this order, started there: chat/actions.ts newChat:639 + firstOrder in it. This run goes on. */
  newChat(order: string): Promise<EffectOut>;
  /** J7: lib/brain/park.ts parkRun:32. */
  parkRun(chatId: string, runId: string): Promise<EffectOut>;
  /** J7: chat/actions.ts unparkRun:696. */
  unparkRun(chatId: string, runId: string): Promise<EffectOut>;
  /** lib/runs.ts controlRun:19. */
  controlRun(runId: string, action: "pause" | "resume" | "stop"): Promise<EffectOut>;
  /** D-core2-2d: engine/api.ts takeOverRun (pause, held = take_over for a learning run). */
  takeOver(runId: string): Promise<EffectOut>;
  /** D-rev24 (3): a replay of this saved skill in the chat (chat/actions.ts startSubagentRun), for [run it]. */
  /** D-rev28: `orderAction` = the router's reading carried by the "I know this one" card, stored on the run. */
  runSkill(chatId: string, subagentId: string, order: string | undefined, orderAction?: string, repeatCount?: number): Promise<EffectOut>;
  /** A start with no run yet (site question, held start) is dropped: the part of chat/actions.ts newChat:639 that drops them. */
  dropStart(chatId: string): Promise<EffectOut>;
  /**
   * engine/training.ts humanDone:1347 (a stuck learning step, page compare). null: not such a step. `force`: the
   * stuck step id of "Continue anyway?" [yes] (the step is saved as the user's with no page change).
   */
  humanDone(runId: string, force?: string): Promise<EffectOut | null>;
  /** engine/training.ts pageLoadAgain:1514 + the start again (chat/actions.ts load_retry:1192). */
  pageLoadAgain(runId: string): Promise<EffectOut>;
  /** engine/training.ts steerRun:1459 (keep / take as a hint on a stuck step / reopen; aborts the act in flight). */
  steerRun(runId: string, words: string, repeatCount?: number, userWords?: string): Promise<EffectOut>;
  /** engine/training.ts abortCurrentStep:1147. */
  abortCurrentStep(runId: string): Promise<boolean>;
  /** D-cc2: engine/approve.ts approveCheck:19 (this open SUBMIT gate) + the approve_click frame (chat/actions.ts:1338). */
  /** `cover` (EXT, D-cc2): the card's [Yes, N]: one Yes for the N sends of the run's loop (the count is the run's own). */
  /** Panel spec 3 + 4: `pageSig` = the approval card's page; `draft` = the press is the draft card's own Send (only that sends a draft gate). */
  approveClick(runId: string, gateId: string, cover?: boolean, o?: { pageSig?: string; draft?: true }): Promise<EffectOut>;
  /** wait:review "yes": the values are right: chat/actions.ts confirmFieldReview (the approve card comes next; no click). */
  confirmReview(runId: string): Promise<EffectOut>;
  /** engine/training.ts declineSubmit:1122. */
  declineSubmit(runId: string, instead: string | undefined): Promise<EffectOut>;
  /** The open question: chat/actions.ts answerSite:890, lib/chat-answer.ts answerWaiting:70, the rule card (siteRuleDecided). */
  answer(chatId: string, runId: string | null, words: string, option: number | undefined, rule?: RuleAnswer): Promise<EffectOut>;
  /** D-cc1: engine/training.ts fillLoginNow:1076. */
  fillLogin(runId: string): Promise<EffectOut>;
  /** V-4: engine/api.ts retryRun:136 / chat/actions.ts startSubagentRun:721 (copied values: CORE2-1). `runId` null: the chat's skill. */
  runAgain(chatId: string, runId: string | null): Promise<EffectOut>;
  /** The run's start again (same run id): lib/tell-extension.ts start. */
  sendStart(runId: string): Promise<EffectOut>;
  /** Show the open card again (value, site, rule, approve, gate): the card writers in chat/actions.ts (field_edit:1288). */
  repost(chatId: string, runId: string | null): Promise<EffectOut>;
  /** A proposed rule card: lib/memory/server.ts keepRule:29 as brainOrder's remember (chat/actions.ts:349). */
  keepRule(chatId: string, rule: string): Promise<EffectOut>;
  /** The [Save] of the result card: lib/save-subagent.ts saveDraft. */
  saveSkill(runId: string, name: string): Promise<EffectOut>;
  /** The run's summary or end reason from the DB (engine/end-summary.ts); never "Run not found". */
  summary(runId: string): Promise<EffectOut>;
  /** New (CORE2-4 postcondition registry). Until then: "step" = humanDone, "wait" = closeGate (packages/db runs.ts:193). */
  checkPost(runId: string, of: "step" | "wait", o?: { pressed: true }): Promise<EffectOut>;
  /** New (CORE2-4): redo the last step idempotently (TYPE: clear, type, read back); before an approve wait, ask again after. Today: steerRun's reopen branch. */
  redoStep(runId: string): Promise<EffectOut>;
  /** New (CORE2-3 RC-8): one more AI self-heal of the failed step (counts in R7), with the user's hint when given. */
  heal(runId: string, hint: string | undefined): Promise<EffectOut>;
  /** New (CORE2-3 RC-8): the user did the step: check it, keep it as a repair note (next skill version). */
  repairNote(runId: string): Promise<EffectOut>;
  /** Demo (§6.4): end the recording and build the steps (engine/demo.ts); record again. */
  endRecording(runId: string): Promise<EffectOut>;
  recordAgain(runId: string): Promise<EffectOut>;
  /** Prepare (§6.4, R12): the current step is done by the user; show the copy card again. */
  stepByYou(runId: string): Promise<EffectOut>;
  showCopyCard(runId: string): Promise<EffectOut>;
}

/** The chat inside one transaction, its chat_task_state row locked (SELECT … FOR UPDATE). */
export type LockedChat = {
  /** The facts read again under the lock. */
  facts: ControllerFacts;
  /**
   * Marks the event id as done in this transaction. false: it ran before (the act is not done again). Phase 2 binds it
   * with `claimVia(claimEvent, tx, chatId)`.
   */
  claim(eventId: string): Promise<boolean>;
  /** The effects, bound to this transaction. */
  effects: Effects;
  /**
   * D-rev22 (6): runs the brain's card tools (ask_value, ask_choice, use_connector) in this transaction and returns
   * the reply with the notes of refused ones. Called only after the intent was allowed and its action worked.
   */
  cardTools?(calls: readonly unknown[], reply: string): Promise<string>;
};

/**
 * The event-id store (lane core2-5: migration 0020 `controller_events`, packages/db `claimEvent`): INSERT … ON
 * CONFLICT DO NOTHING, true only when the row is new. Generic over the transaction type, so this file needs no DB import.
 */
export type ClaimEvent<Tx> = (tx: Tx, chatId: string, eventId: string) => Promise<boolean>;

/** `LockedChat.claim` from the db helper, in the caller's transaction (phase 2: `claimVia(claimEvent, tx, chatId)`). */
export const claimVia = <Tx>(claimEvent: ClaimEvent<Tx>, tx: Tx, chatId: string) => (eventId: string): Promise<boolean> =>
  claimEvent(tx, chatId, eventId);

export interface HandleDeps {
  /** The brain's view (no lock): the state the allowed list is built from. */
  facts(chatId: string): Promise<ControllerFacts>;
  /** One DB transaction for the act (withRequestUser + chat_task_state FOR UPDATE). A throw rolls it back. */
  transaction<T>(chatId: string, fn: (t: LockedChat) => Promise<T>): Promise<T>;
  /** ORCHESH_BRAIN (brain.ts brainOn). Off: buttons and "/" commands only. */
  brainOn: boolean;
  /**
   * D-rev28: are words for the live run (steer; an answer at wait:answer) the same task? The brain's reading of the
   * message (`task_action` from ROUTE_ACTIONS, `site`) against the run's stored order action and site: `order`
   * (another task or another site: a new order), `same_task` (the words go to the run), `unknown` (no stored action, no
   * action from the brain: ask). Absent (tests of other rows): same_task.
   */
  sameTask?(chatId: string, said: { action?: string; site?: string; waiting?: boolean; /** Owner 15 Dec: the user's own words (a site they name that is not the run's is a new order). */ words?: string }): Promise<"order" | "same_task" | "unknown">;
  /** D-rev28: the live run's short name for the question ("Is this for the running <name> task …?"). */
  runName?(chatId: string): Promise<string | null>;
  /** check-wait.ts `checkWait` (default). CORE2-4 extends that function; a test may pass its own. */
  checkWait?: CheckWait;
  /**
   * CORE2-2f: the CORE2-4 wait postcondition (engine/wait-post.ts checkWaitPostcondition). Called BEFORE the locked
   * transaction (it looks at the page; the engine writes meanwhile). pass / unknown = today's path; fail = one reply,
   * the wait stays open. Absent = unknown.
   */
  /** D-rev30: this process holds the run's live engine (training / replay): only then does the engine answer a done. */
  engineLive?: (runId: string) => boolean;
  waitPost?: (runId: string) => Promise<{ state: "pass" | "fail" | "unknown"; reason?: string }>;
  /**
   * Part A (send-word): the owner's own words at an approve wait. When the gate holds no control, the AI names it from the words
   * and code attaches it (engine/training.ts attachSendFromWords) in a transaction of its own: BEFORE the locked one, so a
   * refusal that rolls the action back never takes the ai_usage row (R11) with it. Never throws into the chat.
   */
  sendWord?: (runId: string, words: string) => Promise<void>;
  /**
   * The brain (phase 2: brainChat with brain-context.ts intentTool(allowed)). It stores the user's message (I4: typed
   * values saved and masked) and returns its pick: an intent from `allowed` and its words. null: no answer.
   */
  /** D-rev28: + the brain's reading of the message as a task: `action` (ROUTE_ACTIONS) and the `site` it names. */
  classify(chatId: string, text: string, view: { state: ControllerState; allowed: IntentName[] }): Promise<{ intent: unknown; reply: string; tools?: readonly unknown[]; action?: string; site?: string; /** Panel feature 1: the brain's reply chips (unchecked here: replyChips checks them). */ chips?: readonly unknown[] } | { failed: string } | null>;
  /** Stores the user's words when no model call does it ("/" command, brain off, a secret not kept). */
  appendUser(chatId: string, text: string): Promise<void>;
  /** The one reply to a chat message (with the controller's own buttons, when it gives some). */
  reply(chatId: string, text: string, buttons?: ReplyButton[], chips?: string[]): Promise<void>;
}

export type Handled = {
  state: ControllerState;
  intent: Intent | null;
  action: Action | null;
  ok: boolean;
  /** The reply (chat words), or the status line for a button / panel act ("" = nothing to show). */
  reply: string;
  buttons?: ReplyButton[];
  /** Panel feature 1: the reply's chips (checked: chip-words.ts replyChips). */
  chips?: string[];
};

/** Gates whose answer is a password, a code or a PIN (D-rev10, R2; as lib/brain/context.ts secretWaitOpen). */
const SECRET_GATES: ReadonlySet<string> = new Set(["LOGIN", "OTP", "CAPTCHA", "AADHAAR", "EVC", "DSC", "PAYMENT"]);

/** A digit anywhere: maybe an OTP, a PIN, a password. */
const DIGIT = /\p{N}/u;

/** Words that name a secret: a token after one of them is maybe the secret ("my pwd sunshine", "pin: hunter"). */
const SECRET_WORD = new Set(["password", "passwd", "pwd", "pass", "passcode", "pin", "mpin", "otp"]);
/** Words between a secret word and its value ("the password is …"), skipped. */
const LINK_WORD = new Set(["is", "was", "=", ":", "-", "it's", "its"]);
/** Words after a secret word that say something about it, not the value ("the otp is not received"). */
const ABOUT_WORD = new Set([
  "not", "never", "yet", "field", "box", "page", "here", "there", "again", "please", "now", "wrong", "expired", "invalid",
  "incorrect", "received", "sent", "came", "didn't", "did", "does", "doesn't", "has", "have", "isn't", "wasn't", "empty",
  "missing", "blank", "ok", "okay", "done", "too", "also", "for", "on", "in", "to", "and", "but", "or",
]);

/** D-rev22 (2): a secret word with a value-like token after it ("password sunshine", "the pwd is Tiger Lily"). */
function namesSecret(text: string): boolean {
  const ws = text.toLowerCase().split(/\s+/).map((x) => x.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}'=:-]+$/gu, "")).filter(Boolean);
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i]!.replace(/[:=]+$/, "");
    if (!SECRET_WORD.has(w)) continue;
    let j = i + 1;
    while (j < ws.length && LINK_WORD.has(ws[j]!)) j++;
    if (j < ws.length && !ABOUT_WORD.has(ws[j]!)) return true;
  }
  return false;
}

/**
 * D-rev19b + D-rev22 (R2): the code-only secret guard at a login / OTP / captcha / payment / signing wait, or on a page
 * with a password field (the secretField fact). true = maybe the secret itself, never stored, never sent to the model,
 * closes nothing:
 * - a digit, or a secret shape (hintHasSecret: mixed or random tokens, "pwd: …");
 * - 1 or 2 words that are not a known short word (KNOWN_SHORT: "sunshine", "Tiger Lily"; main's looksLikeSecretReply);
 * - a secret word with a token after it ("password sunshine", "my pwd sunshine").
 * A question ("where do I type the password?") and the known short words ("stop", "done", "logged in", "its done",
 * "ok sorted") go to the brain for their intent, with no word list.
 */
export function secretGuard(s: ControllerState, text: string): boolean {
  if (!s.secretField && !(s.gateKind && SECRET_GATES.has(s.gateKind))) return false;
  if (DIGIT.test(text) || hintHasSecret(text)) return true;
  if (text.includes("?")) return false;
  return looksLikeSecretReply(text) || namesSecret(text);
}

/** "Is this for the running <name> task, or a new task?" with [for this task] [new task] (the words carried again). */
async function whichTask(chatId: string, text: string, as: "steer" | "answer", deps: HandleDeps): Promise<{ reply: string; buttons: ReplyButton[] }> {
  const name = (await deps.runName?.(chatId).catch(() => null)) ?? "open";
  const t = text.trim().slice(0, 400);
  // D-rev32 (2, R2/I4): the buttons carry the words; a message that looks like a secret or personal data is never
  // put in them (they are stored with the reply). The user says it again instead.
  if (!t || hintHasSecret(t) || looksLikeSecretReply(t) || scanPii([t]).length) return { reply: `${CONTROL_TERMS.whichTask(name)}\n${CONTROL_TERMS.sayAgainNoSecret}`, buttons: [] };
  return {
    reply: CONTROL_TERMS.whichTask(name),
    buttons: [
      { label: CONTROL_TERMS.forThisTask, intent: as === "answer" ? { intent: "answer" } : { intent: "steer", hint: t.slice(0, 200) || "-" }, words: { as, text: t } },
      { label: CONTROL_TERMS.newTask, intent: { intent: "new_order", order: t || "-" }, words: { as: "new", text: t } },
    ],
  };
}

const SKILL_WAITS = "A task is open in this chat. Finish or stop it first, then run the saved task.";

const DONE_BUTTON = (): ReplyButton => ({ label: CONTROL_TERMS.buttons.done, intent: bare("confirm_done") });
const STOP_BUTTON = (): ReplyButton => ({ label: CONTROL_TERMS.buttons.stop, intent: bare("stop") });

/**
 * A panel frame as an intent. D-core2-2d: the panel's [Yes] at an approve gate is `approve` with its gate id (the
 * chat's [Yes], D-cc2); take_over is `pause` (A1, its reason rides in the frame); skip stays a data frame (null).
 */
export function panelIntent(f: PanelFrame): Intent | null {
  if (f.t === "continue") return bare("confirm_done");
  if (f.t === "approve") return { intent: "approve", gateId: f.gateId };
  if (f.action === "pause" || f.action === "resume" || f.action === "stop") return bare(f.action);
  if (f.action === "take_over") return bare("pause");
  return null;
}

/**
 * "/" commands: explicit syntax (SPEC-5 §6, ORCHESH_BRAIN=0), never a word list over free text. null: not a known
 * command. `/no <words>` = decline with what to do instead.
 */
export function slashIntent(text: string): Intent | null {
  const m = /^\s*\/([a-z]+)\b\s*(.*)$/is.exec(text);
  if (!m) return null;
  const cmd = m[1]!.toLowerCase();
  const rest = m[2]!.trim();
  const parsed = (v: unknown) => zIntent.safeParse(v).data ?? null;
  switch (cmd) {
    case "done": return bare("confirm_done");
    case "retry": return bare("retry_step");
    case "yes": return bare("approve");
    case "no": return parsed(rest ? { intent: "decline", instead: rest } : { intent: "decline" });
    case "stop": case "pause": case "resume": return bare(cmd);
    case "answer": return parsed(rest ? { intent: "answer", option: Number(rest) } : { intent: "answer" });
    case "new": case "order": return parsed({ intent: "new_order", order: rest });
    case "first": return parsed({ intent: "side_task", order: rest });
    case "rule": return parsed({ intent: "rule", rule: rest });
    case "save": return parsed(rest ? { intent: "save", name: rest } : { intent: "save" });
    case "steer": return parsed({ intent: "steer", hint: rest });
    default: return null;
  }
}

/** States with no open run: plain words with no model are an order (brain off). */
const NO_ACTIVE_RUN: ReadonlySet<string> = new Set(["idle", "done", "failed", "parked"]);

/** Owner 15 Dec 2026: the run waits for the user's own PAYMENT / DSC / EVC step (its card's buttons are the only ones that act). */
const userStepWait = (s: ControllerState) => s.wait === "manual" && isUserStepKind(s.gateKind);
const notNow = (allowed: readonly IntentName[]) => CONTROL_TERMS.notNow(allowed.map((i) => CONTROL_TERMS.intent[i]).join(", "));

type Picked = { intent: Intent; words?: string; tools?: readonly unknown[]; action?: string; site?: string; chips?: readonly unknown[] } | { reply: string; buttons?: ReplyButton[]; thinkFailed?: true };

/** The one intent of this event, or the one reply when there is none. Words: guard, "/" command, then the brain. */
async function pick(chatId: string, ev: UserEvent, s: ControllerState, allowed: IntentName[], deps: HandleDeps): Promise<Picked> {
  if (ev.via === "button") {
    const p = zIntent.safeParse(ev.intent);
    return p.success ? { intent: p.data } : { reply: CONTROL_TERMS.failed };
  }
  if (ev.via === "panel") {
    const intent = panelIntent(ev.frame);
    return intent ? { intent } : { reply: "" };
  }
  const text = ev.text;
  // Panel feature 1: chip words are never an approval: no "/" command, no D-stop verb rule, no approve for the brain.
  const chip = ev.chip === true;
  // D-rev19b (R2): maybe the secret itself. Not stored, not sent to the model, and nothing closes: the user types it
  // on the page, then says done or presses [done] (both are confirm_done: the same check, see runAction check_wait).
  if (secretGuard(s, text)) {
    await deps.appendUser(chatId, SECRET_NOT_KEPT);
    return { reply: CONTROL_TERMS.typeOnPage, buttons: [DONE_BUTTON()] };
  }
  if (!chip && /^\s*\//.test(text)) {
    await deps.appendUser(chatId, text);
    const intent = slashIntent(text);
    return intent ? { intent } : { reply: CONTROL_TERMS.useButtons };
  }
  // D-stop (15 Dec, owner: "when I ask it to click on send it should do it"): at an open approve card (a Send / Submit wait), words
  // whose own verb names the act ("click send", "submit it", "file it") ARE the Yes for that gate. Code reads the verb (stop-policy
  // orderNamesFinal: never words inside a message body, never a negation); no model call decides it. A Pay is never an approve wait.
  if (!chip && stateKey(s) === "wait:approve" && allowed.includes("approve") && orderNamesFinal(text)) {
    await deps.appendUser(chatId, text);
    return { intent: { intent: "approve", ...(s.gateId ? { gateId: s.gateId } : {}) } };
  }
  if (!deps.brainOn) {
    await deps.appendUser(chatId, text);
    const order = zIntent.safeParse({ intent: "new_order", order: text });
    return NO_ACTIVE_RUN.has(s.name) && order.success ? { intent: order.data } : { reply: CONTROL_TERMS.useButtons };
  }
  const offer = chip ? chipIntents(s, allowed) : allowed;
  const out = await deps.classify(chatId, text, { state: s, allowed: offer });
  if (!out) return { reply: CONTROL_TERMS.noThink, thinkFailed: true };
  // CORE3 A3: a failed call (cap, AiError) says why in one fixed line; it is never the which-task question.
  if ("failed" in out) return { reply: CONTROL_TERMS.thinkFailed[out.failed] ?? CONTROL_TERMS.thinkFailed.other!, thinkFailed: true };
  const p = zIntent.safeParse(dropBadCount(out.intent));
  // The tool enum holds only `allowed`; a pick outside it (or a broken one) runs nothing (I8: never a false promise).
  // Owner 15 Dec 2026: an approve picked at a PAYMENT / DSC / EVC wait: the reply points to the card's own buttons (nothing runs).
  if (!p.success || !offer.includes(p.data.intent)) return { reply: p.success && p.data.intent === "approve" && userStepWait(s) ? GATE_CARD_TERMS.pressUserStep : notNow(offer) };
  return {
    intent: p.data, words: out.reply.trim() || undefined, ...(out.tools?.length ? { tools: out.tools } : {}), ...(out.chips?.length ? { chips: out.chips } : {}),
    ...(out.action ? { action: out.action } : {}), ...(out.site ? { site: out.site } : {}),
  };
}

/** Runs one decided action through the effects. Pure dispatch: the table decided; this only composes calls. */
async function runAction(kind: ActionKind, intent: Intent, s: ControllerState, chatId: string, text: string, fx: Effects, extra: ButtonExtra & { pressed?: boolean } = {}, check: CheckWait = checkWait, waitFailed: false | "fail" | "away" = false): Promise<EffectOut> {
  const id = s.runId;
  const no: EffectOut = { ok: false };
  const order = intent.intent === "new_order" || intent.intent === "side_task" ? intent.order : text;
  const hint = intent.intent === "steer" ? intent.hint : text;
  switch (kind) {
    case "start": return extra.skill ? (extra.skill.repeatCount ? fx.runSkill(chatId, extra.skill.subagentId, extra.skill.order, extra.skill.orderAction, extra.skill.repeatCount) : extra.skill.orderAction ? fx.runSkill(chatId, extra.skill.subagentId, extra.skill.order, extra.skill.orderAction) : fx.runSkill(chatId, extra.skill.subagentId, extra.skill.order)) : fx.start(chatId, order);
    // [run it] while a task is open here: the open task first (one reply), never a second run of the chat.
    case "new_chat": return extra.skill ? { ok: false, say: SKILL_WAITS } : fx.newChat(order);
    case "park_and_start": {
      if (!id) return no;
      const parked = await fx.parkRun(chatId, id);
      if (!parked.ok) return parked;
      const started = await fx.start(chatId, order);
      if (!started.ok) throw new Rollback(started); // one transaction: no park without the new task
      // Live test L1: nothing started (the router could not place the order): the park is undone too; its words are the reply.
      if (started.noStart !== undefined) throw new Rollback({ ok: false, say: started.noStart || CONTROL_TERMS.failed });
      return started;
    }
    case "check_step": return id ? fx.checkPost(id, "step") : no;
    case "check_wait": {
      // CORE2-4 hook (D-rev19b c): [done], the panel's continue and a typed "its done" all land here, so the
      // postcondition registry gates them alike when it replaces checkPost.
      if (!id) return no;
      // CORE2-2f: the page does not show the wait done (checked before the lock): one line, nothing closes.
      if (waitFailed === "fail") return { ok: false, say: CONTROL_TERMS.waitNotDone(s.gateKind, s.wait) };
      // D-rev31: at an approve wait with no live engine here nothing can check the page: the gate is not closed unverified.
      if (waitFailed === "away") return { ok: false, say: CONTROL_TERMS.engineAway(s.gateLabel) };
      // D-core2-2d (step 4): check-wait.ts `checkWait` first: ok | not_yet(reason). not_yet = one reply, nothing closes.
      const f = waitFacts(s);
      const c = f ? await check(f) : { ok: true as const };
      if (!c.ok) return { ok: false, say: c.notYet };
      if (s.wait === "stuck" && s.stuckLoad) return fx.pageLoadAgain(id); // "I opened it" on the page-load step
      if (s.wait === "stuck") return (await (extra.force ? fx.humanDone(id, extra.force) : fx.humanDone(id))) ?? fx.checkPost(id, "wait");
      // D-152: the field review card's own button "I pressed Send" (a press, not words) is the user's claim.
      if (s.wait === "review" && extra.pressed) return fx.checkPost(id, "wait", { pressed: true });
      return fx.checkPost(id, "wait");
    }
    case "redo_step": {
      if (!id) return no;
      if (s.wait === "stuck" && s.stuckLoad) return fx.pageLoadAgain(id);
      await fx.abortCurrentStep(id);
      return fx.redoStep(id);
    }
    case "refill_login": return id ? fx.fillLogin(id) : no;
    case "reask": return fx.repost(chatId, id);
    case "start_again": return id ? fx.sendStart(id) : fx.repost(chatId, null);
    case "steer":
    case "keep_hint": return id ? (intent.intent === "steer" && intent.repeat_count !== undefined ? fx.steerRun(id, hint, intent.repeat_count, text) : fx.steerRun(id, hint, undefined, text)) : no;
    case "hint_retry":
      if (!id) return no;
      return s.name === "needs_repair" ? fx.heal(id, hint) : fx.steerRun(id, hint, undefined, text);
    case "stop":
      if (!id) return s.name === "starting" ? fx.dropStart(chatId) : no;
      return fx.controlRun(id, "stop");
    case "pause": return id ? (extra.takeOver ? fx.takeOver(id) : fx.controlRun(id, "pause")) : no;
    case "resume":
    case "resume_check":
    case "resume_retry": {
      if (!id) return no;
      const back = s.parkKind === "side_task" ? await fx.unparkRun(chatId, id) : await fx.controlRun(id, "resume");
      if (!back.ok || kind === "resume") return back;
      return kind === "resume_check" ? fx.checkPost(id, "step") : fx.redoStep(id);
    }
    case "approve_click": {
      if (!id || !s.gateId) return no;
      const card = { ...(intent.intent === "approve" && intent.pageSig ? { pageSig: intent.pageSig } : {}), ...(extra.draft ? { draft: true as const } : {}) };
      const cover = intent.intent === "approve" && intent.cover === true;
      return Object.keys(card).length ? fx.approveClick(id, s.gateId, cover || undefined, card) : cover ? fx.approveClick(id, s.gateId, true) : fx.approveClick(id, s.gateId);
    }
    case "confirm_review": return id ? fx.confirmReview(id) : no;
    case "decline": return id ? fx.declineSubmit(id, intent.intent === "decline" ? intent.instead : undefined) : no;
    case "answer": {
      const option = intent.intent === "answer" ? intent.option : undefined;
      return extra.rule ? fx.answer(chatId, id, text, option, extra.rule) : fx.answer(chatId, id, text, option);
    }
    case "say": return { ok: true };
    case "summary": return id ? fx.summary(id) : no;
    case "run_again": return fx.runAgain(chatId, id);
    case "heal": return id ? fx.heal(id, undefined) : no;
    case "repair_note": return id ? fx.repairNote(id) : no;
    case "keep_rule": return fx.keepRule(chatId, intent.intent === "rule" ? intent.rule : text);
    case "save_skill": {
      const name = (intent.intent === "save" ? intent.name : undefined) ?? text.trim();
      return id && name ? fx.saveSkill(id, name) : no;
    }
    case "end_recording": return id ? fx.endRecording(id) : no;
    case "record_again": return id ? fx.recordAgain(id) : no;
    case "step_by_you": return id ? fx.stepByYou(id) : no;
    case "show_copy_card": return id ? fx.showCopyCard(id) : no;
    default: {
      const never: never = kind;
      throw new Error(`controller: no effect for ${String(never)}`);
    }
  }
}

/** A later step of a multi-step action failed: the transaction rolls back and the user reads `out`. */
class Rollback extends Error {
  constructor(readonly out: EffectOut) {
    super("controller: rolled back");
  }
}

/** [Yes] / [No] of another gate than the open one (an old card, another tab); a button must name its gate. */
function oldCard(ev: UserEvent, intent: Intent, s: ControllerState): boolean {
  if (intent.intent !== "approve" && intent.intent !== "decline") return false;
  if (intent.gateId) return intent.gateId !== s.gateId;
  // D-rev22 (3): a button with no gate id is old only where a gate id is the card's proof (wait:approve, D-rev19 2);
  // the field review has no gate yet (the run page's confirm, "yes" on the values).
  return ev.via === "button" && stateKey(s) === "wait:approve";
}

/**
 * CORE2-2f: the waits where a fresh look at the page is possible before the wait closes: only the learning run's field
 * review (no gate is held in the extension). At a login / code / payment / approve (SUBMIT) wait the extension refuses
 * every look until Continue (R1), and a refused look disturbs the engine; there the wait closes first and the engine
 * checks the page after (training afterGate / gateChecked, replay gatePost), reopening it with a reply if not done.
 */
const LOOKABLE_WAITS: ReadonlySet<string> = new Set(["review"]);
/** D-choices R4: the waits where the run waits for the owner's words or hand (a stuck step, a question, their turn). */
const OWNER_WAITS: ReadonlySet<string> = new Set(["stuck", "answer", "manual"]);

/** The run, gate and row the words were picked for. */
const sameView = (a: ControllerState, b: ControllerState) => stateKey(a) === stateKey(b) && a.runId === b.runId && a.gateId === b.gateId && a.mode === b.mode;

/**
 * The one entry: chat words, a card button or a side panel frame for one chat. Words get exactly one reply
 * (`deps.reply`); a button or a frame returns its status line instead (the card or the panel shows it).
 */
export async function handleUserEvent(chatId: string, event: UserEvent, deps: HandleDeps): Promise<Handled> {
  const view = deriveState(await deps.facts(chatId));
  const allowed = allowedIntents(view);
  const words = event.via === "words";
  // D-choices R4: a press that carries the owner's words ([for this task], an option button) and did not work says why in
  // the chat too (a button's status line alone was easy to miss: the incident's steer failed with nothing in the chat).
  const pressedWords = event.via === "button" && typeof event.text === "string" && event.text.trim().length > 0;
  const done = async (state: ControllerState, h: Omit<Handled, "state">): Promise<Handled> => {
    if ((words || (pressedWords && !h.ok)) && h.reply) await deps.reply(chatId, h.reply, h.buttons, ...(h.chips?.length ? [h.chips] : []));
    return { state, ...h };
  };

  const picked = await pick(chatId, event, view, allowed, deps);
  // CORE3 A3: a failed brain call is one honest line (pick): its words never go to the run and never raise the which-task question.
  if ("reply" in picked) return done(view, { intent: null, action: null, ok: false, reply: picked.reply, ...(picked.buttons ? { buttons: picked.buttons } : {}) });
  // D-rev28: words for the live run (a steer; an answer at wait:answer, not a site or rule card's) go to it only when
  // they are the same task. Another task or another named site: a new order (A7: its own chat). Not known: ask.
  let toNew = false;
  // D-rev32 (1): a queued run (starting) too: its steer is kept as a hint. An answer at starting (the site question, a
  // held start) is the card's, not words for a run: wait is null there.
  const forRun = words && !!view.runId && (picked.intent.intent === "steer" || (picked.intent.intent === "answer" && view.wait === "answer"));
  if (forRun && deps.sameTask) {
    // D-choices R4: the run waits for the owner (stuck, a question, their turn): words that name no other task are its.
    const waiting = view.wait !== null && OWNER_WAITS.has(view.wait);
    const v = await deps.sameTask(chatId, { ...(picked.action ? { action: picked.action } : {}), ...(picked.site ? { site: picked.site } : {}), ...(waiting ? { waiting } : {}),
      // Owner 15 Dec: a steer's own words are read for another site (an answer is a value: a site named in it is data).
      ...(picked.intent.intent === "steer" ? { words: event.text } : {}) });
    if (v === "unknown") {
      return done(view, { intent: null, action: null, ok: false, ...(await whichTask(chatId, event.text, picked.intent.intent === "answer" ? "answer" : "steer", deps)) });
    }
    toNew = v === "order" && allowed.includes("new_order");
    if (v === "order" && !toNew) return done(view, { intent: null, action: null, ok: false, reply: notNow(allowed) });
  }
  // D-rev32 (4): "no, <words>" at the approve card: the words are the change only when they are the same task.
  let chosen: Intent = picked.intent;
  if (words && chosen.intent === "decline" && chosen.instead && deps.sameTask) {
    const v = await deps.sameTask(chatId, { ...(picked.action ? { action: picked.action } : {}), ...(picked.site ? { site: picked.site } : {}) });
    if (v !== "same_task") chosen = { intent: "decline", ...(chosen.gateId ? { gateId: chosen.gateId } : {}) };
  }
  const intent: Intent = toNew && event.via === "words" ? { intent: "new_order", order: event.text } : chosen;
  const steerOrder = toNew;

  // CORE2-2f: [done], the panel's continue and a typed done all decide to check_wait: look at the page first, here,
  // outside the transaction. A throw in the look is "unknown" (today's path).
  let waitFailed: false | "fail" | "away" = false;
  if (view.runId && decide(view, intent).kind === "check_wait" && deps.waitPost && LOOKABLE_WAITS.has(view.wait ?? "")) {
    try { waitFailed = (await deps.waitPost(view.runId)).state === "fail" ? "fail" : false; } catch { waitFailed = false; }
  }
  if (view.runId && view.wait === "approve" && decide(view, intent).kind === "check_wait" && deps.engineLive && !deps.engineLive(view.runId)) waitFailed = "away";

  // Part A (send-word): the owner's words may NAME the control (attached to the gate); since panel spec 3 + 4 they never press it:
  // the card's own button does (refused below, in the lock).
  if (event.via === "words" && view.runId && view.wait === "approve" && deps.sendWord && decide(view, intent).kind === "approve_click") {
    try { await deps.sendWord(view.runId, event.text); } catch { /* the Yes check says "unknown": the owner presses it in the tab */ }
  }

  type Locked = { state: ControllerState; action: Action | null; ok: boolean; reply: string; /** The reply is the brain's own words (its chips may go with them). */ brain?: true };
  let locked: Locked;
  try {
    locked = await deps.transaction(chatId, async (t): Promise<Locked> => {
      const state = deriveState(t.facts);
      // Words were picked on the view: when the run moved under the lock, they no longer mean the same.
      if (words && !sameView(view, state)) return { state, action: null, ok: false, reply: CONTROL_TERMS.movedOn };
      if (oldCard(event, intent, state)) return { state, action: null, ok: false, reply: CONTROL_TERMS.oldQuestion };
      const action = decide(state, intent);
      // Owner 15 Dec 2026: at a PAYMENT / DSC / EVC wait a typed "yes" (or a chip, a reaction) acts on nothing: the step is the user's on
      // the page, and only the card's own [Take control] / [Hand back] act. The reply says so.
      if (words && intent.intent === "approve" && userStepWait(state)) return { state, action: null, ok: false, reply: GATE_CARD_TERMS.pressUserStep };
      if (action.kind === "not_allowed") return { state, action, ok: false, reply: notNow(action.allowed) };
      // Panel spec 3 + 4 (owner, 15 Dec): ONLY a press of the card's own button approves a stop-list step or sends a message.
      // Typed words ("yes", "send it"), a chip (it sends its words as the user's message) or a reaction never do: nothing runs.
      if (words && action.kind === "approve_click") return { state, action: null, ok: false, reply: GATE_CARD_TERMS.pressCard };
      if (!(await t.claim(event.id))) return { state, action, ok: false, reply: "" };
      const said = event.via === "words" ? event.text : event.via === "button" ? event.text ?? "" : "";
      const extra = event.via === "button"
        ? {
          ...(event.force ? { force: event.force } : {}), ...(event.rule ? { rule: event.rule } : {}), ...(event.takeOver ? { takeOver: true as const } : {}),
          ...(event.skill ? { skill: event.skill } : {}), ...(event.draft ? { draft: true as const } : {}), pressed: true,
        }
        : {};
      const out = await runAction(action.kind, intent, state, chatId, said, t.effects, extra, deps.checkWait, sameView(view, state) ? waitFailed : false);
      // D-rev22 (5): the event is claimed only when its effect worked: a failed effect rolls back (the claim too), so
      // the same press or message may be tried again; the reply says what went wrong in plain words.
      if (!out.ok) throw new Rollback(out);
      // D-rev22 (6): the brain's card tools run here: after the allowed check, after the action, under the lock.
      const brainSaid = steerOrder ? undefined : picked.tools && t.cardTools ? (await t.cardTools(picked.tools, picked.words ?? "")).trim() || undefined : picked.words;
      // The reply is written after the result: a code fact first, then the brain's words (only when it worked), then ours.
      // D-rev29: a done at an approve (Send / Submit) wait closes it and the engine answers (the run goes on, or asks
      // [Yes] again with "I do not see it sent yet"): one reply to one message, so none from here.
      const engineAnswers = action.kind === "check_wait" && state.wait === "approve" && !out.say && !!state.runId && !!deps.engineLive?.(state.runId);
      const reply = engineAnswers ? "" : out.say ?? brainSaid ?? CONTROL_TERMS.done[action.kind];
      return { state, action, ok: out.ok, reply, ...(reply && !out.say && reply === brainSaid ? { brain: true as const } : {}) };
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
    const state = deriveState(await deps.facts(chatId));
    return done(state, { intent, action: decide(state, intent), ok: false, reply: e.out.say ?? CONTROL_TERMS.failed });
  }
  // M10: a paused run keeps a [stop] under the reply (the one button the user may want next).
  const buttons = locked.ok && locked.action?.kind === "pause" ? [STOP_BUTTON()] : undefined;
  // Panel feature 1: the brain's chips go with its own words only, checked by code (none at a stop-list or secret wait).
  const chips = locked.brain ? replyChips(picked.chips, { ok: locked.ok, state: locked.state, ...(buttons ? { buttons } : {}) }) : [];
  return done(locked.state, { intent, action: locked.action, ok: locked.ok, reply: locked.reply, ...(buttons ? { buttons } : {}), ...(chips.length ? { chips } : {}) });
}

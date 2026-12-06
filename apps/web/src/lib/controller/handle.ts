/**
 * CORE2-2 (SPEC-5 §6, DECISIONS_LOG D-core2-2a): the ONE entry for what a user does in a chat: typed words, a card
 * button, a side panel frame. It derives the chat's state (state.ts), gets ONE intent (a button / frame names it; words
 * go to the brain with the allowed list only; "/" commands are explicit syntax), decides (table.ts) and runs the action
 * through the existing effect functions (`Effects`). Every chat message gets exactly one reply, written after the action
 * result is known, so it never promises what did not happen (I8).
 *
 * Phase 1: the effects and the brain come in as `HandleDeps` (unit tests pass fakes). Phase 2 binds them to the real
 * functions named on each `Effects` member and moves the call sites here (chat/actions.ts brainOrder + runAction,
 * runs/[id]/actions.ts, the panel frames). No word list decides anything here.
 */
import { CONTROL_TERMS, type ControlAction } from "@orchesh/shared";
import { looksLikeSecretReply, SECRET_IN_CHAT, SECRET_NOT_KEPT } from "../brain/context";
import { bare, zIntent, type Intent, type IntentName } from "./intent";
import { deriveState, type ControllerFacts, type ControllerState } from "./state";
import { allowedIntents, decide, type Action, type ActionKind } from "./table";

/** The side panel frames that carry a user act (packages/shared ext-protocol.ts zClientFrame). */
export type PanelFrame = { t: "continue"; auto?: true } | { t: "control"; action: ControlAction };

export type UserEvent =
  | { via: "words"; text: string }
  /** A card button: the card names the intent (zod-checked here; a bad one runs nothing). */
  | { via: "button"; intent: unknown }
  | { via: "panel"; frame: PanelFrame };

/** What one effect did. `say`: a code line that replaces the brain's words (a fact the user must read). */
export type EffectOut = { ok: boolean; say?: string };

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
  /** A start with no run yet (site question, held start) is dropped: the part of chat/actions.ts newChat:639 that drops them. */
  dropStart(chatId: string): Promise<EffectOut>;
  /** engine/training.ts humanDone:1347 (a stuck learning step, page compare). null: not such a step. */
  humanDone(runId: string): Promise<EffectOut | null>;
  /** engine/training.ts userSubmitted:1370 (D-152, the learning field review). null: not at that review. */
  userSubmitted(runId: string): Promise<EffectOut | null>;
  /** engine/training.ts pageLoadAgain:1514 + the start again (chat/actions.ts load_retry:1192). */
  pageLoadAgain(runId: string): Promise<EffectOut>;
  /** engine/training.ts steerRun:1459 (keep / take as a hint on a stuck step / reopen; aborts the act in flight). */
  steerRun(runId: string, words: string): Promise<EffectOut>;
  /** engine/training.ts abortCurrentStep:1147. */
  abortCurrentStep(runId: string): Promise<boolean>;
  /** D-cc2: engine/approve.ts approveCheck:19 + the approve_click frame (chat/actions.ts:1338); no gate row: the saved run's review confirm (confirmFieldReview:1002). */
  approveClick(runId: string, gateId: string | null): Promise<EffectOut>;
  /** engine/training.ts declineSubmit:1122. */
  declineSubmit(runId: string, instead: string | undefined): Promise<EffectOut>;
  /** The open question: chat/actions.ts answerSite:890, lib/chat-answer.ts answerWaiting:70, the rule card (siteRuleDecided). */
  answer(chatId: string, runId: string | null, words: string, option: number | undefined): Promise<EffectOut>;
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
  checkPost(runId: string, of: "step" | "wait"): Promise<EffectOut>;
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

export interface HandleDeps {
  facts(chatId: string): Promise<ControllerFacts>;
  /** ORCHESH_BRAIN (brain.ts brainOn). Off: buttons and "/" commands only. */
  brainOn: boolean;
  /**
   * The brain (phase 2: brainChat with brain-context.ts intentTool(allowed)). It stores the user's message (I4: typed
   * values saved and masked) and returns its pick: an intent from `allowed` and its words. null: no answer.
   */
  classify(chatId: string, text: string, view: { state: ControllerState; allowed: IntentName[] }): Promise<{ intent: unknown; reply: string } | null>;
  /** Stores the user's words when no model call does it ("/" command, brain off, a secret not kept). */
  appendUser(chatId: string, text: string): Promise<void>;
  /** The one reply to a chat message. */
  reply(chatId: string, text: string): Promise<void>;
  effects: Effects;
}

export type Handled = {
  state: ControllerState;
  intent: Intent | null;
  action: Action | null;
  ok: boolean;
  /** The reply (chat words), or the status line for a button / panel act ("" = nothing to show). */
  reply: string;
};

/** Gates whose answer is a password, a code or a PIN: a short chat message then is never kept (D-rev10, R2). */
const SECRET_GATES: ReadonlySet<string> = new Set(["LOGIN", "OTP", "CAPTCHA", "AADHAAR", "EVC", "DSC", "PAYMENT"]);

/** A panel frame as an intent. take_over and skip keep their own path in phase 1 (null here). */
export function panelIntent(f: PanelFrame): Intent | null {
  if (f.t === "continue") return bare("confirm_done");
  if (f.action === "pause" || f.action === "resume" || f.action === "stop") return bare(f.action);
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

const notNow = (allowed: readonly IntentName[]) => CONTROL_TERMS.notNow(allowed.map((i) => CONTROL_TERMS.intent[i]).join(", "));

/** `guarded`: words not kept (R2 guard); a failed or refused action answers SECRET_IN_CHAT. */
type Picked = { intent: Intent; words?: string; guarded?: boolean } | { reply: string };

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
  // D-rev10 (R2): a login / OTP / captcha-like step waits and the words are 1-2 non-command words: maybe the secret
  // itself. Not stored, not sent to the model. They may also be "ok sorted": the only meaning that needs no words is
  // "I did my step", so code checks the page (confirm_done). No pass: one honest line (SECRET_IN_CHAT).
  if (s.gateKind && SECRET_GATES.has(s.gateKind) && looksLikeSecretReply(text)) {
    await deps.appendUser(chatId, SECRET_NOT_KEPT);
    return { intent: bare("confirm_done"), guarded: true };
  }
  if (/^\s*\//.test(text)) {
    await deps.appendUser(chatId, text);
    const intent = slashIntent(text);
    return intent ? { intent } : { reply: CONTROL_TERMS.useButtons };
  }
  if (!deps.brainOn) {
    await deps.appendUser(chatId, text);
    const order = zIntent.safeParse({ intent: "new_order", order: text });
    return NO_ACTIVE_RUN.has(s.name) && order.success ? { intent: order.data } : { reply: CONTROL_TERMS.useButtons };
  }
  const out = await deps.classify(chatId, text, { state: s, allowed });
  if (!out) return { reply: CONTROL_TERMS.noThink };
  const p = zIntent.safeParse(out.intent);
  // The tool enum holds only `allowed`; a pick outside it (or a broken one) runs nothing (I8: never a false promise).
  if (!p.success || !allowed.includes(p.data.intent)) return { reply: notNow(allowed) };
  return { intent: p.data, words: out.reply.trim() || undefined };
}

/** Runs one decided action through the effects. Pure dispatch: the table decided; this only composes calls. */
async function runAction(kind: ActionKind, intent: Intent, s: ControllerState, chatId: string, text: string, fx: Effects): Promise<EffectOut> {
  const id = s.runId;
  const no: EffectOut = { ok: false };
  const order = intent.intent === "new_order" || intent.intent === "side_task" ? intent.order : text;
  const hint = intent.intent === "steer" ? intent.hint : text;
  switch (kind) {
    case "start": return fx.start(chatId, order);
    case "new_chat": return fx.newChat(order);
    case "park_and_start": {
      if (!id) return no;
      const parked = await fx.parkRun(chatId, id);
      return parked.ok ? fx.start(chatId, order) : parked;
    }
    case "check_step": return id ? fx.checkPost(id, "step") : no;
    case "check_wait": {
      if (!id) return no;
      if (s.wait === "stuck" && s.stuckLoad) return fx.pageLoadAgain(id); // "I opened it" on the page-load step
      if (s.wait === "stuck") return (await fx.humanDone(id)) ?? fx.checkPost(id, "wait");
      if (s.wait === "approve") return (await fx.userSubmitted(id)) ?? fx.checkPost(id, "wait"); // "I pressed Send"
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
    case "keep_hint": return id ? fx.steerRun(id, hint) : no;
    case "hint_retry":
      if (!id) return no;
      return s.name === "needs_repair" ? fx.heal(id, hint) : fx.steerRun(id, hint);
    case "stop":
      if (!id) return s.name === "starting" ? fx.dropStart(chatId) : no;
      return fx.controlRun(id, "stop");
    case "pause": return id ? fx.controlRun(id, "pause") : no;
    case "resume":
    case "resume_check":
    case "resume_retry": {
      if (!id) return no;
      const back = s.parkKind === "side_task" ? await fx.unparkRun(chatId, id) : await fx.controlRun(id, "resume");
      if (!back.ok || kind === "resume") return back;
      return kind === "resume_check" ? fx.checkPost(id, "step") : fx.redoStep(id);
    }
    case "approve_click": return id ? fx.approveClick(id, s.gateId) : no;
    case "decline": return id ? fx.declineSubmit(id, intent.intent === "decline" ? intent.instead : undefined) : no;
    case "answer": return fx.answer(chatId, id, text, intent.intent === "answer" ? intent.option : undefined);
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

/**
 * The one entry: chat words, a card button or a side panel frame for one chat. Words get exactly one reply
 * (`deps.reply`); a button or a frame returns its status line instead (the card or the panel shows it).
 */
export async function handleUserEvent(chatId: string, event: UserEvent, deps: HandleDeps): Promise<Handled> {
  const state = deriveState(await deps.facts(chatId));
  const allowed = allowedIntents(state);
  const words = event.via === "words";
  const done = async (h: Omit<Handled, "state">): Promise<Handled> => {
    if (words && h.reply) await deps.reply(chatId, h.reply);
    return { state, ...h };
  };

  const picked = await pick(chatId, event, state, allowed, deps);
  if ("reply" in picked) return done({ intent: null, action: null, ok: false, reply: picked.reply });

  const action = decide(state, picked.intent);
  if (action.kind === "not_allowed") {
    return done({ intent: picked.intent, action, ok: false, reply: picked.guarded ? SECRET_IN_CHAT : notNow(action.allowed) });
  }
  // Guarded words are never passed on: the effects get no text.
  const text = words && !picked.guarded ? event.text : "";
  const out = await runAction(action.kind, picked.intent, state, chatId, text, deps.effects);
  // The reply is written after the result: a code fact first, then the brain's words (only when it worked), then ours.
  const reply = out.ok
    ? out.say ?? picked.words ?? CONTROL_TERMS.done[action.kind]
    : picked.guarded ? SECRET_IN_CHAT : out.say ?? CONTROL_TERMS.failed;
  return done({ intent: picked.intent, action, ok: out.ok, reply });
}

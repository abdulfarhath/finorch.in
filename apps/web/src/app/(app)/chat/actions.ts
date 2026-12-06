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
import { revalidate } from "@/lib/revalidate";
import { z } from "zod";
import { scanPii } from "@orchesh/ai-proxy";
import {
  and, approveMemory, chatHead, chatOfRun, chatTaskStateOf, closeGate, createRun, currentChatId, desc, eq, forgetMemory, gateEvents, isNotNull, isNull, isTerminal, loadVerifiedSkill, nameChatOfRun, newOrderChat, putTaskState, rules, RunError, runs, runSteps, SessionError, SkillIntegrityError, skills,
  saveRunFeedback, activeRunForChat, chatAgentSkill, chatTab, setChatAgentSkill, setParkedRun, subagents, transition, workSessions, memories, messages, sql, type Tx,
} from "@orchesh/db";
import {
  DECK_TERMS, FEEDBACK_TERMS, labelOfName, isSessionValueName, SAVE_SUBAGENT_TERMS, zRunFeedback, zRunMode, zRunStatus, type DispatchInput, type RunStatus,
  SKILL_MSG_TERMS
} from "@orchesh/shared";
import { zTemplateAction } from "@/components/templates/actions";
import type { MissingDataData } from "@/components/templates/schemas";
import { auditAs } from "@/lib/audit";
import { agentPalettes, agentPalette } from "@/lib/cards/enrich";
import { dispatchPick } from "@/lib/dispatch-pick";
import { focusRunTab, retryRun, useThisTabForRun, saveGateInput, startDemoRun, startTrainingRun, takeOverRun, valuesProvided } from "@/lib/engine/api";
import { missingDataSaved } from "@/lib/engine/loop";
import { hintHasSecret, steerWords } from "@/lib/engine/hints";
import { declineSubmit, fillLoginNow, humanDone, pageLoadAgain, secretsGiven, siteRuleDecided, turnTraining, userSubmitted, waitsOnHumanStep } from "@/lib/engine/training";
import { approveCheck } from "@/lib/engine/approve";
import { claimForYes, closedWords, connectorDeps, declineConnector, DECLINED_WORDS, finishClaimed, runClaimed } from "@/lib/connections/server";
import { approveSteps, useConnector } from "@/lib/connections/run-tool";
import { declinedWords } from "@/lib/engine/hands-cards";
import { hasSocket, sendToRun } from "@/lib/ws/gateway";
import { needsStartAgain } from "@/lib/ws/socket-gone";
import { isDoneWords } from "@/lib/done-words";
import { handoffChatLine, handoffWords } from "@/components/templates/handoff";
import { chatTurn, keptGoal, siteStartUrl } from "@/lib/chat-turn";
import { checkSiteUrl, siteCandidates, sureSite, type SiteCandidate } from "@/lib/order-site";
import { applyRunMode, isGovHost, modeForHosts } from "@/lib/gov";
import { runName } from "@/lib/list-format";
import { fillFromOrder } from "@/lib/order-values";
import { knownCard } from "@/lib/known-subagent";
import { routeSkill } from "@/lib/route-skill";
import { sameHost } from "@/lib/route-skill-check";
import { errorCard, route } from "@/lib/orchestrator";
import { answerWaiting, looksLikeOrder, waitingAsk } from "@/lib/chat-answer";
import { appendCard, chatOf, textCard, userSession } from "@/lib/orchestrator-chat";
import { brainChat, brainOn, modelThink, type ChatDeps } from "@/lib/brain/brain";
import { parkedRunOf, parkRun } from "@/lib/brain/park";
import { brainSummaryLater } from "@/lib/brain/summary-later";
import { runIsOpen } from "@/lib/brain/context";
import { loadBrainFacts, type LoadedFacts } from "@/lib/brain/load";
import { choiceCard, type BrainHands } from "@/lib/brain/tools";
import { loadReview, ReviewError } from "@/lib/review";
import { confirmRule, RuleError } from "@/lib/rules";
import { controlRun, runStatusChanged } from "@/lib/runs";
import { saveCardResult, saveDraft, SaveRefused, zSave } from "@/lib/save-subagent";
import { withRequestUser } from "@/lib/session";
import { chatContext, REFUSED_WORDS, rememberedWords, siteKey, teachingFrom } from "@/lib/memory/memory";
import { keepRule, userTextsOf, valueCheck } from "@/lib/memory/server";
import { SessionActionError, addAskedValue, filledValueNames } from "@/lib/sessions";
import { scopeRunValues } from "@/lib/start-values";
import { runTokenCap } from "@/lib/engine/explorer";
import { putSessionText, submitMissingData } from "@/lib/sessions-api";
import { cleanHost, extractHosts, MAX_HOSTS, ruleCardAgain, siteCards, savedSkillHosts } from "@/lib/site-check";
import { guessStartUrl, subagentStartUrl, trainingStartUrl } from "@/lib/start-url";
import type { ExtStart } from "@/lib/tell-extension";
import { dropHeldStarts, heldStart, holdStart, sameStartAgain, takeHeldStart } from "@/lib/held-start";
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
const zWhere = z.strictObject({ sessionId: zId.optional(), chatId: zId.optional() }).optional();
const zOrder = z.strictObject({
  text: z.string().trim().min(1, "Type an order.").max(400, "Keep the order under 400 characters."),
  agentId: zId.optional(),
  sessionId: zId.optional(),
  chatId: zId.optional(),
});
type Where = { sessionId?: string; chatId?: string };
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
  const p = zOrder.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Invalid order." };
  return orderFlow(p.data, false);
}

/** `again`: the other-chat card's [stop it] (M6 E4): the user's words are already in this chat; they go on as the order. */
async function orderFlow(d: z.infer<typeof zOrder>, again: boolean): Promise<ChatResult> {
  const { text: raw, agentId, sessionId, chatId } = d;
  let out: {
    chatId: string; checking: string[]; site?: ChatResult; answer?: { userId: string; runId: string; saved: string[]; status: string };
    dispatch?: DispatchInput; start?: ExtStart; resumed?: { id: string; status: RunStatus };
  };
  const ended: { id: string; status: RunStatus }[] = [];
  try {
    out = await placeOrder(raw, agentId, { sessionId, chatId }, ended, again);
  } catch (e) {
    if (e instanceof SessionActionError) return { error: e.message };
    // A refusal (a run is already going, a rule, a review) is an error card in the chat, not a crashed page.
    return refuse(e, chatId);
  }
  for (const r of ended) runStatusChanged(r.id, r.status); // after commit: a never-started run placeOrder failed
  if (out.resumed) runStatusChanged(out.resumed.id, out.resumed.status); // after commit: the training loop tries again
  // D-rev20 (review 1): this chat's run lost the browser (another chat's run took it): any input here sends its
  // `start` again with its pin, so it takes the browser back and goes on.
  const back = out.start || out.site?.start ? undefined : await withRequestUser(async (tx) => {
    const run = await activeRunForChat(tx, out.chatId);
    return run ? startAgain(tx, run.id) : undefined;
  }).catch(() => undefined);
  if (back) out = { ...out, start: back };
  if (out.site) return paths({ chatId: out.chatId, ...out.site, ...(out.dispatch ? { dispatch: out.dispatch } : {}), ...(back ? { start: back } : {}) });
  const a = out.answer;
  if (a) {
    // After commit, like the card's "save and continue": close a replay MISSING_DATA hold; a training ASK goes on.
    if (a.saved.length) {
      await missingDataSaved(a.userId, a.runId);
      await withRequestUser((tx, user) => valuesProvided(tx, user, { runId: a.runId, names: a.saved }));
    }
    return paths({ chatId: out.chatId, status: a.status, ...(back ? { start: back } : {}) });
  }
  return paths({
    chatId: out.chatId, ...(out.checking.length ? { checking: out.checking } : {}), ...(out.dispatch ? { dispatch: out.dispatch } : {}),
    ...(out.start ? { start: out.start } : {}),
  });
}

/** loop 7.2: the dispatch event of the router's pick (agents, the picked agent's subagents; ids and names only). */
async function dispatchFor(tx: Tx, pick: Parameters<typeof dispatchPick>[0]): Promise<DispatchInput | undefined> {
  if ("t" in pick) return undefined;
  const subs = await tx.select({ id: subagents.id, agentId: subagents.agentId, name: subagents.name }).from(subagents);
  return dispatchPick(pick, await agentPalettes(tx), subs) ?? undefined;
}

const NOT_KEPT_ORDER = "(Order not kept: it looked like personal data.)";
const PII_WORDS = "This looks like personal data. Do not type PAN, Aadhaar, OTP, passwords or bank numbers here; they come from your session.";

/**
 * M6 E2 (D-chat1, replaces D-core1's guessing): one chat is one conversation and one agent. The chat's first order
 * goes the new-order way (routing, "I know this one", site check, learning); a message while this chat's run is open
 * is a turn of it; after that run ended, the next run of the same agent starts in this chat (same site, any time
 * later). The text never decides, and the user is never asked "new or same?": a new order is a new chat (the rail's
 * "new chat" button, `newChat`). E4: a first or next order while another chat's run is open gets the other-chat card.
 */
async function placeOrder(raw: string, agentId: string | undefined, where: Where, ended: { id: string; status: RunStatus }[], again: boolean) {
  return withRequestUser(async (tx, user) => {
    const chatId = await chatFor(tx, user, where);
    // M10 I2 (D-brain1): every message goes to the brain after the code checks (ORCHESH_BRAIN=0: the code path below).
    // `again` (the other-chat card's [stop it]): the words are in the chat already and go on as the order.
    if (brainOn() && !again) return brainOrder(tx, user, chatId, raw, agentId, where, ended);
    if (!again && isDoneWords(raw)) {
      // M8 F4: "done" / "did it" / "ok" while this chat's run waits on a your-turn step = the card's main button.
      const done = await doneTurn(tx, user, chatId, raw);
      if (done) return done;
    }
    if (!again) {
      // A run of this chat waits for a value: the reply is that value (lib/chat-answer.ts), not an order. It is not
      // PII-scanned: it goes to the session vault only, never to an AI call. "/…", "order …" = not an answer.
      if (!looksLikeOrder(raw)) {
        // A training start waits for its site (the "where should I do this?" card): the reply answers it.
        const site = await answerSite(tx, user, chatId, raw);
        if (site) return { chatId, checking: [] as string[], site };
        const w = await waitingAsk(tx, chatId);
        if (w) {
          const r = await answerWaiting(tx, user, chatId, w, raw);
          return { chatId, checking: [] as string[], answer: { userId: user.id, runId: w.runId, ...r } };
        }
      }
      // M5 D3: "remember …" / "always …" / "never …" is a rule for later runs (plain code, no AI), not an order or a turn.
      const taught = await teach(tx, user, chatId, raw);
      if (taught) return taught;
    }
    const task = await chatTaskStateOf(tx, chatId);
    const chatRun = task?.runId ? await runOfChat(tx, user, task.runId, ended) : null;
    const turn = chatTurn({ text: raw, hosts: extractHosts(raw), task, chatRun });
    if (turn.kind === "turn") return takeTurn(tx, user, chatId, turn.runId, raw);
    const text = raw.trim();
    // CORE2-5 (R-5, RN-4): an open run in ANOTHER chat never blocks this order (one active run per chat, 0020).
    if (turn.kind === "next") return nextRun(tx, user, chatId, { text, agentId, site: turn.site, newSite: turn.newSite, prevGoal: turn.prevGoal, echo: !again });
    return firstOrder(tx, user, chatId, { text, agentId, sessionId: where.sessionId, echo: !again });
  });
}

type OrderOut = {
  chatId: string; checking: string[]; site?: ChatResult; answer?: { userId: string; runId: string; saved: string[]; status: string };
  dispatch?: DispatchInput; start?: ExtStart; resumed?: { id: string; status: RunStatus };
};

/** M10: honest notes when a hand could not do what the brain asked (added to its reply). */
const STEER_NOT_TAKEN = "(The run could not take that right now.)";
const STEER_WAITS_FOR_YOU = "The task waits for you now: do your step in the card above (or under \"your turn\"). Then I go on.";
const CONTROL_FAILED = "(The run could not do that now.)";
const RULE_REFUSED = "(I did not keep that rule: it looked like personal data or a secret.)";
/** M12 notes. */
const SIDE_PARKED = "(Another task is already parked for a side task. Finish or stop this one first.)";
const RULE_KEPT_ALREADY = "(I follow this rule already.)";
const RULE_CARD_OPEN = "(The rule card above is still open: press keep this or forget.)";

/**
 * M10 I2 + I4 (D-brain1): the chat's message through the brain (lib/brain/brain.ts brainChat). Code first, exact:
 * done words on a waiting step (doneTurn), an answer to an open site question or value ask, a "remember …" command.
 * Then a value typed in plain chat is saved in the session (the missing_data path) and masked; the brain answers in
 * its own words and its tools use the existing code: start = today's first order / next run; steer = turnTraining;
 * ask_value = addAskedValue + the missing_data card; pause / resume / stop = controlRun; remember = a proposed rule.
 * Status changes go to `ended` (runStatusChanged after commit).
 */
async function brainOrder(
  tx: Tx, user: { id: string }, chatId: string, raw: string, agentId: string | undefined, where: Where,
  ended: { id: string; status: RunStatus }[],
): Promise<OrderOut> {
  let loaded: LoadedFacts | null = null;
  let started: OrderOut | null = null;
  let answer: OrderOut["answer"];
  const facts = async () => (loaded ??= await loadBrainFacts(tx, chatId));
  const openRun = () => (loaded && runIsOpen(loaded.facts.run) ? loaded.runId : null);
  const sessionOf = async () => (await facts()).sessionId ?? (await userSession(tx, user.id)).id;

  const hands: BrainHands = {
    start: async (goal, plan, o) => {
      const task = await chatTaskStateOf(tx, chatId);
      const chatRun = task?.runId ? await runOfChat(tx, user, task.runId, ended) : null;
      const turn = chatTurn({ text: goal, hosts: extractHosts(goal), task, chatRun });
      if (turn.kind === "turn") {
        if (!o?.side) return { ok: false, note: "(A task is already open in this chat.)" };
        // M12 J7 (D-cc4): a side task. One parked run per chat; E4 (another chat's open run) is checked BEFORE the park.
        if (await parkedRunOf(tx, chatId)) return { ok: false, note: SIDE_PARKED };
        ended.push(await parkRun(tx, who(user), chatId, turn.runId));
        // The side task is a new task (routing, its own site), in this chat and work session.
        started = await firstOrder(tx, user, chatId, { text: goal, agentId, sessionId: where.sessionId, echo: false });
      } else {
        // CORE2-5 (RN-4): another chat's open run never blocks this order.
        started = turn.kind === "next"
          ? await nextRun(tx, user, chatId, { text: goal, agentId, site: turn.site, newSite: turn.newSite, prevGoal: turn.prevGoal, echo: false })
          : await firstOrder(tx, user, chatId, { text: goal, agentId, sessionId: where.sessionId, echo: false });
      }
      // Owner 6 Dec 2026: the plan the reply showed becomes the run card's live checklist (words only, checked in tools.ts).
      const runId = (started as OrderOut | null)?.start?.run_id ?? (started as OrderOut | null)?.site?.start?.run_id; // CORE2-4: a learning start sits in `site`
      if (plan?.length && runId) {
        const [r] = await tx.select({ ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).for("update");
        if (r) await tx.update(runs).set({ loopState: { ...(r.ls ?? {}), plan: plan.slice(0, 8), planDone: 0 } }).where(eq(runs.id, runId));
      }
      return { ok: true };
    },
    steer: async (guidance) => {
      const runId = openRun();
      if (!runId) return { ok: false, note: STEER_NOT_TAKEN };
      const t = await turnTraining(tx, runId, guidance);
      if (t?.resumed) ended.push({ id: t.resumed.id, status: t.resumed.status });
      if (!t) return { ok: false, note: STEER_NOT_TAKEN };
      // Owner 2026-12-06: the run waits for the user (or is paused), so the hands do nothing now. Code says so; the
      // model's "I search now" would be untrue.
      if (t.noted && t.state === "waiting") return { ok: true, say: `${steerWords("waiting")} ${STEER_WAITS_FOR_YOU}` };
      if (t.noted && t.state === "paused") return { ok: true, say: steerWords("paused") };
      return { ok: true };
    },
    askValue: async (v) => {
      const runId = openRun();
      // CORE2-1: an ask of the open run is that run's value. CORE2-1b: with no run open the answer is a profile fact
      // (profile) or a task input that waits in this chat for its next run (saveMissingData, noRunScope).
      if (runId) await addAskedValue(tx, user, { runId, name: v.name, label: v.label.slice(0, 120) });
      const label = `${v.label}${v.why ? `: ${v.why}` : ""}`.slice(0, 120);
      await appendCard(tx, user.id, "assistant", { t: "missing_data", v: 1, data: { ...(runId ? { runId } : {}), items: [{ key: v.name, label, type: "text" }] } }, { chatId });
      return { ok: true };
    },
    control: async (action) => {
      // M12 J7: resume with the chat's parked run and no other open run = back to the parked task.
      const parked = action === "resume" ? await parkedRunOf(tx, chatId) : null;
      if (parked && (!openRun() || openRun() === parked.id)) {
        try {
          const start = await tx.transaction((sp) => unparkRun(sp, user, chatId, parked.id));
          started = { chatId, checking: [], start };
          return { ok: true };
        } catch (e) {
          if (e instanceof RunError) return { ok: false, note: CONTROL_FAILED };
          throw e;
        }
      }
      const runId = openRun();
      if (!runId) return { ok: false, note: CONTROL_FAILED };
      try {
        const run = await tx.transaction((sp) => controlRun(sp, who(user), runId, action)); // savepoint: a refused move keeps the tx
        ended.push({ id: run.id, status: run.status });
        return action === "pause" ? { ok: true, buttons: [{ label: "stop", action: { type: "run_stop", runId } }] } : { ok: true };
      } catch (e) {
        if (e instanceof RunError) return { ok: false, note: CONTROL_FAILED };
        throw e;
      }
    },
    remember: async (rule) => {
      const site = siteKey((await chatTaskStateOf(tx, chatId))?.site);
      const kept = await keepRule(tx, user, { text: rule, scope: site ? "site" : "me", scopeKey: site, status: "proposed", source: "correction" }, rule);
      if (!("id" in kept)) return { ok: false, note: RULE_REFUSED };
      // C8 (owner 6 Dec: the same rule card twice): a rule kept already, or one whose card is open in this chat, gets no new card.
      const [mem] = await tx.select({ status: memories.status }).from(memories).where(eq(memories.id, kept.id)).limit(1);
      if (mem?.status === "approved") return { ok: false, note: RULE_KEPT_ALREADY };
      const [open] = await tx.select({ id: messages.id }).from(messages)
        .where(and(eq(messages.chatId, chatId), sql`${messages.card}->'data'->'memory'->>'memoryId' = ${kept.id}`)).limit(1);
      if (open) return { ok: false, note: RULE_CARD_OPEN };
      await appendCard(tx, user.id, "assistant", { t: "text", v: 1, data: { markdown: `Keep this as a rule for next time? ${rule}`.slice(0, 1200), memory: { memoryId: kept.id, ask: "keep" } } }, { chatId });
      return { ok: true };
    },
    // M12 J8 (D-cc5): the question with one `say` button per checked option (built by code: choiceCard).
    askChoice: async (c) => {
      await appendCard(tx, user.id, "assistant", choiceCard(c.question, c.options), { chatId, by: "code" });
      return { ok: true };
    },
    // C1 (D-conn1): a tool of a connected app. Its card (value-blind result, or "Send …?" for a send tool, D-cc2).
    useConnector: async (tool, input) => {
      const r = await useConnector(connectorDeps(tx, user.id, { chatId, sessionId: await sessionOf(), runId: openRun() }), { tool, input });
      if (!r.ok) return { ok: false, note: r.note };
      await appendCard(tx, user.id, "assistant", r.card, { chatId, by: "code" });
      await auditAs(tx, who(user), r.asked ? "connector.ask" : "connector.use", tool.slice(0, 200), r.stored.map((x) => x.name).join(" ").slice(0, 500));
      return { ok: true };
    },
  };

  const deps: ChatDeps<OrderOut> = {
    done: () => doneTurn(tx, user, chatId, raw),
    answer: async () => {
      // "/…", "order …" = not an answer. A reply to the site question, then a value the run asks for (lib/chat-answer.ts).
      if (looksLikeOrder(raw)) return null;
      const site = await answerSite(tx, user, chatId, raw);
      if (site) return { chatId, checking: [], site };
      const w = await waitingAsk(tx, chatId);
      if (!w) return null;
      const r = await answerWaiting(tx, user, chatId, w, raw);
      return { chatId, checking: [], answer: { userId: user.id, runId: w.runId, ...r } };
    },
    teach: () => teach(tx, user, chatId, raw),
    // D-rev10: + the value names the session already holds (a typed value never replaces one without claim words).
    facts: async () => {
      const f = await facts();
      const filled = new Set((await filledValueNames(tx, user.id, openRun(), chatId)));
      return { ...f, filled };
    },
    // I4: a value typed in plain chat: the same vault path and checks as the missing_data card ("save and continue").
    saveValues: async (found) => {
      const runId = openRun() ?? undefined;
      const r = await submitMissingData(tx, user, { sessionId: await sessionOf(), runId, ...(runId ? {} : { chatId }), values: found.map((f) => ({ key: f.name, value: f.value })), fileKeys: [] });
      if (runId && r.filled.length) answer = { userId: user.id, runId, saved: r.filled, status: "Saved." };
      return r.filled;
    },
    appendUser: (text, o) => appendCard(tx, user.id, "user", textCard(text), { chatId, ...(o.order ? { order: true as const } : {}) }),
    appendReply: (text, o) => appendCard(tx, user.id, "assistant",
      { t: "text", v: 1, data: { markdown: text.slice(0, 1200), ...(o.buttons ? { buttons: o.buttons } : {}) } }, { chatId, by: o.by, tok: o.tok }),
    // D-rev10: the open run's id (and its cap) in ctx, so brain calls count against the run's token cap.
    think: async (vars) => {
      const runId = openRun();
      const cap = runId && loaded?.facts.run?.mode === "training" ? await runTokenCap(tx, user.id) : undefined;
      return modelThink({ tx, userId: user.id, sessionId: await sessionOf(), ...(runId ? { runId } : {}), ...(cap ? { runTokenCap: cap } : {}) })(vars);
    },
    hands,
  };
  const r = await brainChat(raw, deps);
  brainSummaryLater(user.id, chatId); // M12 J9: after commit (a short delay); one small call only when 8 more turns are old
  if (r.via === "code") return r.result;
  const out: OrderOut = started ?? { chatId, checking: [] };
  return answer ? { ...out, answer: { ...answer, status: r.reply.slice(0, 200) } } : out;
}

/** M6 E2: the chat's first order: the new-order path (router, "I know this one", site check, learning) in THIS chat. */
async function firstOrder(tx: Tx, user: { id: string }, chatId: string, o: { text: string; agentId?: string; sessionId?: string; echo: boolean }) {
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
  const pick = await routeSkill(tx, { userId: user.id, sessionId: session.id }, text);
  if (pick.skill) {
    const k = { subagentId: pick.skill.id, agentId: pick.skill.agentId, name: pick.skill.name, score: 0 };
    await appendCard(tx, user.id, "assistant", knownCard(k, { taskText: text, ...(agentId ?? chatAgent ? { agentId: agentId ?? chatAgent! } : {}) }), { chatId });
    return { chatId, checking: [] as string[], dispatch: await dispatchFor(tx, { subagentId: k.subagentId }) };
  }
  const reply = await route(tx, user.id, { message: text, sessionId: session.id, agentId: agentId ?? chatAgent ?? undefined });
  if ("card" in reply) await appendCard(tx, user.id, "assistant", reply.card, { by: reply.by, tok: reply.tok, chatId });
  const linked = extractHosts(text);
  const fromSkill = ("run" in reply ? await savedSkillHosts(tx, reply.run.subagentId) : []).filter((h) => !linked.includes(h));
  const hosts = [...linked.map((host) => ({ host, linked: true })), ...fromSkill.map((host) => ({ host, linked: false }))].slice(0, MAX_HOSTS);
  // loop 9.5 (D-136): no saved subagent = learning starts now, no teach card. startTraining checks the site first
  // (a new site gets its ONE rule card and the start is held until allow), so no rule card is asked for here.
  const ask = !("learn" in reply);
  const checking = await siteCards(tx, user.id, hosts, chatId, { ask });
  const dispatch = await dispatchFor(tx, "run" in reply ? reply.run : "learn" in reply ? reply : reply.card);
  if ("learn" in reply) {
    const learn = { ...reply.learn, taskText: reply.learn.taskText || text };
    // D-rev21: a saved skill that does this was already asked for above (route_skill); no word-overlap guess here.
    const r = await startTraining(tx, user, chatId, learn);
    return { chatId, checking: [] as string[], dispatch, site: { ...r, checking: [...checking, ...(r.checking ?? [])] } };
  }
  if (!("run" in reply)) return { chatId, checking, dispatch };
  // D-rev21 (D-rev20 rule): the router's keyword pick in a new chat is offered too ("I know this one"), never run
  // unasked: only the chat that owns a skill replays it without asking (nextRun).
  const [sub] = await tx.select({ name: subagents.name }).from(subagents).where(eq(subagents.id, reply.run.subagentId)).limit(1);
  const k = { subagentId: reply.run.subagentId, agentId: reply.run.agentId, name: sub?.name ?? "a saved skill", score: 0 };
  await appendCard(tx, user.id, "assistant", knownCard(k, { taskText: text, ...(agentId ?? chatAgent ? { agentId: agentId ?? chatAgent! } : {}) }), { chatId });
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
 * M3 C1 (generalises D-119): a message while this chat's run is open is a turn of that run. PII / secret check first
 * (not kept, not a hint). A training run takes it (turnTraining): a stuck step as a hint that resumes it, a working
 * run as a hint for its next step. Every other case (a gate, a replay run, a value in the words) never sends the words
 * to the AI (R2/R3): the reply says what the run waits for. M6 E3: no "stop it and do my new order" button.
 */
async function takeTurn(tx: Tx, user: { id: string }, chatId: string, runId: string, raw: string) {
  const pii = scanPii([raw]).length > 0 || hintHasSecret(raw);
  await appendCard(tx, user.id, "user", textCard(pii ? "(Message not kept: it looked like personal data or a secret.)" : raw), { chatId });
  const [r] = await tx.select({ goal: runs.goal, mode: runs.mode, status: runs.status, ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).limit(1);
  const t = !pii && r?.mode === zRunMode.enum.training ? await turnTraining(tx, runId, raw) : null;
  if (t?.resumed) {
    // M8 F5: "Keep this as a rule?" (M5 D3, a PROPOSED site rule) is asked only when the hint led to a step that
    // worked: training.ts askKeepRule, from `ruleAsk` that takeHint set. The new hand-off card replaces the old one.
    await appendCard(tx, user.id, "assistant", textCard(HINT_TAKEN), { chatId });
    return { chatId, checking: [] as string[], site: { status: HINT_TAKEN }, resumed: { id: t.resumed.id, status: t.resumed.status } };
  }
  if (t?.noted) {
    const said = steerWords(t.state); // M10 I3: kept in every live state; the words say when it is used
    await appendCard(tx, user.id, "assistant", textCard(said), { chatId });
    return { chatId, checking: [] as string[], site: { status: said } };
  }
  const name = runName({ goal: r?.goal ?? null });
  let msg = notPassedWords(name);
  if (r?.status === zRunStatus.enum.waiting_human) {
    const [g] = await tx.select({ kind: gateEvents.kind }).from(gateEvents).where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
    msg = waitingStepWords(name, r.ls.site ?? r.ls.training?.domains[0], g?.kind ?? "OTHER");
  }
  await appendCard(tx, user.id, "assistant", textCard(msg), { chatId });
  return { chatId, checking: [] as string[], site: { status: msg } };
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
  // never a word of the message body ("message ravi saying check amazon" stays in the chat's site).
  const chat = await chatAgentSkill(tx, chatId);
  const pick = await routeSkill(tx, { userId: user.id }, n.text, { needSite: true, chatSite: n.newSite ? null : n.site });
  if (!n.newSite && pick.site) {
    const cur = n.site ? siteStartUrl(n.site) : undefined;
    const curHost = cur ? new URL(cur).hostname : null;
    if (!curHost || !sameHost(pick.site, curHost)) n = { ...n, site: pick.site, newSite: true };
  }
  if (pick.skill && pick.skill.id === chat?.subagentId && !n.newSite) {
    // RN-3: the chat's own skill (same task, new values) replays; never a new learning run for it.
    if (!(await sitesAllowed(tx, pick.skill.sites))) {
      await appendCard(tx, user.id, "assistant", textCard(DECK_TERMS.allowSiteFirst), { chatId });
      return { chatId, checking: [] as string[] };
    }
    return { chatId, checking: [] as string[], start: await startSubagentRun(tx, user, chatId, pick.skill.id, n.text) };
  }
  if (pick.skill) {
    // D-rev20: a skill this chat does not own is offered ("I know this one"), never replayed unasked.
    const learn = { taskText: n.text, ...(n.agentId ?? chat?.agentId ? { agentId: n.agentId ?? chat!.agentId! } : {}) };
    await appendCard(tx, user.id, "assistant", knownCard({ subagentId: pick.skill.id, agentId: pick.skill.agentId, name: pick.skill.name, score: 0 }, learn), { chatId });
    return { chatId, checking: [] as string[] };
  }
  const routed = { agentId: chat?.agentId ?? null };
  const startUrl = n.site ? siteStartUrl(n.site) : undefined;
  const context = chatContext({ prevGoal: n.prevGoal, summary, newestFirst: before, isValue: await valueCheck(tx), order: n.text });
  // The task's own site: the open tab is used (no start_url). A newly named host: its start page opens.
  const r = await startTraining(tx, user, chatId, { taskText: n.text, agentId: n.agentId ?? routed.agentId ?? undefined, startUrl, context, followUp: !!startUrl && !n.newSite });
  return { chatId, checking: [] as string[], site: r };
}

/**
 * M5 D3: a "remember …" / "always …" / "never …" message keeps an APPROVED rule (plain code, no AI). Scope: the chat's
 * site unless the words name another (lib/memory teachingFrom). D6: PII, a secret or a session value in it -> nothing
 * is stored, the words are not shown again. null: not a rule (the message goes on as an order or a turn).
 */
async function teach(tx: Tx, user: { id: string }, chatId: string, raw: string) {
  const task = await chatTaskStateOf(tx, chatId);
  const subagentId = task?.runId ? await replaySubagent(tx, task.runId) : null;
  const t = teachingFrom(raw, { site: siteKey(task?.site), subagentId, namedHost: extractHosts(raw)[0] ?? null });
  if (!t) return null;
  const kept = await keepRule(tx, user, { ...t, status: "approved", source: "command" }, raw);
  if (!("id" in kept)) {
    await appendCard(tx, user.id, "user", textCard("(Message not kept: it looked like personal data or a secret.)"), { chatId });
    await appendCard(tx, user.id, "assistant", textCard(REFUSED_WORDS), { chatId });
    return { chatId, checking: [] as string[], site: { status: REFUSED_WORDS } };
  }
  await appendCard(tx, user.id, "user", textCard(raw.trim()), { chatId });
  const words = rememberedWords(t.text);
  await appendCard(tx, user.id, "assistant", { t: "text", v: 1, data: { markdown: words, memory: { memoryId: kept.id, ask: "forget" } } }, { chatId });
  return { chatId, checking: [] as string[], site: { status: words } };
}

/** The saved subagent a replay run runs (null: a training run, or none). */
async function replaySubagent(tx: Tx, runId: string): Promise<string | null> {
  const [r] = await tx.select({ subagentId: skills.subagentId }).from(runs).innerJoin(skills, eq(skills.id, runs.skillId))
    .where(and(eq(runs.id, runId), eq(runs.mode, zRunMode.enum.replay))).limit(1);
  return r?.subagentId ?? null;
}

/** D-119: the reply when a stuck training step took the user's words as a hint. */
const HINT_TAKEN = "Got it. Trying again with your hint.";

/** M3 C1: the reply when a working training run kept the user's words for its next step. */
/** M3 C1 / M6 E3 (M10: the old "did not pass your words on" refusal is gone): a turn the open run could not take. */
const notPassedWords = (name: string) => `The run ${name} goes on by itself. You can stop it on its card.`;

/** M8 F6: never "in the side panel": the site's tab, and the card's own button here (or a done word, F4). */
const waitingStepWords = (name: string, site: string | null | undefined, kind: string) =>
  `The run ${name} waits for one step from you. ${handoffChatLine(site, handoffWords(kind, site).button)}`;

const GOING_ON = "Going on.";

/**
 * M8 F3 / F4: the main button of the card a run waits on. A stuck training step: humanDone ("done" always works: the
 * page is compared, the step saved); `force` = "Continue anyway?" answered yes. Else the open gate is closed (R1).
 */
async function continueRun(tx: Tx, user: { id: string }, runId: string, force = false, stepId?: string) {
  const r = (await humanDone(tx, runId, { force, stepId })) ?? (await closeGate(tx, runId));
  await auditAs(tx, who(user), "run.continue", r.id, r.status);
  return r;
}

/**
 * M8 F4: a done word ("done", "did it", "ok") while this chat's run waits on a your-turn step (an open gate, or a
 * stuck training step) is that card's main button. After "I see no change. Continue anyway?" it means yes. null:
 * the run does not wait on such a step (the message goes on as an answer, a hint or a turn).
 */
async function doneTurn(tx: Tx, user: { id: string }, chatId: string, raw: string) {
  const task = await chatTaskStateOf(tx, chatId);
  if (!task?.runId) return null;
  const [r] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, task.runId)).limit(1);
  if (r?.status === zRunStatus.enum.ready_to_submit) {
    // D-152: "its done" / "sent" at "check, then you press Send" of a learning run = its "I pressed Send" button.
    const run = await userSubmitted(tx, task.runId);
    if (!run) return null;
    await appendCard(tx, user.id, "user", textCard(raw.trim()), { chatId });
    await auditAs(tx, who(user), "run.continue", run.id, "user submitted (chat words)");
    return { chatId, checking: [] as string[], site: { status: GOING_ON }, resumed: { id: run.id, status: run.status } };
  }
  if (r?.status !== zRunStatus.enum.waiting_human) return null;
  const stuck = await waitsOnHumanStep(tx, task.runId);
  const gate = stuck ? null : (await tx.select({ kind: gateEvents.kind }).from(gateEvents)
    .where(and(eq(gateEvents.runId, task.runId), isNull(gateEvents.closedAt))).limit(1))[0];
  if (!stuck && !gate) return null;
  // Review 6 Dec: a run that waits for a value (MISSING_DATA) takes the reply as that value (waitingAsk), never as "done".
  if (gate?.kind === "MISSING_DATA") return null;
  await appendCard(tx, user.id, "user", textCard(raw.trim()), { chatId });
  const run = await continueRun(tx, user, task.runId, stuck?.noChange ?? false);
  return { chatId, checking: [] as string[], site: { status: GOING_ON }, resumed: { id: run.id, status: run.status } };
}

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
    }
    return newOrderChat(tx, { userId: user.id });
  });
  revalidate("/");
  revalidate("/agents");
  return { chatId };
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
 * Replay (or prepare, R11) run of a saved soldier in the user's default session (loop 11.2), with a run_progress card. `order`: the order
 * text that started it (stored as runs.goal): the soldier's values are first taken from it (a new order wins over a
 * value an earlier order gave; a value the user typed is kept), one extraction call (lib/order-values.ts).
 */
async function startSubagentRun(tx: Tx, user: { id: string }, chatId: string, subagentId: string, order?: string, keepRunId?: string): Promise<ExtStart> {
  const [s] = await tx.select({ name: subagents.name, agentId: subagents.agentId }).from(subagents).where(eq(subagents.id, subagentId)).limit(1);
  if (!s) throw new RunError("not_found", SKILL_MSG_TERMS.notFound);
  const session = await sessionHere(tx, user, chatId);
  // The order is checked again here (a card button sends it back): one that looks like PII is not kept or used.
  const goal = order && !scanPii([order]).length ? order.replace(/\s+/g, " ").trim().slice(0, 500) : undefined;
  const created = await createRun(tx, { userId: user.id, sessionId: session.id, chatId, mode: zRunMode.enum.replay, subagentId, goal });
  // CORE2-1 (V-1, V-2): the run's values are its own: filled from this order below, else recipe default / profile / asked.
  // V-4: "run again" (`keepRunId`) copies the source run's values (source `copied`), as retry does.
  await scopeRunValues(tx, { sessionId: session.id, runId: created.id, keepRunId: keepRunId ?? null, chatId }); // CORE2-1b: + the chat's waiting values
  const mode = await applyRunMode(tx, created);
  await auditAs(tx, who(user), "run.create", created.id, `session ${session.id} · subagent ${subagentId} · ${mode}`);
  await appendCard(tx, user.id, "assistant", { t: "run_progress", v: 1, data: { runId: created.id } }, { chatId });
  if (goal && created.skillId) {
    for (const x of await fillFromOrder(tx, { userId: user.id, sessionId: session.id, runId: created.id }, goal, await skillValueItems(tx, created.skillId), { replace: true })) {
      await appendCard(tx, user.id, "assistant", textCard(`Used “${x.quote}” from your order as ${x.label}.`), { chatId });
    }
  }
  // The page the soldier's training started on: the extension opens it when no tab of the site is open.
  const startUrl = await subagentStartUrl(tx, subagentId);
  await rememberTask(tx, user, chatId, created.id, goal ?? s.name, startUrl && URL.canParse(startUrl) ? new URL(startUrl).host : null);
  await nameChatOfRun(tx, created.id, s.name, { onlyEmpty: true }); // M6 E5: a chat that runs a saved subagent takes its name once
  // CORE2-5 R-6: a chat with no skill yet owns the skill it runs (and its agent), so its next order replays it (RN-3).
  if (!(await chatAgentSkill(tx, chatId))?.subagentId) await setChatAgentSkill(tx, chatId, { subagentId });
  // CORE2-5 A4: the chat's kept tab first, only when the run has no start page (phase 2: a replay starts on its own
  // start page, as it was recorded; the kept tab may be on another page of the site, e.g. a portal's result page).
  const hint = startUrl ? null : await chatTab(tx, chatId);
  return {
    run_id: created.id, mode, title: clip(s.name, 80), who: await agentPalette(tx, s.agentId), ...(startUrl ? { start_url: startUrl } : {}),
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

type TrainInput = {
  taskText: string; agentId?: string; startUrl?: string; guide?: { text: string; fileName: string };
  /** "demo" = "i will show you" (F-03 b): the user does the task, the extension records it. Default training. */
  mode?: "training" | "demo";
  /** M3 C1: explorer context of a follow-up (the earlier goal, summary and recent messages of this chat; lib/memory chatContext, M5 C2). */
  context?: string;
  /** M3 C1: a follow-up on the site the chat works on: the extension uses the open tab (no start_url, no second tab). */
  followUp?: boolean;
};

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

const PENDING_MS = 30 * 60_000;

/** After a confirmed rule for `host`: run the start held for it in this chat, once. null = nothing held. */
async function resumeHeldStart(tx: Tx, user: { id: string }, chatId: string, host: string): Promise<ChatResult | null> {
  const held = takeHeldStart(user.id, host, chatId); // once: a second confirm does not start a second run
  return held ? startTraining(tx, user, chatId, held.input as TrainInput) : null;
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
const ORDINAL: Record<string, number> = { "1": 0, first: 0, one: 0, "2": 1, second: 1, two: 1, "3": 2, third: 2, three: 2 };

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
  const input = reply ? { ...t, taskText: `${t.taskText} — ${reply}`.slice(0, 500) } : t;
  const cands = await siteCandidates(tx, { userId: user.id }, input.taskText, await allowedHosts(tx));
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
 * A reply (order box or the card) while a training start waits for its site. Code first, no AI: an option's name,
 * host, label or position ("the first one"), or an address in the reply; else the resolver with the order so far.
 * null when nothing waits in this chat. A reply that looks like personal data is not sent to the AI.
 */
async function answerSite(tx: Tx, user: { id: string }, chatId: string, reply: string): Promise<ChatResult | null> {
  const ask = openAsk(user.id, chatId);
  if (!ask) return null;
  const r = reply.trim().slice(0, 300);
  const low = r.toLowerCase();
  const word = low.replace(/^(the|use|on|it'?s|its|for|in)\s+/g, "").replace(/\s+(one|site)$/, "").trim();
  const opt = ask.options.find((o) => optionLabel(o) === r)
    ?? (ORDINAL[word] !== undefined ? ask.options[ORDINAL[word]!] : undefined)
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
 * Start page: the card's, else a URL in the order, else the confirmed site the order names ("order on myntra ...").
 */
async function startTraining(tx: Tx, user: { id: string }, chatId: string, t: TrainInput): Promise<ChatResult> {
  const demo = t.mode === "demo";
  const named = extractHosts(t.taskText)[0] ?? null;
  const startUrl = t.startUrl ?? urlInOrder(t.taskText) ?? (named ? `https://${named}/` : await guessStartUrl(tx, t.taskText));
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
      if (rule.kind === "proposal" || rule.kind === "none") {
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
  const session = await sessionHere(tx, user, chatId);
  const input = { sessionId: session.id, chatId, goal: t.taskText, agentId: t.agentId, startUrl: host ? startUrl : undefined };
  const guideText = [t.context, t.guide?.text].filter(Boolean).join("\n\n") || undefined;
  const { runId } = demo ? await startDemoRun(tx, user, input) : await startTrainingRun(tx, user, { ...input, guideText });
  await rememberTask(tx, user, chatId, runId, t.taskText, local && startUrl ? new URL(startUrl).origin : host);
  // CORE2-5 R-6: the chat's first learning run sets the chat's agent when the order named one.
  if (t.agentId && !(await chatAgentSkill(tx, chatId))?.agentId) await setChatAgentSkill(tx, chatId, { agentId: t.agentId });
  // CORE2-1 (V-1, V-2): the run's values are its own. Training reads them from this order or asks; another order's
  // value is never typed ("husn song" bug): it belongs to that order's run.
  await scopeRunValues(tx, { sessionId: session.id, runId, keepRunId: null, chatId }); // CORE2-1b: + the chat's waiting values
  if (t.guide) await putSessionText(tx, user, { sessionId: session.id, name: "file.guide", fileName: t.guide.fileName, text: t.guide.text });
  await auditAs(tx, who(user), "run.create", runId, `session ${session.id} · ${demo ? "demo" : "training"}${t.guide ? " · guide" : ""}`);
  await appendCard(tx, user.id, "assistant", { t: "run_progress", v: 1, data: { runId } }, { chatId });
  const hint = await chatTab(tx, chatId);
  return {
    start: {
      run_id: runId, mode: demo ? "demo" : "training", title: clip(t.taskText, 80),
      // M3 C1: a follow-up works in the site's open tab (WhatsApp in a second tab says "open in another window").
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

      case "start_run":
      case "run_start": {
        const order = a.type === "run_start" ? a.taskText : undefined;
        const start = await inChat((tx, user, c) => startSubagentRun(tx, user, c, a.subagentId, order));
        return paths({ start });
      }

      case "result_feedback": {
        // loop 8.5: codes only, stored under RLS, never sent to the AI.
        const f = zRunFeedback.safeParse({ runId: a.runId, vote: a.vote, reason: a.reason });
        if (!f.success) return { error: "Invalid action." };
        await withRequestUser((tx, user) => saveRunFeedback(tx, user.id, f.data));
        return { status: FEEDBACK_TERMS.thanks };
      }

      case "run_again": {
        const start = await inChat(async (tx, user, c) => {
          const [r] = await tx.select({ subagentId: skills.subagentId }).from(runs)
            .innerJoin(skills, eq(skills.id, runs.skillId)).where(eq(runs.id, a.runId)).limit(1);
          if (!r) throw new RunError("not_found", SKILL_MSG_TERMS.noSavedToRunAgain);
          return startSubagentRun(tx, user, c, r.subagentId, undefined, a.runId); // CORE2-1 V-4: the source run's values
        });
        return paths({ start });
      }

      case "continue":
      case "done_anyway": {
        // R1: the human finished the gate. Close it; the run loop hears the status change and takes a fresh snapshot.
        // M8 F3: on a stuck training step "done" always works (humanDone); `done_anyway` = "Continue anyway?" yes.
        const run = await inChat((tx, user) => continueRun(tx, user, a.runId, a.type === "done_anyway", a.type === "done_anyway" ? a.stepId : undefined));
        runStatusChanged(run.id, run.status);
        // D-rev20 (review 1): the run lost the browser: its start goes again (with its pin), so it takes it back.
        const back = await inChat((tx) => startAgain(tx, run.id)).catch(() => undefined);
        return paths({ status: GOING_ON, ...(back ? { start: back } : {}) });
      }

      case "open_chat": return { redirect: `/?chat=${a.chatId}` };

      case "stop_other": {
        // M6 E4: the other-chat card's [stop it]: stop that run (RLS: only the caller's runs; one that already ended is
        // left alone), then this chat's order goes on (its words are in this chat already). The other chat gets no message.
        const run = await withRequestUser(async (tx, user) => {
          const [r] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, a.runId)).limit(1);
          return r && !isTerminal(r.status) ? controlRun(tx, who(user), a.runId, "stop") : null;
        });
        if (run) runStatusChanged(run.id, run.status);
        return orderFlow({ text: a.taskText, ...where }, true);
      }

      case "memory_forget":
      case "memory_keep": {
        // M5 D3: the rule card's [forget] / [keep this]. RLS: only the caller's rule. Audit: id and scope only (D6).
        const done = await withRequestUser(async (tx, user) => {
          const m = a.type === "memory_forget" ? await forgetMemory(tx, a.memoryId) : await approveMemory(tx, a.memoryId);
          if (m) await auditAs(tx, who(user), a.type === "memory_forget" ? "memory.forget" : "memory.approve", a.memoryId, m.scope);
          return !!m;
        });
        if (!done) return { error: "That rule is not kept any more." };
        revalidate("/settings");
        return { status: a.type === "memory_forget" ? "Forgotten." : "Kept. I will follow it next time." };
      }

      case "load_retry":
      case "load_opened": {
        // M3 C3: the "I can't read this page yet" card. "I opened it": look at the page again. "try again": the same,
        // and the client sends the run's start to the extension again (same run id: it reconnects, no second tab).
        const out = await inChat(async (tx) => {
          const run = await pageLoadAgain(tx, a.runId);
          if (!run || a.type === "load_opened") return { run, start: undefined };
          const [n] = await tx.select({ ls: runs.loopState }).from(runs).where(eq(runs.id, a.runId)).limit(1);
          const url = trainingStartUrl(n?.ls);
          return { run, start: { run_id: a.runId, mode: zRunMode.enum.training, ...(url ? { start_url: url } : {}) } as ExtStart };
        });
        if (!out.run) return { error: "This run is not waiting for the page any more." };
        runStatusChanged(out.run.id, out.run.status);
        return paths({ status: "Looking at the page again.", ...(out.start ? { start: out.start } : {}) });
      }

      case "run_pause":
      case "run_stop": {
        const run = await inChat((tx, user) => controlRun(tx, who(user), a.runId, a.type === "run_pause" ? "pause" : "stop"));
        runStatusChanged(run.id, run.status);
        return paths({ status: run.status === "paused" ? "Paused." : "Stopped." });
      }

      case "field_review_confirm": {
        const run = await inChat((tx, user) => confirmFieldReview(tx, user, a.runId));
        runStatusChanged(run.id, run.status);
        return paths({ status: run.status === zRunStatus.enum.running ? "Thanks. I check the page, then you name and save the agent." : "Your turn: submit on the site." });
      }

      case "take_over":
        await inChat((tx, user) => takeOverRun(tx, user, a.runId));
        return paths({ status: "The run is yours now." });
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
      case "say": {
        // M12 J8 (D-cc5): an ask_choice option = the user's own message, through the normal order path (same checks).
        const d = zOrder.safeParse({ text: a.text, ...(where.chatId ? { chatId: where.chatId } : {}), ...(where.sessionId ? { sessionId: where.sessionId } : {}) });
        if (!d.success) return { error: "Invalid action." };
        return orderFlow(d.data, false);
      }

      case "run_retry": {
        // M12 J7: [resume] on "Back to …?": the chat's parked run goes on in this chat (no run page).
        const back = await inChat(async (tx, user, c) => ((await chatTaskStateOf(tx, c))?.parkedRunId === a.runId ? unparkRun(tx, user, c, a.runId) : null));
        if (back) return paths({ start: back, status: "Going back to it." });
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
      }

      case "confirm_rule": {
        const { resumed, moved, again } = await inChat(async (tx, user, c) => {
          // A3: a card whose rule is saved already: no error card, the card shows its buttons off (facts).
          if (await ruleIsConfirmed(tx, { id: a.ruleId })) return { resumed: null, moved: [], again: true };
          await confirmRule(tx, user, a.ruleId, a.verdict);
          const [row] = await tx.select({ domain: rules.domain }).from(rules).where(eq(rules.id, a.ruleId)).limit(1);
          // D-101: a training run that waits for this site goes on (or stops) by itself.
          const moved = row ? await siteRuleDecided(tx, user, row.domain, a.verdict) : [];
          if (a.verdict === "stop") return { resumed: null, moved, again: false };
          return { resumed: row ? await resumeHeldStart(tx, user, c, row.domain) : null, moved, again: false };
        });
        for (const m of moved) runStatusChanged(m.id, m.status);
        return paths(resumed ? { ...resumed, status: resumed.status ?? "Rule saved. Training starts." }
          : { status: again ? "This rule is saved already." : ruleSavedWords(moved.length > 0, a.verdict) });
      }

      case "rule_save": {
        const done = await inChat(async (tx, user, c) => {
          const domain = a.domain.toLowerCase();
          const [row] = await tx.select({ id: rules.id }).from(rules)
            .where(and(eq(rules.domain, domain), eq(rules.action, a.action))).limit(1);
          if (!row) throw new RuleError(`No proposal for ${domain} to confirm. Check the site in Settings → Site rules.`);
          // A3: an old card whose rule is saved already: no error card, the card shows its buttons off (facts).
          if (await ruleIsConfirmed(tx, row)) return { moved: [] as Awaited<ReturnType<typeof siteRuleDecided>>, resumed: null, again: true };
          // Save the user's choice first, as confirm_rule does: without it the held start saw an open proposal and posted the card again.
          await confirmRule(tx, user, row.id, a.verdict);
          // D-101: a training run that waits for this site goes on (allow / you do it) or stops (stop) by itself.
          const moved = await siteRuleDecided(tx, user, domain, a.verdict);
          if (a.verdict === "stop") {
            const held = a.runId && !moved.some((m) => m.id === a.runId) ? await controlRun(tx, who(user), a.runId, "stop") : null;
            return { moved: held ? [...moved, { id: held.id, status: held.status }] : moved, resumed: null, again: false };
          }
          // D-97: the training start held for this site goes on by itself (the confirm above was the user's decision).
          return { moved, resumed: await resumeHeldStart(tx, user, c, domain), again: false };
        });
        for (const m of done.moved) runStatusChanged(m.id, m.status);
        return paths(done.resumed ? { ...done.resumed, status: done.resumed.status ?? "Rule saved. Training starts." }
          : { status: done.again ? "This rule is saved already." : ruleSavedWords(done.moved.length > 0, a.verdict) });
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
          // The site card (no run yet): a button or a typed name / address, like a reply in the order box.
          const r = await inChat((tx, user, c) => answerSite(tx, user, c, siteAnswer));
          return r ? paths(r) : { error: "This question is closed. Give the order again." };
        }
        const r = await inChat(async (tx, user, c) => {
          const [run] = a.runId ? await tx.select({ sessionId: runs.sessionId, mode: runs.mode }).from(runs).where(eq(runs.id, a.runId)).limit(1) : [];
          const sid = run?.sessionId ?? sessionId ?? (await userSession(tx, user.id)).id;
          const runId = run ? a.runId : undefined;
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
      case "approve_click": {
        // Yes: only from this server action (signed-in user, RLS on the run): the gate must still be this open SUBMIT
        // gate. The extension then clicks the recorded control only if the page and the control still match.
        const c = await withRequestUser(async (tx, user) => {
          const r = await approveCheck(tx, a.runId, a.gateId);
          if (r.ok) await auditAs(tx, who(user), "run.approve_click", a.runId, a.gateId);
          return r;
        });
        if (!c.ok) return { error: c.why === "closed" ? "This question is closed." : "I don't know which button to press here. Press it yourself in the tab." };
        if (!sendToRun(a.runId, c.frame)) return { error: "The Orchesh extension is not connected. Open the run's tab, or press the button yourself." };
        return { status: "Clicking it." };
      }
      case "reject_click": {
        // No, do this instead: the words steer the run (same privacy checks as any guidance); the gate closes unclicked.
        const out = await inChat(async (tx, user, c) => {
          const [g] = await tx.select({ id: gateEvents.id, kind: gateEvents.kind }).from(gateEvents)
            .where(and(eq(gateEvents.runId, a.runId), isNull(gateEvents.closedAt))).limit(1);
          if (!g || g.id !== a.gateId || g.kind !== "SUBMIT") return null;
          const pii = !!a.words && (scanPii([a.words]).length > 0 || hintHasSecret(a.words));
          const d = await declineSubmit(tx, a.runId, pii ? undefined : a.words);
          if (!d) return { run: null, said: "OK, I will not click it. Press it yourself in the tab when you want, or stop the run." };
          if (a.words) await appendCard(tx, user.id, "user", textCard(pii ? "(Message not kept: it looked like personal data or a secret.)" : a.words), { chatId: c });
          const said = declinedWords(d.steered);
          await appendCard(tx, user.id, "assistant", textCard(said), { chatId: c });
          await auditAs(tx, who(user), "run.reject_click", a.runId, a.gateId);
          return { run: d.run, said };
        });
        if (!out) return { error: "This question is closed." };
        if (out.run) {
          sendToRun(out.run.id, { t: "gate_closed" });
          runStatusChanged(out.run.id, out.run.status);
        }
        return paths({ status: out.said });
      }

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

      case "teach_start": {
        // "i will show you" (F-03 b) = a demo run keyed by run id: the extension records, the trace becomes a draft.
        const r = await inChat((tx, user, c) => startTraining(tx, user, c, { taskText: a.taskText, agentId: a.agentId, startUrl: a.startUrl, mode: a.mode }));
        return paths(r);
      }
    }
  } catch (e) {
    return refuse(e, chatId);
  }
}

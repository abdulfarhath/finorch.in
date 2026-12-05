"use server";

/**
 * Orchesh chat server actions (FX4.4). Every input is checked with zod; every card is built by server code or
 * checked by the template registry and enriched from the DB (T4–T6). Buttons never run AI text.
 *
 * - `giveOrder`: a reply while a run of the chat waits for one value saves that value (lib/chat-answer.ts; "/" or
 *   "order …" / "new order …" escapes). Every other message: PII scan first (a message that looks like PII is not
 *   stored and not routed), then the router.
 * - `runAction`: the one server side of every template button (zod union = v2.1 zChatAction ∪ zTemplateAction).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { scanPii } from "@orchesh/ai-proxy";
import {
  and, closeGate, createRun, desc, eq, isNotNull, loadVerifiedSkill, newOrderChat, RunError, rules, runSteps, runs, SessionError, SkillIntegrityError, skills,
  saveRunFeedback, subagents, transition, workSessions, type Tx,
} from "@orchesh/db";
import {
  DECK_TERMS, FEEDBACK_TERMS, labelOfName, isSessionValueName, SAVE_SUBAGENT_TERMS, TERMS, zRunFeedback, zRunMode, zRunStatus, type DispatchInput, type RunStatus,
} from "@orchesh/shared";
import { zTemplateAction } from "@/components/templates/actions";
import type { TemplateCardValue } from "@/components/templates/parse";
import type { MissingDataData } from "@/components/templates/schemas";
import { auditAs } from "@/lib/audit";
import { agentPalettes, agentPalette } from "@/lib/cards/enrich";
import { dispatchPick } from "@/lib/dispatch-pick";
import { focusRunTab, retryRun, saveGateInput, startDemoRun, startTrainingRun, takeOverRun, valuesProvided } from "@/lib/engine/api";
import { missingDataSaved } from "@/lib/engine/loop";
import { hintHasSecret } from "@/lib/engine/hints";
import { hintTraining, siteRuleDecided } from "@/lib/engine/training";
import { checkSiteUrl, siteCandidates, sureSite, type SiteCandidate } from "@/lib/order-site";
import { applyRunMode, isGovHost, modeForHosts } from "@/lib/gov";
import { runName } from "@/lib/list-format";
import { fillFromOrder } from "@/lib/order-values";
import { errorCard, route } from "@/lib/orchestrator";
import { answerWaiting, looksLikeOrder, orderText, waitingAsk } from "@/lib/chat-answer";
import { appendCard, chatOf, textCard, userSession } from "@/lib/orchestrator-chat";
import { loadReview, ReviewError } from "@/lib/review";
import { confirmRule, RuleError } from "@/lib/rules";
import { controlRun, runStatusChanged } from "@/lib/runs";
import { saveCardResult, saveDraft, SaveRefused, zSave } from "@/lib/save-subagent";
import { withRequestUser } from "@/lib/session";
import { SessionActionError, forgetOrderValues } from "@/lib/sessions";
import { putSessionText, submitMissingData } from "@/lib/sessions-api";
import { cleanHost, extractHosts, MAX_HOSTS, ruleCardAgain, siteCards, savedSkillHosts } from "@/lib/site-check";
import { guessStartUrl, subagentStartUrl, trainingStartUrl } from "@/lib/start-url";
import type { ExtStart } from "@/lib/tell-extension";
import { heldStart, holdStart, sameStartAgain, takeHeldStart } from "@/lib/held-start";
import { settingsHref } from "../settings/sections";

/**
 * `checking`: hosts whose terms check the page now starts with POST /api/site-check (A-88).
 * `start`: the client sends the extension this v3 `start` message. `redirect`: the page to open.
 */
export type ChatResult = {
  error?: string; status?: string; redirect?: string; start?: ExtStart; checking?: string[]; chatId?: string;
  /** loop 7.2: the router's pick for this order (ids and names only), drawn above the live line on Home. */
  dispatch?: DispatchInput;
};

const zId = z.uuid();
const zWhere = z.strictObject({ sessionId: zId.optional() }).optional();
const zOrder = z.strictObject({
  text: z.string().trim().min(1, "Type an order.").max(400, "Keep the order under 400 characters."),
  agentId: zId.optional(),
  sessionId: zId.optional(),
});
const who = (user: { id: string }) => ({ userId: user.id, actor: "user" });
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const paths = (r: ChatResult) => {
  revalidatePath("/");
  return r;
};

// ── order ──────────────────────────────────────────────────────────────────

/**
 * Stores the order and the commander's reply card (router first, AI only if unsure). Then the site rule cards for
 * hosts linked in the order or used by the suggested soldier (lib/site-check.ts); hosts with no rule yet are
 * returned in `checking`.
 */
export async function giveOrder(input: unknown): Promise<ChatResult> {
  const p = zOrder.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Invalid order." };
  const { text: raw, agentId, sessionId } = p.data;
  let out: {
    chatId: string; checking: string[]; site?: ChatResult; answer?: { userId: string; runId: string; saved: string[]; status: string };
    dispatch?: DispatchInput; start?: ExtStart; resumed?: { id: string; status: RunStatus };
  };
  try {
    out = await placeOrder(raw, agentId, sessionId);
  } catch (e) {
    if (e instanceof SessionActionError) return { error: e.message };
    // A refusal (a run is already going, a rule, a review) is an error card in the chat, not a crashed page.
    return refuse(e, undefined);
  }
  if (out.resumed) runStatusChanged(out.resumed.id, out.resumed.status); // after commit: the training loop tries again
  if (out.site) return paths({ chatId: out.chatId, ...out.site, ...(out.dispatch ? { dispatch: out.dispatch } : {}) });
  const a = out.answer;
  if (a) {
    // After commit, like the card's "save and continue": close a replay MISSING_DATA hold; a training ASK goes on.
    if (a.saved.length) {
      await missingDataSaved(a.userId, a.runId);
      await withRequestUser((tx, user) => valuesProvided(tx, user, { runId: a.runId, names: a.saved }));
    }
    return paths({ chatId: out.chatId, status: a.status });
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

async function placeOrder(raw: string, agentId: string | undefined, sessionId: string | undefined) {
  return withRequestUser(async (tx, user) => {
    let chatId = await chatOf(tx, user.id, sessionId);
    // A run of this chat waits for a value: the reply is that value (lib/chat-answer.ts), not an order. It is not
    // PII-scanned: it goes to the session vault only, never to an AI call. "/…", "order …", "new order …" = an order.
    if (!looksLikeOrder(raw)) {
      // A training start waits for its site (the "where should I do this?" card): the reply answers it, never a new order.
      const site = await answerSite(tx, user, chatId, raw);
      if (site) return { chatId, checking: [] as string[], site };
      const w = await waitingAsk(tx, chatId);
      if (w) {
        const r = await answerWaiting(tx, user, chatId, w, raw);
        return { chatId, checking: [] as string[], answer: { userId: user.id, runId: w.runId, ...r } };
      }
      // D-119: a run of this chat waits for the user's one step in the site tab. Plain words are not a new order
      // (they were matched to an unrelated soldier). Changed 6 Dec 2026: a TRAINING run on a stuck step (not an R4
      // gate) takes them as a hint and tries again, after scanPii and a session value check (hintTraining). Every
      // other wait (a gate, a replay run) never sends them to the AI (R2/R3: they can hold a value).
      const waits = await waitingStep(tx, chatId);
      if (waits) {
        // A password / PIN / OTP typed here (hintHasSecret) is treated like PII: not kept, not a hint, no button.
        const pii = scanPii([raw]).length > 0 || hintHasSecret(raw);
        await appendCard(tx, user.id, "user", textCard(pii ? "(Message not kept: it looked like personal data or a secret.)" : raw), { chatId });
        const resumed = !pii && waits.mode === zRunMode.enum.training ? await hintTraining(tx, waits.id, raw) : null;
        if (resumed) {
          // The words may have been a new order, not a hint: the button still lets the user run them as one.
          const order = orderText(raw).slice(0, 200);
          await appendCard(tx, user.id, "assistant", { t: "text", v: 1, data: { markdown: HINT_TAKEN, ...(order ? { newOrder: { runId: waits.id, taskText: order } } : {}) } }, { chatId });
          return { chatId, checking: [] as string[], site: { status: HINT_TAKEN }, resumed: { id: resumed.id, status: resumed.status } };
        }
        const msg = waitingStepWords(waits.name);
        const taskText = orderText(raw).slice(0, 200);
        // The button sends the order back (re-checked there); a message that looks like PII gets no button.
        const card: TemplateCardValue = pii || !taskText ? textCard(msg) : { t: "text", v: 1, data: { markdown: msg, newOrder: { runId: waits.id, taskText } } };
        await appendCard(tx, user.id, "assistant", card, { chatId });
        return { chatId, checking: [] as string[], site: { status: msg } };
      }
    }
    siteAsks.delete(askKey(user.id, chatId)); // a new order closes an open site question of this chat
    chatId = await newOrderChat(tx, { userId: user.id, sessionId }); // loop 11.3: one thread per order
    const text = orderText(raw);
    const pii = scanPii([text]).length > 0;
    await appendCard(tx, user.id, "user", textCard(pii ? "(Order not kept: it looked like personal data.)" : text), { chatId, order: true });
    if (pii) {
      await appendCard(tx, user.id, "assistant", errorCard("UNKNOWN", "This looks like personal data. Do not type PAN, Aadhaar, OTP, passwords or bank numbers here; they come from your session."), { chatId });
      return { chatId, checking: [] as string[] };
    }
    const session = sessionId ? { id: sessionId } : await userSession(tx, user.id);
    const reply = await route(tx, user.id, { message: text, sessionId: session.id, agentId });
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
      const r = await startTraining(tx, user, chatId, { ...reply.learn, taskText: reply.learn.taskText || text });
      return { chatId, checking: [] as string[], dispatch, site: { ...r, checking: [...checking, ...(r.checking ?? [])] } };
    }
    if (!("run" in reply)) return { chatId, checking, dispatch };
    // loop 9.4: a saved subagent that fits runs at once (no agent choice card), unless one of its sites still waits
    // for the user's allow (the rule card above): then the user runs it from the saved list after allowing.
    if (checking.length || !(await sitesAllowed(tx, hosts.map((h) => h.host)))) {
      await appendCard(tx, user.id, "assistant", textCard(DECK_TERMS.allowSiteFirst), { chatId });
      return { chatId, checking, dispatch };
    }
    return { chatId, checking, dispatch, start: await startSubagentRun(tx, user, chatId, reply.run.subagentId, text) };
  });
}

/** D-119: the newest run of this chat that waits for a step only the user does (a gate, or a stuck training step). Its id and name, or null. */
async function waitingStep(tx: Tx, chatId: string): Promise<{ id: string; name: string; mode: string } | null> {
  const [r] = await tx.select({ id: runs.id, goal: runs.goal, mode: runs.mode }).from(runs)
    .innerJoin(workSessions, eq(workSessions.id, runs.sessionId))
    .where(and(eq(workSessions.chatId, chatId), eq(runs.status, zRunStatus.enum.waiting_human)))
    .orderBy(desc(runs.updatedAt)).limit(1);
  return r ? { id: r.id, name: runName({ goal: r.goal }), mode: r.mode } : null;
}

/** D-119: the reply when a stuck training step took the user's words as a hint. */
const HINT_TAKEN = "Got it. Trying again with your hint.";

const waitingStepWords = (name: string) =>
  `The run ${name} waits for one step from you in the site tab. Do the step there, then press “${TERMS.continueAfterGate}” on its card. `
  + "Or stop it and do your new order with the button below.";

// ── refusals ───────────────────────────────────────────────────────────────

const EXPECTED = [RunError, RuleError, SessionError, ReviewError] as const; // TrainingRefusedError is a RunError

/** Expected refusal → an error card in the chat + the message for the live region. Anything else is rethrown. */
async function refuse(e: unknown, chatId: string | undefined): Promise<ChatResult> {
  if (!EXPECTED.some((E) => e instanceof E)) throw e;
  const message = (e as Error).message;
  // A refusal is not a run failure: the error card titled it "run <no> failed, unknown" while the run went on.
  await withRequestUser((tx, user) => appendCard(tx, user.id, "assistant", textCard(message), { chatId }));
  return paths({ error: message });
}

// ── runs ───────────────────────────────────────────────────────────────────

/**
 * Replay (or prepare, R11) run of a saved soldier in the user's default session (loop 11.2), with a run_progress card. `order`: the order
 * text that started it (stored as runs.goal): the soldier's values are first taken from it (a new order wins over a
 * value an earlier order gave; a value the user typed is kept), one extraction call (lib/order-values.ts).
 */
async function startSubagentRun(tx: Tx, user: { id: string }, chatId: string, subagentId: string, order?: string): Promise<ExtStart> {
  const [s] = await tx.select({ name: subagents.name, agentId: subagents.agentId }).from(subagents).where(eq(subagents.id, subagentId)).limit(1);
  if (!s) throw new RunError("not_found", "Subagent not found.");
  const session = await userSession(tx, user.id);
  // The order is checked again here (a card button sends it back): one that looks like PII is not kept or used.
  const goal = order && !scanPii([order]).length ? order.replace(/\s+/g, " ").trim().slice(0, 500) : undefined;
  const created = await createRun(tx, { userId: user.id, sessionId: session.id, mode: zRunMode.enum.replay, subagentId, goal });
  // After createRun (it refuses while another run is open, and that run may still need its order's values):
  // a value an earlier order gave (or free text typed on its ASK, L2) is not this order's. It is refilled from this order below, or asked.
  await forgetOrderValues(tx, session.id);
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
  return { run_id: created.id, mode, title: clip(s.name, 80), who: await agentPalette(tx, s.agentId), ...(startUrl ? { start_url: startUrl } : {}) };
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
  const session = await userSession(tx, user.id);
  const input = { sessionId: session.id, goal: t.taskText, agentId: t.agentId, startUrl: host ? startUrl : undefined };
  const { runId } = demo ? await startDemoRun(tx, user, input) : await startTrainingRun(tx, user, { ...input, guideText: t.guide?.text });
  // After the run exists (a start refused while another run is open changes nothing): a value an earlier order gave
  // (or free text typed on its ASK, L2) is not this order's. Training reads it from this order or asks; it never types the old one ("husn song" bug).
  await forgetOrderValues(tx, session.id);
  if (t.guide) await putSessionText(tx, user, { sessionId: session.id, name: "file.guide", fileName: t.guide.fileName, text: t.guide.text });
  await auditAs(tx, who(user), "run.create", runId, `session ${session.id} · ${demo ? "demo" : "training"}${t.guide ? " · guide" : ""}`);
  await appendCard(tx, user.id, "assistant", { t: "run_progress", v: 1, data: { runId } }, { chatId });
  return {
    start: {
      run_id: runId, mode: demo ? "demo" : "training", title: clip(t.taskText, 80),
      ...(host && startUrl ? { start_url: startUrl } : {}),
      ...(t.agentId ? { who: await agentPalette(tx, t.agentId) } : {}),
    },
  };
}

/** "Approve and hand over for submit" (field_review): same checks as the run review page (R1: the user submits). */
async function confirmFieldReview(tx: Tx, user: { id: string }, runId: string) {
  const [locked] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)).for("update");
  if (!locked) throw new ReviewError("Run not found.");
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
    const chatId = await chatOf(tx, user.id, r.sessionId);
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
export async function uploadSession(input: unknown): Promise<{ sessionId?: string; error?: string }> {
  const p = z.strictObject({ sessionId: zId.optional(), runId: zId.optional() }).safeParse(input ?? {});
  if (!p.success) return { error: "Invalid upload." };
  return withRequestUser(async (tx, user) => {
    if (p.data.runId) {
      const [run] = await tx.select({ sessionId: runs.sessionId }).from(runs).where(eq(runs.id, p.data.runId)).limit(1);
      if (run) return { sessionId: run.sessionId };
    }
    if (p.data.sessionId) return { sessionId: p.data.sessionId };
    return { sessionId: (await userSession(tx, user.id)).id };
  });
}

// ── template buttons ───────────────────────────────────────────────────────

/** Server side of every card button. `where.sessionId`: the session whose chat is open. */
export async function runAction(input: unknown, where?: unknown): Promise<ChatResult> {
  const p = zTemplateAction.safeParse(input);
  const w = zWhere.safeParse(where);
  if (!p.success || !w.success) return { error: "Invalid action." };
  const a = p.data;
  // Card ids are plain strings in the template schemas; every id this server looks up is a uuid.
  for (const [k, v] of Object.entries(a)) if (/Id$/.test(k) && typeof v === "string" && !zId.safeParse(v).success) return { error: "Invalid action." };
  if (a.type === "subagent_save" && a.place.kind === "agent" && !zId.safeParse(a.place.agentId).success) return { error: "Invalid action." };
  const sessionId = w.data?.sessionId;
  let chatId: string | undefined;
  const inChat = <T>(fn: (tx: Tx, user: { id: string }, chatId: string) => Promise<T>) =>
    withRequestUser(async (tx, user) => {
      chatId = await chatOf(tx, user.id, sessionId);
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
          const saved = await withRequestUser((tx, user) => saveDraft(tx, user.id, input.data));
          revalidatePath("/skills");
          revalidatePath("/runs");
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
          if (!r) throw new RunError("not_found", "This run has no saved subagent to run again.");
          return startSubagentRun(tx, user, c, r.subagentId);
        });
        return paths({ start });
      }

      case "continue": {
        // R1: the human finished the gate. Close it; the run loop hears the status change and takes a fresh snapshot.
        const run = await inChat(async (tx, user) => {
          const r = await closeGate(tx, a.runId);
          await auditAs(tx, who(user), "run.continue", r.id, r.status);
          return r;
        });
        runStatusChanged(run.id, run.status);
        return paths({ status: "Going on." });
      }

      case "stop_and_order": {
        // D-119 card button: stop the run if it still waits, then the typed order goes the normal way (checked again
        // there). An old card: a run that already ended is not stopped again, and one that went back to work (a hint,
        // "continue") is left alone; the order then meets the normal "a run is still open" refusal.
        const run = await inChat(async (tx, user) => {
          const [r] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, a.runId)).limit(1); // RLS: own runs only
          return r?.status === zRunStatus.enum.waiting_human ? controlRun(tx, who(user), a.runId, "stop") : null;
        });
        if (run) runStatusChanged(run.id, run.status);
        return giveOrder({ text: a.taskText, ...(sessionId ? { sessionId } : {}) });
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
        return paths({ status: "Your turn: submit on the site." });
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
      case "run_retry": {
        const start = await inChat(async (tx, user): Promise<ExtStart> => {
          const { runId } = await retryRun(tx, user, { runId: a.runId, fromStep: a.fromStep });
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
        const r = await inChat(async (tx, user) => {
          const [run] = a.runId ? await tx.select({ sessionId: runs.sessionId, mode: runs.mode }).from(runs).where(eq(runs.id, a.runId)).limit(1) : [];
          const sid = run?.sessionId ?? sessionId ?? (await userSession(tx, user.id)).id;
          const runId = run ? a.runId : undefined;
          const saved = await submitMissingData(tx, user, { sessionId: sid, runId, values: a.values, fileKeys: a.fileKeys });
          return { saved, runId, userId: user.id };
        });
        const n = r.saved.filled.length;
        const refused = r.saved.errors.map((e) => `${e.key}: ${e.error}`).join(" ");
        if (r.runId && n) {
          // Replay run waiting on a MISSING_DATA hold: close it so the step runs again (no-op without a hold).
          await missingDataSaved(r.userId, r.runId);
          // Training run waiting on an ASK: goes on once every asked name has a value (no-op for other modes).
          await withRequestUser((tx, user) => valuesProvided(tx, user, { runId: r.runId!, names: r.saved.filled }));
          if (!refused) return paths({ status: `Saved ${n} ${n === 1 ? "item" : "items"} to the session. The run goes on.` });
        }
        if (!n && refused) return { error: refused };
        return paths({ status: `Saved ${n} ${n === 1 ? "item" : "items"} to the session.${refused ? ` Not saved: ${refused}` : ""}` });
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

/**
 * Replay cards (FX6.1 item 4): the ONE place the replay loop writes chat cards, in the template format `{t, v, data}`
 * (components/templates/catalog.ts, React-free). Cards: run_progress, your_turn, missing_data, field_review, result,
 * error, save_subagent. Each is checked with `parseTemplate` (stored schema) before it is written.
 *
 * Facts (R10: from the DB, never from a producer): result, field_review and save_subagent get their facts here
 * (`resultFacts`, `fieldReviewFacts`, `saveSubagentFacts`, exported so the shared enricher can call them); the other
 * cards carry only ids and the shared enricher fills their facts.
 *
 * PRIVACY (R2, R3): no card holds a session value. field_review shows each value NAME with its source and check,
 * never the value (`valueMasked` is a fixed mask, not derived from the value).
 *
 * Runs inside the caller's withUser tx (RLS).
 */
import { runName } from "../list-format";
import {
  evidenceNotDeletedTwin, agents, aiUsage, and, asc, chatOfRun, desc, eq, evidence, messages, runSteps, runValueMeta, runs, skills, sql, subagents, type Tx,
} from "@orchesh/db";
import { ENUMS, type HandoverKind, type Recipe, type StepMethod, SKILL_MSG_TERMS } from "@orchesh/shared";
import { parseTemplate, type TemplateCardValue } from "@/components/templates/parse";
import type * as T from "@/components/templates/schemas";
import { waitingWhat } from "@/components/templates/waiting";
import { KIND_LABEL } from "../evidence";
import { cardSourceOf } from "../session-values";
import { doneSteps, replayEstimate } from "./end-summary";
import { appendCard, chatOf } from "../orchestrator-chat";

type Palette = (typeof ENUMS.agentPalette)[number];
type Facts<D> = D extends { facts?: infer F } ? NonNullable<F> : never;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** "run “<subagent or order>”" (never the id letters), as lib/cards/enrich.ts. */
async function runLabel(tx: Tx, runId: string): Promise<string> {
  const [r] = await tx.select({ goal: runs.goal, subagent: subagents.name }).from(runs)
    .leftJoin(skills, eq(skills.id, runs.skillId)).leftJoin(subagents, eq(subagents.id, skills.subagentId))
    .where(eq(runs.id, runId)).limit(1);
  return `run ${runName(r ?? {})}`;
}
/** Fixed mask shown for a value the session holds (never derived from the value). */
const MASK = "••••";
// shortcut: same fixed estimate as lib/cards/enrich.ts REPLAY_TOKENS (other branch) — upgrade: average of the soldier's replay runs
const REPLAY_TOKENS = { min: 0, max: 2000 };

// ── Writer ─────────────────────────────────────────────────────────────────

/**
 * M6 E4: the chat a run card goes to: the chat of its run (`runId`, else the card's `data.runId`; chat_task_state),
 * so a run of an older chat never writes into the newest one. Fallback: the session's chat (a run with no chat).
 */
async function runCardChat(tx: Tx, userId: string, sessionId: string | null, card: TemplateCardValue, runId?: string): Promise<string> {
  const id = runId ?? (card.data as { runId?: unknown } | undefined)?.runId;
  const own = typeof id === "string" ? await chatOfRun(tx, id) : null;
  return own ?? chatOf(tx, userId, sessionId);
}

/**
 * Validates, enriches and stores one assistant card in the chat of the run's work session (linked on first use),
 * through the shared chat writer (`appendCard` / `chatOf`, lib/orchestrator-chat.ts): `{t, v, data, by: "code"}`.
 * Never throws on a bad card: a card is a view, the run must go on; the bug is logged by template name only.
 */
export async function writeReplayCard(tx: Tx, userId: string, sessionId: string | null, card: TemplateCardValue, runId?: string): Promise<void> {
  const r = parseTemplate(card);
  if (!r.ok) {
    console.error(`replay-cards: invalid ${card.t} card`);
    return;
  }
  const chatId = await runCardChat(tx, userId, sessionId, card, runId); // `runId`: a card with no runId of its own goes to the run's chat
  await appendCard(tx, userId, "assistant", r.card, { by: "code", chatId });
}

/**
 * Strict form for the training loop and the demo path: an invalid card is a server bug and throws (the caller's tx
 * rolls back). Same storage as writeReplayCard: the shared `appendCard` (with the enricher) in the session's chat.
 */
export async function appendRunCard(tx: Tx, userId: string, sessionId: string, card: TemplateCardValue, runId?: string): Promise<void> {
  const chatId = await runCardChat(tx, userId, sessionId, card, runId);
  await appendCard(tx, userId, "assistant", card, { by: "code", chatId });
}

/**
 * D-rev21 (A1): true when the run's newest your_turn card already says these lines. A setup wait whose cause did not
 * change (the user pressed done, the cap is still reached) keeps its one card: no second card.
 */
export async function sameTurnCard(tx: Tx, runId: string, lines: readonly string[]): Promise<boolean> {
  const [m] = await tx.select({ card: messages.card }).from(messages)
    .where(sql`${messages.card}->>'t' = 'your_turn' and ${messages.card}->'data'->>'runId' = ${runId}`)
    .orderBy(desc(messages.createdAt)).limit(1);
  const ins = (m?.card as { data?: { instructions?: unknown } } | undefined)?.data?.instructions;
  return Array.isArray(ins) && JSON.stringify(ins) === JSON.stringify(lines);
}

/** Plain error card for a training / demo run: which step failed, in plain words (CARRY_OVER §3). */
export const runErrorCard = (runId: string, message: string, code: T.ErrorData["code"] = "UNKNOWN", canRetry = false): TemplateCardValue =>
  errorCard(runId, code, message, canRetry);

// ── Cards with ids only (the shared enricher adds facts) ───────────────────

export const progressCard = (runId: string): TemplateCardValue => ({ t: "run_progress", v: 1, data: { runId } });

const CHECKPOINT: Partial<Record<HandoverKind, T.YourTurnData["kind"]>> = {
  LOGIN: "LOGIN", CAPTCHA: "CAPTCHA", OTP: "OTP", AADHAAR: "AADHAAR_OTP", GSK: "GSK_VISIT",
  DSC: "DSC", EVC: "EVC", PAYMENT: "PAYMENT", SUBMIT: "SUBMIT",
};
const SAY: Partial<Record<HandoverKind, string>> = {
  LOGIN: "Log in on the portal tab.", CAPTCHA: "Type the captcha on the portal tab.", OTP: "Enter the OTP on the portal tab.",
  AADHAAR: "Enter the Aadhaar OTP on the portal tab.", GSK: "Finish the GSK visit step on the portal.", DSC: "Sign with your DSC on the portal tab.",
  EVC: "Verify with EVC on the portal tab.", PAYMENT: "Make the payment on the portal tab.", SUBMIT: "Press the final submit on the portal tab.",
};

/** your_turn for a gate, or for a step handed to you (`intent` = the step that could not be done; plain words). */
export function yourTurnCard(runId: string, stepNo: number, kind: HandoverKind, intent?: string, why?: string): TemplateCardValue {
  const gate = CHECKPOINT[kind];
  // CORE2-5 RN-5: a gate says what the run waits for ("waiting for you: sign in to …"), never only "paused".
  const lines = gate
    ? [`Waiting for you: ${waitingWhat({ gate, site: null })}.`, SAY[kind]!]
    : [clip(`I could not do step ${stepNo}${intent ? ` (${intent})` : ""}. Do this one step yourself on the portal tab.`, 120)];
  if (why) lines.push(clip(why, 120));
  lines.push("Then press the button here."); // M8 F6: the card's own button (handoffWords), never the side panel
  return { t: "your_turn", v: 1, data: { runId, stepNo: Math.max(0, stepNo), kind: gate ?? "OTHER", instructions: lines } };
}

export type MissingItem = { key: string; label: string; type: T.MissingDataData["items"][number]["type"] };
const MISSING_TYPES = new Set<string>(["pan", "gstin", "ifsc", "tan", "cin", "din", "pincode", "email", "phone", "date"]);
const VALIDATOR_TYPE: Record<string, MissingItem["type"]> = { pin: "pincode", mobile: "phone" };
/** Missing-data item type from the fieldmap validator (names only). */
export const missingType = (validator: string | undefined, file: boolean): MissingItem["type"] =>
  file ? "file" : !validator ? "text" : VALIDATOR_TYPE[validator] ?? (MISSING_TYPES.has(validator) ? (validator as MissingItem["type"]) : "text");

export const missingDataCard = (runId: string, items: MissingItem[]): TemplateCardValue =>
  ({ t: "missing_data", v: 1, data: { runId, items: items.slice(0, 10).map((i) => ({ ...i, key: clip(i.key, 120), label: clip(i.label, 120) })) } });

export const errorCard = (runId: string, code: T.ErrorData["code"], message: string, canRetry: boolean): TemplateCardValue =>
  ({ t: "error", v: 1, data: { code, message: clip(message, 200), runId, canRetry } });

// ── field_review (facts here: no value, only names, sources and checks) ────

export type ReviewField = { key: string; label: string };

export async function fieldReviewFacts(tx: Tx, runId: string, _sessionId: string | null, fields: ReviewField[]): Promise<Facts<T.FieldReviewData>> {
  const meta = await runValueMeta(tx, runId);
  const values: Facts<T.FieldReviewData>["values"] = {};
  for (const f of fields) {
    const v = meta.get(f.key);
    const ok = !!v?.filled && v.valid;
    const src = v?.filled ? cardSourceOf(v) : null;
    values[f.key] = v && src
      ? { valueMasked: MASK, source: src.source, sourceNote: src.note, check: { ok, word: ok ? "ok" : "check failed" } }
      : { valueMasked: null, source: "you", sourceNote: "not given", check: { ok: false, word: "missing" } };
  }
  return { runLabel: await runLabel(tx, runId), values };
}

export async function fieldReviewCard(tx: Tx, runId: string, sessionId: string | null, section: string, fields: ReviewField[]): Promise<TemplateCardValue | null> {
  const list = fields.slice(0, 60).map((f) => ({ key: clip(f.key, 120), label: clip(f.label || f.key, 120) }));
  if (list.length === 0) return null;
  return { t: "field_review", v: 1, data: { runId, section: clip(section, 60), fields: list, facts: await fieldReviewFacts(tx, runId, sessionId, list) } };
}

// ── result (facts: tokens from ai_usage, steps by method, evidence ids) ────

async function paletteOf(tx: Tx, agentId: string | null | undefined): Promise<Palette> {
  const list = await tx.select({ id: agents.id, slug: agents.slug }).from(agents).orderBy(asc(agents.createdAt));
  const i = list.findIndex((a) => a.id === agentId);
  const p = ENUMS.agentPalette;
  const slug = list[i]?.slug ?? "";
  // shortcut: same palette rule as enrich.ts paletteAt / shell-data whoOf, copied — upgrade: one shared helper
  return (p as readonly string[]).includes(slug) ? (slug as Palette) : p[Math.max(0, i) % p.length]!;
}

/** Tokens of one run: every ai_usage row of the run (input + output + cache read + cache write, R11). */
async function runTokens(tx: Tx, runId: string): Promise<number> {
  const [u] = await tx.select({
    n: sql<number>`coalesce(sum(${aiUsage.inputT} + ${aiUsage.outputT} + ${aiUsage.cacheReadT} + ${aiUsage.cacheWriteT}), 0)::int`,
  }).from(aiUsage).where(eq(aiUsage.runId, runId));
  return u?.n ?? 0;
}

/** M12 J11: average tokens (ai_usage) of a subagent's finished replay runs; null when it has none yet. */
async function replayAverage(tx: Tx, subagentId: string): Promise<number | null> {
  const per = tx.select({
    id: runs.id,
    n: sql<number>`coalesce(sum(${aiUsage.inputT} + ${aiUsage.outputT} + ${aiUsage.cacheReadT} + ${aiUsage.cacheWriteT}), 0)`.as("n"),
  }).from(runs).innerJoin(skills, eq(skills.id, runs.skillId)).leftJoin(aiUsage, eq(aiUsage.runId, runs.id))
    .where(and(eq(skills.subagentId, subagentId), eq(runs.mode, "replay"), eq(runs.status, "done")))
    .groupBy(runs.id).as("per");
  const [a] = await tx.select({ avg: sql<number | null>`round(avg(${per.n}))::int` }).from(per);
  return a?.avg ?? null;
}

export async function resultFacts(tx: Tx, runId: string): Promise<Facts<T.ResultData> | null> {
  const [r] = await tx.select({
    status: runs.status, createdAt: runs.createdAt, startedAt: runs.startedAt, endedAt: runs.endedAt,
    subagent: subagents.name, agentId: subagents.agentId, agent: agents.name,
    mode: runs.mode, loopState: runs.loopState, subagentId: skills.subagentId,
    saved: sql<boolean>`coalesce(${skills.status} = 'approved' and ${skills.kmsSignature} is not null, false)`,
  }).from(runs).leftJoin(skills, eq(skills.id, runs.skillId)).leftJoin(subagents, eq(subagents.id, skills.subagentId))
    .leftJoin(agents, eq(agents.id, subagents.agentId))
    .where(eq(runs.id, runId)).limit(1);
  if (!r) return null;
  const rows = await tx.select({ method: runSteps.method, n: sql<number>`count(*)::int` }).from(runSteps)
    .where(and(eq(runSteps.runId, runId), eq(runSteps.ok, true))).groupBy(runSteps.method);
  const stepsByMethod: Partial<Record<StepMethod, number>> = {};
  for (const x of rows) if (x.method) stepsByMethod[x.method] = x.n;
  const ev = await tx.select({ id: evidence.id, kind: evidence.kind }).from(evidence)
    // D-dl-fix4-1: the twin of a kept file the owner deleted is not offered on the card.
    .where(and(eq(evidence.runId, runId), evidenceNotDeletedTwin(evidence.id))).orderBy(asc(evidence.createdAt)).limit(50);
  const start = (r.startedAt ?? r.createdAt).getTime();
  const end = (r.endedAt ?? new Date()).getTime();
  // M12 J11: a finished learning run says what it did and about how many tokens its saved script takes next time.
  const saved = r.mode === "training" ? r.loopState?.training?.steps ?? [] : [];
  const learned = r.mode === "training" && r.status === "done" && saved.length > 0;
  return {
    runLabel: await runLabel(tx, runId),
    title: clip(r.subagent ?? "training", 120),
    who: await paletteOf(tx, r.agentId),
    agent: r.agent ? clip(r.agent, 120) : null,
    status: r.status,
    durationSec: Math.max(0, Math.round((end - start) / 1000)),
    refValue: null, // shortcut: no ARN / reference read from the result page — upgrade: a code-read static reference label on the receipt page
    stepsByMethod,
    tokens: await runTokens(tx, runId),
    // shortcut: evidence sizeBytes is 0 (the evidence table stores no size) — upgrade: store the PNG byte count at upload
    evidence: ev.map((e) => ({ id: e.id, kind: e.kind, label: KIND_LABEL[e.kind] ?? e.kind, sizeBytes: 0 })),
    mode: r.mode,
    site: r.loopState?.site?.slice(0, 253) ?? r.loopState?.training?.domains[0]?.slice(0, 253) ?? null,
    ...(learned ? {
      did: doneSteps(saved),
      replayTokens: replayEstimate(r.subagentId ? await replayAverage(tx, r.subagentId) : null, saved),
      savedAs: r.saved && r.subagent ? clip(r.subagent, 120) : null,
    } : {}),
  };
}

export async function resultCard(tx: Tx, runId: string, summary: string): Promise<TemplateCardValue> {
  const facts = await resultFacts(tx, runId);
  return { t: "result", v: 1, data: { runId, summary: clip(summary, 200), ...(facts ? { facts } : {}) } };
}

// ── save_subagent for a draft new version (FX6.1 repair) ───────────────────

export async function saveSubagentFacts(tx: Tx, runId: string, agentId: string, recipe: Recipe): Promise<Facts<T.SaveSubagentData>> {
  const [a] = await tx.select({ name: agents.name }).from(agents).where(eq(agents.id, agentId)).limit(1);
  const n = await tx.select({ n: sql<number>`count(*)::int` }).from(agents);
  const p = ENUMS.agentPalette;
  return {
    runLabel: await runLabel(tx, runId),
    agents: a ? { [agentId]: { name: clip(a.name, 120), palette: await paletteOf(tx, agentId) } } : {},
    nextPalette: p[(n[0]?.n ?? 0) % p.length]!,
    steps: recipe.steps.slice(0, 200).map((s, i) => ({
      no: i + 1, title: clip(s.intent || s.id, 120), by: s.by ?? (s.gate ? "gate" : "ai"),
    })),
    replayTokens: REPLAY_TOKENS,
  };
}

/**
 * loop 9.6: a draft new version is saved from a `result` card with `save` (name field + [Save]); the save_subagent
 * card is no longer sent. Same subagent, same agent; the summary is the change summary.
 */
export async function saveSubagentCard(
  tx: Tx, runId: string, d: { draftSkillId: string; name: string; summary: string; agentId: string },
): Promise<TemplateCardValue> {
  const name = d.name.trim().length >= 2 ? clip(d.name.trim(), 40) : SKILL_MSG_TERMS.newName;
  const card = await resultCard(tx, runId, d.summary);
  return { ...card, data: { ...(card.data as object), save: { draftSkillId: d.draftSkillId, name, agentId: d.agentId } } };
}

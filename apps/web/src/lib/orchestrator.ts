/**
 * Commander routing (FX4.4, PLAN §3.1–3.2): keywords + saved examples first (0 tokens); only when that is not
 * sure, one small AI call with `prompts/system/commander.md` answering through `show_card` (lib/cards/show-card.ts).
 * Either way the reply is one template card `{t, v, data}`; ids are checked against the catalog here and every
 * fact on the card comes from the enricher (T4, A-40). The AI sees the order text and officer / soldier names,
 * keywords and examples only: never a session value (R2/R3).
 */
import { AiError, type AiErrorCode } from "@orchesh/ai-proxy";
import { agents, and, eq, isNotNull, skills, sql, subagents, aiUsage, type Tx } from "@orchesh/db";
import { zAiPurpose } from "@orchesh/shared";
import type { TemplateCardValue } from "@/components/templates/parse";
import type * as S from "@/components/templates/schemas";
import { showCard } from "./cards/show-card";
import type { CardBy } from "./orchestrator-chat";
import { agentsVar, clip, keywordCandidates, keywordRoute, type KeywordCatalog } from "./orchestrator-keywords";

// ── Catalog (DB, under RLS) ────────────────────────────────────────────────

interface Catalog extends KeywordCatalog {
  /** Latest approved + signed skill version per sub-agent (same filter as createRun). */
  versions: Map<string, number>;
}

// shortcut: the whole catalog (agents, sub-agents) is read for every message — upgrade: cache per user
async function loadCatalog(tx: Tx, agentId?: string | null): Promise<Catalog> {
  let a = await tx.select({ id: agents.id, name: agents.name, keywords: agents.keywords }).from(agents);
  let s = await tx.select({
    id: subagents.id, agentId: subagents.agentId, name: subagents.name, keywords: subagents.keywords, examples: subagents.examples,
  }).from(subagents);
  // "officer: auto" = every officer; a chosen officer limits the route to its soldiers.
  if (agentId && a.some((x) => x.id === agentId)) {
    a = a.filter((x) => x.id === agentId);
    s = s.filter((x) => x.agentId === agentId);
  }
  const v = await tx.select({ subagentId: skills.subagentId, version: skills.version }).from(skills)
    .where(and(eq(skills.status, "approved"), isNotNull(skills.approvedAt), isNotNull(skills.kmsSignature)));
  const versions = new Map<string, number>();
  for (const r of v) versions.set(r.subagentId, Math.max(versions.get(r.subagentId) ?? 0, r.version));
  return { agents: a, subagents: s, versions };
}

// ── Code-made cards ────────────────────────────────────────────────────────

const card = <D>(t: TemplateCardValue["t"], data: D): TemplateCardValue => ({ t, v: 1, data });

export const teachCard = (taskText: string, agentId?: string | null, startUrl?: string): TemplateCardValue =>
  card<S.TeachData>("teach", {
    taskText: clip(taskText, 200), ...(agentId ? { agentId } : {}), ...(startUrl ? { startUrl } : {}),
  });

export const suggestCard = (cat: { subagents: { id: string; agentId: string }[] }, subagentId: string, taskText: string, confidence: number) =>
  card<S.AgentSuggestData>("agent_suggest", {
    agentId: cat.subagents.find((x) => x.id === subagentId)!.agentId,
    subagentId,
    taskText: clip(taskText, 200),
    confidence: Math.max(0, Math.min(1, confidence)),
  });

export const pickCard = (taskText: string, options: { subagentId: string; why: string }[]) =>
  card<S.SubagentPickData>("subagent_pick", {
    taskText: clip(taskText, 200), options: options.slice(0, 5).map((o) => ({ subagentId: o.subagentId, why: clip(o.why, 80) })), allowTeachNew: true,
  });

export const errorCard = (code: S.ErrorData["code"], message: string, opts: { runId?: string; canRetry?: boolean } = {}) =>
  card<S.ErrorData>("error", { code, message: clip(message, 200), ...(opts.runId ? { runId: opts.runId } : {}), canRetry: opts.canRetry ?? false });

const PII_MESSAGE = "This looks like personal data. Do not type PAN, Aadhaar, OTP, passwords or bank numbers here; they come from your session.";

/** Error card for an AI failure. Plain words, no model text. */
export function aiErrorCard(code: AiErrorCode): TemplateCardValue {
  const m: Record<AiErrorCode, [S.ErrorData["code"], string, boolean]> = {
    pii_blocked: ["UNKNOWN", PII_MESSAGE, false],
    no_key: ["KEY_FAILED", "Add your Anthropic API key in Settings so the commander can answer this.", false],
    cap_month: ["LIMIT_REACHED", "The monthly AI token limit is reached. Raise it in Settings.", false],
    cap_run: ["LIMIT_REACHED", "The AI token limit for this run is reached.", false],
    cap_turns: ["LIMIT_REACHED", "The AI turn limit is reached.", false],
    invalid_output: ["UNKNOWN", "The commander could not place this order. Try other words.", true],
    api: ["TIMEOUT", "The AI service did not answer. Try again in a moment.", true],
    api_rejected: ["UNKNOWN", "The AI service refused the request. Try again later.", true],
  };
  const [c, msg, retry] = m[code];
  return errorCard(c, msg, { canRetry: retry });
}

// ── Route ──────────────────────────────────────────────────────────────────

export type Routed = { card: TemplateCardValue; by: CardBy; tok: number };

const runnable = (cat: Catalog, id: string) => cat.subagents.some((s) => s.id === id) && cat.versions.has(id);

/**
 * Checks the AI's card against the catalog (A-40): unknown or not-yet-signed soldiers never reach a "run here"
 * button; an unknown officer id is dropped. Everything else passes as validated by the registry.
 */
function checkAiCard(cat: Catalog, c: TemplateCardValue, order: string, agentId?: string | null): TemplateCardValue {
  const known = (id: string | undefined) => (id && cat.agents.some((a) => a.id === id) ? id : undefined);
  if (c.t === "agent_suggest") {
    const d = c.data as S.AgentSuggestData;
    return runnable(cat, d.subagentId) ? suggestCard(cat, d.subagentId, d.taskText, d.confidence) : teachCard(d.taskText || order, known(d.agentId) ?? agentId);
  }
  if (c.t === "subagent_pick") {
    const d = c.data as S.SubagentPickData;
    const ok = d.options.filter((o) => runnable(cat, o.subagentId));
    if (ok.length >= 2) return pickCard(d.taskText, ok);
    if (ok.length === 1) return suggestCard(cat, ok[0]!.subagentId, d.taskText, 0.6);
    return teachCard(d.taskText || order, agentId);
  }
  if (c.t === "teach") {
    const d = c.data as S.TeachData;
    return teachCard(d.taskText || order, known(d.agentId) ?? agentId, d.startUrl);
  }
  return c;
}

/** Tokens the route call just spent (ai_usage rows of this session since `since`). */
async function tokensSince(tx: Tx, sessionId: string, since: string): Promise<number> {
  const [r] = await tx.select({
    n: sql<number>`coalesce(sum(${aiUsage.inputT} + ${aiUsage.outputT} + ${aiUsage.cacheReadT} + ${aiUsage.cacheWriteT}), 0)::int`,
  }).from(aiUsage).where(and(eq(aiUsage.sessionId, sessionId), sql`${aiUsage.createdAt} >= ${since}::timestamptz`));
  return r?.n ?? 0;
}

/**
 * One reply card for an order. Runs inside the caller's withUser tx; AiError is caught here so the tx commits
 * and the ai_usage rows stay (R14). `sessionId` = the chat's work session (ai_usage.session_id).
 */
export async function route(
  tx: Tx,
  userId: string,
  r: { message: string; sessionId: string; agentId?: string | null },
): Promise<Routed> {
  const cat = await loadCatalog(tx, r.agentId);
  // A signed soldier that matches wins over an unsigned one (a draft, a seeded soldier with no steps yet): the same
  // order after save and sign replays (A7) instead of offering training again.
  const ready = keywordRoute({ agents: cat.agents, subagents: cat.subagents.filter((s) => runnable(cat, s.id)) }, r.message);
  if (ready) return { card: suggestCard(cat, ready.s.id, r.message, Math.min(1, ready.score / 2)), by: "router", tok: 0 };
  const hit = keywordRoute(cat, r.message);
  if (hit) {
    const c = runnable(cat, hit.s.id) ? suggestCard(cat, hit.s.id, r.message, Math.min(1, hit.score / 2)) : teachCard(r.message, hit.s.agentId);
    return { card: c, by: "router", tok: 0 };
  }
  const many = keywordCandidates(cat, r.message).filter((x) => runnable(cat, x.s.id));
  if (many.length >= 2) {
    return { card: pickCard(r.message, many.map((x) => ({ subagentId: x.s.id, why: `matched “${clip(x.phrase, 60)}”` }))), by: "router", tok: 0 };
  }
  const { rows: [t0] } = await tx.execute<{ now: string }>(sql`select clock_timestamp()::text as now`);
  const now = t0!.now;
  try {
    const { card: c } = await showCard(
      { purpose: zAiPurpose.enum.route, prompt: "commander", vars: { agents: agentsVar(cat), message: r.message }, context: "orchestrator" },
      { tx, userId, sessionId: r.sessionId },
    );
    return { card: checkAiCard(cat, c, r.message, r.agentId), by: "ai", tok: await tokensSince(tx, r.sessionId, now) };
  } catch (e) {
    if (e instanceof AiError) return { card: aiErrorCard(e.code), by: "code", tok: await tokensSince(tx, r.sessionId, now) };
    throw e;
  }
}

/** `pick another` (agent_suggest): up to 5 soldiers that can run, best keyword match first, at 0 tokens. */
export async function pickAnother(tx: Tx, taskText: string): Promise<TemplateCardValue> {
  const cat = await loadCatalog(tx);
  const ready = cat.subagents.filter((s) => cat.versions.has(s.id));
  const scored = keywordCandidates({ agents: cat.agents, subagents: ready }, taskText);
  const ids = new Set(scored.map((x) => x.s.id));
  const options = [
    ...scored.map((x) => ({ subagentId: x.s.id, why: `matched “${clip(x.phrase, 60)}”` })),
    ...ready.filter((s) => !ids.has(s.id)).map((s) => ({ subagentId: s.id, why: clip(s.name, 80) })),
  ].slice(0, 5);
  if (options.length >= 2) return pickCard(taskText, options);
  if (options.length === 1) return suggestCard(cat, options[0]!.subagentId, taskText, 0.5);
  return teachCard(taskText);
}

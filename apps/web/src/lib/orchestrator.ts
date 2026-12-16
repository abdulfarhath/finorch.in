/**
 * Commander routing (FX4.4, PLAN §3.1–3.2): keywords + saved examples first (0 tokens); only when that is not
 * sure, one small AI call with `prompts/system/orchestrator.md` answering through `show_card` (lib/cards/show-card.ts).
 * Either way the reply is a saved subagent to run now, or one template card `{t, v, data}` (lib/route-pick.ts, loop
 * 9.4: never an agent choice card); ids are checked against the catalog and every fact on a card comes from the
 * enricher (T4, A-40). The AI sees the order text and officer / soldier names,
 * keywords and examples only: never a session value (R2/R3).
 */
import { AiError, type AiErrorCode } from "@orchesh/ai-proxy";
import { agents, and, eq, isNotNull, isNull, skills, sql, subagents, aiUsage, type Tx } from "@orchesh/db";
import { AI_CREDIT_TERMS, RUN_CREDITS_TERMS, zAiPurpose } from "@orchesh/shared";
import type { TemplateCardValue } from "@/components/templates/parse";
import type * as S from "@/components/templates/schemas";
import { showCard } from "./cards/show-card";
import type { CardBy } from "./orchestrator-chat";
import { agentsVar, clip } from "./orchestrator-keywords";
import { aiPick, keywordPick, type RouteCatalog, type RoutePick } from "./route-pick";

// ── Catalog (DB, under RLS) ────────────────────────────────────────────────

// shortcut: the whole catalog (agents, sub-agents) is read for every message — upgrade: cache per user
export async function loadCatalog(tx: Tx, agentId?: string | null): Promise<RouteCatalog> {
  let a = await tx.select({ id: agents.id, name: agents.name, keywords: agents.keywords }).from(agents);
  let s = await tx.select({
    id: subagents.id, agentId: subagents.agentId, name: subagents.name, keywords: subagents.keywords, examples: subagents.examples,
  }).from(subagents).where(isNull(subagents.mergedInto)); // a skill merged into another is retired: never routed to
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

export const errorCard = (code: S.ErrorData["code"], message: string, opts: { runId?: string; canRetry?: boolean } = {}) =>
  card<S.ErrorData>("error", { code, message: clip(message, 200), ...(opts.runId ? { runId: opts.runId } : {}), canRetry: opts.canRetry ?? false });

const PII_MESSAGE = "This looks like personal data. Do not type PAN, Aadhaar, OTP, passwords or bank numbers here; they come from your session.";

/** Error card for an AI failure. Plain words, no model text. */
function aiErrorCard(code: AiErrorCode): TemplateCardValue {
  const m: Record<AiErrorCode, [S.ErrorData["code"], string, boolean]> = {
    pii_blocked: ["UNKNOWN", PII_MESSAGE, false],
    no_key: ["KEY_FAILED", "Add your Anthropic API key in Settings so FINORCH can answer this.", false],
    cap_month: ["LIMIT_REACHED", "The monthly AI token limit is reached. Raise it in Settings.", false],
    cap_brain: ["LIMIT_REACHED", "The chat budget for today is used. Try again tomorrow.", false],
    cap_run: ["LIMIT_REACHED", "The AI token limit for this run is reached.", false],
    cap_turns: ["LIMIT_REACHED", "The AI turn limit is reached.", false],
    invalid_output: ["UNKNOWN", "FINORCH could not place this order. Try other words.", true],
    api: ["TIMEOUT", "The AI service did not answer. Try again in a moment.", true],
    api_rejected: ["UNKNOWN", "The AI service refused the request. Try again later.", true],
    // D-r15 (live run 14): not "refused, try again later": waiting does not help, the owner adds credit.
    no_credit: ["NO_CREDIT", AI_CREDIT_TERMS.chat, false],
    // Credits plan: a metered run used 90% of its hold (only a run's calls are capped by it).
    cap_credits: ["LIMIT_REACHED", RUN_CREDITS_TERMS.stopFact.replace("Why it stopped: the task", "The task"), false],
  };
  const [c, msg, retry] = m[code];
  return errorCard(c, msg, { canRetry: retry });
}

// ── Route ──────────────────────────────────────────────────────────────────

/** loop 9.4/9.5: a saved subagent to run now (`run`), a learning start (`learn`), or one reply card; never an agent choice or teach card. */
type Routed = RoutePick & { by: CardBy; tok: number };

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
  const hit = keywordPick(cat, r.message);
  if (hit) return { ...hit, by: "router", tok: 0 };
  const { rows: [t0] } = await tx.execute<{ now: string }>(sql`select clock_timestamp()::text as now`);
  const now = t0!.now;
  try {
    const { card: c } = await showCard(
      { purpose: zAiPurpose.enum.route, prompt: "orchestrator", vars: { agents: agentsVar(cat), message: r.message }, context: "orchestrator" },
      { tx, userId, sessionId: r.sessionId },
    );
    return { ...aiPick(cat, c, r.message, r.agentId), by: "ai", tok: await tokensSince(tx, r.sessionId, now) };
  } catch (e) {
    if (e instanceof AiError) return { card: aiErrorCard(e.code), by: "code", tok: await tokensSince(tx, r.sessionId, now) };
    throw e;
  }
}

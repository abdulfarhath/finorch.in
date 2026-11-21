/**
 * Orchestrator routing (docs/06 §4, B7 note): keyword / example matching first (0 tokens); only when that
 * is not sure, one small AI call with `prompts/system/orchestrator.md`. Either way the server builds the
 * card, and every fact on it (names, ids, version) comes from the database (R13, A-40).
 */
import { AiError, call } from "@orchesh/ai-proxy";
import { agents, and, clients, eq, isNotNull, skills, subagents, type Tx } from "@orchesh/db";
import { zAiPurpose, zCard, zOrchestratorCard } from "@orchesh/shared";
import { zChatCard, type AgentSuggestCardData, type ChatCardData, type ErrorCardData } from "@/components/cards/schema";

const C = zCard.enum;
const RUN = zOrchestratorCard.options[0].shape.action.enum.run;
type SuggestAction = AgentSuggestCardData["action"];

// ── Text matching ──────────────────────────────────────────────────────────

/** Lower case, NFKC, punctuation → space. "GST REG-01" → "gst reg 01". */
export const normalise = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const STOP = new Set(["a", "an", "the", "for", "of", "to", "do", "please", "my", "me", "i", "and", "in", "on", "with", "is", "it", "this", "that", "can", "you", "we", "our"]);
const tokens = (s: string) => normalise(s).split(" ").filter((t) => t.length > 1 && !STOP.has(t));

interface Text { norm: string; toks: Set<string> }
const text = (s: string): Text => ({ norm: ` ${normalise(s)} `, toks: new Set(tokens(s)) });
const containsPhrase = (t: Text, phrase: string) => {
  const p = normalise(phrase);
  return p.length > 0 && t.norm.includes(` ${p} `);
};

// shortcut: routing scores and thresholds are hand-set, not tuned — upgrade: tune EXACT_STEP / CONFIDENT / MARGIN on evals/route
/** Whole phrase in the message: 1 + 0.2 per token (longer phrases win). Else share of phrase tokens present, max 0.9. */
const EXACT_STEP = 0.2;
const OVERLAP_MAX = 0.9;
/** A route is confident when the best sub-agent scores ≥ CONFIDENT and beats the next one by ≥ MARGIN. */
const CONFIDENT = 0.6;
const MARGIN = 0.15;

const phraseScore = (t: Text, phrase: string): number => {
  const pt = tokens(phrase);
  if (!pt.length) return 0;
  if (containsPhrase(t, phrase)) return 1 + EXACT_STEP * Math.min(pt.length, 5);
  return (OVERLAP_MAX * pt.filter((x) => t.toks.has(x)).length) / pt.length;
};

// ── Catalog (DB, under RLS) ────────────────────────────────────────────────

interface Catalog {
  agents: { id: string; name: string; keywords: string[] }[];
  subagents: { id: string; agentId: string; name: string; keywords: string[]; examples: string[] }[];
  /** Latest approved + signed skill version per sub-agent (same filter as createRun). */
  versions: Map<string, number>;
  clients: { id: string; displayName: string }[];
}

// shortcut: the whole catalog (agents, sub-agents, clients) is read for every message — upgrade: cache per user, or match clients in SQL (pg_trgm)
async function loadCatalog(tx: Tx): Promise<Catalog> {
  const a = await tx.select({ id: agents.id, name: agents.name, keywords: agents.keywords }).from(agents);
  const s = await tx.select({
    id: subagents.id, agentId: subagents.agentId, name: subagents.name, keywords: subagents.keywords, examples: subagents.examples,
  }).from(subagents);
  const v = await tx.select({ subagentId: skills.subagentId, version: skills.version }).from(skills)
    .where(and(eq(skills.status, "approved"), isNotNull(skills.approvedAt), isNotNull(skills.kmsSignature)));
  const versions = new Map<string, number>();
  for (const r of v) versions.set(r.subagentId, Math.max(versions.get(r.subagentId) ?? 0, r.version));
  const c = await tx.select({ id: clients.id, displayName: clients.displayName }).from(clients);
  return { agents: a, subagents: s, versions, clients: c };
}

/**
 * The client named in `ref`: whole display name in the text (longest wins), else the one client whose
 * name tokens all appear. Ties or nothing → null (the card then asks the user to pick the client).
 */
function matchClient(cat: Catalog, ref: string) {
  const t = text(ref);
  const exact = cat.clients.filter((c) => containsPhrase(t, c.displayName));
  if (exact.length) {
    const len = (c: { displayName: string }) => normalise(c.displayName).length;
    const best = Math.max(...exact.map(len));
    const top = exact.filter((c) => len(c) === best);
    return top.length === 1 ? top[0]! : null;
  }
  const loose = cat.clients.filter((c) => {
    const ct = tokens(c.displayName);
    return ct.length > 0 && ct.every((x) => t.toks.has(x));
  });
  return loose.length === 1 ? loose[0]! : null;
}

/** 0-token route: the one sub-agent whose name / keyword / example clearly fits, with the phrase that hit. */
function keywordRoute(cat: Catalog, message: string) {
  const t = text(message);
  const scored = cat.subagents.map((s) => {
    let score = 0;
    let phrase = "";
    for (const p of [s.name, ...s.keywords, ...s.examples]) {
      const n = phraseScore(t, p);
      if (n > score) [score, phrase] = [n, p];
    }
    return { s, score, phrase };
  }).sort((x, y) => y.score - x.score);
  const [best, next] = scored;
  if (!best || best.score < CONFIDENT || (next && best.score - next.score < MARGIN)) return null;
  return best;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * The agent_suggest card with server-filled facts. Ids the AI gave are only used to look rows up;
 * unknown ids become null facts and the card falls back to Teach (A-40).
 */
function suggestCard(
  cat: Catalog,
  pick: { action: SuggestAction; agentId?: string | null; subagentId?: string | null; clientRef: string; reason?: string },
): AgentSuggestCardData {
  const sub = cat.subagents.find((s) => s.id === pick.subagentId);
  const agent = cat.agents.find((a) => a.id === (sub?.agentId ?? pick.agentId));
  const version = sub ? cat.versions.get(sub.id) : undefined;
  const client = matchClient(cat, pick.clientRef);
  // Server text (DB names only) when the sub-agent exists but cannot run yet.
  const reason = sub && !version ? clip(`${sub.name} has no approved skill version yet.`, 120) : pick.reason;
  return {
    card: C.agent_suggest,
    action: pick.action,
    agent_id: agent?.id ?? null,
    subagent_id: sub && version ? sub.id : null,
    client_ref: client ? clip(client.displayName, 80) : null,
    ...(reason ? { reason } : {}),
    facts: {
      agent: agent ? { id: agent.id, name: clip(agent.name, 120) } : null,
      subagent: sub && version ? { id: sub.id, name: clip(sub.name, 120), version } : null,
      client: client ? { id: client.id, name: clip(client.displayName, 120) } : null,
    },
  };
}

/** `{{agents}}` (docs/07 §3): agent + sub-agent ids, names, keywords, examples. No client data. */
function agentsVar(cat: Catalog): string {
  if (!cat.agents.length) return "(none yet)";
  const q = (s: string) => JSON.stringify(clip(s, 120));
  return cat.agents.map((a) => {
    const subs = cat.subagents.filter((s) => s.agentId === a.id).map((s) =>
      `  - sub-agent id=${s.id} name=${q(s.name)} keywords: ${s.keywords.map(q).join(", ") || "-"}; examples: ${s.examples.slice(0, 5).map(q).join(" | ") || "-"}`);
    return [`- agent id=${a.id} name=${q(a.name)} keywords: ${a.keywords.map(q).join(", ") || "-"}`, ...subs].join("\n");
  }).join("\n");
}

const PII_MESSAGE = "This looks like personal data. Do not type PAN, Aadhaar, OTP, passwords or bank numbers in chat; Orchesh takes them from the client profile or the portal.";

/** Error card for an AI failure. Plain words, no model text. */
export function aiErrorCard(code: AiError["code"]): ErrorCardData {
  const message: Record<AiError["code"], string> = {
    pii_blocked: PII_MESSAGE,
    no_key: "Add your Anthropic API key in Settings so the Orchestrator can answer this.",
    cap_month: "The monthly AI token limit is reached. Raise it in Settings.",
    cap_run: "The AI token limit for this run is reached.",
    cap_turns: "The AI turn limit is reached.",
    invalid_output: "The Orchestrator could not place this request. Try other words, or teach a new sub-agent.",
    api: "The AI service did not answer. Try again in a moment.",
  };
  return {
    card: C.error,
    message: message[code],
    next: code === "invalid_output" ? { label: "Teach", action: { type: "teach", agentId: null } } : null,
  };
}

/**
 * One reply card for a user message. Runs inside the caller's withUser tx; AiError is caught here so
 * the tx commits and the ai_usage rows stay (R14).
 */
export async function route(tx: Tx, userId: string, message: string): Promise<ChatCardData> {
  const cat = await loadCatalog(tx);
  const hit = keywordRoute(cat, message);
  if (hit) {
    return zChatCard.parse(suggestCard(cat, {
      action: RUN, subagentId: hit.s.id, clientRef: message, reason: clip(`Matched “${hit.phrase}”.`, 120),
    }));
  }
  try {
    const { output } = await call(
      { purpose: zAiPurpose.enum.orchestrator, prompt: "orchestrator", vars: { agents: agentsVar(cat), message }, schema: zOrchestratorCard },
      { tx, userId },
    );
    if (output.card === C.text) return zChatCard.parse(output);
    return zChatCard.parse(suggestCard(cat, {
      action: output.action,
      agentId: output.agent_id,
      subagentId: output.subagent_id,
      // The AI's client_ref is only a lookup key; the shown client is the DB row it matches.
      clientRef: output.client_ref ?? message,
      reason: output.reason,
    }));
  } catch (e) {
    if (e instanceof AiError) return aiErrorCard(e.code);
    throw e;
  }
}

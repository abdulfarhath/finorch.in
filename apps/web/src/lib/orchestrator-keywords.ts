/**
 * Orchestrator text matching (docs/06 §4): the 0-token keyword router and the `{{agents}}` prompt variable.
 * Plain data in, plain data out: no db, no Next path alias, so the eval runner (apps/simulator) imports
 * this same file and scores the real router (docs/08 §3 "≥ 60 % at 0 tokens").
 */

/** Lower case, NFKC, punctuation → space. "GST REG-01" → "gst reg 01". */
export const normalise = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const STOP = new Set(["a", "an", "the", "for", "of", "to", "do", "please", "my", "me", "i", "and", "in", "on", "with", "is", "it", "this", "that", "can", "you", "we", "our"]);
export const tokens = (s: string) => normalise(s).split(" ").filter((t) => t.length > 1 && !STOP.has(t));

export interface Text { norm: string; toks: Set<string> }
export const text = (s: string): Text => ({ norm: ` ${normalise(s)} `, toks: new Set(tokens(s)) });
export const containsPhrase = (t: Text, phrase: string) => {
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

export interface KeywordAgent { id: string; name: string; keywords: string[] }
export interface KeywordSubagent { id: string; agentId: string; name: string; keywords: string[]; examples: string[] }
/** The agent / sub-agent catalog the router and `{{agents}}` read. */
export interface KeywordCatalog<S extends KeywordSubagent = KeywordSubagent> { agents: KeywordAgent[]; subagents: S[] }

// shortcut: the task-changing word list is hand-set and English only — upgrade: grow it from evals/route cases the router answers wrongly (E2)
/** Words that negate or reverse a task ("cancel the GST registration"). A keyword match cannot read them, so the AI routes. */
const CHANGES_TASK = /^(no|not|never|without|don|stop|undo|cancel.*|revoke.*|revocation|withdraw.*|amend.*|delete.*|remove.*|surrender.*)$/;

/**
 * 0-token route: the one sub-agent whose name / keyword / example clearly fits, with the phrase that hit.
 * Agent keywords are evidence too: one in the message adds EXACT_STEP to that agent's matching sub-agents,
 * and one that belongs only to another agent ("payroll register" → HR, not GST Registration) means not sure.
 */
export function keywordRoute<S extends KeywordSubagent>(cat: KeywordCatalog<S>, message: string) {
  const { t, hits, scored } = scoreSubagents(cat, message);
  const [best, next] = scored;
  if (!best || best.score < CONFIDENT || (next && best.score - next.score < MARGIN)) return null;
  const own = new Set(hits.get(best.s.agentId));
  for (const [id, ks] of hits) if (id !== best.s.agentId && ks.some((k) => !own.has(k))) return null;
  const said = new Set([best.s.name, ...best.s.keywords, ...best.s.examples].flatMap(tokens));
  for (const w of t.toks) if (CHANGES_TASK.test(w) && !said.has(w)) return null;
  return best;
}

/**
 * 0-token pick list (FX4.4 `subagent_pick`): the sub-agents that each score as confident, when no single one wins.
 * Empty when the message has a task-changing word (the AI reads those).
 */
export function keywordCandidates<S extends KeywordSubagent>(cat: KeywordCatalog<S>, message: string, max = 5) {
  const { t, scored } = scoreSubagents(cat, message);
  for (const w of t.toks) if (CHANGES_TASK.test(w)) return [];
  return scored.filter((x) => x.score >= CONFIDENT).slice(0, max);
}

/** Every sub-agent with its best phrase score, best first (shared by keywordRoute and keywordCandidates). */
function scoreSubagents<S extends KeywordSubagent>(cat: KeywordCatalog<S>, message: string) {
  const t = text(message);
  const hits = new Map(cat.agents.map((a) => [a.id, a.keywords.filter((k) => containsPhrase(t, k)).map(normalise)]));
  const scored = cat.subagents.map((s) => {
    let score = 0;
    let phrase = "";
    for (const p of [s.name, ...s.keywords, ...s.examples]) {
      const n = phraseScore(t, p);
      if (n > score) [score, phrase] = [n, p];
    }
    if (score > 0 && hits.get(s.agentId)?.length) score += EXACT_STEP;
    return { s, score, phrase };
  }).sort((x, y) => y.score - x.score);
  return { t, hits, scored };
}

export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** `{{agents}}` (docs/07 §3): agent + sub-agent ids, names, keywords, examples. No client data. */
export function agentsVar(cat: KeywordCatalog): string {
  if (!cat.agents.length) return "(none yet)";
  const q = (s: string) => JSON.stringify(clip(s, 120));
  return cat.agents.map((a) => {
    const subs = cat.subagents.filter((s) => s.agentId === a.id).map((s) =>
      `  - sub-agent id=${s.id} name=${q(s.name)} keywords: ${s.keywords.map(q).join(", ") || "-"}; examples: ${s.examples.slice(0, 5).map(q).join(" | ") || "-"}`);
    return [`- agent id=${a.id} name=${q(a.name)} keywords: ${a.keywords.map(q).join(", ") || "-"}`, ...subs].join("\n");
  }).join("\n");
}

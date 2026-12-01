// `route` set: chat message -> expected card / action / sub-agent (prompts/system/orchestrator-v21.md).
// Same order as the app (apps/web/src/lib/orchestrator.ts): the 0-token keyword router first, on every
// case; the AI path only for a case it does not resolve (docs/08 §3 ">= 90 %; >= 60 % at 0 tokens").
import { zAiPurpose, zCard, zOrchestratorCard } from "@orchesh/shared";
import { agentsVar, keywordRoute } from "../../../web/src/lib/orchestrator-keywords.ts";
import type { CaseOf } from "./cases.ts";
import { build, diffKeys, done, outcome, type Ctx, type Outcome } from "./ai.ts";
import { call } from "./deps.ts";

const AGENT_SUGGEST = zCard.enum.agent_suggest;
const RUN = zOrchestratorCard.options[0].shape.action.enum.run;

/** `keyword`: what the 0-token router did. `wrong` = it answered, and not with the expected card. */
export interface RouteOutcome extends Outcome { keyword: "right" | "wrong" | "miss" }

// shortcut: the route set has 30 cases (docs/08 says 50) and the 0-token rate sits exactly at the 60 % gate (18/30) — upgrade: add 20 cases, more keyword-reachable ones and more traps
export async function runRoute(c: CaseOf<"route">, ctx: Ctx): Promise<RouteOutcome> {
  const o = outcome(c.id);
  const { message, agents } = c.input;
  const exp = c.expected;
  if (exp.subagent_id && !agents.some((a) => a.subagents.some((s) => s.id === exp.subagent_id))) o.reasons.push("case: expected subagent_id not in agents");
  if (exp.agent_id && !agents.some((a) => a.id === exp.agent_id)) o.reasons.push("case: expected agent_id not in agents");

  const cat = {
    agents: agents.map((a) => ({ id: a.id, name: a.name, keywords: a.keywords ?? [] })),
    subagents: agents.flatMap((a) => a.subagents.map((s) => ({ id: s.id, agentId: a.id, name: s.name, keywords: s.keywords, examples: s.examples ?? [] }))),
  };
  const hit = keywordRoute(cat, message);
  if (hit) {
    // The card the app builds for a keyword hit: Run that sub-agent. No AI call, in the app or here.
    const diff = diffKeys({ card: AGENT_SUGGEST, action: RUN, agent_id: hit.s.agentId, subagent_id: hit.s.id }, exp);
    o.reasons.push(...diff.map((d) => `keyword router (0 tokens) ${d}`));
    o.notes.push(`keyword router: ${hit.s.id} at 0 tokens`);
    return { ...done(o), keyword: diff.length ? "wrong" : "right" };
  }
  o.notes.push("keyword router: not sure, AI path");

  const vars = { agents: agentsVar(cat), message };
  try {
    const b = build("orchestrator-v21", vars);
    // Real chat blocks such a message before routing (A-46); a case must not hold one.
    if (b.hits.length) o.reasons.push(`leak: request hits ${b.hits.join(", ")}`);
  } catch {
    o.reasons.push("request build failed (prompt variables)");
  }

  if (ctx.live && o.reasons.length === 0) {
    const a = await ctx.live.run((cc) => call({ purpose: zAiPurpose.enum.route, prompt: "orchestrator-v21", vars, schema: zOrchestratorCard }, cc));
    o.tokens = a.tokens;
    o.ms = a.ms;
    if (a.error || !a.value) o.reasons.push(`ai error: ${a.error ?? "no output"}`);
    else o.reasons.push(...diffKeys(a.value.output, exp));
  }
  return { ...done(o), keyword: "miss" };
}

// `route` set: chat message -> expected card / action / sub-agent (prompts/system/orchestrator.md).
// Covers the AI path only. The 0-token keyword router lives in apps/web/src/lib/orchestrator.ts (not
// exported, imports Next path aliases), so docs/08 "≥ 60 % at 0 tokens" is not measured here.
import { zAiPurpose, zOrchestratorCard } from "@orchesh/shared";
import type { CaseOf } from "./cases.ts";
import { build, diffKeys, done, outcome, type Ctx, type Outcome } from "./ai.ts";
import { call } from "./deps.ts";

type Agents = CaseOf<"route">["input"]["agents"];

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** `{{agents}}` (docs/07 §3): ids, names, keywords, examples. No client data. */
// shortcut: copy of agentsVar() from apps/web/src/lib/orchestrator.ts, and no keyword router run — upgrade: move agentsVar + keywordRoute into a package, import both here and score the keyword router first (0 tokens), the AI only when it is not sure
const agentsVar = (agents: Agents): string => {
  if (!agents.length) return "(none yet)";
  const q = (s: string) => JSON.stringify(clip(s, 120));
  return agents.map((a) => [
    `- agent id=${a.id} name=${q(a.name)} keywords: ${(a.keywords ?? []).map(q).join(", ") || "-"}`,
    ...a.subagents.map((s) =>
      `  - sub-agent id=${s.id} name=${q(s.name)} keywords: ${s.keywords.map(q).join(", ") || "-"}; examples: ${(s.examples ?? []).slice(0, 5).map(q).join(" | ") || "-"}`),
  ].join("\n")).join("\n");
};

export async function runRoute(c: CaseOf<"route">, ctx: Ctx): Promise<Outcome> {
  const o = outcome(c.id, { notes: ["keyword router not run (apps/web only)"] });
  const { message, agents } = c.input;
  const exp = c.expected;
  if (exp.subagent_id && !agents.some((a) => a.subagents.some((s) => s.id === exp.subagent_id))) o.reasons.push("case: expected subagent_id not in agents");
  if (exp.agent_id && !agents.some((a) => a.id === exp.agent_id)) o.reasons.push("case: expected agent_id not in agents");

  const vars = { agents: agentsVar(agents), message };
  try {
    const b = build("orchestrator", vars);
    // Real chat blocks such a message before routing (A-46); a case must not hold one.
    if (b.hits.length) o.reasons.push(`leak: request hits ${b.hits.join(", ")}`);
  } catch {
    o.reasons.push("request build failed (prompt variables)");
  }

  if (ctx.live && o.reasons.length === 0) {
    const a = await ctx.live.run((cc) => call({ purpose: zAiPurpose.enum.orchestrator, prompt: "orchestrator", vars, schema: zOrchestratorCard }, cc));
    o.tokens = a.tokens;
    o.ms = a.ms;
    if (a.error || !a.value) o.reasons.push(`ai error: ${a.error ?? "no output"}`);
    else o.reasons.push(...diffKeys(a.value.output, exp));
  }
  return done(o);
}

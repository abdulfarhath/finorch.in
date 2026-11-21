// `summary` set: structure diff of two skill versions -> change summary (prompts/system/change-summary.md).
// Live: schema-valid (call() checks zChangeSummary), expected risk, and every `mentions` label named.
import { zAiPurpose, zChangeSummary } from "@orchesh/shared";
import type { CaseOf } from "./cases.ts";
import { build, done, outcome, type Ctx, type Outcome } from "./ai.ts";
import { call } from "./deps.ts";

export async function runSummary(c: CaseOf<"summary">, ctx: Ctx): Promise<Outcome> {
  const o = outcome(c.id);
  const { diff } = c.input;
  const vars = { diff: typeof diff === "string" ? diff : JSON.stringify(diff, null, 1) };
  try {
    const b = build("change-summary", vars);
    if (b.hits.length) o.reasons.push(`leak: request hits ${b.hits.join(", ")}`);
  } catch {
    o.reasons.push("request build failed (prompt variables)");
  }

  if (ctx.live && o.reasons.length === 0) {
    const a = await ctx.live.run((cc) => call({ purpose: zAiPurpose.enum.change_summary, prompt: "change-summary", vars, schema: zChangeSummary }, cc));
    o.tokens = a.tokens;
    o.ms = a.ms;
    if (a.error || !a.value) o.reasons.push(`ai error: ${a.error ?? "no output"}`);
    else {
      const out = a.value.output;
      if (out.risk !== c.expected.risk) o.reasons.push(`risk: got ${out.risk}, want ${c.expected.risk}`);
      const text = [out.headline, ...out.changes].join("\n").toLowerCase();
      (c.expected.mentions ?? []).forEach((m, i) => {
        if (!text.includes(m.toLowerCase())) o.reasons.push(`mentions[${i}] not named`);
      });
    }
  }
  return done(o);
}

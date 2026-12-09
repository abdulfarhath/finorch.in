/**
 * The `show_card(t, v, data)` tool (FX4.2, TEMPLATES.md §2 / T1–T2): the only way the orchestrator (and later the
 * run-time prompts) answer. The tool input schema is built from the template registry, so the AI sees exactly the
 * templates allowed in its context (AI_CONTEXT) at their latest version, without `facts` (D-07).
 *
 * The answer is checked with `parseTemplate(x, {from: "ai"})` plus the context list. call() sends a failed check
 * back once (the one retry, T2); a second failure becomes the `text` fallback here. Facts are never taken from the
 * AI: the enricher (enrich.ts) adds them from the database afterwards (T4, R10).
 */
import { z } from "zod";
import { AiError, call, type CallCtx, type CodeTool } from "@orchesh/ai-proxy";
import type { AiPurpose, Template } from "@orchesh/shared";
import { AI_CONTEXT, CATALOG, catalogEntry } from "@/components/templates/catalog";
import { parseTemplate, textFallback, type TemplateCardValue } from "@/components/templates/parse";
import { modelOpt } from "../ai/models";

type CardContext = keyof typeof AI_CONTEXT;

const strip = (s: Record<string, unknown>) => {
  const { $schema: _drop, ...rest } = s;
  return rest;
};

const tools = new Map<CardContext, CodeTool>();

/**
 * Tool definition for one context. The API needs a plain object at the top (no top-level anyOf), so the union
 * is `{t: enum, v: integer, data: anyOf[one schema per template]}`; the zod check below keeps t and data paired.
 */
function showCardTool(context: CardContext): CodeTool {
  const hit = tools.get(context);
  if (hit) return hit;
  const ts = AI_CONTEXT[context];
  const data = ts.map((t) => ({
    title: t,
    description: `data of the ${t} card (use with t = "${t}")`,
    ...strip(z.toJSONSchema(catalogEntry(t, CATALOG[t].latest)!.ai, { io: "input", unrepresentable: "any" }) as Record<string, unknown>),
  }));
  const tool: CodeTool = {
    name: "show_card",
    description:
      "Show the user ONE answer card. t = template name, v = its version, data = the fields of that template only. " +
      "Facts (names, counts, versions, tokens) are added by the app; never write them.",
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        t: { type: "string", enum: [...ts] },
        v: { type: "integer", enum: [...new Set(ts.map((t) => CATALOG[t].latest))] },
        data: { anyOf: data },
      },
      required: ["t", "v", "data"],
    },
  };
  tools.set(context, tool);
  return tool;
}

/** zod check of a `show_card` input: registry schema (from: "ai") + allowed in this context. */
function zShowCard(context: CardContext) {
  const allowed: readonly Template[] = AI_CONTEXT[context];
  return z.unknown().transform((input, ctx): TemplateCardValue => {
    const r = parseTemplate(input, { from: "ai" });
    if (!r.ok) {
      ctx.addIssue({ code: "custom", message: r.error.slice(0, 900) });
      return z.NEVER;
    }
    if (!allowed.includes(r.card.t)) {
      ctx.addIssue({ code: "custom", message: `template ${r.card.t} is not allowed here; use one of: ${allowed.join(", ")}` });
      return z.NEVER;
    }
    return r.card;
  });
}

type ShowCardResult = { card: TemplateCardValue; fallback: boolean; turns: number };

/**
 * One AI answer as a card. Invalid twice → the `text` fallback (logged as `template_fallback`, T8).
 * Other AiErrors (no key, caps, PII, API down) are rethrown for the caller's error card.
 * One ai_usage row per API request, with `ctx.sessionId` (call.ts).
 */
export async function showCard(
  req: { purpose: AiPurpose; prompt: "orchestrator"; vars: Record<string, string>; context: CardContext },
  ctx: CallCtx,
): Promise<ShowCardResult> {
  try {
    const { output, turns } = await call(
      { purpose: req.purpose, prompt: req.prompt, vars: req.vars, schema: zShowCard(req.context), tool: showCardTool(req.context), ...modelOpt("route") },
      ctx,
    );
    return { card: output, fallback: false, turns };
  } catch (e) {
    if (!(e instanceof AiError) || e.code !== "invalid_output") throw e;
    console.warn(`template_fallback: ${req.prompt} (${req.context}) gave no valid card after one retry`);
    return { card: textFallback(), fallback: true, turns: 2 };
  }
}

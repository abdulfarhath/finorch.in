import { z } from "zod";
import * as S from "./schemas";
import { ENUMS, type Template } from "./shared-shim";

/**
 * Schema-only side of the registry (no React), safe to import from server code (AI proxy callers,
 * API routes, DB readers). `registry.ts` adds the renderers on top of this.
 */

/** Who may produce a template (TEMPLATES.md §4). `code` = server code only, never the AI. */
export type Producer = "ai" | "code";

export type CatalogEntry<D = unknown> = {
  /** Plan schema: what a producer may send (the AI tool input uses this). */
  ai: z.ZodType;
  /** Stored/render schema: `ai` + optional enricher `facts`. */
  data: z.ZodType<D>;
  producers: readonly Producer[];
};

const BOTH = ["ai", "code"] as const;
const CODE = ["code"] as const;

const e = <D>(def: { ai: z.ZodType; data: z.ZodType<D> }, producers: readonly Producer[]): CatalogEntry<D> => ({
  ai: def.ai,
  data: def.data,
  producers,
});

/** id → latest version + versions. Keep old versions until no stored message uses them (TEMPLATES.md §6 V2). */
export const CATALOG = {
  agent_suggest: { latest: 1, versions: { 1: e(S.agentSuggest, BOTH) } },
  agent_create: { latest: 1, versions: { 1: e(S.agentCreate, BOTH) } },
  subagent_pick: { latest: 1, versions: { 1: e(S.subagentPick, BOTH) } },
  teach: { latest: 1, versions: { 1: e(S.teach, BOTH) } },
  run_progress: { latest: 1, versions: { 1: e(S.runProgress, CODE) } },
  your_turn: { latest: 1, versions: { 1: e(S.yourTurn, CODE) } },
  field_review: { latest: 1, versions: { 1: e(S.fieldReview, CODE) } },
  rule_confirm: { latest: 1, versions: { 1: e(S.ruleConfirm, BOTH) } },
  save_subagent: { latest: 1, versions: { 1: e(S.saveSubagent, BOTH) } },
  result: { latest: 1, versions: { 1: e(S.result, CODE) } },
  error: { latest: 1, versions: { 1: e(S.error, BOTH) } },
  missing_data: { latest: 1, versions: { 1: e(S.missingData, BOTH) } },
  table: { latest: 1, versions: { 1: e(S.table, BOTH) } },
  chart: { latest: 1, versions: { 1: e(S.chart, BOTH) } },
  compare: { latest: 1, versions: { 1: e(S.compare, BOTH) } },
  file_card: { latest: 1, versions: { 1: e(S.fileCard, BOTH) } },
  text: { latest: 1, versions: { 1: e(S.text, BOTH) } },
} as const satisfies Record<Template, { latest: number; versions: Record<number, CatalogEntry> }>;

/** Look up one version as a plain entry (undefined if unknown). */
export function catalogEntry(t: Template, v: number): CatalogEntry | undefined {
  const versions: Record<number, CatalogEntry> = CATALOG[t].versions;
  return versions[v];
}

/** Templates the AI may send per context (TEMPLATES.md §4). */
export const AI_CONTEXT: Record<"orchestrator" | "run", readonly Template[]> = {
  orchestrator: [
    "agent_suggest", "agent_create", "subagent_pick", "teach", "rule_confirm", "save_subagent", "error",
    "missing_data", "table", "chart", "compare", "file_card", "text",
  ],
  run: ["rule_confirm", "missing_data", "table", "error", "text"],
};

/** Envelope `{t, v, data}`; `data` is checked by the template schema afterwards. */
export const zEnvelope = z.strictObject({
  t: z.enum(ENUMS.template),
  v: z.number().int().min(1),
  data: z.unknown(),
});

/** Union of the latest AI schemas of the given templates, as `{t, v, data}` (input of the `show_card` tool). */
export function aiCardSchema(templates: readonly Template[]) {
  const opts = templates.map((t) =>
    z.strictObject({ t: z.literal(t), v: z.literal(CATALOG[t].latest), data: catalogEntry(t, CATALOG[t].latest)!.ai }),
  );
  return z.discriminatedUnion("t", opts as [(typeof opts)[number], ...(typeof opts)[number][]]);
}

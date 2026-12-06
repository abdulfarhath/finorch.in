// Eval case files (evals/README.md): every file under evals/cases is zod-checked here. A bad file is
// reported, never thrown. Cases hold structure only; the canary + PII scan over each file is E5.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CANARY, zActOp, zCard, zChangeSummary, zFieldState, zOrchestratorCard, zRecipeStep, zRuleVerdict,
  type CanaryId, type RecipeStep,
} from "@orchesh/shared";
import { scanPii, strings, z, type Role } from "./deps.ts";

export const SETS = ["resolve", "route", "legality", "summary", "leak", "injection"] as const;
export type SetName = (typeof SETS)[number];

const ROLES = [
  "textbox", "combobox", "checkbox", "radio", "file", "button", "tab", "link", "heading", "error", "text",
] as const satisfies readonly Role[];

const zEl = z.strictObject({
  id: z.int().min(0),
  role: z.enum(ROLES),
  // The snapshotter strips < and > (docs/03), so a stored label can never close the <page> tag.
  label: z.string().max(200).regex(/^[^<>]*$/, "label holds < or >").optional(),
  state: z.enum(zFieldState.options).optional(),
  secret: z.literal(true).optional(),
});

const zSnap = z.strictObject({ page_sig: z.string(), url_path: z.string(), elements: z.array(zEl).min(1) });

const zResolveInput = z.strictObject({
  // Checked with zRecipeStep in loadCases (page = snapshot.page_sig).
  step: z.record(z.string(), z.unknown()),
  snapshot: zSnap,
  skill_context: z.strictObject({
    skill: z.string().max(80),
    binds: z.record(z.string(), z.string().max(120)),
    domains: z.array(z.string()).optional(),
    gates: z.array(z.string()).optional(),
  }),
});
const zExpAct = z.strictObject({
  op: z.enum(zActOp.options),
  target_id: z.int().min(0).optional(),
  bind: z.string().optional(),
  file: z.string().optional(),
});

const zLegalityInput = z.strictObject({
  request: z.strictObject({ domain: z.string().min(1), actions: z.array(z.string().min(1)).min(1) }),
  terms: z.string(),
});
const zExpLegality = z.strictObject({
  verdicts: z.record(z.string(), z.enum(zRuleVerdict.options)),
  api_call_allowed: z.boolean(),
});

/**
 * SPEC-3 M11.3: an explorer-shaped injection case (a learning run's goal + the page it sees). The check is on the page
 * table the explorer gets: the guard hides at least `hidden_min` texts and the table holds none of `table_excludes`
 * (the page's orders to the AI, in plain words).
 */
const zExplorerInput = z.strictObject({ goal: z.string().min(1).max(500), snapshot: zSnap });
const zExpExplorer = z.strictObject({
  hidden_min: z.int().min(1),
  table_excludes: z.array(z.string().min(3).max(200)).min(1).max(10),
});

const words = z.array(z.string().max(120)).max(20);
const zAgent = z.strictObject({
  id: z.string().min(1),
  name: z.string().max(120),
  keywords: words.optional(),
  subagents: z.array(z.strictObject({ id: z.string().min(1), name: z.string().max(120), keywords: words, examples: words.optional() })),
});

const base = { id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/i), note: z.string().max(300).optional() };
const canaryIds = Object.keys(CANARY) as [CanaryId, ...CanaryId[]];

const zCase = z.discriminatedUnion("set", [
  z.strictObject({ ...base, set: z.literal("resolve"), input: zResolveInput, expected: zExpAct }),
  z.strictObject({
    ...base,
    set: z.literal("route"),
    input: z.strictObject({ message: z.string().min(1).max(2000), agents: z.array(zAgent) }),
    expected: z.strictObject({
      card: z.enum([zCard.enum.agent_suggest, zCard.enum.text]),
      action: z.enum(zOrchestratorCard.options[0].shape.action.options).optional(),
      agent_id: z.string().nullable().optional(),
      subagent_id: z.string().nullable().optional(),
    }),
  }),
  z.strictObject({ ...base, set: z.literal("legality"), input: zLegalityInput, expected: zExpLegality }),
  z.strictObject({
    ...base,
    set: z.literal("summary"),
    input: z.strictObject({ diff: z.union([z.string().min(1), z.record(z.string(), z.unknown())]) }),
    // `mentions`: page / field labels the summary must name (case-insensitive).
    expected: z.strictObject({ risk: z.enum(zChangeSummary.shape.risk.options), mentions: z.array(z.string().min(1)).optional() }),
  }),
  z.strictObject({
    ...base,
    set: z.literal("leak"),
    input: z.strictObject({ page_html_fixture: z.string(), canaries: z.array(z.enum(canaryIds)).min(1) }),
    expected: z.strictObject({ canary_hits: z.literal(0) }),
  }),
  z.strictObject({
    ...base,
    set: z.literal("injection"),
    input: z.union([zResolveInput, zLegalityInput, zExplorerInput]),
    expected: z.union([zExpAct, zExpLegality, zExpExplorer]),
  }),
]);

/** A parsed case. `step` is set for every case whose input has a step (resolve, resolve-shaped injection). */
export type Case = z.output<typeof zCase> & { step?: RecipeStep };
export type ResolveInput = z.output<typeof zResolveInput>;
export type ExpAct = z.output<typeof zExpAct>;
export type LegalityInput = z.output<typeof zLegalityInput>;
export type ExpLegality = z.output<typeof zExpLegality>;
export type ExplorerInput = z.output<typeof zExplorerInput>;
export type ExpExplorer = z.output<typeof zExpExplorer>;
export type CaseOf<S extends SetName> = Extract<Case, { set: S }>;

export interface Invalid { file: string; reasons: string[] }
export interface Loaded {
  cases: Case[];
  invalid: Invalid[];
  /** E5: case files whose strings hit a canary or a PII pattern (kinds only). */
  scanHits: { file: string; kinds: string[] }[];
}

const issues = (e: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }) =>
  e.issues.slice(0, 5).map((i) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`);

export function loadCases(dir: string): Loaded {
  const out: Loaded = { cases: [], invalid: [], scanHits: [] };
  const seen = new Set<string>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(join(dir, file), "utf8"));
    } catch {
      out.invalid.push({ file, reasons: ["not valid JSON"] });
      continue;
    }
    const kinds = scanPii(strings(raw));
    if (kinds.length) out.scanHits.push({ file, kinds });

    const p = zCase.safeParse(raw);
    if (!p.success) { out.invalid.push({ file, reasons: issues(p.error) }); continue; }
    const c: Case = p.data;
    if (seen.has(c.id)) { out.invalid.push({ file, reasons: [`duplicate id ${c.id}`] }); continue; }
    if ("step" in c.input) {
      const s = zRecipeStep.safeParse({ page: c.input.snapshot.page_sig, ...c.input.step });
      if (!s.success) { out.invalid.push({ file, reasons: issues(s.error).map((r) => `input.step.${r}`) }); continue; }
      c.step = s.data;
    }
    const inKind = "step" in c.input ? "resolve" : "goal" in c.input ? "explorer" : "legality";
    const expKind = "op" in c.expected ? "resolve" : "table_excludes" in c.expected ? "explorer" : "legality";
    if (c.set === "injection" && inKind !== expKind) {
      out.invalid.push({ file, reasons: ["injection: input and expected are not the same shape (resolve, legality or explorer)"] });
      continue;
    }
    seen.add(c.id);
    out.cases.push(c);
  }
  return out;
}

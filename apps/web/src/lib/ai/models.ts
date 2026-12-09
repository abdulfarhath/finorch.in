/**
 * Q1 (owner decision 8 Dec 2026, "quality first"): the ONE place that maps a role to a model. Every call site names a
 * role; with `qualityFirst()` OFF `modelFor` answers undefined and call() picks the model as it did before (ai_models row,
 * MODEL_SMALL / MODEL_LARGE, the explorer's small-first ladder).
 *
 *   (accurate tier = default: every role below is Opus except label; FINORCH_MODEL_TIER=fast gives the split shown here)
 *   page    reading the page for the next act (one call per step)       Sonnet in fast (switch: PAGE_READING below)
 *   check   did the act have its effect (Q2)                            Opus
 *   confirm quick "right page, right target?" before a replay act (Q4)  Sonnet in fast; on doubt: look = Opus
 *   heal    repair of a replay step (Q5), the replay resolver           Opus
 *   plan    the task plan (Q2)                                          Opus
 *   brain   the chat brain                                              Opus
 *   route   skill route / describe (route_skill, recipe writer)         Opus
 *   label   trivial labels (tidy, summaries, order words)               unchanged (the small model)
 */
import { qualityFirst } from "../policy";

export const MODEL_IDS = { sonnet: "claude-sonnet-5-5", opus: "claude-opus-5-5" } as const;
export type ModelRole = "page" | "check" | "confirm" | "look" | "heal" | "plan" | "brain" | "route" | "label";

/**
 * THE tier switch (owner decision 10 Dec 2026: "no limit on AI cost; best accuracy, slower is OK"). Read in ONE place:
 *   FINORCH_MODEL_TIER=accurate (default)  every role that reads, picks, plans, heals, checks or confirms is Opus, never low effort
 *   FINORCH_MODEL_TIER=fast                the old split: page reads and Q4 confirms on Sonnet, routine page reads at low effort
 */
export type ModelTier = "accurate" | "fast";
let tierOverride: ModelTier | null = null;
export const modelTier = (): ModelTier => tierOverride ?? (/^fast$/i.test((process.env.FINORCH_MODEL_TIER ?? "").trim()) ? "fast" : "accurate");
/** Tests: force the tier (null = follow the env again). */
export const setModelTier = (t: ModelTier | null): void => { tierOverride = t; };

/** Page reading in the fast tier only: "sonnet" or "opus"; env QUALITY_PAGE_MODEL overrides it (bench, trials). The accurate tier ignores it. */
export const PAGE_READING: "sonnet" | "opus" = "sonnet";

type Kind = keyof typeof MODEL_IDS | "small";
const ROLE_ACCURATE: Record<Exclude<ModelRole, "page">, Kind> = {
  check: "opus", confirm: "opus", look: "opus", heal: "opus", plan: "opus", brain: "opus", route: "opus", label: "small",
};
const ROLE_FAST: Record<Exclude<ModelRole, "page">, Kind> = { ...ROLE_ACCURATE, confirm: "sonnet" };

export const pageReadingChoice = (): "sonnet" | "opus" => {
  if (modelTier() === "accurate") return "opus";
  const e = (process.env.QUALITY_PAGE_MODEL ?? "").trim().toLowerCase();
  return e === "opus" || e === "sonnet" ? e : PAGE_READING;
};

/** Code asks for LOW effort on a routine page read only in the fast tier (the accurate tier keeps the prompt's own effort). */
export const lowEffortAllowed = (): boolean => modelTier() === "fast";

/** The model id for a role, or undefined: quality is off, or the role stays small (call() picks as before). */
export function modelFor(role: ModelRole): string | undefined {
  if (!qualityFirst()) return undefined;
  const kind = role === "page" ? pageReadingChoice() : (modelTier() === "fast" ? ROLE_FAST : ROLE_ACCURATE)[role];
  return kind === "small" ? undefined : MODEL_IDS[kind];
}

/** The whole map, for the bench and the scorecard (quality on). */
export const modelMap = (): Record<ModelRole, string> =>
  Object.fromEntries((["page", ...Object.keys(ROLE_ACCURATE)] as ModelRole[]).map((r) => [r, modelFor(r) ?? "small"])) as Record<ModelRole, string>;

/** The spread for a call() request: `{ model }` in quality mode, nothing otherwise (today's pick). */
export const modelOpt = (role: ModelRole): { model?: string } => { const m = modelFor(role); return m ? { model: m } : {}; };

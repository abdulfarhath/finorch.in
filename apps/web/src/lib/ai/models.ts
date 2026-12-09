/**
 * Q1 (owner decision 8 Dec 2026, "quality first"): the ONE place that maps a role to a model. Every call site names a
 * role; with `qualityFirst()` OFF `modelFor` answers undefined and call() picks the model as it did before (ai_models row,
 * MODEL_SMALL / MODEL_LARGE, the explorer's small-first ladder).
 *
 *   page    reading the page for the next act (one call per step)       Sonnet (switch: PAGE_READING below)
 *   check   did the act have its effect (Q2)                            Opus
 *   confirm quick "right page, right target?" before a replay act (Q4)  Sonnet; on doubt: look = Opus
 *   heal    repair of a replay step (Q5), the replay resolver           Opus
 *   plan    the task plan (Q2)                                          Opus
 *   brain   the chat brain                                              Opus
 *   route   skill route / describe (route_skill, recipe writer)         Opus
 *   label   trivial labels (tidy, summaries, order words)               unchanged (the small model)
 */
import { qualityFirst } from "../policy";

export const MODEL_IDS = { sonnet: "claude-sonnet-5-5", opus: "claude-opus-5-5" } as const;
export type ModelRole = "page" | "check" | "confirm" | "look" | "heal" | "plan" | "brain" | "route" | "label";

/** THE page-reading switch: "sonnet" or "opus". The Q7 scorecard compares the two; env QUALITY_PAGE_MODEL overrides it (bench, trials). */
export const PAGE_READING: "sonnet" | "opus" = "sonnet";

const ROLE: Record<Exclude<ModelRole, "page">, keyof typeof MODEL_IDS | "small"> = {
  check: "opus", confirm: "sonnet", look: "opus", heal: "opus", plan: "opus", brain: "opus", route: "opus", label: "small",
};

export const pageReadingChoice = (): "sonnet" | "opus" => {
  const e = (process.env.QUALITY_PAGE_MODEL ?? "").trim().toLowerCase();
  return e === "opus" || e === "sonnet" ? e : PAGE_READING;
};

/** The model id for a role, or undefined: quality is off, or the role stays small (call() picks as before). */
export function modelFor(role: ModelRole): string | undefined {
  if (!qualityFirst()) return undefined;
  const kind = role === "page" ? pageReadingChoice() : ROLE[role];
  return kind === "small" ? undefined : MODEL_IDS[kind];
}

/** The whole map, for the bench and the scorecard (quality on). */
export const modelMap = (): Record<ModelRole, string> =>
  Object.fromEntries((["page", ...Object.keys(ROLE)] as ModelRole[]).map((r) => [r, modelFor(r) ?? "small"])) as Record<ModelRole, string>;

/** The spread for a call() request: `{ model }` in quality mode, nothing otherwise (today's pick). */
export const modelOpt = (role: ModelRole): { model?: string } => { const m = modelFor(role); return m ? { model: m } : {}; };

/**
 * Two-part skills (owner 16 Dec, D-goal1). A saved skill = a goal (goal.json: WHAT the task is, site-free) + a site way
 * (recipe.json: HOW one site does it). Data model: one subagent per site way, as today (replay, repair, versions, find
 * all stay per subagent); the site ways of one goal share the goal's `id` in their goal.json. No table, no migration:
 * goal.json is an optional skill file like rules.json, hashed and signed with the version (R8).
 *
 * Here, all by code (no model call, no word list of sites):
 * - `deriveGoal`: the goal of a recipe, from its step kinds, value names and gates; never a label, a host or a value.
 * - `liveGoal`: a saved skill's goal; a skill saved before goals existed gets one derived in memory (its goal id = its
 *   subagent id, so a later save that links to it is stable). Nothing is written for it (a write would need a signature).
 * - `goalHintFor`: an order whose action is a saved goal's kind, on a host none of that kind's skills works on: that goal.
 * - `attachGoalHint`: the learning run on the new host gets the outline as a labelled hint (guide + plan) and remembers
 *   which goal it learns (`tr.goalFrom`), so its save is a new site way under the same goal id (`goalForDraft`).
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, isNull, loadVerifiedSkill, skills, subagents, updateTraining, type Tx } from "@orchesh/db";
import { GOAL_KINDS, goalLeak, zSkillGoal, type GoalKind, type Recipe, type RecipeStep, type SkillGoal } from "@orchesh/shared";
import { kindOf } from "../engine/learn-v4";
import { skillOrderAction } from "../order-action";
import { sameHost } from "../route-skill-check";
import { cosine, embed, LIKELY } from "./similar-core";

/** The label the hint carries wherever the AI reads it (explorer guide, plan). */
export const GOAL_HINT_HEADING = "How this kind of task went on another site (outline only; the live page wins):";

/** Saved skills read at most (the newest first), as route-skill's list. */
const MAX_SKILLS = 30;
/** Outline lines at most (the schema's cap). */
const MAX_LINES = 12;

export const isGoalKind = (a: string | null | undefined): a is GoalKind => !!a && (GOAL_KINDS as readonly string[]).includes(a);

/** `session.contact` -> `{contact}`. */
const slot = (bind: string | undefined) => (bind && /^session\.[a-z][a-z0-9_]{0,39}$/.test(bind) ? `{${bind.slice("session.".length)}}` : undefined);
/** The value slot a step acts on: its bound value, else the first `{param}` of its strict name. */
const slotOf = (s: RecipeStep): string | undefined => {
  const m = /\{([a-z][a-z0-9_]{0,39})\}/.exec(s.target?.name ?? "");
  return slot(s.value) ?? (m ? `{${m[1]}}` : undefined);
};

/** One outline line per step, in fixed site-free words (never the step's label or intent: they are the site's own). */
function lineOf(s: RecipeStep): string {
  const v = slotOf(s);
  if (s.op === "UPLOAD") return "attach the file";
  if (s.op === "DRAG") return "drag the item to its place";
  switch (s.kind ?? kindOf(s)) {
    case "open_url": return "open the page the task needs";
    case "search": return v ? `find the search box and enter ${v}` : "find the search box and search";
    case "open_item": return v ? `open the result that matches ${v}` : "open the matching item";
    case "play": return v ? `play the result that matches ${v}` : "play the matching item";
    case "type": return v ? `enter ${v} in its field` : "type in the field";
    case "select": return v ? `choose ${v}` : "choose the needed option";
    case "send": return "press send";
    case "submit": return "submit the form";
    case "gate": return `the user does the ${(s.gate ?? "check").toLowerCase().replace(/[^a-z]+/g, " ").trim() || "check"} step`;
    case "extract": return "read the asked data from the page";
    default: return "press the control that moves the task on";
  }
}

/**
 * The goal of a recipe, by code: the kind (the run's order action), the value names its steps take, and one line per step
 * (repeats folded), opened by "open the site" and closed by the result check. null when it would not pass the schema or the
 * leak check (the skill is then saved goal-less, as before; it never stops a save).
 */
export function deriveGoal(recipe: Pick<Recipe, "domains" | "steps" | "params">, kind: string | null | undefined, id: string): SkillGoal | null {
  const steps = recipe.steps;
  const slots = steps.map(slotOf).filter((x): x is string => !!x);
  const params = [...new Set(slots.map((x) => `session.${x.slice(1, -1)}`))];
  const body: string[] = [];
  for (const s of steps) {
    const l = lineOf(s);
    if (body.at(-1) !== l) body.push(l);
  }
  const outline = ["Open the site where the task is done", ...body.slice(0, MAX_LINES - 2), "check the result shows on the page"];
  const goal = { v: 1 as const, id, kind: isGoalKind(kind) ? kind : "other", params, outline };
  const ok = zSkillGoal.safeParse(goal);
  if (!ok.success || goalLeak(ok.data, recipe)) return null;
  return ok.data;
}

/** The outline as the AI reads it: the heading, then numbered lines; a slot is the value NAME (`session.contact`), never a value. */
export function goalHintText(goal: Pick<SkillGoal, "outline">): string {
  return [GOAL_HINT_HEADING, ...goal.outline.map((l, i) => `${i + 1}. ${l.replace(/\{([a-z][a-z0-9_]{0,39})\}/g, "session.$1")}`)].join("\n");
}

/** The plan model's "known" lines when the run has no step yet: the heading, then the outline (labels only, no value). */
export const planKnown = (outline: readonly string[] | undefined): string[] =>
  outline?.length ? [GOAL_HINT_HEADING, ...outline.map((l) => l.replace(/\{([a-z][a-z0-9_]{0,39})\}/g, "the $1"))] : [];

type SavedGoal = { subagentId: string; name: string; description: string | null; sites: string[]; goal: SkillGoal };

/** A saved skill's goal (goal.json, else derived in memory: id = subagent id, kind = its runs' order action). null when it does not verify. */
export async function liveGoal(tx: Tx, subagentId: string): Promise<SkillGoal | null> {
  const [row] = await tx.select({ id: skills.id }).from(skills)
    .where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved"), isNotNull(skills.kmsSignature))).limit(1);
  if (!row) return null;
  const v = await tx.transaction((sp) => loadVerifiedSkill(sp, row.id)).catch(() => null);
  if (!v) return null;
  return v.goal ?? deriveGoal(v.recipe, await skillOrderAction(tx, subagentId), subagentId);
}

/** The user's saved skills with their goals (RLS: own only), the newest first. A skill that does not verify is left out. */
async function savedGoals(tx: Tx): Promise<SavedGoal[]> {
  const rows = await tx.select({ id: subagents.id, name: subagents.name, skillId: skills.id, description: skills.description }).from(subagents)
    .innerJoin(skills, and(eq(skills.subagentId, subagents.id), eq(skills.status, "approved"), isNotNull(skills.approvedAt), isNotNull(skills.kmsSignature)))
    .where(isNull(subagents.mergedInto)).orderBy(desc(skills.version), desc(skills.createdAt));
  const out: SavedGoal[] = [];
  for (const r of rows) {
    if (out.length >= MAX_SKILLS || out.some((o) => o.subagentId === r.id)) continue;
    const v = await tx.transaction((sp) => loadVerifiedSkill(sp, r.skillId)).catch(() => null);
    if (!v) continue;
    const goal = v.goal ?? deriveGoal(v.recipe, await skillOrderAction(tx, r.id), r.id);
    if (goal) out.push({ subagentId: r.id, name: r.name, description: r.description, sites: v.recipe.domains, goal });
  }
  return out;
}

/**
 * Pure: the goal an order reuses on `host`. Only a goal of the order's kind (never `other`); none when a skill of that kind
 * already works on the host (its own site way exists: the router owns that case). One goal of the kind: it. Several: the
 * one whose words are nearest the order (code's trigram vectors), when it is near enough and clearly ahead; else none
 * (a hint on a guess is worse than no hint).
 */
export function pickGoal(saved: readonly SavedGoal[], o: { action: string | null | undefined; host: string; order: string }): SavedGoal | null {
  if (!isGoalKind(o.action) || o.action === "other") return null;
  const same = saved.filter((s) => s.goal.kind === o.action);
  if (same.some((s) => s.sites.some((h) => sameHost(h, o.host)))) return null;
  const byGoal = new Map<string, SavedGoal[]>();
  for (const s of same) byGoal.set(s.goal.id, [...(byGoal.get(s.goal.id) ?? []), s]);
  const goals = [...byGoal.values()];
  if (goals.length === 1) return goals[0]![0]!;
  if (!goals.length) return null;
  const vec = embed(o.order);
  const scored = goals.map((g) => ({ g: g[0]!, score: Math.max(...g.map((s) => cosine(vec, embed([s.name, s.description ?? "", ...s.goal.outline].join(" . "))))) }))
    .sort((a, b) => b.score - a.score);
  const [best, second] = scored;
  return best && best.score >= LIKELY && best.score - (second?.score ?? 0) >= 0.05 ? best.g : null;
}

/** The saved goal a learning run on `host` reuses (see pickGoal), read under RLS. */
export async function goalHintFor(tx: Tx, o: { action: string | null | undefined; host: string; order: string }): Promise<SavedGoal | null> {
  if (!isGoalKind(o.action) || o.action === "other") return null;
  return pickGoal(await savedGoals(tx), o);
}

/**
 * A new learning run on a host with no saved way for its goal: its explorer guide opens with the goal's outline (labelled:
 * another site, outline only, the live page wins), and the run remembers the goal (`tr.goalFrom`: id, source skill, outline),
 * so the plan reads it and its save is a new site way under the same goal id. Never stops a start: a failure is no hint.
 */
export async function attachGoalHint(tx: Tx, o: { runId: string; action: string | null | undefined; host: string | null | undefined; order: string }): Promise<SkillGoal | null> {
  if (!o.host) return null;
  try {
    const found = await tx.transaction((sp) => goalHintFor(sp, { action: o.action, host: o.host!, order: o.order }));
    if (!found) return null;
    const hint = goalHintText(found.goal);
    await updateTraining(tx, o.runId, (tr) => {
      tr.goalFrom = { id: found.goal.id, subagentId: found.subagentId, outline: found.goal.outline };
      tr.guide = [hint, tr.guide].filter(Boolean).join("\n\n").slice(0, 4000);
    });
    return found.goal;
  } catch (e) {
    console.warn(`[goal] no hint: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`);
    return null;
  }
}

/**
 * The goal.json of a learning run's draft. Its id: the goal the run learned from (`goalFrom`, a new site way of it), else the
 * re-learned skill's own goal id (`sameSkill`), else a new one. null = no goal file (the draft is saved goal-less, as before).
 */
export async function goalForDraft(
  tx: Tx, o: { recipe: Pick<Recipe, "domains" | "steps" | "params">; action: string | null | undefined; goalFrom?: { id: string } | undefined; sameSkill?: string },
): Promise<SkillGoal | null> {
  const own = o.sameSkill ? await liveGoal(tx, o.sameSkill).catch(() => null) : null;
  const id = o.goalFrom?.id ?? own?.id ?? randomUUID();
  return deriveGoal(o.recipe, o.action ?? own?.kind, id);
}

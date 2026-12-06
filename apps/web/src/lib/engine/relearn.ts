/**
 * CORE2-3 (SPEC-5 §5.2 RC-9): after 2 replays in a row of the same skill end in `needs_repair` or `failed`, the next
 * order for that skill is a learning run from `start` (the old recipe's steps as the guide), not a third replay.
 *
 * A replay counts as "ended in repair" when it failed, when its status is `needs_repair` (CORE2-5), or when the replay
 * loop marked a step it could not do after self-heal (`loop_state.needsRepair`, kept when the user then stops it).
 * Names, statuses and intents only; never a value.
 */
import { and, desc, eq, isNotNull, loadVerifiedSkill, runs, skills, type Tx } from "@orchesh/db";
import type { TagOf } from "@orchesh/resolver";
import type { Recipe } from "@orchesh/shared";
import { normaliseSteps, tagsOfRun } from "./learn-v4";

/** Replays in a row that end in repair before the next order learns again. */
export const RELEARN_AFTER = 2;

type ReplayRow = { status: string; loopState: { needsRepair?: string } | null };

/** True when a replay run ended in repair (failed, needs_repair, or a step it could not do after self-heal). */
export const endedInRepair = (r: ReplayRow) =>
  r.status === "failed" || r.status === "needs_repair" || (r.status !== "done" && !!r.loopState?.needsRepair);

/** RC-9 on the newest replays of a skill (newest first): the last RELEARN_AFTER all ended in repair. */
export const relearnFrom = (newestFirst: readonly ReplayRow[]) =>
  newestFirst.length >= RELEARN_AFTER && newestFirst.slice(0, RELEARN_AFTER).every(endedInRepair);

/**
 * Is the skill (subagent) due for a re-learn? Reads the newest replay runs of its LIVE version (the newest approved,
 * signed one: the version a replay runs). Replays of older versions do not count: a version signed after two failed
 * replays (a repair the user saved, a self-heal) gets its own two tries before routing skips the skill again.
 * RLS: the caller's own rows.
 */
export async function relearnDue(tx: Tx, subagentId: string): Promise<boolean> {
  const [live] = await tx.select({ id: skills.id }).from(skills)
    .where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved"), isNotNull(skills.kmsSignature)))
    .orderBy(desc(skills.version)).limit(1);
  if (!live) return false;
  const rows = await tx.select({ status: runs.status, loopState: runs.loopState }).from(runs)
    .where(and(eq(runs.mode, "replay"), eq(runs.skillId, live.id))).orderBy(desc(runs.createdAt)).limit(RELEARN_AFTER);
  return relearnFrom(rows as ReplayRow[]);
}

// shortcut: the re-learning run starts from the order (routing skips the skill), without the old recipe as its guide: the chat routing that would pass `relearnGuideOf` as the guide is the other chat's (CORE2-5 routeChatOrder) — upgrade: routeChatOrder returns { learn, guide: await relearnGuideOf(tx, subagentId, runId) } when relearnDue
/**
 * The guide of the re-learning run (RC-9), for the chat routing to pass as the learning run's guide when `relearnDue`
 * (routeChatOrder, the other chat's file, calls it): the old recipe's step intents and its start page. Value-blind:
 * the intents go through the same normalisation as a save (`normaliseSteps`): a format 4 intent is a template already;
 * an old format 3 intent that holds a value of `tagOf` (the new run's values, the profile, an earlier order) becomes
 * `{param}` or is replaced by its op and role (R2: the guide reaches the explorer model).
 */
export function relearnGuide(recipe: Pick<Recipe, "steps" | "start">, tagOf: TagOf = () => undefined): string {
  const steps = normaliseSteps(recipe.steps, tagOf).map((s, i) => `${i + 1}. ${s.intent}`).join("\n");
  return [`The saved steps of this task no longer work on the site. They were:`, steps,
    recipe.start ? `Start from ${recipe.start.url}.` : ""].filter(Boolean).join("\n").slice(0, 1500);
}

/**
 * `relearnGuide` of a skill's live version (the one that kept failing), or undefined when it has none or it does not
 * verify. `runId` (required, review fix: R2): the new learning run, whose values, the user's profile and earlier orders'
 * values are masked out of the old intents before the guide reaches the explorer model.
 */
export async function relearnGuideOf(tx: Tx, subagentId: string, runId: string): Promise<string | undefined> {
  const [live] = await tx.select({ id: skills.id }).from(skills)
    .where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved"), isNotNull(skills.kmsSignature)))
    .orderBy(desc(skills.version)).limit(1);
  if (!live) return undefined;
  const recipe = await tx.transaction(async (sp) => (await loadVerifiedSkill(sp, live.id)).recipe).catch(() => undefined);
  if (!recipe) return undefined;
  return relearnGuide(recipe, await tagsOfRun(tx, runId));
}

/**
 * CORE2-3 (SPEC-5 §5.2 RC-9): after 2 replays in a row of the same skill end in `needs_repair` or `failed`, the next
 * order for that skill is a learning run from `start` (the old recipe's steps as the guide), not a third replay.
 *
 * A replay counts as "ended in repair" when it failed, when its status is `needs_repair` (CORE2-5), or when the replay
 * loop marked a step it could not do after self-heal (`loop_state.needsRepair`, kept when the user then stops it).
 * Names, statuses and intents only; never a value.
 */
import { and, desc, eq, inArray, runs, skills, type Tx } from "@orchesh/db";
import type { Recipe } from "@orchesh/shared";

/** Replays in a row that end in repair before the next order learns again. */
export const RELEARN_AFTER = 2;

type ReplayRow = { status: string; loopState: { needsRepair?: string } | null };

/** True when a replay run ended in repair (failed, needs_repair, or a step it could not do after self-heal). */
export const endedInRepair = (r: ReplayRow) =>
  r.status === "failed" || r.status === "needs_repair" || (r.status !== "done" && !!r.loopState?.needsRepair);

/** RC-9 on the newest replays of a skill (newest first): the last RELEARN_AFTER all ended in repair. */
export const relearnFrom = (newestFirst: readonly ReplayRow[]) =>
  newestFirst.length >= RELEARN_AFTER && newestFirst.slice(0, RELEARN_AFTER).every(endedInRepair);

/** Is the skill (subagent) due for a re-learn? Reads its newest replay runs (RLS: the caller's own). */
export async function relearnDue(tx: Tx, subagentId: string): Promise<boolean> {
  const ids = (await tx.select({ id: skills.id }).from(skills).where(eq(skills.subagentId, subagentId))).map((s) => s.id);
  if (!ids.length) return false;
  const rows = await tx.select({ status: runs.status, loopState: runs.loopState }).from(runs)
    .where(and(eq(runs.mode, "replay"), inArray(runs.skillId, ids))).orderBy(desc(runs.createdAt)).limit(RELEARN_AFTER);
  return relearnFrom(rows as ReplayRow[]);
}

// shortcut: the re-learning run starts from the order (routing skips the skill), without the old recipe as its guide: the chat routing that would pass `relearnGuide` as the guide is the other chat's (CORE2-5 routeChatOrder) — upgrade: routeChatOrder returns { learn, guide: relearnGuide(old recipe) } when relearnDue
/** The guide of the re-learning run: the old recipe's step intents (templates, no value) and its start page. */
export function relearnGuide(recipe: Pick<Recipe, "steps" | "start">): string {
  const steps = recipe.steps.map((s, i) => `${i + 1}. ${s.intent}`).join("\n");
  return [`The saved steps of this task no longer work on the site. They were:`, steps,
    recipe.start ? `Start from ${recipe.start.url}.` : ""].filter(Boolean).join("\n").slice(0, 1500);
}

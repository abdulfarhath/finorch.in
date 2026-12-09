/**
 * CORE2-3 (SPEC-5 §5.2 RC-9): after 2 replays in a row of the same skill end in `needs_repair` or `failed`, the next
 * order for that skill is a learning run from `start` (the old recipe's steps as the guide), not a third replay.
 *
 * A replay counts as "ended in repair" when it failed, when its status is `needs_repair` (CORE2-5), or when the replay
 * loop marked a step it could not do after self-heal (`loop_state.needsRepair`, kept when the user then stops it).
 * Names, statuses and intents only; never a value.
 */
import { and, desc, eq, isNotNull, loadVerifiedSkill, runs, skills, sql, type Tx } from "@orchesh/db";
import type { TagOf } from "@orchesh/resolver";
import type { Recipe } from "@orchesh/shared";
import { normaliseSteps, tagsOfRun } from "./learn-v4";

/** Replays in a row that end in repair before the next order learns again. */
export const RELEARN_AFTER = 2;

type ReplayRow = { status: string; loopState: { needsRepair?: string; repairWhy?: "page_loading" } | null; createdAt?: Date };

const brokeOrWaited = (r: ReplayRow) => r.status === "failed" || r.status === "needs_repair" || (r.status !== "done" && !!r.loopState?.needsRepair);

/** True when the replay ended in repair only because the page still showed nothing (marker written by that hand-over). */
const onLoadingPage = (r: ReplayRow) => r.loopState?.repairWhy === "page_loading" && brokeOrWaited(r);

/** True when a replay run ended in repair (failed, needs_repair, or a step it could not do after self-heal). */
export const endedInRepair = (r: ReplayRow) =>
  // 9 Dec: a replay whose step failed only because the page was still loading (0 controls) is no sign the steps broke.
  !onLoadingPage(r) && brokeOrWaited(r);

/** A page that stays blank run after run is a real problem: this many loading failures in a row count after all. */
export const LOADING_CAP = 3;

/** Newest replays read for the rule: RELEARN_AFTER real ones, with room for loading ones between them. */
export const RELEARN_WINDOW = 6;

/**
 * RC-9 on the newest replays of a skill (newest first): the last RELEARN_AFTER replays that were NOT stopped by a loading
 * page all ended in repair (a loading replay is skipped, it says nothing either way); or the last LOADING_CAP replays all met
 * a page that never loaded.
 */
export const relearnFrom = (newestFirst: readonly ReplayRow[]) => {
  const real = newestFirst.filter((r) => !onLoadingPage(r)).slice(0, RELEARN_AFTER);
  return (real.length >= RELEARN_AFTER && real.every(endedInRepair))
    || (newestFirst.length >= LOADING_CAP && newestFirst.slice(0, LOADING_CAP).every(onLoadingPage));
};

/**
 * Is the skill (subagent) due for a re-learn? Reads the newest replay runs of its LIVE version (the newest approved,
 * signed one: the version a replay runs). Replays of older versions do not count: a version signed after two failed
 * replays (a repair the user saved, a self-heal) gets its own two tries before routing skips the skill again.
 * RLS: the caller's own rows.
 */
export async function relearnDue(tx: Tx, subagentId: string): Promise<boolean> {
  return (await relearnState(tx, subagentId)) !== "none";
}

/**
 * D-rev25 (3): `due` (two replays in a row ended in repair: learn again), `tried` (due, but a re-learn of this skill
 * ran after those replays and was not saved: ask the user once, [learn again] [stop], never re-learn forever), `none`.
 * A saved re-learn is a new version of the skill (finish.ts writeDraft `relearnOf`): it has no failed replays.
 */
export type RelearnState = "none" | "due" | "tried";

export function relearnStateOf(newestReplays: readonly ReplayRow[], relearns: readonly { createdAt: Date }[]): RelearnState {
  if (!relearnFrom(newestReplays)) return "none";
  const last = newestReplays[0]?.createdAt;
  return last && relearns.some((r) => r.createdAt > last) ? "tried" : "due";
}

export async function relearnState(tx: Tx, subagentId: string): Promise<RelearnState> {
  const [live] = await tx.select({ id: skills.id }).from(skills)
    .where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved"), isNotNull(skills.kmsSignature)))
    .orderBy(desc(skills.version)).limit(1);
  if (!live) return "none";
  const rows = await tx.select({ status: runs.status, loopState: runs.loopState, createdAt: runs.createdAt }).from(runs)
    .where(and(eq(runs.mode, "replay"), eq(runs.skillId, live.id))).orderBy(desc(runs.createdAt)).limit(RELEARN_WINDOW);
  if (!relearnFrom(rows as ReplayRow[])) return "none";
  const relearns = await tx.select({ createdAt: runs.createdAt }).from(runs)
    .where(and(eq(runs.mode, "training"), sql`${runs.loopState}->'training'->>'relearnOf' = ${subagentId}`))
    .orderBy(desc(runs.createdAt)).limit(1);
  return relearnStateOf(rows as ReplayRow[], relearns);
}

// D-core2-2e: the chat routing (chat/actions.ts nextRun) learns a due skill again with `relearnGuideOf` as the guide.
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
    recipe.start ? `Start from ${relearnStartUrl(recipe)}.` : ""].filter(Boolean).join("\n").slice(0, 1500);
}

/**
 * D-rev25 (4, 5) / D-rev26: the old recipe's start page as its origin only (a query, a fragment or a results path may
 * hold the learned order's value, e.g. /results?search_query=…: R2), or undefined. Learning starts from the site.
 */
export function relearnStartUrl(recipe: Pick<Recipe, "start">): string | undefined {
  const raw = recipe.start?.url;
  if (!raw || !URL.canParse(raw)) return undefined;
  const u = new URL(raw);
  return u.protocol === "https:" || u.protocol === "http:" ? `${u.origin}/` : undefined;
}

/** D-rev25 (4): the start page of a re-learn: the live version's start (origin + path), or undefined. */
export async function relearnStartOf(tx: Tx, subagentId: string): Promise<string | undefined> {
  const recipe = await liveRecipe(tx, subagentId);
  return recipe ? relearnStartUrl(recipe) : undefined;
}

async function liveRecipe(tx: Tx, subagentId: string): Promise<Recipe | undefined> {
  const [live] = await tx.select({ id: skills.id }).from(skills)
    .where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved"), isNotNull(skills.kmsSignature)))
    .orderBy(desc(skills.version)).limit(1);
  if (!live) return undefined;
  return tx.transaction(async (sp) => (await loadVerifiedSkill(sp, live.id)).recipe).catch(() => undefined);
}

/**
 * `relearnGuide` of a skill's live version (the one that kept failing), or undefined when it has none or it does not
 * verify. `runId` (required, review fix: R2): the new learning run, whose values, the user's profile and earlier orders'
 * values are masked out of the old intents before the guide reaches the explorer model.
 */
export async function relearnGuideOf(tx: Tx, subagentId: string, runId: string): Promise<string | undefined> {
  const recipe = await liveRecipe(tx, subagentId);
  if (!recipe) return undefined;
  return relearnGuide(recipe, await tagsOfRun(tx, runId));
}

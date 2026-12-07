/**
 * EXT (lane Y): the start and the end of an extend run (a training run that first plays a saved skill's steps).
 *
 *   beginExtend  — after the run's values are filled: reads the skill's live recipe, plans the prefix (and the loop body),
 *                  stores `loopState.training.extend`, and gives the explorer a masked guide ("these steps are done").
 *   mergeExtend  — at the end: the skill's own steps byte for byte + the tidied new steps, pages and params merged, the loop declared.
 *
 * Names, ids and counts only; a value never enters the state, the guide or the draft (R2).
 */
import { and, desc, eq, isNotNull, loadVerifiedSkill, putRunValue, RunError, runs, skills, updateTraining, type Tx } from "@orchesh/db";
import { endCover } from "./cover";
import type { Recipe, RecipePage, RecipeParam, RecipeStep } from "@orchesh/shared";
import { subagentStartUrl } from "../start-url";
import { REPEAT_COUNT_NAME, repeatMax, isSendStep, prefixOf, type ExtendState, type StartTrainingExtend } from "./extend-types";
import { isSearchBox, normaliseSteps, tagsOfRun } from "./learn-v4";
import { repeatCountOf } from "./repeat";
import { freeModeHere } from "../policy";
import { approveTargetOf, stepIdOf } from "./step-saver";

const refuse = (why: string) => new RunError("conflict", why);

/** The recipe of a subagent's live version (newest approved and signed), verified. */
async function liveSkill(tx: Tx, subagentId: string): Promise<{ id: string; recipe: Recipe } | undefined> {
  const [live] = await tx.select({ id: skills.id }).from(skills)
    .where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved"), isNotNull(skills.kmsSignature))).orderBy(desc(skills.version)).limit(1);
  if (!live) return undefined;
  const recipe = await tx.transaction(async (sp) => (await loadVerifiedSkill(sp, live.id)).recipe).catch(() => undefined);
  return recipe ? { id: live.id, recipe } : undefined;
}

/** A typed value that is not a search: the steps just before a Send that a loop repeats with it ("type the message"). */
const typesMessage = (s: RecipeStep) => !s.gate && s.op === "TYPE" && !!s.value?.startsWith("session.") && !isSearchBox(s.target?.role ?? "", s.target?.name ?? s.target?.label[0]);

/**
 * The plan of an extend run, pure: which saved steps code plays first. Without a loop: the steps before the first Send / Submit
 * (`prefixOf`). With a loop (count > 1 and a Send): the prefix ends before the message steps, and the body is those steps and
 * the Send (the skill's own TYPE + Send, played `count` times by code).
 */
export function planExtend(steps: readonly RecipeStep[], count?: number): { keep: RecipeStep[]; prefix: string[]; body: string[] } {
  const send = steps.findIndex(isSendStep);
  if (send < 0 || !count || count < 2) {
    const prefix = prefixOf(steps);
    return { keep: prefix, prefix: prefix.map((s) => s.id), body: [] };
  }
  let from = send;
  while (from > 0 && typesMessage(steps[from - 1]!)) from--;
  const pre = steps.slice(0, from);
  const body = steps.slice(from, send + 1);
  return { keep: [...pre, ...body], prefix: pre.map((s) => s.id), body: body.map((s) => s.id) };
}

/**
 * Call once, after the run's values are filled (scopeRunValues + proposeFromOrder, as the re-learn does) and before the
 * extension starts. Refuses (RunError, plain words) a skill that cannot be extended: no live version, a format 3 recipe,
 * a recipe that already has a loop, or a count the owner must fix.
 */
export type CanExtend = { ok: true } | { ok: false; reason: string };

async function checkExtend(tx: Tx, subagentId: string, repeatCount?: number) {
  const live = await liveSkill(tx, subagentId);
  if (!live) return { ok: false as const, reason: "I cannot use that skill: it has no saved version that checks out. Learn the task from scratch." };
  const recipe = live.recipe;
  if (recipe.format !== 4) return { ok: false as const, reason: "That skill is saved in an old format. Learn the task from scratch, or just replay it." };
  if (recipe.repeat) return { ok: false as const, reason: "That skill already repeats. Replay it with the number of times you want." };
  let count: number | undefined;
  if (repeatCount !== undefined) {
    const free = await freeModeHere(tx); // D-free: the cap is 1000 with free mode ON
    const REPEAT_MAX = repeatMax(free);
    const c = repeatCountOf(String(repeatCount), free);
    if (!c.ok) return { ok: false as const, reason: c.why === "over_cap" ? `I do at most ${REPEAT_MAX} at once. Tell me a number from 1 to ${REPEAT_MAX}.` : `Tell me how many times, a whole number from 1 to ${REPEAT_MAX}.` };
    count = c.count;
  }
  return { ok: true as const, live, recipe, count };
}

/** Read-only: can this subagent be extended (with this count)? No write, no model call: lane X asks before it spends anything (I10). */
export async function canExtend(tx: Tx, subagentId: string, count?: number): Promise<CanExtend> {
  const c = await checkExtend(tx, subagentId, count);
  if (!c.ok) return c;
  if (count && count > 1 && !planExtend(c.recipe.steps, c.count).body.length) return { ok: false, reason: "That skill has no send to repeat. Learn the task from scratch." };
  return { ok: true };
}

/**
 * The owner changed the count of a loop that is running (a steer): the run's count and value change and any live cover ends, so the
 * next Send asks again. Only 1..REPEAT_MAX; training only the iterations not yet played can change.
 */
export async function setRepeatCount(tx: Tx, runId: string, count: number): Promise<void> {
  const free = await freeModeHere(tx);
  const REPEAT_MAX = repeatMax(free);
  const c = repeatCountOf(String(count), free);
  if (!c.ok) throw refuse(c.why === "over_cap" ? `I do at most ${REPEAT_MAX} at once.` : `Tell me how many times, a whole number from 1 to ${REPEAT_MAX}.`);
  const [r] = await tx.select({ userId: runs.userId, ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).limit(1);
  const ex = r?.ls.training?.extend;
  if (!r || !ex?.repeat) throw refuse("This run has no loop to change.");
  if (c.count < (ex.iter ?? 1) - 1 + (ex.bodyAt ? 1 : 0)) throw refuse("That is fewer than I have already done.");
  await putRunValue(tx, { userId: r.userId, runId, name: REPEAT_COUNT_NAME, value: String(c.count), source: "you", label: "How many times" });
  await updateTraining(tx, runId, (tr) => { if (tr.extend?.repeat) tr.extend.repeat.count = c.count; });
  await endCover(tx, runId);
}

export async function beginExtend(tx: Tx, user: { id: string }, runId: string, ext: StartTrainingExtend): Promise<ExtendState> {
  const chk = await checkExtend(tx, ext.extendOf, ext.repeatCount);
  if (!chk.ok) throw refuse(chk.reason);
  const { live, recipe, count } = chk;
  const plan = planExtend(recipe.steps, count);
  if (count && count > 1 && !plan.body.length) throw refuse("That skill has no send to repeat. Learn the task from scratch.");
  const tagOf = await tagsOfRun(tx, runId);
  const intents = normaliseSteps(plan.keep, tagOf).map((s, i) => `${i + 1}. ${s.intent}`).join("\n");
  const extend: ExtendState = {
    subagentId: ext.extendOf, skillId: live.id, prefixSteps: plan.prefix, played: 0, keep: plan.keep,
    ...(plan.body.length && count ? { repeat: { stepIds: plan.body, countName: REPEAT_COUNT_NAME, count } } : {}),
  };
  if (extend.repeat && !plan.prefix.length) { extend.iter = 1; extend.bodyAt = 0; }
  if (extend.repeat) {
    await putRunValue(tx, { userId: user.id, runId, name: REPEAT_COUNT_NAME, value: String(count), source: "order", label: "How many times" });
  }
  const startUrl = await subagentStartUrl(tx, ext.extendOf);
  await updateTraining(tx, runId, (tr) => {
    tr.extend = extend;
    tr.guide = [tr.guide, [
      "A saved skill already does the first part of this order. Code replays its saved steps, then you go on.",
      "Saved steps, already done by code (do not repeat them):", intents,
      extend.repeat ? `Code also repeats the send ${extend.repeat.count} times by itself. Do not send more than once, and do not repeat the message steps.` : "",
      "Learn only the part of the order that these steps do not cover.",
    ].filter(Boolean).join("\n")].filter(Boolean).join("\n\n").slice(0, 4000);
    if (!tr.startUrl && startUrl) tr.startUrl = startUrl;
    if (!tr.domains.length) tr.domains = recipe.domains.slice(0, 1);
  });
  return extend;
}

/** The next saved step code plays for this extend state, with where it sits: the prefix, then the loop body. undefined = hand over to the explorer. */
export function nextExtendStep(ex: ExtendState | undefined): { step: RecipeStep; phase: "prefix" | "body" } | undefined {
  if (!ex?.keep) return undefined;
  if (ex.played < ex.prefixSteps.length) return { step: ex.keep[ex.played]!, phase: "prefix" };
  const r = ex.repeat;
  if (r && (ex.iter ?? 1) <= r.count) {
    const id = r.stepIds[ex.bodyAt ?? 0];
    const step = id ? ex.keep.find((s) => s.id === id) : undefined;
    return step ? { step, phase: "body" } : undefined;
  }
  return undefined;
}

/**
 * The loop's own Send in training: the iteration is in range (1..count), the saved Send step is the next planned one, and the
 * control the gate asks about is that step's control. Anything else (a stray SUBMIT, a leftover after the loop) is not the loop's.
 */
export function loopSendOk(ex: ExtendState | undefined, target: { role: string; label?: string; key?: string } | undefined, minIter = 1): boolean {
  const r = ex?.repeat;
  if (!ex || !r || !target || !ex.keep || ex.iter === undefined || ex.iter < minIter || ex.iter > r.count) return false;
  const sendId = r.stepIds.at(-1);
  const next = nextExtendStep(ex);
  if (!sendId || next?.phase !== "body" || next.step.id !== sendId) return false;
  const want = approveTargetOf(next.step);
  return !!want && want.role === target.role && want.label === target.label && want.key === target.key;
}

/**
 * One step was saved while an extend run was playing: move the plan on (a played step, a gate the run met, or a step the owner did).
 * A gate that the saved plan does not expect here is the run's own (a new sign-in): it does not use up a planned step.
 */
export function extendSaved(ex: ExtendState | undefined, saved: Pick<RecipeStep, "gate" | "by">): void {
  if (!ex?.keep) return;
  const next = nextExtendStep(ex);
  if (!next) return;
  if (saved.gate && !next.step.gate) return;
  if (next.phase === "prefix") {
    ex.played += 1;
    if (ex.repeat && ex.played >= ex.prefixSteps.length) { ex.iter = 1; ex.bodyAt = 0; } // the loop starts: its first send is iteration 1
    return;
  }
  const r = ex.repeat!;
  ex.bodyAt = (ex.bodyAt ?? 0) + 1;
  if (ex.bodyAt >= r.stepIds.length) { ex.bodyAt = 0; ex.iter = (ex.iter ?? 1) + 1; }
}

const pageKey = (p: RecipePage) => JSON.stringify(p);

/**
 * The recipe of an extend run: the skill's kept steps byte for byte, then the new steps (renumbered after them) with their pages and
 * params merged into the old recipe's, and the loop declared. Pure. `fresh` is toFormat4's output for the NEW steps only.
 */
export function mergeExtend(old: Recipe, keep: readonly RecipeStep[], fresh: { steps: RecipeStep[]; pages?: Record<string, RecipePage>; params?: RecipeParam[] }, o: {
  repeat?: ExtendState["repeat"]; domains: readonly string[]; name: string;
}): Recipe {
  const pages: Record<string, RecipePage> = { ...(old.pages ?? {}) };
  const rename = new Map<string, string>();
  for (const [id, p] of Object.entries(fresh.pages ?? {})) {
    const same = Object.entries(pages).find(([, q]) => pageKey(q) === pageKey(p))?.[0];
    if (same) { rename.set(id, same); continue; }
    let n = Object.keys(pages).length + 1;
    while (Object.hasOwn(pages, `p${n}`)) n++;
    pages[`p${n}`] = p;
    rename.set(id, `p${n}`);
  }
  const used = new Set(keep.map((s) => s.id));
  const taken = keep.map((s) => /^s(\d+)$/.exec(s.id)?.[1]).filter((x): x is string => !!x).map(Number);
  let n = Math.max(0, ...taken);
  const next = (): string => { do { n++; } while (used.has(stepIdOf(n))); used.add(stepIdOf(n)); return stepIdOf(n); };
  const added = fresh.steps.map((s): RecipeStep => {
    const page = s.gate ? s.page : rename.get(s.page) ?? s.page;
    const post = s.post && typeof s.post.page === "string" ? { ...s.post, page: rename.get(s.post.page) ?? s.post.page } : s.post;
    return { ...s, id: next(), page, ...(post ? { post } : {}) };
  });
  const params = [...(old.params ?? [])];
  for (const p of fresh.params ?? []) if (!params.some((q) => q.name === p.name)) params.push(p);
  if (o.repeat && !params.some((p) => `session.${p.name}` === o.repeat!.countName)) {
    params.push({ name: o.repeat.countName.slice("session.".length), type: "number", required: true });
  }
  const steps = [...keep, ...added];
  const domains = [...new Set([...old.domains, ...o.domains])];
  return {
    format: 4, name: o.name.slice(0, 80), domains, params, ...(old.start ? { start: old.start } : {}), pages, steps,
    ...(o.repeat ? { repeat: { from: o.repeat.stepIds[0]!, to: o.repeat.stepIds.at(-1)!, count: o.repeat.countName } } : {}),
    questions: [],
  };
}

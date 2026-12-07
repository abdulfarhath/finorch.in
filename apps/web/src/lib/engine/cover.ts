/**
 * EXT (lane Y), D-cc2 changed by the owner on 7 Dec 2026: one Yes may cover N identical sends of a declared loop.
 *
 * The cover is bound to: run id + the loop's Send step (its recipe id) + the count + the bind hashes of the values the loop
 * body types (and the count's own). It is read FRESH at every Send of the loop. Anything that differs (another count, a
 * changed or removed value, another step, a run that is not running any more) ends the cover and the next Send is asked
 * again as before. Every send is still its own step, its own gate row and its own audit row; [one at a time] grants no
 * cover and the per-send Yes stays. A stop ends the run, so the cover goes with it.
 *
 * Stored in runs.loop_state.cover: names, ids, counts and hashes only, never a value (R2). The hashes are the run values'
 * own `bind_hash` (the user's salt), so the cover adds nothing a database reader could not already read.
 */
import { and, eq, inArray, runs, runValues, sql, type RunLoopState, type Tx } from "@orchesh/db";
import { createHash } from "node:crypto";
import { labelOfName, type Fieldmap, type Recipe, type RecipeStep } from "@orchesh/shared";
import { REPEAT_COUNT_NAME } from "./extend-types";
import { loopIds } from "./repeat";

/**
 * The loop card's [Yes, N] button is the normal approve_click with the gate id marked by this suffix (the action schema, a lane X
 * file, has no field for it; approveCheck strips it). The count is never taken from the click: it is the run's own.
 */
export const COVER_MARK = "~all";

export type Cover = NonNullable<RunLoopState["cover"]>;

/** The value names a loop body types or chooses, plus the count's. */
export const coverNames = (bodySteps: readonly { op?: string; value?: string }[]): string[] =>
  [...new Set([...bodySteps.flatMap((s) => (s.value && s.value.startsWith("session.") && (s.op === "TYPE" || s.op === "SELECT") ? [s.value] : [])), REPEAT_COUNT_NAME])].sort();

/** The binding: one hash over run + loop step + count + each value's bind hash (run values) or its name (default / profile). */
export async function coverBind(tx: Tx, runId: string, stepId: string, count: number, names: readonly string[]): Promise<string> {
  const rows = names.length
    ? await tx.select({ name: runValues.name, bind: runValues.bindHash }).from(runValues).where(and(eq(runValues.runId, runId), inArray(runValues.name, [...names])))
    : [];
  const by = new Map(rows.map((r) => [r.name, r.bind ?? "-"]));
  const parts = names.map((n) => `${n}=${by.get(n) ?? "outside"}`);
  return createHash("sha256").update([runId, stepId, String(count), ...parts].join("\n")).digest("hex");
}

const write = (tx: Tx, runId: string, cover: Cover | null) =>
  tx.update(runs).set({ loopState: cover
    ? sql`coalesce(${runs.loopState}, '{}'::jsonb) || ${JSON.stringify({ cover })}::jsonb`
    : sql`coalesce(${runs.loopState}, '{}'::jsonb) - 'cover'` }).where(eq(runs.id, runId));

export async function coverOf(tx: Tx, runId: string): Promise<Cover | undefined> {
  const [r] = await tx.select({ ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).limit(1);
  return r?.ls?.cover;
}

/** The user's [Yes, N] on the first Send of the loop: the cover starts with that Send counted. */
export async function grantCover(tx: Tx, runId: string, o: { stepId: string; count: number; names: readonly string[] }): Promise<Cover> {
  const cover: Cover = { stepId: o.stepId, count: o.count, bind: await coverBind(tx, runId, o.stepId, o.count, o.names), used: 1 };
  await write(tx, runId, cover);
  return cover;
}

export async function endCover(tx: Tx, runId: string): Promise<void> { await write(tx, runId, null); }

/**
 * A Send of the loop opened (iteration >= 2): does the cover still hold? Yes = it takes one more send (`used` + 1) and the
 * caller approves this Send itself. No = the cover ends (the caller asks again).
 */
export async function takeCover(tx: Tx, runId: string, o: { stepId: string; count: number; names: readonly string[] }): Promise<"covered" | "ended" | "none"> {
  const cover = await coverOf(tx, runId);
  if (!cover) return "none";
  const bind = await coverBind(tx, runId, o.stepId, o.count, o.names);
  if (cover.stepId !== o.stepId || cover.count !== o.count || cover.bind !== bind || cover.used >= cover.count) {
    await endCover(tx, runId);
    return "ended";
  }
  const next = { ...cover, used: cover.used + 1 };
  if (next.used >= next.count) await endCover(tx, runId); // the last covered send: nothing is left to cover
  else await write(tx, runId, next);
  return "covered";
}

/**
 * The labels of the loop card: "Send <message label> to <contact label>, N times?". The message = the value the loop body types;
 * the contact = the value typed before the loop (the search). Labels only (the fieldmap's, else the name's own words), never values.
 */
export function coverWords(recipe: Pick<Recipe, "steps" | "repeat">, fieldmap: Fieldmap): { message?: string; contact?: string } {
  const body = new Set(loopIds(recipe));
  const first = recipe.steps.findIndex((s) => body.has(s.id));
  const label = (name: string | undefined) => (name ? (fieldmap[name]?.label || labelOfName(name)).slice(0, 40) : undefined);
  const typed = (s: RecipeStep) => (s.op === "TYPE" || s.op === "SELECT") && s.value?.startsWith("session.") ? s.value : undefined;
  const message = recipe.steps.filter((s) => body.has(s.id)).map(typed).find(Boolean);
  const contact = recipe.steps.slice(0, Math.max(0, first)).map(typed).filter(Boolean).at(-1);
  return { ...(label(message) ? { message: label(message)! } : {}), ...(label(contact) ? { contact: label(contact)! } : {}) };
}

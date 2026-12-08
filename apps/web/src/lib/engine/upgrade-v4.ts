/**
 * CORE2-3 follow-up (shortcut 284): skills saved as file format 3 (before CORE2-3, or by an old demo / import) become
 * format 4 on their first replay that did every step. The replay notes what it saw (`noteSeen`: each step page's URL
 * pattern + landmark candidates, and the label of the element each step acted on); at the end `upgradeSkill` turns the
 * old recipe into format 4 with the same `toFormat4` as a learning run (start, params, page ids, `{param}` names) and
 * writes it as the next version, hashed and signed by code like a self-heal (D-core2-33). The old version stays
 * (retired), so it can be compared and restored. Labels, roles and hashes only; never a value (R2).
 */
import { and, approveAndSign, eq, isNull, subagents, writeSkillVersion, type SkillContent, type Tx } from "@orchesh/db";
import type { RecipeStep } from "@orchesh/shared";
import type { Snapshot } from "@orchesh/snapshot";
import { auditAs } from "../audit";
import { isHumanDoneStep } from "./human-done";
import { subagentStartUrl } from "../start-url";
import { PAGES_MAX, pageSeen, tagsOfRun, upgradeFormat3, type PageSeen } from "./learn-v4";

// shortcut: what a format 3 replay saw is kept in the process's memory (RunState), so a replay that spans a server restart is not upgraded (the next full replay is) — upgrade: keep `Seen` in loop_state (labels and landmarks only)
/** What a format 3 replay saw, in memory for the run (a restarted process sees the rest; a gap only skips the upgrade). */
export interface Seen {
  pageOf: Record<string, PageSeen>;
  /** step id -> the label of the element the step acted on ("" = acted on, no usable label). */
  acted: Record<string, string>;
  /** step id -> the acted element was a list row (its text must be a value of the order to become the step's name). */
  rows: Record<string, boolean>;
}

export const newSeen = (): Seen => ({ pageOf: {}, acted: {}, rows: {} });

/** Notes a step done by code on `snap` (its page, and the acted element's label when it has one). No value is kept. */
export function noteSeen(seen: Seen, step: RecipeStep, snap: Snapshot, host: string | undefined, targetId: number | undefined): void {
  if (host && snap.page_sig === step.page && !seen.pageOf[step.page] && Object.keys(seen.pageOf).length < PAGES_MAX) {
    // Landmarks are re-checked against the run's values at the end (toFormat4), so none is taken here.
    seen.pageOf[step.page] = pageSeen(host, snap, () => undefined);
  }
  const el = targetId === undefined ? undefined : snap.els.find((e) => e.id === targetId);
  // "" = code did the step on an element with no usable label (an icon, a secret field): done, no new name.
  seen.acted[step.id] = el?.label && !el.secret && el.role === step.target?.role ? el.label : "";
  if (el?.row) seen.rows[step.id] = true;
}

/**
 * True when code did every action step of the recipe in this replay (each has its acted label and its page seen):
 * an upgrade made from less would give a step no page landmarks or no name, so it waits for a fuller replay.
 */
export const seenAll = (steps: readonly RecipeStep[], seen: Seen) =>
  steps.filter((s) => !s.gate && s.target && s.op !== "WAIT" && !isHumanDoneStep(s)).every((s) => seen.acted[s.id] !== undefined && !!seen.pageOf[s.page]);

/**
 * Writes the format 4 version of a format 3 skill after a replay that did every step. Returns the new skill id, or
 * null when nothing was written (format 4 already, a page not seen, no start). Same signing as a self-heal.
 */
export async function upgradeSkill(t: Tx, r: {
  userId: string; runId: string; subagentId: string; before: SkillContent; seen: Seen; host?: string;
}): Promise<string | null> {
  if (r.before.recipe.format === 4 || !seenAll(r.before.recipe.steps, r.seen)) return null;
  const recipe = upgradeFormat3(r.before.recipe, {
    startUrl: await subagentStartUrl(t, r.subagentId), host: r.host, pageOf: r.seen.pageOf, acted: r.seen.acted, rows: r.seen.rows, tagOf: await tagsOfRun(t, r.runId),
  });
  if (!recipe) return null;
  const [live] = await t.select({ id: subagents.id }).from(subagents).where(and(eq(subagents.id, r.subagentId), isNull(subagents.mergedInto))).limit(1);
  if (!live) return null; // a merged-away skill takes no new version (round 3)
  const next = await writeSkillVersion(t, {
    userId: r.userId, subagentId: r.subagentId,
    files: { "recipe.json": recipe, "fieldmap.json": r.before.fieldmap, "gates.json": r.before.gates },
  });
  await approveAndSign(t, { skillId: next.id, userId: r.userId });
  await auditAs(t, { userId: r.userId, actor: "system" }, "skill.upgrade.format4", next.id, `run ${r.runId} · v${next.version} · ${recipe.params?.length ?? 0} param(s)`);
  return next.id;
}

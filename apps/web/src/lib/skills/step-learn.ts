/**
 * L2 glue: what a replay step does before and after it resolves. Two calls from loop.ts `runStep` (one line each):
 *
 *   before: `learnPre`  - the element that worked last time is preferred; when the step's element is not on the page
 *           yet, the learned wait comes first (one look of that many ms), or, with nothing learned, a short ladder of
 *           looks (500 ms, then 1 s) so a slow page is waited for instead of healed.
 *   after:  `learnPost` - records the element (role, label as a template), the tries, the wait and what a heal changed.
 *
 * The step's own target is the SAVED label, so an element is recorded under `<op>:<saved label>` and a heal that
 * found another label is remembered as `healedFrom` the saved one. Never a value: a label that is or holds a run
 * value comes from the caller already as a template or not at all (`labelOf`).
 */
import type { Tx } from "@orchesh/db";
import type { RecipeStep } from "@orchesh/shared";
import type { Snapshot } from "@orchesh/snapshot";
import { savedLabel, tagsOfRun } from "../engine/learn-v4";
import { PROBE_MS, preferStep, recallStep, recordStep, stepKeyOf, targetOnPage } from "./step-memory";

export interface LearnCtx {
  userId: string;
  site: string | undefined;
  /** Runs `fn` in the run's transaction (loop.ts `tx(st, ...)`). */
  run<T>(fn: (t: Tx) => Promise<T>): Promise<T>;
  /** A fresh look at the page after `ms` (loop.ts `look`). */
  look(ms: number): Promise<Snapshot | undefined>;
  /** The element's label as a saved template (savedLabel + the run's value tags); undefined = not storable. */
  labelOf(label: string | undefined): Promise<string | undefined>;
}

export interface Pre { step: RecipeStep; snap: Snapshot; key?: string; missed: boolean; waited: number; found: boolean; learnedWait: number }

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** `noProbe`: the readiness back-off (loop.ts loadWait) already waited for this page: no second wait here, only the learned element. */
export async function learnPre(c: LearnCtx, step: RecipeStep, snap: Snapshot, o: { noProbe?: boolean } = {}): Promise<Pre> {
  const key = stepKeyOf(step);
  const base: Pre = { step, snap, missed: false, waited: 0, found: true, learnedWait: 0 };
  if (!c.site || !key || step.gate) return base;
  const mem = await c.run((t) => recallStep(t, c.userId, c.site!, key));
  let cur = snap;
  let s2 = preferStep(step, mem.prefer, cur.els);
  if (targetOnPage(s2, cur.els)) return { ...base, step: s2, key, learnedWait: mem.waitMs }; // ready now: no wait
  // The readiness back-off (loop.ts loadWait) owns the wait: only the learned element preference is used here.
  if (o.noProbe) return { ...base, step: s2, key, learnedWait: mem.waitMs };
  // The element is not on the page yet. Wait the learned time once, or take a short ladder of looks.
  let waited = 0;
  const waits = mem.waitMs > 0 ? [mem.waitMs] : [...PROBE_MS];
  let found = false;
  for (const ms of waits) {
    const next = await c.look(ms);
    if (!next) break;
    cur = next;
    waited += ms;
    s2 = preferStep(step, mem.prefer, cur.els);
    if (targetOnPage(s2, cur.els)) { found = true; break; }
  }
  return { step: s2, snap: cur, key, missed: true, waited, found, learnedWait: mem.waitMs };
}

/** After resolve. `ok` and the act's element (in `pre.snap`) when it worked; the tries are the model turns + 1. */
export async function learnPost(
  c: LearnCtx, pre: Pre, saved: RecipeStep,
  r: { ok: boolean; targetId?: number | undefined; tries?: number | undefined; pageSig?: string | undefined },
): Promise<void> {
  if (!c.site || !pre.key) return;
  const key = pre.key;
  const site = c.site;
  const savedLabel = norm(saved.target?.label[0] ?? "");
  const el = r.targetId === undefined ? undefined : pre.snap.els.find((e) => e.id === r.targetId);
  const label = r.ok && el && !el.secret ? await c.labelOf(el.label) : undefined;
  await c.run(async (t) => {
    if (!r.ok) {
      // The element that was tried (the preferred one, or the saved one) failed: three in a row drop it.
      const tried = pre.step.target;
      // The page was waited for and the element still did not come: next time wait twice as long (capped at 10 s).
      await recordStep(t, {
        userId: c.userId, site, stepKey: key, ...(tried?.label[0] ? { role: tried.role, label: tried.label[0], ok: false } : {}),
        ...(pre.missed && !pre.found && pre.waited > 0 ? { waitMs: pre.waited * 2 } : {}),
      });
      return;
    }
    // Wait: the page was ready at once (0, so an old wait fades), or it needed `waited` ms; when the element only came
    // with the saved label after more help, the page was slow: twice what was tried is learned for next time.
    const sameAsSaved = !!label && norm(label) === savedLabel && el?.role === saved.target?.role;
    let waitMs: number | undefined;
    if (!pre.missed) waitMs = pre.learnedWait > 0 ? 0 : undefined;
    else if (sameAsSaved || pre.found) waitMs = pre.found ? pre.waited : pre.waited * 2;
    await recordStep(t, {
      userId: c.userId, site, stepKey: key, pageSig: r.pageSig, ...(el && label ? { role: el.role, label, ok: true, tries: r.tries ?? 1 } : {}),
      ...(waitMs !== undefined ? { waitMs } : {}), ...(label && norm(label) !== savedLabel ? { healedFrom: saved.target?.label[0] } : {}),
    });
    // The saved element did not work now but a different one did: the saved one failed once.
    if (label && norm(label) !== savedLabel && saved.target?.label[0]) {
      await recordStep(t, { userId: c.userId, site, stepKey: key, role: saved.target.role, label: saved.target.label[0], ok: false });
    }
  });
}

/**
 * Training: a step was just saved by a working act. Its target is already the saved form (a template or the plain
 * label, never a value). No wait is learned here (the learning run does not wait for a known element).
 */
export async function learnSaved(t: Tx, userId: string, site: string | undefined, step: RecipeStep, pageSig: string): Promise<void> {
  const key = stepKeyOf(step);
  const l = step.target?.label[0];
  if (!site || !key || !l || !step.target || step.gate) return;
  await recordStep(t, { userId, site, stepKey: key, pageSig, role: step.target.role, label: l, ok: true, tries: 1 });
}

/** The `labelOf` of a run: the element's label as a saved template (a run value becomes `{param}`, a blocked one is dropped). */
export const runLabelOf = (run: LearnCtx["run"], runId: string): LearnCtx["labelOf"] =>
  (l) => run(async (t) => savedLabel(l?.trim(), await tagsOfRun(t, runId)));

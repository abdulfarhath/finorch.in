/**
 * L2 glue: what a replay step does before and after it resolves. Two calls from loop.ts `runStep` (one line each):
 *
 *   before: `learnPre`  - the element that worked last time is preferred; when the step's element is not on the page
 *           yet, the learned wait comes first (one look of that many ms), or, with nothing learned, a short ladder of
 *           looks (500 ms, then 1 s) so a slow page is waited for instead of healed. The replay calls it with
 *           `noProbe` (D-fixg / D-integ-learn): loop.ts `loadWait` owns every wait there, starts with the learned wait
 *           (`learnedWaitSafe`) and hands what it paid to `learnPost`.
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
import { pageHasSecret } from "../engine/hints";
import { PROBE_MS, preferFor, preferStep, recallStep, recordStep, stepKeyOf, targetOnPage } from "./step-memory";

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

/**
 * Resolver failures that mean "the element is not here": the only ones the step memory counts against an element.
 * `blocked` is NOT one: the AI says BLOCKED on a login, OTP, captcha, payment or submit gate page (resolver.md rule 8a).
 */
export const ELEMENT_FAILS: ReadonlySet<string> = new Set(["no_match", "ambiguous", "stale_target"]);

export interface Pre {
  step: RecipeStep; snap: Snapshot; key?: string; missed: boolean; waited: number; found: boolean; learnedWait: number;
  /** The target was swapped for a remembered element (the saved one was not on the page): a repair, noted by the caller. */
  swapped?: boolean;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** `noProbe`: loop.ts `loadWait` (the readiness back-off) owns every wait; learnPre then only swaps in a remembered element and never looks again. */
export async function learnPre(c: LearnCtx, step: RecipeStep, snap: Snapshot, o: { noProbe?: boolean } = {}): Promise<Pre> {
  const key = stepKeyOf(step);
  const base: Pre = { step, snap, missed: false, waited: 0, found: true, learnedWait: 0 };
  if (!c.site || !key || step.gate) return base;
  const mem = await c.run((t) => recallStep(t, c.userId, c.site!, key));
  // The saved element is on the page: nothing to swap and nothing to wait for.
  if (targetOnPage(step, snap.els)) return { ...base, key, learnedWait: mem.waitMs };
  // Not on the page. A remembered element that worked on THIS page replaces it (a repair), else the page is waited for:
  // the learned time once, or a short ladder of looks.
  // R2 / D-cc1: a page that holds a secret field (password, OTP, PIN, captcha) is never swapped on: a TYPE meant for a secret
  // field must not land in another box. The page is waited for, nothing more.
  const swap = (s: Snapshot) => { if (pageHasSecret(s)) return undefined; const s2 = preferStep(step, preferFor(mem, s.page_sig, step.target), s.els, s.page_sig); return s2 === step ? undefined : s2; };
  let cur = snap;
  const first = swap(cur);
  if (first && targetOnPage(first, cur.els)) return { ...base, step: first, key, swapped: true, learnedWait: mem.waitMs };
  if (o.noProbe) return { ...base, key, learnedWait: mem.waitMs };
  // LOW-4: this page already gave a step an element that worked (another element than the saved one; the saved label is simply not its name: the step resolves by the
  // cache or the label rules), and no wait was ever learned for it. Probing 0.5 s + 1 s on every replay would buy nothing.
  if (mem.waitMs === 0 && mem.candidates.some((x) => x.pageSig === snap.page_sig && !(x.role === step.target?.role && norm(x.label) === norm(step.target?.label[0] ?? "")))) return { ...base, key };
  let waited = 0;
  const waits = mem.waitMs > 0 ? [mem.waitMs] : [...PROBE_MS];
  let found = false;
  let s2: RecipeStep = step;
  let swapped = false;
  for (const ms of waits) {
    const next = await c.look(ms);
    if (!next) break;
    cur = next;
    waited += ms;
    if (targetOnPage(step, cur.els)) { found = true; break; }
    const sw = swap(cur);
    if (sw && targetOnPage(sw, cur.els)) { s2 = sw; swapped = true; found = true; break; }
  }
  return { step: s2, snap: cur, key, missed: true, waited, found, learnedWait: mem.waitMs, ...(swapped ? { swapped } : {}) };
}

/** After resolve. `ok` and the act's element (in `pre.snap`) when it worked; the tries are the model turns + 1. */
export async function learnPost(
  c: LearnCtx, pre: Pre, saved: RecipeStep,
  r: { ok: boolean; targetId?: number | undefined; tries?: number | undefined; pageSig?: string | undefined; failure?: string | undefined; execFailure?: string | undefined },
): Promise<void> {
  if (!c.site || !pre.key) return;
  // M1: a failure counts only when the page had no (or an ambiguous) element for the step. A pause, a halt, a gate, missing
  // data or an AI cap says nothing about the element: it is never a failure and never doubles the wait.
  if (!r.ok && !(r.execFailure === undefined && r.failure !== undefined && ELEMENT_FAILS.has(r.failure))) return;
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
 * M2: learning never fails a replay. A throw (a store down, a bad row) is logged (no values) and the step goes on as if
 * nothing was learned: no swap, no wait, nothing recorded.
 */
export async function learnPreSafe(c: LearnCtx, step: RecipeStep, snap: Snapshot, o: { noProbe?: boolean } = {}): Promise<Pre> {
  try { return await learnPre(c, step, snap, o); } catch (e) {
    console.warn(`[learn] learnPre skipped: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`);
    return { step, snap, missed: false, waited: 0, found: true, learnedWait: 0 };
  }
}
export async function learnPostSafe(...a: Parameters<typeof learnPost>): Promise<void> {
  try { await learnPost(...a); } catch (e) { console.warn(`[learn] learnPost skipped: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`); }
}

/**
 * D-integ-learn: the step's learned page-ready wait (ms, 0 = none) for loop.ts `loadWait`, the one wait owner: its first look
 * on a still-loading page is this long. A gate step or a store error gives 0 (M2: learning never fails a replay).
 */
export async function learnedWaitSafe(c: LearnCtx, step: RecipeStep): Promise<number> {
  const key = stepKeyOf(step);
  if (!c.site || !key || step.gate) return 0;
  try { return (await c.run((t) => recallStep(t, c.userId, c.site!, key))).waitMs; } catch (e) {
    console.warn(`[learn] learned wait skipped: ${e instanceof Error ? e.message.slice(0, 120) : "error"}`);
    return 0;
  }
}

/**
 * Training: a step was just saved by a working act. Its target is already the saved form (a template or the plain
 * label, never a value). `tries` = the act's tries before it passed (1 = first time). No wait is learned here.
 */
export async function learnSaved(t: Tx, userId: string, site: string | undefined, step: RecipeStep, pageSig: string, tries = 1): Promise<void> {
  const key = stepKeyOf(step);
  const l = step.target?.label[0];
  if (!site || !key || !l || !step.target || step.gate) return;
  await recordStep(t, { userId, site, stepKey: key, pageSig, role: step.target.role, label: l, ok: true, tries });
}

/** The `labelOf` of a run: the element's label as a saved template (a run value becomes `{param}`, a blocked one is dropped). */
export const runLabelOf = (run: LearnCtx["run"], runId: string): LearnCtx["labelOf"] =>
  (l) => run(async (t) => savedLabel(l?.trim(), await tagsOfRun(t, runId)));

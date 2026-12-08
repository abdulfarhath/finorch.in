/**
 * L2 (8 Dec 2026): learn from every run. After each step (training, replay, heal) code records, per site and per step,
 * which element worked (role, label), how many tries it took, how long the page was waited for, and what a heal changed.
 * Replay and heal read it first: the element that worked last time is preferred and the learned wait comes before the
 * act. LABELS ONLY: a label that is, or holds, a run value is a template or is dropped by the caller (R2/R3).
 *
 *  step key  = `<op>:<saved label>`; a step whose target names a param (`{contact}`) has no key (never preferred).
 *  decay     = each run multiplies the old score by DECAY before adding 1; a row also loses half per HALF_LIFE_DAYS.
 *  dropped   = an element that fails DROP_AFTER times in a row is deleted.
 *  wait      = smoothed over runs (new runs weigh more); a wait that did not help decays.
 */
import { flagInjection, scanPii } from "@orchesh/ai-proxy";
import { and, eq, siteStepMemory, sql, type Tx } from "@orchesh/db";

export const DECAY = 0.7;
export const DROP_AFTER = 3;
export const HALF_LIFE_DAYS = 30;
export const WAIT_MAX_MS = 10_000;
/** The short looks code takes when a step's element is not on the page yet (cumulative 1.5 s). */
export const PROBE_MS = [500, 1000] as const;

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
/** The key of a step: its op and its saved label. Undefined for a step with a param in its target or no label. */
export function stepKeyOf(step: { op?: string | undefined; target?: { label?: readonly string[]; name?: string | undefined } | undefined }): string | undefined {
  const l = step.target?.label?.[0] ?? step.target?.name;
  // A param template, a site key (`#id`) and a positional label ("button 2") name no stable element to compare by text.
  if (!step.op || !l || /\{[^}]*\}/.test(l) || l.startsWith("#") || /^[a-z]+ \d+$/i.test(l)) return undefined;
  return `${step.op.toLowerCase()}:${norm(l)}`.slice(0, 200);
}

export interface StepRecord {
  userId: string; site: string; stepKey: string; pageSig?: string | undefined;
  /** The element that worked (or failed): role and its saved-label form. Absent: only the wait is recorded. */
  role?: string | undefined; label?: string | undefined; ok?: boolean; tries?: number;
  /** Ms the page was waited for before the step could act (0 = acted at once). Undefined = not measured. */
  waitMs?: number | undefined;
  /** The saved label a heal replaced with `label`. */
  healedFrom?: string | undefined;
}

const clampWait = (n: number) => Math.max(0, Math.min(WAIT_MAX_MS, Math.round(n)));
const at = (r: { userId: string; site: string; key: string; role: string; label: string }) =>
  and(eq(siteStepMemory.userId, r.userId), eq(siteStepMemory.site, r.site), eq(siteStepMemory.stepKey, r.key), eq(siteStepMemory.role, r.role), eq(siteStepMemory.label, r.label));

/**
 * Writes what one step taught. Never throws on a bad value (a refused row is not stored). An insert is one
 * `ON CONFLICT DO UPDATE` on the unique key (M2: two runs at once never fail on a select-then-insert race).
 */
export async function recordStep(tx: Tx, r: StepRecord): Promise<void> {
  const site = r.site.toLowerCase().slice(0, 253);
  const key = r.stepKey.slice(0, 200);
  if (!site || !key) return;
  const target = [siteStepMemory.userId, siteStepMemory.site, siteStepMemory.stepKey, siteStepMemory.role, siteStepMemory.label];
  if (r.waitMs !== undefined) {
    const [w] = await tx.select({ waitMs: siteStepMemory.waitMs }).from(siteStepMemory).where(at({ userId: r.userId, site, key, role: "", label: "" })).limit(1);
    // Newer runs weigh more: 40 % old, 60 % new.
    const next = clampWait(w ? w.waitMs * 0.4 + r.waitMs * 0.6 : r.waitMs);
    await tx.insert(siteStepMemory).values({ userId: r.userId, site, stepKey: key, role: "", label: "", pageSig: r.pageSig ?? null, waitMs: next })
      .onConflictDoUpdate({ target, set: { waitMs: next, updatedAt: new Date() } });
  }
  if (!r.role || !r.label || r.ok === undefined) return;
  // A label that holds personal data (a name, a number) is never stored, whatever put it here (R2/R3).
  if (scanPii([r.label, r.healedFrom ?? ""]).length > 0) return;
  // A label aimed at the agent (page text that reads like an instruction) is never remembered: it would become a step target
  // and reach the repair prompt (R3, prompt injection).
  if ([r.label, r.healedFrom ?? ""].some((l) => flagInjection(l).flagged)) return;
  const role = r.role.slice(0, 40), label = r.label.slice(0, 120);
  const [row] = await tx.select().from(siteStepMemory).where(at({ userId: r.userId, site, key, role, label })).limit(1);
  if (r.ok) {
    const set = {
      score: (row?.score ?? 0) * DECAY + 1, okRuns: (row?.okRuns ?? 0) + 1, fails: 0, tries: Math.max(1, Math.min(9, r.tries ?? 1)),
      lastOkAt: new Date(), updatedAt: new Date(), ...(r.pageSig ? { pageSig: r.pageSig } : {}), ...(r.healedFrom ? { healedFrom: r.healedFrom.slice(0, 120) } : {}),
    };
    await tx.insert(siteStepMemory).values({ userId: r.userId, site, stepKey: key, role, label, ...set, pageSig: r.pageSig ?? null, healedFrom: r.healedFrom?.slice(0, 120) ?? null })
      .onConflictDoUpdate({ target, set });
    return;
  }
  if (!row) return; // never worked: nothing to forget
  const fails = row.fails + 1;
  if (fails >= DROP_AFTER) { await tx.delete(siteStepMemory).where(eq(siteStepMemory.id, row.id)); return; }
  await tx.update(siteStepMemory).set({ fails, score: row.score * DECAY, lastFailAt: new Date(), updatedAt: new Date() }).where(eq(siteStepMemory.id, row.id));
}

/** An element that worked on a step, with the page it worked on. */
export interface Prefer { role: string; label: string; score: number; pageSig?: string | undefined; healedFrom?: string }
export interface Recalled {
  /** The element that worked best lately for this step (never a row with 3 fails; those are deleted). */
  prefer?: Prefer;
  /** Every such element, best first (a swap only takes one that worked on the page now: `preferFor`). */
  candidates: Prefer[];
  /** Learned wait before the step acts. 0 = none. */
  waitMs: number;
}

/** What the step knows. Score is aged: it halves every HALF_LIFE_DAYS since the last good run. */
export async function recallStep(tx: Tx, userId: string, site: string, stepKey: string, now = Date.now()): Promise<Recalled> {
  const rows = await tx.select().from(siteStepMemory).where(and(eq(siteStepMemory.userId, userId), eq(siteStepMemory.site, site.toLowerCase()), eq(siteStepMemory.stepKey, stepKey)));
  const waitMs = rows.find((x) => x.role === "")?.waitMs ?? 0;
  const candidates: Prefer[] = [];
  for (const x of rows) {
    if (x.role === "" || x.fails >= DROP_AFTER) continue;
    if (flagInjection(x.label).flagged || (x.healedFrom && flagInjection(x.healedFrom).flagged)) continue; // an old row from before the check
    const age = x.lastOkAt ? Math.max(0, now - x.lastOkAt.getTime()) / 86_400_000 : 0;
    const score = x.score * 0.5 ** (age / HALF_LIFE_DAYS);
    if (score > 0) candidates.push({ role: x.role, label: x.label, score, pageSig: x.pageSig ?? undefined, ...(x.healedFrom ? { healedFrom: x.healedFrom } : {}) });
  }
  candidates.sort((a, b) => b.score - a.score);
  return { ...(candidates[0] ? { prefer: candidates[0] } : {}), candidates, waitMs };
}

/** The best remembered element that worked on THIS page (the stored page signature equals the page's). */
export const preferFor = (
  mem: Pick<Recalled, "candidates">, pageSig: string, saved?: { role: string; label: string[] } | undefined,
): Prefer | undefined => // a candidate equal to the saved target is no swap: the next one is tried
  mem.candidates.find((c) => c.pageSig !== undefined && c.pageSig === pageSig && !(saved && c.role === saved.role && saved.label.some((l) => norm(l) === norm(c.label))));

/** All rows of a site (tests and the bench's "no values stored" scan). */
export const siteRows = (tx: Tx, site: string) => tx.select().from(siteStepMemory).where(sql`${siteStepMemory.site} = ${site.toLowerCase()}`);

/**
 * The step to resolve. The saved target is KEPT whenever it is on the page. Only when it is NOT on the page, and memory
 * holds an element that worked on this same page (`prefer.pageSig` = `pageSig`) and that element is on the page exactly
 * once and is not a secret field, the step's target is that element (role + label). Never for a gate step, a param
 * target or a SELECT/TYPE value (the value is bound by name, only the target changes). `els` = the snapshot's elements.
 */
export function preferStep<S extends { op?: string | undefined; gate?: unknown; target?: { role: string; label: string[]; name?: string | undefined } | undefined }>(
  step: S, prefer: Prefer | undefined, els: readonly { role: string; label?: string | undefined; secret?: boolean | undefined }[], pageSig: string,
): S {
  if (!prefer || step.gate || !step.target || stepKeyOf(step) === undefined) return step;
  if (targetOnPage(step, els)) return step; // the saved element is here: nothing to swap
  if (prefer.pageSig === undefined || prefer.pageSig !== pageSig) return step; // it worked on another page
  if (norm(step.target.label[0] ?? "") === norm(prefer.label) && step.target.role === prefer.role) return step;
  const hits = els.filter((e) => e.role === prefer.role && !e.secret && e.label !== undefined && norm(e.label) === norm(prefer.label));
  if (hits.length !== 1) return step;
  return { ...step, target: { ...step.target, role: prefer.role, label: [prefer.label], name: prefer.label } };
}

/** True when the saved target (role + any saved label, case blind) is on the page. */
export function targetOnPage(
  step: { target?: { role: string; label: string[]; name?: string | undefined } | undefined },
  els: readonly { role: string; label?: string | undefined }[],
): boolean {
  const t = step.target;
  if (!t) return true;
  const want = new Set([...t.label, ...(t.name ? [t.name] : [])].map(norm));
  return els.some((e) => e.role === t.role && e.label !== undefined && want.has(norm(e.label)));
}

/**
 * Panel feature 5 (owner spec, 15 Dec 2026): the run's live checklist in the side panel. Pure view + one
 * chrome.storage.session key the worker writes; no DOM (sidepanel.ts draws it through bar-ui.ts).
 *
 * The server sends the plan as a checklist (`progress.plan`); its ticks are the engine's `planDone`, which only a
 * passed tab check moves. The worker adds its own rule on top: a NEW tick is shown only when the worker has read the
 * tab (sent a snapshot) since the frame before, so a frame that came with no tab read in between (the agent's words,
 * a chat line, a replayed frame) never ticks an item. "Updated <time>" is the time of that last tab read.
 * Plain words only: never a value (R2/R3).
 */
import { PROGRESS_TERMS, zPlanProgress, type PlanItemState, type PlanProgress } from "@orchesh/shared";
import { z } from "zod";
import type { RunView } from "./run-ui.ts";

export const BAR_KEY = "progressBar";

const zBar = z.strictObject({
  runId: z.string(),
  /** The server's latest checklist. */
  plan: zPlanProgress.optional(),
  /** Ticks shown: never more than the server's, and raised only after a tab read. */
  shown: z.int().min(0),
  /** Tab reads (snapshots) the worker sent for this run. */
  checks: z.int().min(0),
  /** `checks` when the last checklist frame came. */
  framesAt: z.int().min(0),
  /** ms of the last tab read. */
  checkedAt: z.int().min(0).optional(),
});
export type Bar = z.infer<typeof zBar>;

const fresh = (runId: string): Bar => ({ runId, shown: 0, checks: 0, framesAt: 0 });

/** The worker read the run's tab (a snapshot went to the server): the next checklist frame may show new ticks. */
export function onTabCheck(bar: Bar | undefined, runId: string, now: number): Bar {
  const b = bar?.runId === runId ? bar : fresh(runId);
  return { ...b, checks: b.checks + 1, checkedAt: now };
}

/** A checklist frame came. New ticks count only after a tab read since the frame before; a lower count (an un-tick) always shows. */
export function onPlanFrame(bar: Bar | undefined, runId: string, plan: PlanProgress): Bar {
  const b = bar?.runId === runId ? bar : fresh(runId);
  const read = b.checks > b.framesAt;
  const shown = Math.min(plan.done, read ? Math.max(b.shown, plan.done) : b.shown);
  return { ...b, plan, shown, framesAt: b.checks };
}

export type BarRow = { text: string; state: PlanItemState; why?: string; word: string };
export type BarView = {
  rows: BarRow[];
  /** "2 of 5 steps" */
  count: string;
  done: number;
  total: number;
  /** "Updated 3:04 PM" (absent before the first tab read). */
  updated?: string;
  /** "Waiting for you" when the next step is the user's. */
  waiting?: string;
};

/**
 * What the panel draws. `hold`: the run waits for the user here (a gate, a human step, a pause or the user has
 * control): the first open item is theirs ("Waiting for you"), unless it failed (its red cross stays).
 */
export function barView(bar: Bar | undefined, v: Pick<RunView, "runId" | "phase"> | undefined, o: { hold: boolean; time: (ms: number) => string }): BarView | null {
  const plan = bar?.plan;
  if (!bar || !plan || v?.runId !== bar.runId) return null;
  const hold = o.hold || v.phase !== "running";
  const rows: BarRow[] = plan.items.map((it, i) => {
    let state: PlanItemState = it.state;
    if (i < bar.shown) state = "done";
    else if (i < plan.done) state = i === bar.shown ? "now" : "todo"; // ticked by the server, not yet seen by a tab read
    if (i === bar.shown && hold && state !== "fail") state = "you";
    return { text: it.text, state, ...(state === "fail" && it.why ? { why: it.why } : {}), word: PROGRESS_TERMS.marks[state] };
  });
  const total = rows.length;
  const waiting = rows.some((r) => r.state === "you");
  return {
    rows, done: bar.shown, total,
    count: PROGRESS_TERMS.count(bar.shown, total),
    ...(bar.checkedAt !== undefined ? { updated: PROGRESS_TERMS.updated(o.time(bar.checkedAt)) } : {}),
    ...(waiting ? { waiting: PROGRESS_TERMS.waiting } : {}),
  };
}

// ── storage (the worker writes, one change at a time; the panel reads) ───────────────────────────────────────────

export async function getBar(): Promise<Bar | undefined> {
  const p = zBar.safeParse((await chrome.storage.session.get(BAR_KEY))[BAR_KEY]);
  return p.success ? p.data : undefined;
}

let write: Promise<unknown> = Promise.resolve();

/** Worker: change the bar (read-modify-write, one at a time). */
export function updateBar(change: (b: Bar | undefined) => Bar | undefined): Promise<void> {
  const next = write.then(async () => {
    const b = zBar.safeParse(change(await getBar()));
    if (b.success) await chrome.storage.session.set({ [BAR_KEY]: b.data });
  });
  write = next.catch(() => undefined);
  return next.catch(() => undefined);
}

export function clearBar(): Promise<void> {
  return chrome.storage.session.remove(BAR_KEY);
}

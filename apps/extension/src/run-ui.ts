// FX5.3 / FX5.5 run view, shared by the service worker (writes) and the side panel (reads). One chrome.storage.session
// key: run id, mode, phase, the stuck step's intent and what was recorded (op + label only), the server's progress
// rows. Never a value. Kept across worker restarts so the worker resumes the same state (CONTRACT.md §8 "reconnect").
import { z } from "zod";
import { zAgentPalette, zDispatchInput, zProgressStep, zRunMode } from "@orchesh/shared";

export const RUN_KEY = "run";

const zRunView = z.strictObject({
  runId: z.string(),
  /** From `start` (app message or WebSocket). Absent: a v2.1 `{t:"run"}` start, mode learned from the sheet route. */
  mode: zRunMode.optional(),
  who: zAgentPalette.optional(),
  title: z.string().max(80).optional(),
  /** loop 7.3: the router's pick from the app's start (ids and names only), drawn as the dispatch diagram. */
  dispatch: zDispatchInput.optional(),
  /** The run's tab (picked or opened at start / OPEN). */
  tabId: z.int().min(0).optional(),
  /** CORE2-5 A4: `tabId` is the run's pin (the server's runs.tab_id): the run never moves to another tab. */
  pinned: z.boolean().optional(),
  /** D-rev20: the pin's host (runs.tab_origin). A tab with the pinned id on another site is not the run's tab. */
  pinOrigin: z.string().max(253).optional(),
  /** `running`; `paused` (user pressed pause); `taken_over` (user does it by hand, AI off); `stuck` (human step). */
  phase: z.enum(["running", "paused", "taken_over", "stuck"]),
  stuck: z
    .strictObject({
      intent: z.string().max(120),
      step_id: z.string().max(64).optional(),
      tries: z.int().min(0).optional(),
      /** B1: the page did not load; "i did it, continue" needs no recorded step (the AI looks again). */
      load: z.boolean().optional(),
      /** What the recorder saw: op + the element's label. No value. */
      seen: z.strictObject({ op: z.string().max(10), label: z.string().max(200) }).optional(),
    })
    .optional(),
  progress: z
    .strictObject({
      saved: z.int().min(0),
      total: z.int().min(0).optional(),
      tokens: z.int().min(0).optional(),
      steps: z.array(zProgressStep).max(12),
    })
    .optional(),
});
export type RunView = z.infer<typeof zRunView>;

export async function getRunView(): Promise<RunView | undefined> {
  const parsed = zRunView.safeParse((await chrome.storage.session.get(RUN_KEY))[RUN_KEY]);
  return parsed.success ? parsed.data : undefined;
}

let write: Promise<unknown> = Promise.resolve();
let humanPhase = false;

/** Sync mirror of the run view: true while the phase is paused, stuck or taken_over (B1 live R1 for trusted input). */
export const humanHeld = (): boolean => humanPhase;

/** Worker: change the view of `runId` (read-modify-write, one at a time). A view of another run is replaced. */
export function updateRunView(runId: string, change: (v: RunView) => RunView): Promise<void> {
  const next = write.then(async () => {
    const cur = await getRunView();
    const base: RunView = cur?.runId === runId ? cur : { runId, phase: "running" };
    const v = zRunView.safeParse(change(base));
    if (v.success) {
      humanPhase = v.data.phase !== "running";
      await chrome.storage.session.set({ [RUN_KEY]: v.data });
    }
  });
  write = next.catch(() => undefined);
  return next.catch(() => undefined);
}

export function clearRunView(): Promise<void> {
  humanPhase = false;
  return chrome.storage.session.remove(RUN_KEY);
}

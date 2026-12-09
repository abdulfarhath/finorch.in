/**
 * fix6 (M-2): a download button usually does not change the page. A file the site downloads while an act is in flight is
 * that act's effect. The extension uploads the file a moment after the click, so the check waits a short, bounded time
 * (polling the database, no busy loop). Training uses it to pass a CLICK that showed no page change; replay uses it as the
 * check of a step with `saves_file` ("the file arrived for this step in this run").
 */
import { stepHasFile, withUser } from "@orchesh/db";
import { appDb } from "../db";

/** How long a click that showed no page change waits for its file (env override: the bench sets it short). */
export const downloadGraceMs = (): number => {
  const n = Number(process.env.FINORCH_DOWNLOAD_GRACE_MS);
  return Number.isFinite(n) && n >= 0 && process.env.FINORCH_DOWNLOAD_GRACE_MS ? n : 3_000;
};
const POLL_MS = 150;

/** Polls `has` every POLL_MS until it is true or `ms` has passed (one check at least). */
export async function waitFor(has: () => Promise<boolean>, ms: number = downloadGraceMs()): Promise<boolean> {
  const end = Date.now() + ms;
  for (;;) {
    if (await has()) return true;
    const left = end - Date.now();
    if (left <= 0) return false;
    await new Promise((r) => setTimeout(r, Math.min(POLL_MS, left)));
  }
}

/** Did a file of this run arrive for this step id (within `ms`)? */
export const fileArrived = (userId: string, runId: string, stepId: string, ms?: number, o?: { since?: number; slotted?: boolean }): Promise<boolean> =>
  waitFor(() => withUser(appDb(), userId, (t) => stepHasFile(t, runId, stepId, o)), ms);

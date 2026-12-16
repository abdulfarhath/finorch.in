/**
 * D-cloudrun5 (G9): the live browser's meter. The host reports its browser time and the bytes it streamed to viewers (cumulative,
 * every 15 s and once more at the end); the supervisor adds only the growth to runs.browser_ms / runs.stream_bytes
 * (packages/db meterBrowserTask) and then tells the credits module here, with the growth only.
 *
 * TODO(credits): the credits module (branch feat/credits, apps/web/src/lib/credits) prices live-browser minutes (5 to start,
 * 1 a minute: plan-cloud-credits D-defaults). It registers itself with setBrowserMinutesHook at boot; until it does, nothing is
 * charged and the meters are still kept on the run.
 */
export type BrowserMinutesHook = (runId: string, ms: number, bytes: number) => void | Promise<void>;

const g = globalThis as unknown as { finorchBrowserMinutes?: BrowserMinutesHook };

/** The credits module's hook (one; the last set wins). */
export function setBrowserMinutesHook(fn: BrowserMinutesHook | undefined): void {
  g.finorchBrowserMinutes = fn;
}

/** The growth of a run's browser time and stream bytes since the last report (never negative, never repeated). */
export async function onBrowserMinutes(runId: string, ms: number, bytes: number): Promise<void> {
  if (ms <= 0 && bytes <= 0) return;
  await g.finorchBrowserMinutes?.(runId, ms, bytes);
}

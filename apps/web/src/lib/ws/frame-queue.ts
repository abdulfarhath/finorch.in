/**
 * D-rev20 (review 6): one run's frames are handled in arrival order. The gateway does async work before it hands some
 * frames on (the first snapshot writes the tab pin), so a frame handled at once could overtake an earlier one (a
 * `gate` frame before the first snapshot). Each run's connection gets one queue: a frame waits for the one before it.
 * Only the gateway's own step is queued; the run loops keep their own queues. Pure (no `@/` imports): `pnpm test`.
 */
export type FrameQueue = (fn: () => void | Promise<void>) => Promise<void>;

/** A new queue. `onError`: a frame that throws (logged by the caller); the frames behind it still run. */
export function frameQueue(onError: (e: unknown) => void = () => undefined): FrameQueue {
  let tail: Promise<void> = Promise.resolve();
  return (fn) => (tail = tail.then(fn).catch(onError));
}

/**
 * Trust boundary for inbound frame payloads the loop uses beyond zExtMessage (CONTRACT.md "Executor").
 * zExtMessage keeps `snapshot` as an open record and `failure` as any string; these narrow both.
 */
import { z } from "zod";
import { zFieldState, zTraceRole } from "@orchesh/shared";
import type { Snapshot } from "@orchesh/snapshot";

const zHash = z.string().regex(/^[0-9a-f]{16}$/);
const zText = z.string().max(200);

/** Mirror of `Snapshot` in @orchesh/snapshot (value-blind: labels, shapes, states; never values). */
export const zSnapshot: z.ZodType<Snapshot> = z.strictObject({
  page_sig: zHash,
  url_path: z.string().max(2048),
  els: z.array(z.strictObject({
    id: z.int().min(0),
    role: zTraceRole,
    label: zText.optional(),
    shape: z.strictObject({ len: z.int().min(0), digits: z.boolean() }).optional(),
    state: zFieldState.optional(),
    secret: z.literal(true).optional(),
    opts: z.int().min(0).optional(),
    options: z.array(zText).max(2000).optional(),
    selected: zText.optional(),
  })).max(5000),
  /** Server-only input for the static text counter; never passed to toTable() or the AI. */
  text_hashes: z.array(zHash).max(20_000),
});

/** Raw snapshot frame: the snapshot plus the extra top-level `epoch` (freshness token for the next `do`). */
export const zSnapshotFrame = z.object({ snapshot: zSnapshot, epoch: z.int().min(0) });

/** `result.failure` values from the extension executor. */
export const zExecFailure = z.enum([
  "invalid_act", "stale_target", "occluded", "gate", "no_match", "value_expired",
  "file_unavailable", "exec_error", "no_page", "snapshot_failed",
]);
export type ExecFailure = z.infer<typeof zExecFailure>;

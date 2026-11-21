/**
 * POST /api/extension/runs/:runId/evidence/missing — the extension says one evidence moment has no screenshot
 * (CONTRACT.md "Evidence"). JSON { kind, reason, step_id? }. 204. Recorded as a `run.evidence.missing` audit row.
 * 401 bad device, 403 wrong origin, 404 no such run for this device's user, 410 run finished, 400 bad body.
 */
import { z } from "zod";
import { and, eq, isTerminal, runs, withUser } from "@orchesh/db";
import { zEvidenceKind, zRunStatus } from "@orchesh/shared";
import { auditAs } from "@/lib/audit";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";
import { zStepId } from "@/lib/evidence";

const zRunId = z.uuid();
// Mirrors zEvidenceMissing in apps/extension/src/messages.ts.
const zBody = z.strictObject({
  kind: zEvidenceKind,
  reason: z.enum(["no_grant", "not_visible", "mask_failed", "capture_failed", "upload_failed"]),
  step_id: zStepId.optional(),
});
/** Same late window as the evidence upload: the receipt moment can land just after the run is done. */
const DONE_GRACE_MS = 120_000;

export async function POST(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const id = zRunId.safeParse((await params).runId);
  if (!id.success) return jsonNoStore({ error: "not_found" }, 404);
  const body = zBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonNoStore({ error: "bad_request" }, 400);

  const userId = device.userId;
  const result = await withUser(appDb(), userId, async (tx) => {
    const [run] = await tx.select({ status: runs.status, endedAt: runs.endedAt }).from(runs)
      .where(and(eq(runs.id, id.data), eq(runs.userId, userId))).limit(1);
    if (!run) return 404 as const;
    const late = run.status === zRunStatus.enum.done && !!run.endedAt && Date.now() - run.endedAt.getTime() < DONE_GRACE_MS;
    if (isTerminal(run.status) && !late) return 410 as const;
    const { kind, reason, step_id } = body.data;
    await auditAs(tx, { userId, actor: "extension" }, "run.evidence.missing", id.data, [kind, reason, step_id].filter(Boolean).join(" "));
    return 204 as const;
  });
  if (result === 404) return jsonNoStore({ error: "not_found" }, 404);
  if (result === 410) return jsonNoStore({ error: "run_finished" }, 410);
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

/**
 * POST /api/extension/runs/:runId/evidence — one masked PNG from the extension (CONTRACT.md "Evidence (B5.6)").
 * Body = PNG bytes; headers x-evidence-kind (screenshot | receipt), optional x-step-id. 201 { id }.
 * 401 bad device, 403 wrong origin, 404 no such run for this device's user, 410 run finished, 400 empty body or bad header, 411/413 size, 415 not a PNG,
 * 409 the run already has its one screenshot / receipt (F-18).
 * The image is already masked in the extension (docs/03 §5); the server never unmasks or reads it.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { and, eq, evidence, isTerminal, runs, withUser } from "@orchesh/db";
import { zRunStatus } from "@orchesh/shared";
import { blobStoreFromEnv } from "@orchesh/vault";
import { auditAs } from "@/lib/audit";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";
import { EVIDENCE_MAX_BYTES, evidenceBlobKey, isPng, zStepId, zUploadKind } from "@/lib/evidence";

const zRunId = z.uuid();
const zHeaders = z.object({
  contentType: z.literal("image/png"),
  kind: zUploadKind,
  stepId: zStepId.nullable(),
  length: z.coerce.number().int().positive().max(EVIDENCE_MAX_BYTES),
});
/** The receipt is captured on the result page; the loop may mark the run done just before the upload lands. */
const DONE_GRACE_MS = 120_000;

export async function POST(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const id = zRunId.safeParse((await params).runId);
  if (!id.success) return jsonNoStore({ error: "not_found" }, 404);
  const len = req.headers.get("content-length");
  if (!len) return jsonNoStore({ error: "length_required" }, 411);
  if (/^0+$/.test(len.trim())) return jsonNoStore({ error: "bad_request" }, 400); // empty body
  const h = zHeaders.safeParse({
    contentType: req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase(),
    kind: req.headers.get("x-evidence-kind"),
    stepId: req.headers.get("x-step-id"),
    length: len,
  });
  if (!h.success) {
    const path = h.error.issues[0]?.path[0];
    if (path === "length") return jsonNoStore({ error: "too_large" }, 413);
    if (path === "contentType") return jsonNoStore({ error: "unsupported_media_type" }, 415);
    return jsonNoStore({ error: "bad_request" }, 400);
  }
  const body = Buffer.from(await req.arrayBuffer());
  if (body.length === 0) return jsonNoStore({ error: "bad_request" }, 400);
  if (body.length > EVIDENCE_MAX_BYTES) return jsonNoStore({ error: "too_large" }, 413);
  if (!isPng(body)) return jsonNoStore({ error: "unsupported_media_type" }, 415);

  const userId = device.userId;
  const result = await withUser(appDb(), userId, async (tx) => {
    const [run] = await tx.select({ status: runs.status, endedAt: runs.endedAt }).from(runs)
      .where(and(eq(runs.id, id.data), eq(runs.userId, userId))).limit(1);
    if (!run) return 404 as const;
    const lateReceipt = run.status === zRunStatus.enum.done && !!run.endedAt && Date.now() - run.endedAt.getTime() < DONE_GRACE_MS;
    if (isTerminal(run.status) && !lateReceipt) return 410 as const;
    // F-18: one masked screenshot before submit + one receipt per run. Lock the run row so two uploads cannot both pass.
    // shortcut: use evidenceSlotFree(tx, runId, kind) from lib/evidence.ts after merge (replay branch) — same rule
    await tx.select({ id: runs.id }).from(runs).where(eq(runs.id, id.data)).for("update");
    const [taken] = await tx.select({ id: evidence.id }).from(evidence)
      .where(and(eq(evidence.runId, id.data), eq(evidence.kind, h.data.kind))).limit(1);
    if (taken) return 409 as const;

    const s3Key = evidenceBlobKey(userId, id.data);
    const store = blobStoreFromEnv();
    // Blob is written before the commit; a failed commit leaves an orphan blob; the retention job sweeps such orphan blobs (A-58).
    await store.put(s3Key, body, "image/png");
    try {
      const [row] = await tx.insert(evidence).values({
        userId, runId: id.data, stepId: h.data.stepId, kind: h.data.kind, s3Key,
        sha256: createHash("sha256").update(body).digest("hex"), masked: true,
      }).returning({ id: evidence.id });
      await auditAs(tx, { userId, actor: "extension" }, "run.evidence.add", row!.id);
      return row!.id;
    } catch (e) {
      await store.delete(s3Key).catch(() => {});
      throw e;
    }
  }).finally(() => body.fill(0));
  if (result === 404) return jsonNoStore({ error: "not_found" }, 404);
  if (result === 410) return jsonNoStore({ error: "run_finished" }, 410);
  if (result === 409) return jsonNoStore({ error: "evidence_taken" }, 409);
  return jsonNoStore({ id: result }, 201);
}

/**
 * GET /api/extension/runs/:runId/files/:docKey — document bytes for an UPLOAD act (B4.4, CONTRACT.md).
 * Only for a run of this device's user that has not ended, only the file its current step names (`act.file`),
 * only a document of the run's client. Bytes come from the BlobStore; never cached. One audit row with the
 * doc key only. Any refusal is a bare 404 (the extension maps every non-200 to `file_unavailable`).
 */
import { and, desc, documents, eq, isTerminal, loadVerifiedSkill, resumePoint, runs, tasks, withUser } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { z } from "zod";
import { auditAs } from "@/lib/audit";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";

const zRunId = z.uuid();
const zDocKey = z.string().max(120).regex(/^docs\.[a-z0-9_]+$/);
const MIME = new Set(["application/pdf", "image/jpeg", "image/png", "application/json", "application/xml", "text/xml", "application/zip"]);
const MAX_BYTES = 10 * 1024 * 1024;

const unavailable = () => jsonNoStore({ error: "file_unavailable" }, 404);

export async function GET(req: Request, { params }: { params: Promise<{ runId: string; docKey: string }> }) {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const p = await params;
  const id = zRunId.safeParse(p.runId);
  const key = zDocKey.safeParse(p.docKey);
  if (!id.success || !key.success) return unavailable();
  const userId = device.userId;

  const doc = await withUser(appDb(), userId, async (tx) => {
    const [run] = await tx.select({ status: runs.status, skillId: runs.skillId, clientId: tasks.clientId })
      .from(runs).innerJoin(tasks, eq(tasks.id, runs.taskId))
      .where(and(eq(runs.id, id.data), eq(runs.userId, userId))).limit(1);
    if (!run || isTerminal(run.status)) return null;
    // The file must be the one the run's current step (the step after the last confirmed one) uploads.
    const { recipe } = await loadVerifiedSkill(tx, run.skillId);
    const { confirmedStepId } = await resumePoint(tx, id.data);
    const step = recipe.steps[confirmedStepId ? recipe.steps.findIndex((s) => s.id === confirmedStepId) + 1 : 0];
    if (!step || step.file !== key.data) return null;
    const [d] = await tx.select({ s3Key: documents.s3Key, mime: documents.mime }).from(documents)
      .where(and(eq(documents.clientId, run.clientId), eq(documents.key, key.data)))
      .orderBy(desc(documents.createdAt)).limit(1);
    if (!d || !MIME.has(d.mime)) return null;
    await auditAs(tx, { userId, actor: "extension" }, "run.file.fetch", id.data, key.data);
    return d;
  }).catch(() => null); // skill failed verification or a read failed: fail closed
  if (!doc) return unavailable();

  const bytes = await blobStoreFromEnv().get(doc.s3Key).catch(() => null);
  if (!bytes || bytes.length === 0 || bytes.length > MAX_BYTES) return unavailable();
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { "content-type": doc.mime, "content-length": String(bytes.length), "cache-control": "no-store" },
  });
}

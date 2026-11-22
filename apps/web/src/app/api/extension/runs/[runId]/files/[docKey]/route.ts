/**
 * GET /api/extension/runs/:runId/files/:docKey — document bytes for an UPLOAD act (B4.4, CONTRACT.md).
 * Only for a run of this device's user that has not ended, only the file its current step names (`act.file`),
 * only a file of the run's work session. Bytes come from the BlobStore; never cached. One audit row with the
 * doc key only. Any refusal is a bare 404 (the extension maps every non-200 to `file_unavailable`).
 */
import { and, eq, isTerminal, loadVerifiedSkill, resumePoint, runs, withUser, type Tx } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { z } from "zod";
import { auditAs } from "@/lib/audit";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";

const zRunId = z.uuid();
const zDocKey = z.string().max(120).regex(/^docs\.[a-z0-9_]+$/);
const MIME = new Set(["application/pdf", "image/jpeg", "image/png", "application/json", "application/xml", "text/xml", "application/zip"]);
const MAX_BYTES = 10 * 1024 * 1024;

/** The work session's file named `name`. */
// shortcut: no session files between FX1.1 and FX1.2 — upgrade: read session_files (FX1.2)
async function sessionFile(_tx: Tx, _sessionId: string | null, _name: string): Promise<{ s3Key: string; mime: string } | null> {
  return null;
}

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
    const [run] = await tx.select({ status: runs.status, skillId: runs.skillId })
      .from(runs).where(and(eq(runs.id, id.data), eq(runs.userId, userId))).limit(1);
    if (!run || !run.skillId || isTerminal(run.status)) return null;
    // The file must be the one the run's current step (the step after the last confirmed one) uploads.
    const { recipe } = await loadVerifiedSkill(tx, run.skillId);
    const { confirmedStepId } = await resumePoint(tx, id.data);
    const step = recipe.steps[confirmedStepId ? recipe.steps.findIndex((s) => s.id === confirmedStepId) + 1 : 0];
    if (!step || step.file !== key.data) return null;
    const d = await sessionFile(tx, null, key.data); // FX1.2: runs.session_id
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

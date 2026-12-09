/**
 * GET /api/extension/runs/:runId/files/:docKey — document bytes for an UPLOAD act (B4.4, CONTRACT.md).
 * Only for a run of this device's user that has not ended, only the file its current step names (`act.file`),
 * the file is found by `resolveFileSlot` (lib/file-slots.ts): the work session's file, else a stored file of the slot. Bytes come from the BlobStore; never cached. One audit row with the
 * doc key only. Any refusal is a bare 404 (the extension maps every non-200 to `file_unavailable`).
 */
import { createHash } from "node:crypto";
import { and, eq, isTerminal, loadVerifiedSkill, resumePoint, runs, withUser } from "@orchesh/db";
import { SESSION_FILE_RE } from "@orchesh/shared";
import { blobStoreFromEnv } from "@orchesh/vault";
import { z } from "zod";
import { auditAs } from "@/lib/audit";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";
import { UPLOAD_MIME, resolveFileSlot } from "@/lib/file-slots";

const zRunId = z.uuid();
const zDocKey = z.string().max(120).regex(SESSION_FILE_RE);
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
    const [run] = await tx.select({ status: runs.status, skillId: runs.skillId, sessionId: runs.sessionId, mode: runs.mode, loopState: runs.loopState })
      .from(runs).where(and(eq(runs.id, id.data), eq(runs.userId, userId))).limit(1);
    if (!run || isTerminal(run.status)) return null;
    if (run.skillId) {
      // Replay: the file must be the one the run's current step (the step after the last confirmed one) uploads.
      const { recipe } = await loadVerifiedSkill(tx, run.skillId);
      const { confirmedStepId } = await resumePoint(tx, id.data);
      const step = recipe.steps[confirmedStepId ? recipe.steps.findIndex((s) => s.id === confirmedStepId) + 1 : 0];
      if (!step || step.file !== key.data) return null;
    } else {
      // L5 (D-dl-fix1-3): a training run has no skill; it is served ONLY the slot of its act in flight right now (the
      // UPLOAD the loop sent and is waiting on), with the same resolver and guards. Nothing else, no other slot.
      const inf = run.mode === "training" ? run.loopState.training?.inFlight : undefined;
      if (inf?.op !== "UPLOAD" || inf.file !== key.data) return null;
    }
    // Feature #8: session file, this run's own stored file, or the file the owner picked for this run. No other (H2).
    const d = await resolveFileSlot(tx, { runId: id.data, sessionId: run.sessionId, slot: key.data, clientRef: null });
    if (!d || !UPLOAD_MIME.has(d.mime)) return null;
    await auditAs(tx, { userId, actor: "extension" }, "run.file.fetch", id.data, key.data);
    return d;
  }).catch(() => null); // skill failed verification or a read failed: fail closed
  if (!doc) return unavailable();

  const bytes = await blobStoreFromEnv().get(doc.s3Key).catch(() => null);
  if (!bytes || bytes.length === 0 || bytes.length > MAX_BYTES) return unavailable();
  // L3: the bytes must be the ones the row recorded (a swapped or damaged blob is never handed to the page).
  if (createHash("sha256").update(bytes).digest("hex") !== doc.sha256) return unavailable();
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { "content-type": doc.mime, "content-length": String(bytes.length), "cache-control": "no-store" },
  });
}

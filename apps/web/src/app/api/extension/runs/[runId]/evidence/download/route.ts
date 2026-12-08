/**
 * POST /api/extension/runs/:runId/evidence/download — D-158 (P5b): one file the site downloaded during the run
 * (CONTRACT.md §2, §10). Sent only when the user turned "Keep files the site downloads as evidence" on.
 * Body = the file's bytes; headers content-type (the type's mime), x-download-type, x-file-name (percent-encoded clean
 * name), optional x-step-id (zDownloadHeaders). 201 { id }.
 * 401 bad device, 403 wrong origin, 404 no such run for this device's user, 409 the run holds DOWNLOADS_PER_RUN files,
 * 410 run finished, 400 bad header or empty body, 411/413 size, 415 type (header or bytes).
 * The server never reads the file for the AI: the AI gets the name (digit parts masked) and type only (R2/R3).
 */
import { z } from "zod";
import { and, eq, evidence, insertStoredFile, loadVerifiedSkill, runs, updateTraining, withUser } from "@orchesh/db";
import { DOWNLOAD_MAX_BYTES, zDownloadHeaders } from "@orchesh/shared";
import { blobStoreFromEnv } from "@orchesh/vault";
import { auditAs } from "@/lib/audit";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";
import { slotGuard, type ValueCheck } from "@/lib/file-slot-name";
import { addFileNote, headerName, saveDownload, trainingSlot } from "@/lib/evidence-download";

const zRunId = z.uuid();

export async function POST(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const id = zRunId.safeParse((await params).runId);
  if (!id.success) return jsonNoStore({ error: "not_found" }, 404);
  const len = req.headers.get("content-length");
  if (!len) return jsonNoStore({ error: "length_required" }, 411);
  if (/^0+$/.test(len.trim())) return jsonNoStore({ error: "bad_request" }, 400);
  const h = zDownloadHeaders.safeParse({
    contentType: req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase(),
    type: req.headers.get("x-download-type"),
    name: headerName(req.headers.get("x-file-name")),
    stepId: req.headers.get("x-step-id"),
    length: len,
  });
  if (!h.success) {
    const path = h.error.issues[0]?.path[0];
    if (path === "length") return jsonNoStore({ error: "too_large" }, 413);
    if (path === "contentType" || path === "type") return jsonNoStore({ error: "unsupported_media_type" }, 415);
    return jsonNoStore({ error: "bad_request" }, 400);
  }
  const body = Buffer.from(await req.arrayBuffer());
  if (body.length === 0) return jsonNoStore({ error: "bad_request" }, 400);
  if (body.length > DOWNLOAD_MAX_BYTES) return jsonNoStore({ error: "too_large" }, 413);

  const userId = device.userId;
  const runId = id.data;
  const store = blobStoreFromEnv();
  // fix5 M-1: the slot guard (hashes of the user's values + the run's label masking) is built BEFORE the run row is locked.
  const guard = await withUser(appDb(), userId, (tx) => slotGuard(tx, userId, runId)).catch((): ValueCheck => () => true); // fail closed (R2): no word is safe, the slot is file.download_<n>
  const result = await withUser(appDb(), userId, (tx) => saveDownload({
    run: async () => {
      const [r] = await tx.select({ status: runs.status, endedAt: runs.endedAt, mode: runs.mode }).from(runs)
        .where(and(eq(runs.id, runId), eq(runs.userId, userId))).limit(1).for("update");
      return r ?? null;
    },
    countDownloads: async () => (await tx.select({ id: evidence.id }).from(evidence)
      .where(and(eq(evidence.runId, runId), eq(evidence.kind, "download")))).length,
    put: (key, b, mime) => store.put(key, b, mime),
    remove: (key) => store.delete(key),
    insert: async (row) => {
      const [r] = await tx.insert(evidence).values({ userId, runId, ...row }).returning({ id: evidence.id });
      return r!.id;
    },
    slotFor: async (stepId) => {
      if (!stepId) return null;
      const [r] = await tx.select({ mode: runs.mode, skillId: runs.skillId, loopState: runs.loopState }).from(runs)
        .where(and(eq(runs.id, runId), eq(runs.userId, userId))).limit(1);
      if (!r) return null;
      if (r.mode === "training") return r.loopState.training ? trainingSlot(r.loopState.training, stepId, guard) : null; // H1 / fix3 H-A / fix5 H-1: no value of the user in the slot
      if (!r.skillId) return null;
      // Replay: the saved step's own slot (feature #8 d). A skill that does not verify gives no slot; the file is still kept.
      try {
        const skillId = r.skillId;
        const recipe = await tx.transaction(async (sp) => (await loadVerifiedSkill(sp, skillId)).recipe);
        return recipe.steps.find((x) => x.id === stepId)?.saves_file ?? null;
      } catch {
        return null;
      }
    },
    insertFile: async (row) => { await insertStoredFile(tx, { ...row, userId, runId, source: "download" }); },
    audit: (evidenceId) => auditAs(tx, { userId, actor: "extension" }, "run.evidence.add", evidenceId, "download"),
    noteForAi: (line) => updateTraining(tx, runId, (tr) => { tr.files = addFileNote(tr.files, line); }),
  }, { userId, runId, h: h.data, body })).finally(() => body.fill(0));
  if (result.status === 201) return jsonNoStore({ id: result.id }, 201);
  const error = { 404: "not_found", 409: "too_many_files", 410: "run_finished", 415: "unsupported_media_type" }[result.status];
  return jsonNoStore({ error }, result.status);
}

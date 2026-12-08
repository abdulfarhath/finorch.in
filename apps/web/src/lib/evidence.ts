/**
 * Evidence (FX7.4, DECISIONS F-18, CONTRACT.md §10): per run ONE masked screenshot before final submit and ONE
 * receipt (result page), plus (M13, SPEC-3 §6) ONE masked thumbnail per saved learning step. All captured and masked
 * in the extension. Nothing during a gate.
 * Stored in the BlobStore; the app only lists and streams them.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, asc, auditLog, eq, evidence, isNotNull, runSteps, sql, type Tx } from "@orchesh/db";
import { DOWNLOADS_TERMS, zDownloadSkip, zEvidenceKind } from "@orchesh/shared";

/** CONTRACT.md: body ≤ 16 MB. */
export const EVIDENCE_MAX_BYTES = 16 * 1024 * 1024;

/** The extension sends only these two kinds. */
export const zUploadKind = zEvidenceKind.extract(["screenshot", "receipt"]);
/** FX7.4: at most this many run-level rows of each kind per run (a saved step's thumbnail is not counted here). */
export const EVIDENCE_PER_RUN: Record<z.infer<typeof zUploadKind>, number> = { screenshot: 1, receipt: 1 };
/** M13.1: thumbnails per saved learning step (a screenshot whose step_id names a saved step of the run). */
export const EVIDENCE_PER_SAVED_STEP = 1;

/**
 * Is there room for one more row of `kind`? The limit is per run + one per saved step (M13.1): a screenshot whose
 * step id names a step this run saved (run_steps.saved_step_id) takes that step's own slot; any other row takes the
 * run-level slot (EVIDENCE_PER_RUN). So a run holds at most 1 screenshot + 1 receipt + one thumbnail per saved step.
 * False means the upload route answers 409. The caller holds the run row lock (serialises the count).
 */
export async function evidenceSlotFree(tx: Tx, runId: string, kind: z.infer<typeof zUploadKind>, stepId: string | null): Promise<boolean> {
  const saved = await tx.select({ id: runSteps.savedStepId }).from(runSteps)
    .where(and(eq(runSteps.runId, runId), eq(runSteps.ok, true), isNotNull(runSteps.savedStepId)));
  const savedIds = new Set(saved.map((r) => r.id));
  const rows = await tx.select({ stepId: evidence.stepId }).from(evidence).where(and(eq(evidence.runId, runId), eq(evidence.kind, kind)));
  if (kind === "screenshot" && stepId !== null && savedIds.has(stepId))
    return rows.filter((r) => r.stepId === stepId).length < EVIDENCE_PER_SAVED_STEP;
  const runLevel = rows.filter((r) => kind !== "screenshot" || r.stepId === null || !savedIds.has(r.stepId)).length;
  // A step id already holding a screenshot cannot take a second one (unique index evidence_one_screenshot_per_step).
  if (kind === "screenshot" && stepId !== null && rows.some((r) => r.stepId === stepId)) return false;
  return runLevel < EVIDENCE_PER_RUN[kind];
}

/** Recipe step id (CONTRACT.md). */
export const zStepId = z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/);

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const isPng = (b: Buffer) => b.length > PNG_MAGIC.length && b.subarray(0, 8).equals(PNG_MAGIC);

/** Blob key: u/<userId>/r/<runId>/<uuid>.png */
export const evidenceBlobKey = (userId: string, runId: string) => `u/${userId}/r/${runId}/${randomUUID()}.png`;

export const KIND_LABEL: Record<string, string> = { screenshot: "Screenshot", receipt: "Receipt", download: "Download", field_sheet: "Field sheet" };

/** A run's evidence, oldest first (RLS: the caller's own rows). */
export const listEvidence = (tx: Tx, runId: string) =>
  tx.select({ id: evidence.id, kind: evidence.kind, stepId: evidence.stepId, sha256: evidence.sha256, s3Key: evidence.s3Key, createdAt: evidence.createdAt })
    .from(evidence)
    // M1: the evidence copy of a kept file the owner deleted is hidden (the stored file's delete wins).
    .where(and(eq(evidence.runId, runId),
      sql`not exists (select 1 from stored_files sf where sf.evidence_id = ${evidence.id} and sf.deleted_at is not null)`))
    .orderBy(asc(evidence.createdAt));

/** Why an evidence moment has no screenshot (mirrors zEvidenceMissing in apps/extension/src/messages.ts). */
/** D-158: kind `download` adds `file_type`, `file_size`, `file_unread` (a downloaded file that was not kept). */
export const zMissingReason = z.enum(["no_grant", "not_visible", "mask_failed", "capture_failed", "upload_failed", ...zDownloadSkip.options]);
type MissingReason = z.infer<typeof zMissingReason>;
export const MISSING_ACTION = "run.evidence.missing";

/** Plain-language reason for the evidence page. */
export const MISSING_REASON_TEXT: Record<MissingReason, string> = {
  no_grant: "Screenshots were not allowed on this tab yet",
  not_visible: "The portal tab was not open in front",
  mask_failed: "The values could not be covered, so no screenshot was taken",
  capture_failed: "The browser did not give a screenshot",
  upload_failed: "The screenshot could not be saved",
  ...DOWNLOADS_TERMS.evidence.reasons,
};

/**
 * A run's evidence moments that have no screenshot, oldest first (RLS: the caller's own audit rows).
 * Row format (audit()): target = "<runId> · <kind> <reason> <step_id?>".
 */
export const listMissingEvidence = async (tx: Tx, runId: string) => {
  const prefix = `${runId} · `;
  const rows = await tx.select({ seq: auditLog.seq, at: auditLog.at, target: auditLog.target })
    .from(auditLog)
    .where(and(eq(auditLog.action, MISSING_ACTION), sql`left(${auditLog.target}, ${prefix.length}) = ${prefix}`))
    .orderBy(asc(auditLog.seq));
  return rows.map((r) => {
    const [kind, reason, stepId] = (r.target ?? "").slice(prefix.length).split(" ");
    return { seq: r.seq, at: r.at, kind: kind ?? "", reason: zMissingReason.safeParse(reason).data ?? null, stepId: zStepId.safeParse(stepId).data ?? null };
  });
};

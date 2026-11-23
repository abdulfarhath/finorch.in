/**
 * Evidence (FX7.4, DECISIONS F-18, CONTRACT.md §10): exactly two things per run, captured and masked in the
 * extension: ONE masked screenshot before final submit and ONE receipt (result page). Nothing during a gate.
 * Stored in the BlobStore; the app only lists and streams them.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, asc, auditLog, eq, evidence, sql, type Tx } from "@orchesh/db";
import { zEvidenceKind } from "@orchesh/shared";

/** CONTRACT.md: body ≤ 16 MB. */
export const EVIDENCE_MAX_BYTES = 16 * 1024 * 1024;

/** The extension sends only these two kinds. */
export const zUploadKind = zEvidenceKind.extract(["screenshot", "receipt"]);
/** FX7.4: at most this many rows of each kind per run. */
export const EVIDENCE_PER_RUN: Record<z.infer<typeof zUploadKind>, number> = { screenshot: 1, receipt: 1 };

/** False when the run already holds its one screenshot / one receipt (FX7.4). The upload route should answer 409 then. */
export async function evidenceSlotFree(tx: Tx, runId: string, kind: z.infer<typeof zUploadKind>): Promise<boolean> {
  const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(evidence).where(and(eq(evidence.runId, runId), eq(evidence.kind, kind)));
  return (r?.n ?? 0) < EVIDENCE_PER_RUN[kind];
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
  tx.select({ id: evidence.id, kind: evidence.kind, stepId: evidence.stepId, sha256: evidence.sha256, createdAt: evidence.createdAt })
    .from(evidence)
    .where(eq(evidence.runId, runId))
    .orderBy(asc(evidence.createdAt));

/** Why an evidence moment has no screenshot (mirrors zEvidenceMissing in apps/extension/src/messages.ts). */
export const zMissingReason = z.enum(["no_grant", "not_visible", "mask_failed", "capture_failed", "upload_failed"]);
export type MissingReason = z.infer<typeof zMissingReason>;
export const MISSING_ACTION = "run.evidence.missing";

/** Plain-language reason for the evidence page. */
export const MISSING_REASON_TEXT: Record<MissingReason, string> = {
  no_grant: "Screenshots were not allowed on this tab yet",
  not_visible: "The portal tab was not open in front",
  mask_failed: "The values could not be covered, so no screenshot was taken",
  capture_failed: "The browser did not give a screenshot",
  upload_failed: "The screenshot could not be saved",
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

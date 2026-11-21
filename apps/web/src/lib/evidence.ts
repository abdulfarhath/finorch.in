/**
 * Evidence (docs/03 §5, CONTRACT.md "Evidence (B5.6)"): masked PNG screenshots and receipts, captured and masked in
 * the extension. Stored in the BlobStore (retention class evidence_tax); the app only lists and streams them.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { asc, eq, evidence, type Tx } from "@orchesh/db";
import { zEvidenceKind } from "@orchesh/shared";

/** CONTRACT.md: body ≤ 16 MB. */
export const EVIDENCE_MAX_BYTES = 16 * 1024 * 1024;

/** The extension sends only these two kinds. */
export const zUploadKind = zEvidenceKind.extract(["screenshot", "receipt"]);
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

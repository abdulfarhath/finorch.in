/**
 * GET /api/evidence/:id — streams one evidence image to the signed-in owner (RLS). The image was masked in the
 * extension before upload (docs/03 §5). Never cached.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { and, eq, evidence, evidenceNotDeletedTwin } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { withRequestUser } from "@/lib/session";

const NO_STORE = { "cache-control": "no-store" };

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return Response.json({ error: "Evidence not found." }, { status: 404, headers: NO_STORE });
  const row = await withRequestUser(async (tx) => {
    const [r] = await tx.select({ s3Key: evidence.s3Key, sha256: evidence.sha256 }).from(evidence)
      .where(and(eq(evidence.id, id.data), evidenceNotDeletedTwin(evidence.id))).limit(1);
    return r;
  });
  if (!row) return Response.json({ error: "Evidence not found." }, { status: 404, headers: NO_STORE });
  const body = await blobStoreFromEnv().get(row.s3Key);
  // Integrity: the stored bytes must be the ones the extension uploaded.
  if (createHash("sha256").update(body).digest("hex") !== row.sha256) {
    return Response.json({ error: "Evidence failed its integrity check." }, { status: 500, headers: NO_STORE });
  }
  return new Response(new Uint8Array(body), {
    headers: {
      ...NO_STORE,
      "content-type": "image/png",
      "content-length": String(body.length),
      "content-disposition": "inline",
      "x-content-type-options": "nosniff",
    },
  });
}

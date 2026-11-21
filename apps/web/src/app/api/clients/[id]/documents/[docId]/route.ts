import { z } from "zod";
import { and, documents, eq } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { auditAs } from "@/lib/audit";
import { withRequestUser } from "@/lib/session";

const zParams = z.object({ id: z.uuid(), docId: z.uuid() });
const EXT: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };

/**
 * Download one client document as a file. The row is read under RLS, so only its owner gets it; each download
 * is audited. A restricted client's documents can still be downloaded (reading is not blocked, A-34).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  const p = zParams.safeParse(await params);
  if (!p.success) return Response.json({ error: "Document not found." }, { status: 404 });
  const { id: clientId, docId } = p.data;

  const doc = await withRequestUser(async (tx, user) => {
    const [d] = await tx.select({ key: documents.key, s3Key: documents.s3Key, mime: documents.mime })
      .from(documents).where(and(eq(documents.id, docId), eq(documents.clientId, clientId)));
    // Second check on top of RLS: a document's blob always lives under its owner's prefix.
    if (!d || !d.s3Key.startsWith(`u/${user.id}/`)) return null;
    const body = await blobStoreFromEnv().get(d.s3Key).catch(() => null);
    if (!body) return null;
    await auditAs(tx, { userId: user.id, actor: "user" }, "client.document.download", clientId, `${d.key} · ${docId}`);
    return { ...d, body };
  });
  if (!doc) return Response.json({ error: "Document not found." }, { status: 404 });
  const { body } = doc;
  // The file name is the document key (no client name, no PII); the mime was set from the file's bytes at upload.
  const name = `${doc.key.replace(/[^a-z0-9_.-]/gi, "_")}-${docId.slice(0, 8)}.${EXT[doc.mime] ?? "bin"}`;
  return new Response(new Uint8Array(body), {
    headers: {
      "content-type": EXT[doc.mime] ? doc.mime : "application/octet-stream",
      "content-length": String(body.length),
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

/**
 * GET /api/sessions/:id/files/:fileId — view one session file (Session.html "view"). Signed-in owner only (RLS, and
 * the blob key must sit under the user's prefix); each view is audited with the file name only. Shown inline, never
 * cached. Only the three sniffed types (pdf, png, jpg) are ever served, with nosniff, so no HTML or SVG runs here.
 */
import { and, eq, sessionFiles } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { z } from "zod";
import { auditAs } from "@/lib/audit";
import { FILE_EXT, FILE_MIME, type FileMime } from "@/lib/session-upload";
import { withRequestUser } from "@/lib/session";

const zParams = z.object({ id: z.uuid(), fileId: z.uuid() });
const notFound = () => Response.json({ error: "File not found." }, { status: 404, headers: { "cache-control": "no-store" } });
const isAllowed = (m: string): m is FileMime => (FILE_MIME as readonly string[]).includes(m);

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const p = zParams.safeParse(await params);
  if (!p.success) return notFound();
  const { id: sessionId, fileId } = p.data;

  const doc = await withRequestUser(async (tx, user) => {
    const [f] = await tx.select({ name: sessionFiles.name, s3Key: sessionFiles.s3Key, mime: sessionFiles.mime })
      .from(sessionFiles).where(and(eq(sessionFiles.id, fileId), eq(sessionFiles.sessionId, sessionId))).limit(1);
    if (!f || !f.s3Key.startsWith(`u/${user.id}/`) || !isAllowed(f.mime)) return null;
    const body = await blobStoreFromEnv().get(f.s3Key).catch(() => null);
    if (!body) return null;
    await auditAs(tx, { userId: user.id, actor: "user" }, "session.file.view", sessionId, f.name);
    return { ...f, mime: f.mime as FileMime, body };
  });
  if (!doc) return notFound();
  // File name for the browser = the AI name (no user file name in a header).
  const download = `${doc.name.replace(/^file\./, "")}.${FILE_EXT[doc.mime]}`;
  return new Response(new Uint8Array(doc.body), {
    headers: {
      "content-type": doc.mime,
      "content-length": String(doc.body.length),
      "content-disposition": `inline; filename="${download}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

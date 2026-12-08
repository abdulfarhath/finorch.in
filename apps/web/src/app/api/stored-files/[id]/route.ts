/**
 * Feature #8 (D-dl-ui-1), /api/stored-files/:id — one kept file (a download of a run, or one the owner picked).
 *  GET    streams the bytes (the BlobStore) of a live file of THIS user. Always an attachment, never inline.
 *  DELETE soft delete (deleted_at). The blob stays for the purge window (undo), then the retention job removes it.
 *  PATCH  { clientRef } sets or clears the client label (1..80 characters).
 * Ownership: every read and write runs under RLS for the request user (storedFileForRead / softDelete / setClient),
 * so another user's id is "not found". Every refusal is a bare 404. The AI never reaches this route (R2); file bytes
 * go to the signed-in owner's browser only. One audit row per call, with the file id only.
 */
import { createHash } from "node:crypto";
import { setStoredFileClient, softDeleteStoredFile, storedFileForRead } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { auditAs } from "@/lib/audit";
import { withRequestUser } from "@/lib/session";
import { bare404, fileHeaders, NO_STORE, sameOrigin, zClientPatch, zFileId } from "@/lib/stored-file-http";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const id = zFileId.safeParse((await params).id);
  if (!id.success) return bare404();
  const row = await withRequestUser(async (tx, user) => {
    const r = await storedFileForRead(tx, id.data);
    if (r) await auditAs(tx, { userId: user.id, actor: "user" }, "stored_file.download", r.id);
    return r && r.userId === user.id ? r : null; // RLS already hides other users; checked again
  });
  if (!row) return bare404();
  const body = await blobStoreFromEnv().get(row.s3Key).catch(() => null);
  if (!body) return bare404();
  if (createHash("sha256").update(body).digest("hex") !== row.sha256) {
    return Response.json({ error: "File failed its integrity check." }, { status: 500, headers: NO_STORE });
  }
  return new Response(new Uint8Array(body), { headers: fileHeaders(row, body.length) });
}

export async function DELETE(req: Request, { params }: Ctx) {
  if (!sameOrigin(req)) return Response.json({ error: "Not allowed." }, { status: 403, headers: NO_STORE });
  const id = zFileId.safeParse((await params).id);
  if (!id.success) return bare404();
  const done = await withRequestUser(async (tx, user) => {
    const ok = await softDeleteStoredFile(tx, id.data);
    if (ok) await auditAs(tx, { userId: user.id, actor: "user" }, "stored_file.delete", id.data);
    return ok;
  });
  return done ? new Response(null, { status: 204, headers: NO_STORE }) : bare404();
}

export async function PATCH(req: Request, { params }: Ctx) {
  if (!sameOrigin(req)) return Response.json({ error: "Not allowed." }, { status: 403, headers: NO_STORE });
  const id = zFileId.safeParse((await params).id);
  if (!id.success) return bare404();
  const body = zClientPatch.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Client name must be 1 to 80 characters." }, { status: 400, headers: NO_STORE });
  const done = await withRequestUser(async (tx, user) => {
    const ok = await setStoredFileClient(tx, id.data, body.data.clientRef);
    if (ok) await auditAs(tx, { userId: user.id, actor: "user" }, "stored_file.client", id.data);
    return ok;
  });
  return done ? new Response(null, { status: 204, headers: NO_STORE }) : bare404();
}

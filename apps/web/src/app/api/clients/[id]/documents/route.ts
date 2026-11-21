import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { documents } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { auditAs } from "@/lib/audit";
import { zDocKey } from "@/lib/clients";
import { ClientError, clientBlobKey, getClient, readUpload } from "@/lib/clients-server";
import { withRequestUser } from "@/lib/session";

const zUpload = z.object({ clientId: z.uuid(), key: zDocKey, file: z.instanceof(File, { message: "Choose a file." }) });

/** Upload one client document (multipart: key, file). A route handler, not a server action, for the 10 MB body. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const form = await req.formData().catch(() => null);
  const p = zUpload.safeParse({ clientId: (await params).id, key: form?.get("key"), file: form?.get("file") });
  if (!p.success) return Response.json({ error: p.error.issues[0]?.message ?? "Invalid upload." }, { status: 400 });
  const { clientId, key, file } = p.data;

  try {
    const { body, mime } = await readUpload(file);
    const id = await withRequestUser(async (tx, user) => {
      const c = await getClient(tx, clientId);
      if (c.restricted) throw new ClientError("This client is restricted. Uploads are blocked.");
      const s3Key = clientBlobKey(user.id, clientId);
      const store = blobStoreFromEnv();
      // shortcut: blob is written before the commit; a failed commit leaves an orphan blob — upgrade: a job deletes blobs under u/<userId>/c/ with no documents/consents row.
      await store.put(s3Key, body, mime);
      try {
        const [d] = await tx.insert(documents).values({
          userId: user.id, clientId, key, s3Key, mime, sha256: createHash("sha256").update(body).digest("hex"),
        }).returning({ id: documents.id });
        await auditAs(tx, { userId: user.id, actor: "user" }, "client.document.upload", clientId, `${key} · ${d!.id}`);
        return d!.id;
      } catch (e) {
        await store.delete(s3Key).catch(() => {});
        throw e;
      }
    });
    revalidatePath(`/clients/${clientId}`);
    return Response.json({ id });
  } catch (e) {
    if (e instanceof ClientError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}

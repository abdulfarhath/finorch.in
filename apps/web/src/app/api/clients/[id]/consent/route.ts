import { revalidatePath } from "next/cache";
import { z } from "zod";
import { consents } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { auditAs } from "@/lib/audit";
import { ClientError, clientBlobKey, getClient, readUpload } from "@/lib/clients-server";
import { CONSENT_VERSION } from "@/lib/consent";
import { withRequestUser } from "@/lib/session";

const zConsent = z.object({
  clientId: z.uuid(),
  signedAt: z.iso.date("Enter the date the client signed.")
    .refine((d) => new Date(d) <= new Date(), "The signed date cannot be in the future."),
  // An empty file input sends a zero-byte File; treat it as no file.
  file: z.instanceof(File).optional().transform((f) => (f && f.size > 0 ? f : undefined)),
});

/** Record client consent (version v1) with an optional signed copy (multipart: signedAt, file). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const form = await req.formData().catch(() => null);
  const p = zConsent.safeParse({
    clientId: (await params).id, signedAt: form?.get("signedAt"), file: form?.get("file") ?? undefined,
  });
  if (!p.success) return Response.json({ error: p.error.issues[0]?.message ?? "Invalid consent." }, { status: 400 });
  const { clientId, signedAt, file } = p.data;

  try {
    const upload = file ? await readUpload(file) : null;
    const id = await withRequestUser(async (tx, user) => {
      const c = await getClient(tx, clientId);
      if (c.restricted) throw new ClientError("This client is restricted. Consent cannot be recorded.");
      const store = blobStoreFromEnv();
      const s3Key = upload ? clientBlobKey(user.id, clientId) : null;
      if (upload && s3Key) await store.put(s3Key, upload.body, upload.mime);
      try {
        const [row] = await tx.insert(consents).values({
          userId: user.id, clientId, version: CONSENT_VERSION, s3Key, signedAt: new Date(signedAt),
        }).returning({ id: consents.id });
        await auditAs(tx, { userId: user.id, actor: "user" }, "client.consent.record", clientId, `${CONSENT_VERSION} · ${row!.id}`);
        return row!.id;
      } catch (e) {
        if (s3Key) await store.delete(s3Key).catch(() => {});
        throw e;
      }
    });
    revalidatePath(`/clients/${clientId}`);
    revalidatePath("/clients");
    return Response.json({ id });
  } catch (e) {
    if (e instanceof ClientError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}

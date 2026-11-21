"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { and, clients, documents, eq } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { auditAs } from "@/lib/audit";
import { CLIENT_KINDS, FIELDS, bindName, zFieldKey } from "@/lib/clients";
import { ClientError, getClient, revealValue, setLegalHold, storeValue } from "@/lib/clients-server";
import { withRequestUser } from "@/lib/session";

export type ActionResult = { error?: string; fieldErrors?: Record<string, string> };

const who = (user: { id: string }) => ({ userId: user.id, actor: "user" });
const zId = z.uuid();

/** Turn ClientError into a message; anything else is a server error. */
async function guard<T>(fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ClientError) return { error: e.message };
    throw e;
  }
}

const zNewClient = z.object({
  displayName: z.string().trim().min(1, "Enter a display name.").max(120, "Display name is too long."),
  kind: z.enum(CLIENT_KINDS, "Choose a kind."),
});

export async function createClient(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const parsed = zNewClient.safeParse({ displayName: form.get("displayName"), kind: form.get("kind") });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of parsed.error.issues) fieldErrors[String(i.path[0])] ??= i.message;
    return { fieldErrors };
  }
  const id = await withRequestUser(async (tx, user) => {
    const [c] = await tx.insert(clients).values({ userId: user.id, ...parsed.data }).returning({ id: clients.id });
    await auditAs(tx, who(user), "client.create", c!.id);
    return c!.id;
  });
  revalidatePath("/clients");
  redirect(`/clients/${id}`);
}

const zFieldInput = z.object({ clientId: zId, key: zFieldKey, value: z.string().max(500) });

export async function saveField(input: z.input<typeof zFieldInput>): Promise<ActionResult> {
  const p = zFieldInput.safeParse(input);
  if (!p.success) return { error: "Invalid request." };
  const { clientId, key } = p.data;
  const def = FIELDS[key];
  const raw = p.data.value.trim();
  const v = def.schema.safeParse(def.normalise ? def.normalise(raw) : raw);
  if (!v.success) return { error: v.error.issues[0]?.message ?? `Check ${def.label}.` };

  const r = await guard(() =>
    withRequestUser(async (tx, user) => {
      const c = await getClient(tx, clientId);
      if (c.restricted) throw new ClientError("This client is restricted. Profile edits are blocked.");
      await storeValue(tx, user.id, clientId, key, v.data);
      await auditAs(tx, who(user), "client.field.update", clientId, bindName(key));
      return {};
    }),
  );
  revalidatePath(`/clients/${clientId}`);
  return r;
}

const zReveal = z.object({ clientId: zId, key: zFieldKey });

/** Decrypts one field for the signed-in user and audits the reveal (bind name only, never the value). */
export async function revealField(input: z.input<typeof zReveal>): Promise<{ value?: string; error?: string }> {
  const p = zReveal.safeParse(input);
  if (!p.success) return { error: "Invalid request." };
  const { clientId, key } = p.data;
  return guard(() =>
    withRequestUser(async (tx, user) => {
      await getClient(tx, clientId);
      let value: string;
      try {
        value = await revealValue(tx, clientId, key);
      } catch (e) {
        if (e instanceof ClientError) throw e;
        throw new ClientError("This value cannot be read.");
      }
      await auditAs(tx, who(user), "client.field.reveal", clientId, bindName(key));
      return { value };
    }),
  );
}

const zDocDelete = z.object({ clientId: zId, documentId: zId });

export async function deleteDocument(input: z.input<typeof zDocDelete>): Promise<ActionResult> {
  const p = zDocDelete.safeParse(input);
  if (!p.success) return { error: "Invalid request." };
  const { clientId, documentId } = p.data;
  const r = await guard(() =>
    withRequestUser(async (tx, user) => {
      const c = await getClient(tx, clientId);
      if (c.restricted) throw new ClientError("This client is restricted. Documents are kept for legal retention.");
      const [d] = await tx.delete(documents)
        .where(and(eq(documents.id, documentId), eq(documents.clientId, clientId)))
        .returning({ key: documents.key, s3Key: documents.s3Key });
      if (!d) throw new ClientError("Document not found.");
      await auditAs(tx, who(user), "client.document.delete", clientId, `${d.key} · ${documentId}`);
      // Last step: if the blob delete fails, the transaction rolls back and the row stays.
      await blobStoreFromEnv().delete(d.s3Key);
      return {};
    }),
  );
  revalidatePath(`/clients/${clientId}`);
  return r;
}

const zHold = z.object({ clientId: zId, hold: z.boolean() });

/** Legal hold on a client: its fields, documents, runs and evidence are kept past their delete dates (A-58). */
export async function setClientHold(clientId: string, hold: boolean): Promise<ActionResult> {
  const p = zHold.safeParse({ clientId, hold });
  if (!p.success) return { error: "Invalid request." };
  const r = await guard(() =>
    withRequestUser(async (tx, user) => {
      await setLegalHold(tx, user.id, "client", p.data.clientId, p.data.hold);
      return {};
    }),
  );
  revalidatePath(`/clients/${p.data.clientId}`);
  return r;
}

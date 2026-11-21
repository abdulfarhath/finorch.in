/**
 * Server-only client profile code: the one place web requests decrypt or encrypt profile values.
 * Callers pass a `tx` from withRequestUser, so RLS limits every query to the signed-in user.
 * Never log values; audit with bind names and row ids only.
 */
import { randomUUID } from "node:crypto";
import { and, audit, clientFields, clients, eq, piiVault, runs, uuidv7, vaultSetCiphertext, type Tx } from "@orchesh/db";
import { decryptField, encrypt, keyProviderFromEnv } from "@orchesh/vault";
import { DOC_MAX_BYTES, DOC_MIME, FIELDS, bindName, mask, type FieldKey } from "./clients";

export class ClientError extends Error {}

/** The client row under RLS, or a ClientError. */
export async function getClient(tx: Tx, clientId: string) {
  const [c] = await tx.select().from(clients).where(eq(clients.id, clientId));
  if (!c) throw new ClientError("Client not found.");
  return c;
}

/**
 * Set or lift the legal hold on one client or run (under RLS) and audit it. The retention job keeps the row
 * and every row below it while the hold is on (A-58); account deletion is blocked too (lib/account.ts).
 */
export async function setLegalHold(tx: Tx, userId: string, kind: "client" | "run", id: string, hold: boolean) {
  const table = kind === "client" ? clients : runs;
  const [row] = await tx.update(table).set({ legalHold: hold }).where(eq(table.id, id)).returning({ id: table.id });
  if (!row) throw new ClientError(kind === "client" ? "Client not found." : "Run not found.");
  await audit(tx, { userId, actor: "user", action: `${kind}.legal_hold.${hold ? "set" : "lift"}`, target: id });
}

export interface ProfileField {
  key: FieldKey;
  /** Plain fields: the value. PII fields: the masked value only. null = not set. */
  shown: string | null;
  valid: boolean;
  source: string;
  /** true when the stored ciphertext could not be decrypted. */
  unreadable?: boolean;
}

/** Every profile field of one client. PII values are decrypted here and leave this function masked. */
export async function loadProfile(tx: Tx, clientId: string): Promise<ProfileField[]> {
  const rows = await tx
    .select({
      field: clientFields.field, plain: clientFields.plainValue, token: clientFields.vaultToken,
      valid: clientFields.valid, source: clientFields.source,
      ciphertext: piiVault.ciphertext, dataKeyId: piiVault.dataKeyId,
    })
    .from(clientFields)
    .leftJoin(piiVault, eq(piiVault.token, clientFields.vaultToken))
    .where(eq(clientFields.clientId, clientId));
  const byField = new Map(rows.map((r) => [r.field, r]));
  const kp = keyProviderFromEnv();

  return Promise.all(
    (Object.keys(FIELDS) as FieldKey[]).map(async (key): Promise<ProfileField> => {
      const r = byField.get(bindName(key));
      if (!r) return { key, shown: null, valid: false, source: "manual" };
      const base = { key, valid: r.valid, source: r.source };
      if (!FIELDS[key].pii) return { ...base, shown: r.plain };
      if (!r.token || !r.ciphertext || !r.dataKeyId) return { ...base, shown: null };
      try {
        const value = await decryptField(kp, { ciphertext: r.ciphertext, dataKeyId: r.dataKeyId }, r.token);
        return { ...base, shown: mask(value) };
      } catch {
        return { ...base, shown: null, unreadable: true };
      }
    }),
  );
}

/** Full value of one PII field (reveal on demand). The caller audits `client.field.reveal`. */
export async function revealValue(tx: Tx, clientId: string, key: FieldKey): Promise<string> {
  if (!FIELDS[key].pii) throw new ClientError("This field is not masked.");
  const [r] = await tx
    .select({ token: piiVault.token, ciphertext: piiVault.ciphertext, dataKeyId: piiVault.dataKeyId })
    .from(clientFields)
    .innerJoin(piiVault, eq(piiVault.token, clientFields.vaultToken))
    .where(and(eq(clientFields.clientId, clientId), eq(clientFields.field, bindName(key))));
  if (!r) throw new ClientError("No value stored.");
  return decryptField(keyProviderFromEnv(), { ciphertext: r.ciphertext, dataKeyId: r.dataKeyId }, r.token);
}

/**
 * Store one validated value. PII: encrypt with a new data key (aad = vault token), then a new vault row,
 * or `vaultSetCiphertext` for the existing token. Non-PII: plain_value.
 */
export async function storeValue(tx: Tx, userId: string, clientId: string, key: FieldKey, value: string) {
  const field = bindName(key);
  const set = { valid: true, source: "manual" as const };
  if (!FIELDS[key].pii) {
    await tx.insert(clientFields).values({ userId, clientId, field, plainValue: value, ...set })
      .onConflictDoUpdate({ target: [clientFields.clientId, clientFields.field], set: { plainValue: value, ...set } });
    return;
  }
  const kp = keyProviderFromEnv();
  const [existing] = await tx.select({ token: clientFields.vaultToken }).from(clientFields)
    .where(and(eq(clientFields.clientId, clientId), eq(clientFields.field, field)));
  if (existing?.token) {
    const sealed = await encrypt(kp, value, existing.token);
    await vaultSetCiphertext(tx, existing.token, sealed.ciphertext, sealed.dataKeyId);
    await tx.update(clientFields).set(set).where(and(eq(clientFields.clientId, clientId), eq(clientFields.field, field)));
    return;
  }
  const token = uuidv7();
  const sealed = await encrypt(kp, value, token);
  await tx.insert(piiVault).values({ userId, token, clientId, piiType: key, ...sealed });
  await tx.insert(clientFields).values({ userId, clientId, field, vaultToken: token, ...set })
    .onConflictDoUpdate({ target: [clientFields.clientId, clientFields.field], set: { vaultToken: token, plainValue: null, ...set } });
}

/** Blob key for a client file: u/<userId>/c/<clientId>/<uuid>. */
export const clientBlobKey = (userId: string, clientId: string) => `u/${userId}/c/${clientId}/${randomUUID()}`;

/** Mime from the file's first bytes (the browser's type is not trusted). null = not allowed. */
export function sniffMime(b: Buffer): (typeof DOC_MIME)[number] | null {
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return null;
}

/** Read and check one uploaded file: size cap and pdf/jpeg/png by content. */
export async function readUpload(file: File): Promise<{ body: Buffer; mime: string }> {
  if (file.size === 0) throw new ClientError("The file is empty.");
  if (file.size > DOC_MAX_BYTES) throw new ClientError("The file is larger than 10 MB.");
  const body = Buffer.from(await file.arrayBuffer());
  const mime = sniffMime(body);
  if (!mime) throw new ClientError("Only PDF, JPEG or PNG files are allowed.");
  return { body, mime };
}

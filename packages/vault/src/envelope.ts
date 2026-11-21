import { gcmOpen, gcmSeal, type KeyProvider } from "./keys.ts";

/**
 * Envelope encryption. One data key per value. Stored form: `v1.<wrapped key>.<sealed value>` (base64url),
 * plus the provider key id in `data_key_id`. `aad` binds the ciphertext to its row (e.g. the vault token),
 * so a ciphertext copied to another row fails to decrypt.
 */
export interface Sealed { ciphertext: string; dataKeyId: string }

const b64 = (b: Buffer) => b.toString("base64url");

export const encrypt = async (kp: KeyProvider, plaintext: string, aad: string): Promise<Sealed> => {
  const dk = await kp.generateDataKey();
  try {
    const sealed = gcmSeal(dk.plaintext, Buffer.from(plaintext, "utf8"), Buffer.from(aad));
    return { ciphertext: `v1.${b64(dk.wrapped)}.${b64(sealed)}`, dataKeyId: dk.keyId };
  } finally {
    dk.plaintext.fill(0);
  }
};

/** Decrypt one field. The only place a stored value becomes plaintext again. */
export const decryptField = async (kp: KeyProvider, s: Sealed, aad: string): Promise<string> => {
  const [v, wrapped, sealed] = s.ciphertext.split(".");
  if (v !== "v1" || !wrapped || !sealed) throw new Error("unknown ciphertext format");
  const key = await kp.unwrapDataKey(Buffer.from(wrapped, "base64url"), s.dataKeyId);
  try {
    return gcmOpen(key, Buffer.from(sealed, "base64url"), Buffer.from(aad)).toString("utf8");
  } finally {
    key.fill(0);
  }
};

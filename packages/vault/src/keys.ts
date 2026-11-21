import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { DecryptCommand, GenerateDataKeyCommand, KMSClient, SignCommand, VerifyCommand } from "@aws-sdk/client-kms";

/** Wraps data keys and signs skills. Local AES-GCM for dev, AWS KMS for prod (A-04, A-11). */
export interface KeyProvider {
  /** Fresh 32-byte data key: plaintext for local use, wrapped form to store. */
  generateDataKey(): Promise<{ plaintext: Buffer; wrapped: Buffer; keyId: string }>;
  unwrapDataKey(wrapped: Buffer, keyId: string): Promise<Buffer>;
  sign(data: string): Promise<string>;
  verify(data: string, signature: string): Promise<boolean>;
}

export const gcmSeal = (key: Buffer, plaintext: Buffer, aad?: Buffer) => {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  if (aad) c.setAAD(aad);
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
};

export const gcmOpen = (key: Buffer, sealed: Buffer, aad?: Buffer) => {
  const d = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12));
  if (aad) d.setAAD(aad);
  d.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([d.update(sealed.subarray(28)), d.final()]);
};

export class LocalKeyProvider implements KeyProvider {
  readonly #wrapKey: Buffer;
  readonly #signKey: Buffer;
  constructor(masterKeyB64: string) {
    const master = Buffer.from(masterKeyB64, "base64");
    if (master.length !== 32) throw new Error("LOCAL_MASTER_KEY must be 32 bytes, base64");
    this.#wrapKey = Buffer.from(hkdfSync("sha256", master, "", "orchesh-wrap", 32));
    this.#signKey = Buffer.from(hkdfSync("sha256", master, "", "orchesh-sign", 32));
  }
  async generateDataKey() {
    const plaintext = randomBytes(32);
    return { plaintext, wrapped: gcmSeal(this.#wrapKey, plaintext), keyId: "local" };
  }
  async unwrapDataKey(wrapped: Buffer) {
    return gcmOpen(this.#wrapKey, wrapped);
  }
  async sign(data: string) {
    return createHmac("sha256", this.#signKey).update(data).digest("base64");
  }
  async verify(data: string, signature: string) {
    const want = Buffer.from(await this.sign(data), "base64");
    const got = Buffer.from(signature, "base64");
    return got.length === want.length && timingSafeEqual(got, want);
  }
}

export class KmsKeyProvider implements KeyProvider {
  readonly #kms: KMSClient;
  constructor(private readonly keyId: string, private readonly signingKeyId: string, region: string) {
    this.#kms = new KMSClient({ region });
  }
  async generateDataKey() {
    const r = await this.#kms.send(new GenerateDataKeyCommand({ KeyId: this.keyId, KeySpec: "AES_256" }));
    if (!r.Plaintext || !r.CiphertextBlob) throw new Error("KMS returned no data key");
    return { plaintext: Buffer.from(r.Plaintext), wrapped: Buffer.from(r.CiphertextBlob), keyId: r.KeyId ?? this.keyId };
  }
  async unwrapDataKey(wrapped: Buffer, keyId: string) {
    const r = await this.#kms.send(new DecryptCommand({ CiphertextBlob: wrapped, KeyId: keyId }));
    if (!r.Plaintext) throw new Error("KMS decrypt returned nothing");
    return Buffer.from(r.Plaintext);
  }
  async sign(data: string) {
    const r = await this.#kms.send(new SignCommand({
      KeyId: this.signingKeyId, Message: Buffer.from(data), MessageType: "RAW", SigningAlgorithm: "ECDSA_SHA_256",
    }));
    if (!r.Signature) throw new Error("KMS sign returned nothing");
    return Buffer.from(r.Signature).toString("base64");
  }
  async verify(data: string, signature: string) {
    const r = await this.#kms.send(new VerifyCommand({
      KeyId: this.signingKeyId, Message: Buffer.from(data), MessageType: "RAW",
      Signature: Buffer.from(signature, "base64"), SigningAlgorithm: "ECDSA_SHA_256",
    }));
    return r.SignatureValid === true;
  }
}

let provider: KeyProvider | undefined;

/** KEY_PROVIDER=local (LOCAL_MASTER_KEY) or kms (KMS_KEY_ID, KMS_SIGNING_KEY_ID, AWS_REGION). */
export const keyProviderFromEnv = (env = process.env): KeyProvider => {
  if (provider) return provider;
  const need = (k: string) => env[k] || (() => { throw new Error(`${k} is not set`); })();
  provider = env.KEY_PROVIDER === "kms"
    ? new KmsKeyProvider(need("KMS_KEY_ID"), need("KMS_SIGNING_KEY_ID"), need("AWS_REGION"))
    : new LocalKeyProvider(need("LOCAL_MASTER_KEY"));
  return provider;
};

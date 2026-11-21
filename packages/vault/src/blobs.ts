import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

/** Documents, evidence and receipts. Local folder for dev, S3 with SSE-KMS for prod (A-04). */
export interface BlobStore {
  put(key: string, body: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  /** Every blob whose key starts with `prefix` (use a folder prefix ending in `/`), with its last write time. */
  list(prefix: string): AsyncIterable<{ key: string; modified: Date }>;
}

const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,511}$/;
const checkKey = (key: string) => {
  if (!KEY_RE.test(key) || key.includes("..")) throw new Error("invalid blob key");
  return key;
};

export class LocalBlobStore implements BlobStore {
  readonly #root: string;
  constructor(dir: string) { this.#root = resolve(dir); }
  #path(key: string) {
    const p = resolve(this.#root, checkKey(key));
    if (!p.startsWith(this.#root + sep)) throw new Error("invalid blob key");
    return p;
  }
  async put(key: string, body: Buffer) {
    const p = this.#path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body, { mode: 0o600 });
  }
  async get(key: string) { return readFile(this.#path(key)); }
  async delete(key: string) { await rm(this.#path(key), { force: true }); }
  async *list(prefix: string) {
    const entries = await readdir(this.#root, { recursive: true, withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (!e.isFile()) continue;
      const p = join(e.parentPath, e.name);
      const key = relative(this.#root, p).split(sep).join("/");
      if (!key.startsWith(prefix)) continue;
      const s = await stat(p).catch(() => null); // deleted since the listing
      if (s) yield { key, modified: s.mtime };
    }
  }
}

export class S3BlobStore implements BlobStore {
  readonly #s3: S3Client;
  constructor(private readonly bucket: string, private readonly kmsKeyId: string, region: string) {
    this.#s3 = new S3Client({ region });
  }
  async put(key: string, body: Buffer, mime: string) {
    await this.#s3.send(new PutObjectCommand({
      Bucket: this.bucket, Key: checkKey(key), Body: body, ContentType: mime,
      ServerSideEncryption: "aws:kms", SSEKMSKeyId: this.kmsKeyId,
    }));
  }
  async get(key: string) {
    const r = await this.#s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: checkKey(key) }));
    if (!r.Body) throw new Error("blob not found");
    return Buffer.from(await r.Body.transformToByteArray());
  }
  async delete(key: string) {
    await this.#s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: checkKey(key) }));
  }
  async *list(prefix: string) {
    let token: string | undefined;
    do {
      const r = await this.#s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }));
      for (const o of r.Contents ?? []) if (o.Key && o.LastModified) yield { key: o.Key, modified: o.LastModified };
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
  }
}

/** A relative LOCAL_BLOB_DIR names a folder under the repo root (the dir with pnpm-workspace.yaml), so the seed
 * (cwd packages/db) and the app (cwd apps/web) share one folder. Falls back to cwd outside the repo. */
const fromRepoRoot = (dir: string) => {
  if (isAbsolute(dir)) return dir;
  for (let d = process.cwd(); ; d = dirname(d)) {
    if (existsSync(resolve(d, "pnpm-workspace.yaml"))) return resolve(d, dir);
    if (dirname(d) === d) return resolve(dir);
  }
};

let store: BlobStore | undefined;

/** BLOB_STORE=local (LOCAL_BLOB_DIR) or s3 (S3_BUCKET, KMS_KEY_ID, AWS_REGION). */
export const blobStoreFromEnv = (env = process.env): BlobStore => {
  if (store) return store;
  const need = (k: string) => env[k] || (() => { throw new Error(`${k} is not set`); })();
  store = env.BLOB_STORE === "s3"
    ? new S3BlobStore(need("S3_BUCKET"), need("KMS_KEY_ID"), need("AWS_REGION"))
    : new LocalBlobStore(fromRepoRoot(env.LOCAL_BLOB_DIR || ".data/blobs"));
  return store;
};

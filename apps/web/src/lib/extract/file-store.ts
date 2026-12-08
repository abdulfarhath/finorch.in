/**
 * Feature #7 (D-ext1) step (d): where the written CSV / XLSX lives until the owner downloads it. The interface is the
 * seam the integrator wires to lane/downloads later. Two stores: memory (tests, dev) and the database (table
 * `extract_files`, migration 0032: RLS on user_id, the bytes stored as envelope ciphertext, R9). The AI never reads a
 * file (R2); everything the AI could see about it is the name, the type, the size and two counts.
 */
import { desc, eq, extractFiles, uuidv7, withUser, type Db } from "@orchesh/db";
import { decryptField, encrypt, keyProviderFromEnv, type KeyProvider } from "@orchesh/vault";
import { appDb } from "../db";

export interface ExtractFileMeta {
  id: string;
  runId: string;
  name: string;
  mime: string;
  size: number;
  rows: number;
  problems: number;
  createdAt: Date;
}
export interface ExtractFileStore {
  put(userId: string, f: { runId: string; name: string; mime: string; bytes: Buffer; rows: number; problems: number }): Promise<ExtractFileMeta>;
  get(userId: string, id: string): Promise<(ExtractFileMeta & { bytes: Buffer }) | undefined>;
  listForRun(userId: string, runId: string): Promise<ExtractFileMeta[]>;
}

/** The biggest file kept (50 000 rows of text stay well under it). */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

const meta = ({ id, runId, name, mime, size, rows, problems, createdAt }: ExtractFileMeta): ExtractFileMeta =>
  ({ id, runId, name, mime, size, rows, problems, createdAt });

function checkPut(f: { name: string; bytes: Buffer }) {
  if (f.bytes.length > MAX_FILE_BYTES) throw new Error("The file is too big to keep.");
  if (!f.name || f.name.length > 200) throw new Error("The file name is empty or too long.");
}

/** Per-user isolation: a file is found only under the user that put it. */
export function memoryFileStore(): ExtractFileStore {
  const files = new Map<string, ExtractFileMeta & { userId: string; bytes: Buffer }>();
  return {
    async put(userId, f) {
      checkPut(f);
      const m: ExtractFileMeta = { id: uuidv7(), runId: f.runId, name: f.name, mime: f.mime, size: f.bytes.length, rows: f.rows, problems: f.problems, createdAt: new Date() };
      files.set(m.id, { ...m, userId, bytes: Buffer.from(f.bytes) });
      return m;
    },
    async get(userId, id) {
      const r = files.get(id);
      return r && r.userId === userId ? { ...meta(r), bytes: Buffer.from(r.bytes) } : undefined;
    },
    async listForRun(userId, runId) {
      return [...files.values()].filter((r) => r.userId === userId && r.runId === runId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map(meta);
    },
  };
}

/**
 * The database store. The app role is under RLS (`withUser` sets app.user_id), so another user's row is never visible;
 * `get` also filters by id only, never trusting a caller-given user. The file is sealed with the vault's envelope
 * (one data key per file, AAD = the row id, so a copied ciphertext does not open under another row).
 */
export function dbFileStore(o: { db?: Db; kp?: KeyProvider } = {}): ExtractFileStore {
  const db = () => o.db ?? appDb();
  const kp = () => o.kp ?? keyProviderFromEnv();
  const cols = { id: extractFiles.id, runId: extractFiles.runId, name: extractFiles.name, mime: extractFiles.mime, size: extractFiles.size, rows: extractFiles.rows, problems: extractFiles.problems, createdAt: extractFiles.createdAt };
  return {
    async put(userId, f) {
      checkPut(f);
      const id = uuidv7();
      // shortcut: the file is sealed whole as one base64 string (33% bigger, all in memory) — upgrade: a streaming AES-GCM over the bytes
      const sealed = await encrypt(kp(), f.bytes.toString("base64"), id);
      return withUser(db(), userId, async (tx) => {
        const [r] = await tx.insert(extractFiles).values({
          id, userId, runId: f.runId, name: f.name, mime: f.mime, size: f.bytes.length, rows: f.rows, problems: f.problems,
          bytes: Buffer.from(sealed.ciphertext, "utf8"), dataKeyId: sealed.dataKeyId,
        }).returning(cols);
        return r!;
      });
    },
    async get(userId, id) {
      const row = await withUser(db(), userId, async (tx) => {
        const [r] = await tx.select({ ...cols, bytes: extractFiles.bytes, dataKeyId: extractFiles.dataKeyId }).from(extractFiles).where(eq(extractFiles.id, id)).limit(1);
        return r;
      });
      if (!row) return undefined;
      const clear = await decryptField(kp(), { ciphertext: row.bytes.toString("utf8"), dataKeyId: row.dataKeyId }, row.id);
      const { bytes: _sealed, dataKeyId: _k, ...m } = row;
      return { ...m, bytes: Buffer.from(clear, "base64") };
    },
    async listForRun(userId, runId) {
      return withUser(db(), userId, (tx) => tx.select(cols).from(extractFiles).where(eq(extractFiles.runId, runId)).orderBy(desc(extractFiles.createdAt)));
    },
  };
}

// ── The seam ────────────────────────────────────────────────────────────────

const slot = globalThis as unknown as { orcheshExtractFiles?: ExtractFileStore };
/** The store the engine, the run page and the download route use. Default: the database. The integrator may wire lane/downloads here; a test sets a memory store. */
export const extractFileStore = (): ExtractFileStore => (slot.orcheshExtractFiles ??= dbFileStore());
export function setExtractFileStore(s: ExtractFileStore | undefined): void {
  slot.orcheshExtractFiles = s;
}

/**
 * Feature #7 bench helpers: read what a run wrote (the stored file, the saved skill's extract step, the chat card).
 * The file store is the seam `extractFileStore()` (lib/extract/file-store.ts); the world sets an in-memory one.
 */
import { inflateRawSync } from "node:zlib";
import { aiUsage, eq, loadVerifiedSkill, withUser } from "@orchesh/db";
import type { ExtractionMap } from "@orchesh/shared";
import { blobStoreFromEnv } from "@orchesh/vault";
import { appDb } from "@/lib/db";
import { extractFileStore, type ExtractFileMeta } from "@/lib/extract/file-store";
import { q } from "./checks";
import type { World } from "./world";

/** RFC 4180 reader: the BOM is dropped, quoted cells may hold commas, quotes and line breaks. */
export function parseCsv(bytes: Buffer): string[][] {
  const text = bytes.toString("utf8").replace(/^\u{FEFF}/u, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\r" || c === "\n") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      rows.push(row); row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** A CSV as records: the header row names the keys. */
export function csvRecords(bytes: Buffer): Record<string, string>[] {
  const [head, ...rows] = parseCsv(bytes);
  return rows.map((r) => Object.fromEntries((head ?? []).map((h, i) => [h, r[i] ?? ""])));
}

/** The files of a zip (the writer's local headers carry the sizes). */
export function unzip(zip: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  for (let p = 0; p + 30 <= zip.length && zip.readUInt32LE(p) === 0x04034b50;) {
    const method = zip.readUInt16LE(p + 8);
    const size = zip.readUInt32LE(p + 18);
    const nameLen = zip.readUInt16LE(p + 26);
    const extraLen = zip.readUInt16LE(p + 28);
    const name = zip.subarray(p + 30, p + 30 + nameLen).toString("utf8");
    const data = zip.subarray(p + 30 + nameLen + extraLen, p + 30 + nameLen + extraLen + size);
    out.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    p += 30 + nameLen + extraLen + size;
  }
  return out;
}

export type StoredFile = ExtractFileMeta & { bytes: Buffer };

/** The files the run wrote, oldest first, with their bytes. */
export async function filesOf(w: World, runId: string): Promise<StoredFile[]> {
  const store = extractFileStore();
  const list = (await store.listForRun(w.user.id, runId)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const out: StoredFile[] = [];
  for (const m of list) {
    const f = await store.get(w.user.id, m.id);
    if (f) out.push(f);
  }
  return out;
}

/** Every file of the bench user (all runs), oldest first. */
export async function allFiles(w: World): Promise<StoredFile[]> {
  const out: StoredFile[] = [];
  for (const r of await w.allRuns()) out.push(...(await filesOf(w, r.id)));
  return out;
}

export interface SkillVersion { id: string; version: number; status: string; signed: boolean; extractMaps: ExtractionMap[]; kinds: string[]; /** The recipe steps as saved. */ steps: unknown[] }

/** Every version of a saved skill (subagent), oldest first, read through the verified loader (hash + signature). */
export async function skillVersions(w: World, subagentId: string): Promise<SkillVersion[]> {
  const rows = await q<{ id: string; version: number; status: string; kms_signature: string | null }>(
    w, `select id, version, status, kms_signature from skills where subagent_id = '${subagentId.replace(/[^0-9a-f-]/g, "")}' order by version`);
  const out: SkillVersion[] = [];
  for (const r of rows) {
    type St = { kind?: string; extract?: { map: ExtractionMap } };
    // An approved version goes through the verified loader (hash + signature); a draft is read raw (it is not signed yet).
    const steps = r.status === "approved"
      ? (await withUser(appDb(), w.user.id, (tx) => loadVerifiedSkill(tx, r.id))).recipe.steps as unknown as St[]
      : r.status === "draft"
        ? ((JSON.parse((await blobStoreFromEnv().get(`u/${w.user.id}/skills/${r.id}/recipe.json`)).toString("utf8")) as { steps: St[] }).steps)
        : [];
    out.push({
      id: r.id, version: r.version, status: r.status, signed: !!r.kms_signature, steps,
      kinds: steps.map((s) => s.kind ?? ""), extractMaps: steps.flatMap((s) => (s.extract ? [s.extract.map] : [])),
    });
  }
  return out;
}

/** The purposes of the ai_usage rows of a run (R11: one per model request). */
export async function aiRows(w: World, runId: string): Promise<string[]> {
  return (await w.db.owner.select({ purpose: aiUsage.purpose }).from(aiUsage).where(eq(aiUsage.runId, runId))).map((r) => r.purpose);
}

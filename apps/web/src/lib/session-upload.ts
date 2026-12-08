/**
 * Session file upload checks (FX4.5 c): size cap and type allow-list by the file's bytes (not its name or the
 * browser's type). Same rules as the old client-document upload (pdf, png, jpg; 10 MB). C3a (D-157): CSV too (a
 * TallyPrime export): a `.csv` name whose bytes are UTF-8 text without NUL; it is stored and never read for values.
 * D-160: files a connector tool saves (`ToolCtx.putFile`) pass `checkFileBytes`: the same 10 MB cap and byte sniff,
 * with a wider list (`STORED_MIME`: also gif, webp, txt, xlsx, docx). The user's upload keeps its own list.
 */
import { z } from "zod";
import { zSessionFileName } from "@orchesh/shared";

export const FILE_MAX_BYTES = 10 * 1024 * 1024;
export const FILE_MIME = ["application/pdf", "image/png", "image/jpeg", "text/csv"] as const;
export type FileMime = (typeof FILE_MIME)[number];
export const FILE_EXT: Record<FileMime, string> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "text/csv": "csv" };

export class UploadError extends Error {}

/** CSV: no magic bytes, so the name must say `.csv` and the bytes must be UTF-8 text (no NUL, no other binary). */
function isCsvText(b: Buffer, name: string): boolean {
  return /\.csv$/i.test(name) && isText(b);
}

/** The type by magic bytes (CSV: by name and text bytes), or null when it is not on the allow-list. */
export function sniffMime(b: Buffer, name = ""): FileMime | null {
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return isCsvText(b, name) ? "text/csv" : null;
}

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
/** D-160: every type a session file may have (upload list + the connector types). The view route serves only these. */
export const STORED_MIME = [...FILE_MIME, "image/gif", "image/webp", "text/plain", XLSX_MIME, DOCX_MIME] as const;
export type StoredMime = (typeof STORED_MIME)[number];
export const STORED_EXT: Record<StoredMime, string> = {
  ...FILE_EXT, "image/gif": "gif", "image/webp": "webp", "text/plain": "txt", [XLSX_MIME]: "xlsx", [DOCX_MIME]: "docx",
};
export const isStoredMime = (m: string): m is StoredMime => (STORED_MIME as readonly string[]).includes(m);

/** UTF-8 text without NUL (a .txt / .csv file has no magic bytes). */
function isText(b: Buffer): boolean {
  if (b.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(b);
    return true;
  } catch {
    return false;
  }
}

/**
 * D-160: the type of a file a connector saves, by its bytes. Office files: a zip (`PK\x03\x04`) with
 * `[Content_Types].xml` and the `xl/` (xlsx) or `word/` (docx) part names. Text: UTF-8 bytes, and the name ends
 * `.csv` / `.txt` or the app said `text/csv` / `text/plain`. Anything else (html, svg, exe, zip, xls) is null.
 */
export function sniffStoredMime(b: Buffer, name = "", said = ""): StoredMime | null {
  const known = sniffMime(b, name);
  if (known) return known;
  if (b.subarray(0, 6).toString("latin1") === "GIF87a" || b.subarray(0, 6).toString("latin1") === "GIF89a") return "image/gif";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (b.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && b.includes("[Content_Types].xml")) {
    if (b.includes("word/")) return DOCX_MIME;
    if (b.includes("xl/")) return XLSX_MIME;
    return null;
  }
  const m = said.toLowerCase().split(";")[0]!.trim();
  if ((/\.csv$/i.test(name) || m === "text/csv") && isText(b)) return "text/csv";
  if ((/\.txt$/i.test(name) || m === "text/plain") && isText(b)) return "text/plain";
  return null;
}

/** D-160: checks the bytes of a file a connector saves: not empty, at most 10 MB, an allowed type by its bytes. */
export function checkFileBytes(bytes: Uint8Array, name: string, said = ""): { body: Buffer; mime: StoredMime } {
  if (bytes.length === 0) throw new UploadError("The file is empty.");
  if (bytes.length > FILE_MAX_BYTES) throw new UploadError("The file is larger than 10 MB.");
  const body = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const mime = sniffStoredMime(body, name, said);
  if (!mime) throw new UploadError("Only PDF, image, CSV, TXT, XLSX or DOCX files are allowed.");
  return { body, mime };
}

/**
 * Multipart form of POST /api/sessions/:id/files. CORE2-1b: `runId` = the run the file is given for (a missing_data
 * card of that run), `chatId` = the chat it is attached in with no run open; the values read from it belong to that
 * order (saveExtractedValues). Neither: a file given outside any order (profile facts only).
 */
export const zUploadForm = z.object({
  sessionId: z.uuid(),
  name: zSessionFileName,
  file: z.instanceof(File, { message: "Choose a file." }),
  runId: z.uuid().optional(),
  chatId: z.uuid().optional(),
});

/** The order a file is given for (CORE2-1b): the run of a missing_data card, or the chat with no run open. */
export type UploadScope = { runId?: string; chatId?: string };

/** Form value -> optional field (a missing or empty field is "not given"). */
export const formOpt = (v: FormDataEntryValue | null | undefined): string | undefined => (typeof v === "string" && v ? v : undefined);

/** Reads and checks one uploaded file. */
export async function readUpload(file: File): Promise<{ body: Buffer; mime: FileMime | typeof XLSX_MIME }> {
  if (file.size === 0) throw new UploadError("The file is empty.");
  if (file.size > FILE_MAX_BYTES) throw new UploadError("The file is larger than 10 MB.");
  const body = Buffer.from(await file.arrayBuffer());
  if (body.length > FILE_MAX_BYTES) throw new UploadError("The file is larger than 10 MB.");
  // XLSX (loop over a list): the zip check of the connector list, for XLSX only (not docx, gif, ...).
  const stored = sniffStoredMime(body, file.name);
  const mime = sniffMime(body, file.name) ?? (stored === XLSX_MIME ? XLSX_MIME : null);
  if (!mime) throw new UploadError("Only PDF, PNG, JPG, CSV or XLSX files are allowed.");
  return { body, mime };
}

/** File name as stored and shown: no path, no control characters, at most 200 characters. */
export const cleanFileName = (n: string) =>
  (n.split(/[\\/]/).pop() ?? "").replace(/["\\]/g, "").replace(/\p{Cc}/gu, "").trim().slice(0, 200) || "file";

/** Answer of POST /api/sessions/:id/files. `values` = value names read from the file (never the values). */
export type UploadResult =
  | { ok: true; name: string; extract: "found" | "none" | "no_text" | "image"; values: string[] }
  | { ok: false; error: string };

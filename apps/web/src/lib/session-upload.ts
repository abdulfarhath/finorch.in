/**
 * Session file upload checks (FX4.5 c): size cap and type allow-list by the file's bytes (not its name or the
 * browser's type). Same rules as the old client-document upload (pdf, png, jpg; 10 MB). C3a (D-157): CSV too (a
 * TallyPrime export): a `.csv` name whose bytes are UTF-8 text without NUL; it is stored and never read for values.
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
  if (!/\.csv$/i.test(name) || b.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(b);
    return true;
  } catch {
    return false;
  }
}

/** The type by magic bytes (CSV: by name and text bytes), or null when it is not on the allow-list. */
export function sniffMime(b: Buffer, name = ""): FileMime | null {
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return isCsvText(b, name) ? "text/csv" : null;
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
export async function readUpload(file: File): Promise<{ body: Buffer; mime: FileMime }> {
  if (file.size === 0) throw new UploadError("The file is empty.");
  if (file.size > FILE_MAX_BYTES) throw new UploadError("The file is larger than 10 MB.");
  const body = Buffer.from(await file.arrayBuffer());
  if (body.length > FILE_MAX_BYTES) throw new UploadError("The file is larger than 10 MB.");
  const mime = sniffMime(body, file.name);
  if (!mime) throw new UploadError("Only PDF, PNG, JPG or CSV files are allowed.");
  return { body, mime };
}

/** File name as stored and shown: no path, no control characters, at most 200 characters. */
export const cleanFileName = (n: string) =>
  (n.split(/[\\/]/).pop() ?? "").replace(/["\\]/g, "").replace(/\p{Cc}/gu, "").trim().slice(0, 200) || "file";

/** Answer of POST /api/sessions/:id/files. `values` = value names read from the file (never the values). */
export type UploadResult =
  | { ok: true; name: string; extract: "found" | "none" | "no_text" | "image"; values: string[] }
  | { ok: false; error: string };

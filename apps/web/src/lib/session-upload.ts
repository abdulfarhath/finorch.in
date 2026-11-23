/**
 * Session file upload checks (FX4.5 c): size cap and type allow-list by the file's bytes (not its name or the
 * browser's type). Same rules as the old client-document upload (pdf, png, jpg; 10 MB).
 */
import { z } from "zod";
import { zSessionFileName } from "@orchesh/shared";

export const FILE_MAX_BYTES = 10 * 1024 * 1024;
export const FILE_MIME = ["application/pdf", "image/png", "image/jpeg"] as const;
export type FileMime = (typeof FILE_MIME)[number];
export const FILE_EXT: Record<FileMime, string> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" };

export class UploadError extends Error {}

/** The type by magic bytes, or null when it is not on the allow-list. */
export function sniffMime(b: Buffer): FileMime | null {
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return null;
}

/** Multipart form of POST /api/sessions/:id/files. */
export const zUploadForm = z.object({
  sessionId: z.uuid(),
  name: zSessionFileName,
  file: z.instanceof(File, { message: "Choose a file." }),
});

/** Reads and checks one uploaded file. */
export async function readUpload(file: File): Promise<{ body: Buffer; mime: FileMime }> {
  if (file.size === 0) throw new UploadError("The file is empty.");
  if (file.size > FILE_MAX_BYTES) throw new UploadError("The file is larger than 10 MB.");
  const body = Buffer.from(await file.arrayBuffer());
  if (body.length > FILE_MAX_BYTES) throw new UploadError("The file is larger than 10 MB.");
  const mime = sniffMime(body);
  if (!mime) throw new UploadError("Only PDF, PNG or JPG files are allowed.");
  return { body, mime };
}

/** File name as stored and shown: no path, no control characters, at most 200 characters. */
export const cleanFileName = (n: string) =>
  (n.split(/[\\/]/).pop() ?? "").replace(/["\\]/g, "").replace(/\p{Cc}/gu, "").trim().slice(0, 200) || "file";

/** Answer of POST /api/sessions/:id/files. `values` = value names read from the file (never the values). */
export type UploadResult =
  | { ok: true; name: string; extract: "found" | "none" | "no_text" | "image"; values: string[] }
  | { ok: false; error: string };

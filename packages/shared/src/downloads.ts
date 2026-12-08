/**
 * D-158 (P5b): files the site downloads during a run are kept as evidence for the run's current step. Optional: the
 * extension asks for the browser's `downloads` permission only when the user turns the setting on (Settings ›
 * this browser), and removes it when the user turns it off.
 *
 * Shared by the extension (filter before reading, frames to the app) and the server (header check, byte check, the
 * line the AI sees). Value-blind (R2/R3): the AI never sees the file content, only a cleaned file name and its type.
 */
import { z } from "zod";

/** The file types kept. Anything else is skipped with a note (`file_type`). */
export const DOWNLOAD_TYPES = {
  pdf: { ext: ["pdf"], mime: "application/pdf", word: "PDF" },
  png: { ext: ["png"], mime: "image/png", word: "image" },
  jpeg: { ext: ["jpg", "jpeg"], mime: "image/jpeg", word: "image" },
  csv: { ext: ["csv"], mime: "text/csv", word: "CSV sheet" },
  xlsx: { ext: ["xlsx"], mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", word: "Excel sheet" },
  zip: { ext: ["zip"], mime: "application/zip", word: "ZIP file" },
} as const;
export type DownloadType = keyof typeof DOWNLOAD_TYPES;
export const zDownloadType = z.enum(Object.keys(DOWNLOAD_TYPES) as [DownloadType, ...DownloadType[]]);

/** Biggest file kept (10 MB, as the server's file routes). Bigger files are skipped with a note (`file_size`). */
export const DOWNLOAD_MAX_BYTES = 10 * 1024 * 1024;
/** Files kept per run (a loop on a download button must not fill the store). */
export const DOWNLOADS_PER_RUN = 10;
/** Longest file name kept. */
export const DOWNLOAD_NAME_MAX = 100;

/** Last part of a path (DownloadItem.filename is the full local path, with / or \). */
export const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? "";

/**
 * A file name safe to store and show: base name only, control characters and path signs out, spaces squeezed, at
 * most DOWNLOAD_NAME_MAX characters with the extension kept. Empty when nothing is left.
 */
export function cleanFileName(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const n = baseName(raw).replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  if (n.length <= DOWNLOAD_NAME_MAX) return n;
  const dot = n.lastIndexOf(".");
  const ext = dot > 0 && n.length - dot <= 6 ? n.slice(dot) : "";
  return n.slice(0, DOWNLOAD_NAME_MAX - ext.length) + ext;
}

/** The file's type from its name's extension, else from the browser's mime type. null = not a kept type. */
export function downloadTypeOf(name: string, mime?: string): DownloadType | null {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(baseName(name))?.[1]?.toLowerCase();
  const types = Object.entries(DOWNLOAD_TYPES) as [DownloadType, (typeof DOWNLOAD_TYPES)[DownloadType]][];
  if (ext) return types.find(([, t]) => (t.ext as readonly string[]).includes(ext))?.[0] ?? null;
  const m = mime?.split(";")[0]?.trim().toLowerCase();
  return types.find(([, t]) => t.mime === m)?.[0] ?? null;
}

/** Why a download is not kept (also the `/evidence/missing` reason for kind `download`). */
export const zDownloadSkip = z.enum(["file_type", "file_size", "file_unread"]);
export type DownloadSkip = z.infer<typeof zDownloadSkip>;

/**
 * The filter the extension runs before it reads a finished download: a kept type and a size the browser knows to be
 * at most DOWNLOAD_MAX_BYTES (unknown size = -1 / 0: read, then checked again on the bytes).
 */
export function checkDownload(item: { filename: string; mime?: string; fileSize?: number; totalBytes?: number }):
  | { ok: true; type: DownloadType; name: string }
  | { ok: false; skip: DownloadSkip } {
  const name = cleanFileName(item.filename);
  const type = downloadTypeOf(name, item.mime);
  if (!name || !type) return { ok: false, skip: "file_type" };
  const size = Math.max(item.fileSize ?? -1, item.totalBytes ?? -1);
  if (size > DOWNLOAD_MAX_BYTES) return { ok: false, skip: "file_size" };
  return { ok: true, type, name };
}

const startsWith = (b: Uint8Array, sig: number[]) => b.length >= sig.length && sig.every((x, i) => b[i] === x);

/**
 * Do the bytes really hold this type? PDF `%PDF-`, PNG and JPEG magic, XLSX and ZIP `PK\x03\x04` (an XLSX is a ZIP),
 * CSV = no NUL byte in the first 8 KB. The server checks every upload with it (the name alone proves nothing).
 */
export function bytesMatchType(b: Uint8Array, type: DownloadType): boolean {
  switch (type) {
    case "pdf": return startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d]);
    case "png": return startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "jpeg": return startsWith(b, [0xff, 0xd8, 0xff]);
    case "xlsx":
    case "zip": return startsWith(b, [0x50, 0x4b, 0x03, 0x04]);
    case "csv": return b.length > 0 && !b.subarray(0, 8192).includes(0);
  }
}

/**
 * Words a download name may show the AI: plain document words chosen in code, never from the site. Every other
 * part of the name becomes `#` (review fix of D-158: a person's or firm's name in any case is a value, R2/R3).
 */
export const AI_FILE_WORDS: ReadonlySet<string> = new Set([
  "ack", "acknowledgement", "acknowledgment", "annexure", "application", "bill", "certificate", "challan", "copy",
  "document", "download", "e", "export", "file", "filed", "form", "gst", "gstr", "income", "invoice", "itr", "list",
  "order", "payment", "pdf", "receipt", "reg", "register", "report", "return", "sheet", "statement", "summary",
  "tax", "tds", "tcs", "verification",
]);

/**
 * The name the AI may see (R2/R3). The site picks download names and may put a PAN, GSTIN, challan number or a
 * person's name into it: only parts in AI_FILE_WORDS (any case) and the separators stay; every other part becomes
 * `#`. The extension stays only when it is a kept type's. Base name only, at most 60 characters.
 */
export function aiFileName(name: string): string {
  const clean = cleanFileName(name);
  const dot = clean.lastIndexOf(".");
  const kept = Object.values(DOWNLOAD_TYPES).flatMap((t) => t.ext as readonly string[]);
  const ext = dot > 0 && kept.includes(clean.slice(dot + 1).toLowerCase()) ? clean.slice(dot) : ""; // a kept type's only
  const stem = ext ? clean.slice(0, dot) : clean;
  const masked = stem.split(/([^\p{L}\p{M}\p{N}]+)/u).map((part, i) => {
    if (i % 2 === 1 || !part) return part; // separators stay
    return AI_FILE_WORDS.has(part.toLowerCase()) ? part : "#";
  }).join("");
  return masked ? `${masked}${ext}`.slice(0, 60) : "file";
}

/** Step id `s04` -> "step 4"; any other id as it is. */
export const stepWord = (stepId: string | null | undefined): string => {
  const n = /^s0*(\d+)$/.exec(stepId ?? "")?.[1];
  return n ? `step ${n}` : stepId ? `step ${stepId}` : "this run";
};

/**
 * The line the explorer gets for a kept file: "receipt.pdf (PDF) saved as evidence for step 4." With a file slot (feature
 * #8): "gstr2b.pdf (PDF) saved as file.download_gstr_2b for step 4." Names only, never content or bytes (R2).
 */
export const downloadAiLine = (name: string, type: DownloadType, stepId: string | null | undefined, slot?: string | null): string =>
  `${aiFileName(name)} (${DOWNLOAD_TYPES[type].word}) saved as ${slot && /^file\.[a-z0-9_]{1,60}$/.test(slot) ? slot : "evidence"} for ${stepWord(stepId)}.`;

/** The line the explorer gets for a skipped file. */
export const downloadSkipAiLine = (skip: DownloadSkip, stepId: string | null | undefined): string =>
  `A file the site downloaded at ${stepWord(stepId)} was not kept (${skip === "file_type" ? "not a kept type" : skip === "file_size" ? "too big" : "could not be read"}).`;

// ── frames (CONTRACT.md §2, §3) ───────────────────────────────────────────────────────────────────────────

/**
 * App page -> extension (externally_connectable, sender origin = APP_ORIGIN). `downloads {on}`: turn keeping
 * downloads on (the extension asks the browser for the `downloads` permission: the browser shows its own prompt) or
 * off (the extension removes the permission). `downloads_status`: is it on now?
 */
export const zAppDownloadsMessage = z.discriminatedUnion("t", [
  z.strictObject({ t: z.literal("downloads"), on: z.boolean() }),
  z.strictObject({ t: z.literal("downloads_status") }),
]);
export type AppDownloadsMessage = z.infer<typeof zAppDownloadsMessage>;

/** Extension -> app page: the permission state after the message (`on` = the browser holds `downloads`). */
export const zDownloadsReply = z.union([
  z.strictObject({ ok: z.literal(true), on: z.boolean() }),
  z.strictObject({ ok: z.literal(false), error: z.enum(["no_window", "failed"]) }),
]);
export type DownloadsReply = z.infer<typeof zDownloadsReply>;

/** Recipe step id (as zStepId in ext-protocol.ts). */
const zStep = z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/);

/**
 * `POST /api/extension/runs/:runId/evidence/download` headers. Body = the file's bytes. `x-file-name` is the cleaned
 * name, percent-encoded (headers are ASCII). Checked by the server with zod, then the bytes with bytesMatchType.
 */
export const zDownloadHeaders = z.object({
  contentType: z.enum(Object.values(DOWNLOAD_TYPES).map((t) => t.mime) as [string, ...string[]]),
  type: zDownloadType,
  name: z.string().min(1).max(DOWNLOAD_NAME_MAX).refine((n) => cleanFileName(n) === n, "clean name"),
  stepId: zStep.nullable(),
  length: z.coerce.number().int().positive().max(DOWNLOAD_MAX_BYTES),
}).refine((h) => DOWNLOAD_TYPES[h.type].mime === h.contentType && downloadTypeOf(h.name) === h.type, "type, name and content type agree");
export type DownloadHeaders = z.infer<typeof zDownloadHeaders>;

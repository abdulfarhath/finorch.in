/**
 * Feature #8 (D-dl-ui-1): the pure parts of the /api/stored-files routes: ids, headers, file name, same-origin check.
 * No bytes and no session value pass through here (R2, R3).
 */
import { z } from "zod";
import { DOWNLOAD_TYPES } from "@orchesh/shared";

/** Trust boundary: a file id is a uuid; the client label is 1..80 characters or null (clears it). */
export const zFileId = z.uuid();
export const zClientPatch = z.strictObject({ clientRef: z.string().trim().min(1).max(80).nullable() });
export const zListQuery = z.strictObject({ run: z.uuid().optional() });

const ALLOWED_MIME = new Set<string>(Object.values(DOWNLOAD_TYPES).map((t) => t.mime));

/** The stored mime when it is one of the kept download types, else the safe default (never HTML, SVG or script). */
export const safeMime = (mime: string): string => {
  const m = mime.split(";")[0]?.trim().toLowerCase() ?? "";
  return ALLOWED_MIME.has(m) ? m : "application/octet-stream";
};

/** RFC 6266 attachment header: ASCII fallback plus the UTF-8 `filename*` form (RFC 5987 encoded). */
export function attachmentDisposition(name: string): string {
  // eslint-disable-next-line no-control-regex
  const n = name.replace(/[\u0000-\u001f\u007f]/g, "").replace(/[\\/]/g, "_").slice(0, 120) || "file";
  const ascii = n.replace(/[^\x20-\x7e]|["\\%;]/g, "_");
  const utf8 = encodeURIComponent(n).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

export const NO_STORE = { "cache-control": "no-store" } as const;

/** Response headers of a served stored file. The body is never inline: always a download, sandboxed, no sniffing. */
export function fileHeaders(f: { name: string; mime: string }, length: number): Record<string, string> {
  return {
    ...NO_STORE,
    "content-type": safeMime(f.mime),
    "content-length": String(length),
    "content-disposition": attachmentDisposition(f.name),
    "x-content-type-options": "nosniff",
    "content-security-policy": "sandbox; default-src 'none'",
  };
}

/** A bare 404 for every refusal (bad id, another user's, deleted, blob gone): nothing tells which. */
export const bare404 = () => new Response(null, { status: 404, headers: NO_STORE });

/**
 * Same-origin guard for the mutating routes (the app has cookie sessions; route handlers get no automatic CSRF check
 * like server actions do). A browser request carries `Origin` (or `Sec-Fetch-Site`); it must be this app. A request
 * with neither header is refused.
 */
export function sameOrigin(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).host === new URL(req.url).host;
    } catch {
      return false;
    }
  }
  return site === "same-origin";
}

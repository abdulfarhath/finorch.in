/**
 * Feature #7 (D-ext1) step (d): the download of a written file, as a pure function (the route binds the session and the
 * store; tests pass fakes). Another user's file and an unknown id are the same 404. Never cached; the type is one of our
 * two or a plain download; the name is sent as an RFC 5987 `filename*` with an ASCII fallback.
 */
import { z } from "zod";
import type { ExtractFileStore } from "./file-store.ts";
import { EXTRACT_MIME } from "./write.ts";

export interface DownloadReply { status: 200 | 404; headers: Record<string, string>; body: Buffer | string }

const NO_STORE = { "cache-control": "no-store" };
const KNOWN = new Set<string>(Object.values(EXTRACT_MIME));

/** RFC 6266 / 5987: ASCII fallback and the UTF-8 form. */
export const attachment = (name: string): string =>
  `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, "_").slice(0, 120)}"; filename*=UTF-8''${
    encodeURIComponent(name.slice(0, 120)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

export async function extractDownload(store: ExtractFileStore, userId: string | null, id: string): Promise<DownloadReply> {
  const notFound: DownloadReply = { status: 404, headers: { ...NO_STORE, "content-type": "application/json" }, body: JSON.stringify({ error: "File not found." }) };
  const ok = z.uuid().safeParse(id);
  if (!userId || !ok.success) return notFound;
  const f = await store.get(userId, ok.data).catch(() => undefined);
  if (!f) return notFound;
  return {
    status: 200,
    headers: {
      ...NO_STORE,
      "content-type": KNOWN.has(f.mime) ? f.mime : "application/octet-stream",
      "content-length": String(f.bytes.length),
      "content-disposition": attachment(f.name),
      "x-content-type-options": "nosniff",
    },
    body: f.bytes,
  };
}

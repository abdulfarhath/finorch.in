/**
 * GET /api/files/:source/:id[?download=1] — one file of the signed-in user (FX8.5 Files page).
 * source = evidence (run receipts, downloads, masked screenshots). Session files open through the sessions route
 * GET /api/sessions/:id/files/:fileId (FX4.5), not here.
 * Ownership: the row is read under RLS for the request user (dev bypass included) and its user_id is checked again.
 * The stored bytes must match the recorded sha256. Never cached. Files only: no session value is read here (R2, R3).
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { and, eq, evidence, evidenceTwinDeleted } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { auditAs } from "@/lib/audit";
import { downloadNameOf } from "@/lib/evidence-download"; // D-158: a kept download keeps its file name
import { withRequestUser } from "@/lib/session";

const zParams = z.strictObject({ source: z.literal("evidence"), id: z.uuid() });
const zQuery = z.strictObject({ download: z.literal("1").optional() });
const NO_STORE = { "cache-control": "no-store" };
/** Types the browser may show inline; anything else is a download. */
const INLINE = new Set(["application/pdf", "image/png", "image/jpeg"]);
const MAX_BYTES = 25 * 1024 * 1024;

const notFound = () => Response.json({ error: "File not found." }, { status: 404, headers: NO_STORE });

/** Evidence has no stored mime: tell PDF / PNG / JPEG apart by their magic bytes. */
function sniff(b: Buffer): string {
  if (b.subarray(0, 4).toString("latin1") === "%PDF") return "application/pdf";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return "application/octet-stream";
}

/** RFC 6266 filename: ASCII fallback + UTF-8 form. */
const disposition = (kind: "inline" | "attachment", name: string) =>
  `${kind}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, "_").slice(0, 120)}"; filename*=UTF-8''${encodeURIComponent(name.slice(0, 120))}`;

export async function GET(req: Request, { params }: { params: Promise<{ source: string; id: string }> }) {
  const p = zParams.safeParse(await params);
  const q = zQuery.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!p.success || !q.success) return notFound();
  const { source, id } = p.data;

  const row = await withRequestUser(async (tx, user) => {
    const [r] = await tx.select({ s3Key: evidence.s3Key, sha256: evidence.sha256, kind: evidence.kind })
      .from(evidence).where(and(eq(evidence.id, id), eq(evidence.userId, user.id))).limit(1);
    // M1: the owner deleted the kept file this evidence row is the twin of: the same bytes are gone (bare 404).
    if (r && (await evidenceTwinDeleted(tx, id))) return undefined;
    const found: { s3Key: string; sha256: string; name: string; mime: string | null } | undefined =
      r && { s3Key: r.s3Key, sha256: r.sha256, name: (r.kind === "download" && downloadNameOf(r.s3Key)) || `${r.kind}-${id.slice(-4)}`, mime: null };
    if (found) await auditAs(tx, { userId: user.id, actor: "user" }, "file.open", id, source);
    return found;
  });
  if (!row) return notFound();

  const body = await blobStoreFromEnv().get(row.s3Key).catch(() => null);
  if (!body || body.length > MAX_BYTES) return notFound();
  if (createHash("sha256").update(body).digest("hex") !== row.sha256) {
    return Response.json({ error: "File failed its integrity check." }, { status: 500, headers: NO_STORE });
  }
  // Inline only when the bytes really are a PDF / PNG / JPEG (and the upload said so, if it said anything).
  const sniffed = sniff(body);
  const mime = !row.mime || row.mime === sniffed ? sniffed : "application/octet-stream";
  const inline = !q.data.download && INLINE.has(mime);
  return new Response(new Uint8Array(body), {
    headers: {
      ...NO_STORE,
      "content-type": inline ? mime : "application/octet-stream",
      "content-length": String(body.length),
      "content-disposition": disposition(inline ? "inline" : "attachment", row.name),
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox; default-src 'none'; img-src 'self'; object-src 'self'",
    },
  });
}

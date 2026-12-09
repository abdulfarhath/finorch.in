/**
 * GET /api/extract/:id — the CSV / XLSX a run's extract step wrote, for the signed-in owner (RLS on extract_files).
 * Another user's id is a 404. Never cached. The AI never reads this file (R2).
 */
import { auditAs } from "@/lib/audit";
import { extractDownload } from "@/lib/extract/download";
import { extractFileStore } from "@/lib/extract/file-store";
import { sessionUser, withRequestUser } from "@/lib/session";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await sessionUser();
  const { id } = await params;
  const r = await extractDownload(extractFileStore(), user?.id ?? null, id);
  if (r.status === 200) await withRequestUser((tx, u) => auditAs(tx, { userId: u.id, actor: "user" }, "file.open", id, "extract"));
  return new Response(typeof r.body === "string" ? r.body : new Uint8Array(r.body), { status: r.status, headers: r.headers });
}

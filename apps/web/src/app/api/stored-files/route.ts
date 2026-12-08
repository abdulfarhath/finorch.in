/**
 * Feature #8 (D-dl-ui-1): GET /api/stored-files?run=<uuid> — metadata of the signed-in user's live kept files (the run
 * page polls it). Never the blob key, never bytes (R2). RLS: only this user's rows.
 */
import { listStoredFiles } from "@orchesh/db";
import { withRequestUser } from "@/lib/session";
import { NO_STORE, zListQuery } from "@/lib/stored-file-http";
import { toFileItem } from "@/lib/stored-file-view";

export async function GET(req: Request) {
  const q = zListQuery.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) return Response.json({ error: "Bad request." }, { status: 400, headers: NO_STORE });
  const rows = await withRequestUser((tx) => listStoredFiles(tx, { runId: q.data.run }));
  return Response.json({ files: rows.map(toFileItem) }, { headers: NO_STORE });
}

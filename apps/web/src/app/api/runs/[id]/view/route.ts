/** GET /api/runs/:id/view — the run page data (loadRunView) for the page's live poll. Names only, never a value. */
import { z } from "zod";
import { loadRunView } from "@/lib/run-view";
import { runErrorResponse } from "@/lib/runs";
import { withRequestUser } from "@/lib/session";

const NO_STORE = { "cache-control": "no-store" };

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return Response.json({ error: "Run not found." }, { status: 404, headers: NO_STORE });
  try {
    return Response.json(await withRequestUser((tx) => loadRunView(tx, id.data)), { headers: NO_STORE });
  } catch (e) {
    return runErrorResponse(e, NO_STORE);
  }
}

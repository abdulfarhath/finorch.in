/**
 * GET /api/lists/:id/result — #6 loop over a list: the result CSV (the owner's sheet + Row, Status, Note per row). Signed-in
 * user only: RLS hides another user's list (404) and the sheet key must be under the user's own prefix. Never cached.
 */
import { z } from "zod";
import { LIST_TERMS } from "@orchesh/shared";
import { resultCsv } from "@/lib/list/driver";
import { withRequestUser } from "@/lib/session";

const noStore = { "cache-control": "no-store" };

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return Response.json({ error: LIST_TERMS.noList }, { status: 404, headers: noStore });
  const r = await withRequestUser((tx, user) => resultCsv(tx, user.id, id.data));
  if (!r.ok) return Response.json({ error: r.why }, { status: 404, headers: noStore });
  return new Response(r.body, {
    headers: {
      ...noStore, "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${r.name.replace(/["\\]/g, "")}"`, "x-content-type-options": "nosniff",
    },
  });
}

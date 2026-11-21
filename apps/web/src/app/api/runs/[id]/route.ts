/** GET /api/runs/:id — run + steps + gates (facts from the database, R13). */
import { z } from "zod";
import { runDetail } from "@orchesh/db";
import { runErrorResponse } from "@/lib/runs";
import { withRequestUser } from "@/lib/session";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return Response.json({ error: "Run not found." }, { status: 404 });
  try {
    return Response.json(await withRequestUser((tx) => runDetail(tx, id.data)));
  } catch (e) {
    return runErrorResponse(e);
  }
}

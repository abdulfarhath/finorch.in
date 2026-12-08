/** GET /api/runs/:id/trail?format=html|pdf — the run's audit trail as a file. Names and labels only, never a value. RLS: another user's run is 404. */
import { z } from "zod";
import { exportTrail } from "@/lib/run-trail";
import { runErrorResponse } from "@/lib/runs";
import { withRequestUser } from "@/lib/session";

const NO_STORE = { "cache-control": "no-store" };
const zFormat = z.enum(["html", "pdf"]);

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return Response.json({ error: "Run not found." }, { status: 404, headers: NO_STORE });
  const format = zFormat.safeParse(new URL(req.url).searchParams.get("format") ?? "html");
  if (!format.success) return Response.json({ error: "format must be html or pdf." }, { status: 400, headers: NO_STORE });
  try {
    const f = await withRequestUser((tx) => exportTrail(tx, id.data, format.data));
    return new Response(f.body as BodyInit, {
      headers: { ...NO_STORE, "content-type": f.type, "content-disposition": `attachment; filename="${f.name}"`, "x-content-type-options": "nosniff" },
    });
  } catch (e) {
    return runErrorResponse(e, NO_STORE);
  }
}

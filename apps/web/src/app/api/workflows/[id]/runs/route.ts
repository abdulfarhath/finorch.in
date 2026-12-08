/** GET /api/workflows/:id/runs (newest first) and POST (start a run now, trigger "manual"; body `{ values? }` by value name). */
import { z } from "zod";
import { workflowErrorResponse, zId } from "@/lib/workflows/api";
import { withRequestUser } from "@/lib/session";
import { workflowStore } from "@/lib/workflows/store";

type Ctx = { params: Promise<{ id: string }> };
const zStart = z.strictObject({ values: z.record(z.string().max(64), z.string().max(4096)).optional() });

export async function GET(_req: Request, c: Ctx) {
  const id = zId.safeParse((await c.params).id);
  if (!id.success) return Response.json({ error: "Workflow not found." }, { status: 404 });
  return Response.json({ runs: await withRequestUser((tx) => workflowStore.runs(tx, id.data)) });
}

export async function POST(req: Request, c: Ctx) {
  const id = zId.safeParse((await c.params).id);
  if (!id.success) return Response.json({ error: "Workflow not found." }, { status: 404 });
  const b = zStart.safeParse((await req.json().catch(() => ({}))) ?? {});
  if (!b.success) return Response.json({ error: "Invalid start." }, { status: 400 });
  try {
    const r = await withRequestUser((tx, user) => workflowStore.start(tx, user.id, id.data, { trigger: "manual", values: b.data.values ?? {} }));
    return Response.json(r, { status: 201 });
  } catch (e) {
    return workflowErrorResponse(e);
  }
}

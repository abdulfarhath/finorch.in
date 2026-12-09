/** GET (one workflow with its live definition), PUT (a new signed version), DELETE (archive) /api/workflows/:id. */
import { workflowErrorResponse, zId } from "@/lib/workflows/api";
import { withRequestUser } from "@/lib/session";
import { workflowStore } from "@/lib/workflows/store";

type Ctx = { params: Promise<{ id: string }> };
const idOf = async (c: Ctx) => zId.safeParse((await c.params).id);

export async function GET(_req: Request, c: Ctx) {
  const id = await idOf(c);
  if (!id.success) return Response.json({ error: "Workflow not found." }, { status: 404 });
  const w = await withRequestUser((tx) => workflowStore.get(tx, id.data));
  return w ? Response.json({ workflow: w }) : Response.json({ error: "Workflow not found." }, { status: 404 });
}

export async function PUT(req: Request, c: Ctx) {
  const id = await idOf(c);
  if (!id.success) return Response.json({ error: "Workflow not found." }, { status: 404 });
  const body = await req.json().catch(() => null);
  try {
    return Response.json(await withRequestUser((tx, user) => workflowStore.update(tx, user.id, id.data, body)));
  } catch (e) {
    return workflowErrorResponse(e);
  }
}

export async function DELETE(_req: Request, c: Ctx) {
  const id = await idOf(c);
  if (!id.success) return Response.json({ error: "Workflow not found." }, { status: 404 });
  try {
    await withRequestUser((tx, user) => workflowStore.archive(tx, user.id, id.data));
    return Response.json({ ok: true });
  } catch (e) {
    return workflowErrorResponse(e);
  }
}

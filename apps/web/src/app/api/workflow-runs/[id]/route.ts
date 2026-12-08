/** GET /api/workflow-runs/:id (status per block) and POST `{ action: "stop" }` (the owner stops the run). */
import { z } from "zod";
import { workflowErrorResponse, zId } from "@/lib/workflows/api";
import { withRequestUser } from "@/lib/session";
import { workflowStore } from "@/lib/workflows/store";

type Ctx = { params: Promise<{ id: string }> };
const zAction = z.strictObject({ action: z.literal("stop") });

export async function GET(_req: Request, c: Ctx) {
  const id = zId.safeParse((await c.params).id);
  if (!id.success) return Response.json({ error: "Workflow run not found." }, { status: 404 });
  const run = await withRequestUser((tx) => workflowStore.run(tx, id.data));
  return run ? Response.json({ run }) : Response.json({ error: "Workflow run not found." }, { status: 404 });
}

export async function POST(req: Request, c: Ctx) {
  const id = zId.safeParse((await c.params).id);
  if (!id.success) return Response.json({ error: "Workflow run not found." }, { status: 404 });
  const b = zAction.safeParse(await req.json().catch(() => null));
  if (!b.success) return Response.json({ error: "Unknown action." }, { status: 400 });
  try {
    await withRequestUser((tx, user) => workflowStore.stop(tx, user.id, id.data));
    return Response.json({ ok: true });
  } catch (e) {
    return workflowErrorResponse(e);
  }
}

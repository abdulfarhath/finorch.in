/**
 * GET /api/workflows (list) and POST /api/workflows (create: the body is zWorkflowSave; a signed version 1 is made, R8).
 * Errors are `{ error }`. All under the signed-in user (RLS).
 */
import { workflowErrorResponse } from "@/lib/workflows/api";
import { withRequestUser } from "@/lib/session";
import { workflowStore } from "@/lib/workflows/store";

export async function GET() {
  return Response.json({ workflows: await withRequestUser((tx) => workflowStore.list(tx)) });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  try {
    const r = await withRequestUser((tx, user) => workflowStore.create(tx, user.id, body));
    return Response.json(r, { status: 201 });
  } catch (e) {
    return workflowErrorResponse(e);
  }
}

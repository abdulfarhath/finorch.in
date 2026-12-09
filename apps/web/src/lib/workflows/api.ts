/** Shared by the /api/workflows routes: the id check and the `{ error }` answer. Never holds a value. */
import { z } from "zod";
import { WorkflowIntegrityError } from "@orchesh/db";
import { WorkflowError } from "./engine";

export const zId = z.uuid();

const STATUS = { not_found: 404, bad_value: 400, conflict: 409, integrity: 409 } as const;

/** Expected refusals become `{ error }`; anything else is rethrown (500). */
export function workflowErrorResponse(e: unknown): Response {
  if (e instanceof WorkflowError) return Response.json({ error: e.message }, { status: STATUS[e.code] });
  if (e instanceof WorkflowIntegrityError) return Response.json({ error: "This workflow's saved version did not pass its check." }, { status: 409 });
  throw e;
}

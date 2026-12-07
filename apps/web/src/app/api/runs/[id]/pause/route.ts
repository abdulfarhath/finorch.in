/** POST /api/runs/:id/pause — from the web app. */
import { controlledRunControl } from "../control";

export const POST = controlledRunControl("pause");

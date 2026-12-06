/** POST /api/runs/:id/stop — from the web app. */
import { controlledRunControl } from "../control";

export const POST = controlledRunControl("stop");

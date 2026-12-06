/** POST /api/runs/:id/resume — from the web app. */
import { controlledRunControl } from "../control";

export const POST = controlledRunControl("resume");

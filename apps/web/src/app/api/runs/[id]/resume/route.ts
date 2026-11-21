/** POST /api/runs/:id/resume — from the web app. */
import { userRunControl } from "@/lib/runs";

export const POST = userRunControl("resume");

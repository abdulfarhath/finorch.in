/** POST /api/runs/:id/stop — from the web app. */
import { userRunControl } from "@/lib/runs";

export const POST = userRunControl("stop");

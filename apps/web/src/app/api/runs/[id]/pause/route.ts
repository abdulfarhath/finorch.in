/** POST /api/runs/:id/pause — from the web app. */
import { userRunControl } from "@/lib/runs";

export const POST = userRunControl("pause");

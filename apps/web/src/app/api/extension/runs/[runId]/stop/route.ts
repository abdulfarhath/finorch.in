/** POST /api/extension/runs/:runId/stop — side panel stop (CONTRACT.md, Bearer device token). */
import { deviceRunControl } from "@/lib/runs";

export const POST = deviceRunControl("stop");

/** POST /api/extension/runs/:runId/pause — side panel pause (CONTRACT.md, Bearer device token). */
import { deviceRunControl } from "@/lib/runs";

export const POST = deviceRunControl("pause");

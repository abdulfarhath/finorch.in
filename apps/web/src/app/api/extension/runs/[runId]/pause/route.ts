/** POST /api/extension/runs/:runId/pause — side panel pause (CONTRACT.md, Bearer device token); D-core2-2d: through the controller. */
import { controlledDeviceControl } from "../control";

export const POST = controlledDeviceControl("pause");

/** POST /api/extension/runs/:runId/stop — side panel stop (CONTRACT.md, Bearer device token); D-core2-2d: through the controller. */
import { controlledDeviceControl } from "../control";

export const POST = controlledDeviceControl("stop");

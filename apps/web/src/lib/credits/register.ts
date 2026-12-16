/**
 * Credits: sets the run meter (packages/db) and the run credit check (ai-proxy) once per module graph (the custom server
 * and Next's bundles each load lib/db.ts, which imports this). Both hooks do nothing for a run that is not metered, and
 * no run is metered while FINORCH_CREDITS is off.
 */
import { setRunMeter } from "@orchesh/db";
import { setCreditCheck } from "@orchesh/ai-proxy";
import { creditCheck, runMeter } from "./meter";

setRunMeter(runMeter);
setCreditCheck((tx, runId) => creditCheck(tx, runId));

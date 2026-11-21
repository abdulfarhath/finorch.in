// Library entry for the eval runner (B8.2): no side effects; `server.ts` starts the simulator.
export { DRIFTS, parseDrift, type Drift, type DriftConfig } from "./drift.ts";
export { PART_A, SIM, TABS, promoterRows, type Field, type Tab, type TabId } from "./pages.ts";
export { CANARY_CLIENTS, prefill, prefillAll, simClient, type CanaryClient } from "./clients.ts";

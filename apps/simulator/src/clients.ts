// B8.1 synthetic clients for the simulator and eval cases: the 20 profiles of docs/08 §2. Canary clients
// only (B7): every value here is a canary, so any hit in an AI request, log or blob is a leak.
// Clients 1–5 are also the DB seed; 6–20 exist only here (pre-fill).
import { CANARY_CLIENTS, CANARY_SIM_CLIENTS, type CanaryClient } from "@orchesh/shared";
import { PART_A, TABS, promoterRows, type Field } from "./pages.ts";

export { CANARY_CLIENTS, type CanaryClient };

export const SIM_CLIENTS: readonly CanaryClient[] = [...CANARY_CLIENTS, ...CANARY_SIM_CLIENTS];

export const simClient = (ref: string): CanaryClient | undefined => SIM_CLIENTS.find((c) => c.ref === ref);

/** Form values for the fields that carry a bind the client has a value for. Other fields stay empty. */
export const prefill = (client: CanaryClient, fields: readonly Field[]): Record<string, string> =>
  Object.fromEntries(fields.flatMap((f) => (f.bind && client[f.bind] !== undefined ? [[f.name, client[f.bind]!]] : [])));

/** Promoter rows of a client profile (at least 1). */
export const promoterCount = (client: CanaryClient) => Math.max(1, Number(client.promoter_count ?? 1));

/** Part A + every Part B tab (all of the client's promoter rows) pre-filled from one canary client. */
export const prefillAll = (client: CanaryClient): Record<string, string> =>
  prefill(client, [...PART_A, ...TABS.flatMap((t) => t.fields), ...promoterRows(promoterCount(client)).flat()]);


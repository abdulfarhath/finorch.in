// B8.1 synthetic clients for the simulator and eval cases. CANARY_CLIENTS only (B7): every value here
// is a canary, so any hit in an AI request, log or blob is a leak.
// shortcut: 5 canary clients, not the 20 profiles of docs/08 §2 (no LLP) — upgrade: add 15 profiles to packages/shared/src/canary.ts
import { CANARY_CLIENTS, type CanaryClient } from "@orchesh/shared";
import { PART_A, TABS, promoterRows, type Field } from "./pages.ts";

export { CANARY_CLIENTS, type CanaryClient };

export const simClient = (ref: string): CanaryClient | undefined => CANARY_CLIENTS.find((c) => c.ref === ref);

/** Form values for the fields that carry a bind. Fields without a bind stay empty. */
export const prefill = (client: CanaryClient, fields: readonly Field[]): Record<string, string> =>
  Object.fromEntries(fields.filter((f) => f.bind).map((f) => [f.name, client[f.bind!]]));

/** Part A + every Part B tab (one promoter row) pre-filled from one canary client. */
export const prefillAll = (client: CanaryClient): Record<string, string> => ({
  applicant_type: "Taxpayer",
  ...prefill(client, [...PART_A, ...TABS.flatMap((t) => t.fields), ...promoterRows(1).flat()]),
});


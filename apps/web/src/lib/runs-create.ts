/**
 * The body of POST /api/runs. Pure (zod only) so `pnpm test` checks it. CORE2-5 phase 2: `chatId` = the chat the run
 * belongs to (runs.chat_id: the per-chat slot, its cards). Without it the run has no chat (one such run per user).
 */
import { z } from "zod";

// CORE2-1 (V-1, V-2): `values` (`session.<snake>` -> text) are THIS run's own values (scopeRunValues). Never logged.
export const zCreateRun = z.strictObject({
  subagentId: z.uuid(),
  sessionId: z.uuid().optional(),
  chatId: z.uuid().optional(),
  values: z.record(z.string().max(64), z.string().max(4096)).optional(),
});

/**
 * The body of POST /api/runs. Pure (zod only) so `pnpm test` checks it. CORE2-5 phase 2: `chatId` = the chat the run
 * belongs to (runs.chat_id: the per-chat slot, its cards). Without it the run has no chat (one such run per user).
 */
import { z } from "zod";

export const zCreateRun = z.strictObject({ subagentId: z.uuid(), sessionId: z.uuid().optional(), chatId: z.uuid().optional() });

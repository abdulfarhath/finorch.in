/**
 * GET /api/chat/stream?runId= — NDJSON stream of a run's dispatch event and live line (SPEC-2 §3.4 a).
 * 401 without a session; every read is under RLS as the signed-in user. Writes stay server actions.
 */
import { withUser } from "@orchesh/db";
import { chatStreamHandler } from "@/lib/chat-stream";
import { appDb } from "@/lib/db";
import { loadRunView } from "@/lib/run-view";
import { sessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export const GET = chatStreamHandler({
  userId: async () => (await sessionUser())?.id ?? null,
  view: (userId, runId) => withUser(appDb(), userId, (tx) => loadRunView(tx, runId)),
});

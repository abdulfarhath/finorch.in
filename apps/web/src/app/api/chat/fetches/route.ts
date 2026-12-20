/**
 * GET /api/chat/fetches — the signed-in user's own data-fetch events as NDJSON (D-fetchflow1, lib/fetch-flow/stream.ts).
 * 401 without a session. Only this user's events; never a value the AI could see.
 */
import { fetchBus } from "@/lib/fetch-flow/bus";
import { fetchStreamHandler } from "@/lib/fetch-flow/stream";
import { sessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export const GET = fetchStreamHandler({ userId: async () => (await sessionUser())?.id ?? null, bus: fetchBus });

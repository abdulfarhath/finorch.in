/**
 * D-fetchflow1: GET /api/chat/fetches — the signed-in user's own fetch events as NDJSON (one event per line): first
 * the recent ones (a panel that opens late sees the whole flow), then each new one as it happens. The stream ends
 * once no fetch of the user runs and nothing came for `idleMs`, or after `maxMs`; the page opens it again while it
 * waits for an answer. Deps come in (route.ts wires the session and the bus), so this file has no Next import.
 */
import type { FetchEvent } from "@orchesh/shared";
import type { FetchBus } from "./bus";

const NO_STORE = { "cache-control": "no-store" };

export function fetchStreamHandler(deps: { userId: () => Promise<string | null>; bus: () => FetchBus; idleMs?: number; maxMs?: number; tickMs?: number }) {
  const idleMs = deps.idleMs ?? 8000;
  const maxMs = deps.maxMs ?? 5 * 60_000;
  const tickMs = deps.tickMs ?? 1000;
  return async function GET(req: Request): Promise<Response> {
    const userId = await deps.userId();
    if (!userId) return Response.json({ error: "Sign in first." }, { status: 401, headers: NO_STORE });
    const bus = deps.bus();
    const enc = new TextEncoder();
    let close = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        let open = true;
        let last = Date.now();
        const until = last + maxMs;
        const send = (e: FetchEvent) => {
          if (!open) return;
          last = Date.now();
          c.enqueue(enc.encode(`${JSON.stringify(e)}\n`));
        };
        for (const e of bus.recent(userId)) send(e);
        const off = bus.subscribe(userId, send);
        const timer = setInterval(() => {
          const t = Date.now();
          if (t >= until || (!bus.running(userId) && t - last >= idleMs)) close();
        }, tickMs);
        close = () => {
          if (!open) return;
          open = false;
          off();
          clearInterval(timer);
          try { c.close(); } catch { /* already closed */ }
        };
        req.signal.addEventListener("abort", () => close(), { once: true });
      },
      cancel() { close(); },
    });
    return new Response(body, { headers: { ...NO_STORE, "content-type": "application/x-ndjson; charset=utf-8" } });
  };
}

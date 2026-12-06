// copied from sbc-firm-os/tests/integration/harness.ts (owner's own code, 2026-12-07)
/**
 * D-162: test-only (not on screen): the firm-os fake fetch. The first route that answers wins; anything else is a
 * 404; every call is recorded. Adapted: firm-os' `ServiceDeps`, settings and stores are not here (FINORCH tests
 * build `ConnectorDeps` themselves); the body of a call is kept as text or bytes.
 */
export interface Call {
  readonly url: string;
  readonly init: RequestInit;
  readonly body: string;
}
export type Route = (call: Call) => Response | undefined | Promise<Response | undefined>;

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

/** An injected fetch: the first route that answers wins; anything else is a 404. Every call is recorded. */
export function stubFetch(...routes: Route[]): { readonly fetchImpl: typeof fetch; readonly calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (input: unknown, init: RequestInit = {}) => {
    const url = String(input);
    const body = typeof init.body === "string" ? init.body : init.body instanceof Uint8Array ? Buffer.from(init.body).toString("utf8") : "";
    const call: Call = { url, init, body };
    calls.push(call);
    for (const route of routes) {
      const reply = await route(call);
      if (reply) return reply;
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

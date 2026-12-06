// copied from sbc-firm-os/tests/integration/harness.ts (owner's own code, 2026-12-07)
/**
 * Tests only: a fake fetch for connector tests (no network, no real account). Adapted from the firm-os harness:
 * `stubFetch` and `json` kept; the URL is parsed and the headers are a Headers object, so a test can check the host,
 * the path, the query and the token; a Buffer body is kept as latin1 text (multipart uploads).
 */

export interface Call {
  readonly method: string;
  readonly url: URL;
  readonly init: RequestInit;
  readonly headers: Headers;
  readonly body: string;
}
export type Route = (call: Call) => Response | undefined;

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

const bodyText = (b: RequestInit["body"]): string =>
  b === undefined || b === null ? "" : typeof b === "string" ? b : Buffer.isBuffer(b) ? b.toString("latin1") : String(b);

/** An injected fetch: the first route that answers wins; anything else is a 404. Every call is recorded. */
export function stubFetch(...routes: Route[]): { readonly fetch: typeof fetch; readonly calls: Call[] } {
  const calls: Call[] = [];
  const f = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const call: Call = { method: init.method ?? "GET", url: new URL(String(input)), init, headers: new Headers(init.headers), body: bodyText(init.body) };
    calls.push(call);
    for (const route of routes) {
      const reply = route(call);
      if (reply) return reply;
    }
    return new Response("{}", { status: 404 });
  };
  return { fetch: f as typeof fetch, calls };
}

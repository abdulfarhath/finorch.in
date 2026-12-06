// copied from vcfo-suite/src/lib/integrations/zoho/client.test.ts (owner's own code, 2026-12-07); vitest ported to
// node:test (vi.fn -> a call list); D-172 tests added at the end.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RateLimiter, ZohoApiError, ZohoClient } from "./client";

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function make(responses: Array<() => Response>, opts: Partial<ConstructorParameters<typeof ZohoClient>[0]> = {}) {
  const calls: Array<{ url: string; auth: string | null; org: string | null; method: string }> = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    calls.push({ url: String(url), auth: h.get("authorization"), org: h.get("x-com-zoho-invoice-organizationid"), method: init?.method ?? "GET" });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    return next();
  }) as typeof fetch;
  const tokenCalls: (boolean | undefined)[] = [];
  const tokens = async (force?: boolean) => { tokenCalls.push(force); return force ? "fresh" : "stale"; };
  const sleeps: number[] = [];
  const sleep = async (ms: number) => { sleeps.push(ms); };
  const client = new ZohoClient({ baseUrl: "https://www.zohoapis.in/books/v3", orgId: "123", orgParam: "query", getAccessToken: tokens, fetchImpl, sleep, limiter: new RateLimiter(1000), ...opts });
  return { client, calls, tokenCalls, sleeps };
}

describe("ZohoClient", () => {
  it("sends the org id and the Zoho token header", async () => {
    const { client, calls } = make([() => reply(200, { code: 0, organizations: [] })]);
    await client.get("/organizations");
    assert.equal(calls[0]!.url, "https://www.zohoapis.in/books/v3/organizations?organization_id=123");
    assert.equal(calls[0]!.auth, "Zoho-oauthtoken stale");
  });

  it("puts the Invoice org in a header", async () => {
    const { client, calls } = make([() => reply(200, { code: 0 })], { baseUrl: "https://www.zohoapis.in/invoice/v3", orgParam: "header" });
    await client.get("/invoices");
    assert.ok(!calls[0]!.url.includes("organization_id"));
    assert.equal(calls[0]!.org, "123");
  });

  it("refreshes the token once on 401 and retries", async () => {
    const { client, calls, tokenCalls } = make([() => reply(401, { code: 57, message: "expired" }), () => reply(200, { code: 0, ok: 1 })]);
    const r = await client.get<{ ok: number }>("/x");
    assert.equal(r.ok, 1);
    assert.equal(tokenCalls.at(-1), true);
    assert.equal(calls[1]!.auth, "Zoho-oauthtoken fresh");
  });

  it("gives up after a second 401", async () => {
    const { client } = make([() => reply(401, { message: "no" }), () => reply(401, { message: "still no" })]);
    await assert.rejects(client.get("/x"), (e) => e instanceof ZohoApiError);
  });

  it("backs off on 429, honouring Retry-After, then succeeds", async () => {
    const { client, sleeps } = make([() => reply(429, {}, { "retry-after": "3" }), () => reply(429, {}), () => reply(200, { code: 0, ok: 1 })]);
    const r = await client.get<{ ok: number }>("/x");
    assert.equal(r.ok, 1);
    assert.deepEqual(sleeps, [3000, 2000]);
  });

  it("stops retrying 429 after maxRetries", async () => {
    const { client } = make([() => reply(429, {}), () => reply(429, {}), () => reply(429, { message: "slow down" })], { maxRetries: 2 });
    await assert.rejects(client.get("/x"), (e) => e instanceof ZohoApiError && e.status === 429);
  });

  it("treats a non-zero code in a 200 as an error", async () => {
    const { client } = make([() => reply(200, { code: 1002, message: "Organization does not exist" })]);
    await assert.rejects(client.get("/x"), (e) => e instanceof ZohoApiError && e.code === 1002);
  });

  it("pages Books lists until has_more_page is false", async () => {
    const { client, calls } = make([
      () => reply(200, { code: 0, contacts: [{ id: 1 }, { id: 2 }], page_context: { has_more_page: true } }),
      () => reply(200, { code: 0, contacts: [{ id: 3 }], page_context: { has_more_page: false } }),
    ]);
    const all = await client.all<{ id: number }>("/contacts", "contacts");
    assert.deepEqual(all.map((c) => c.id), [1, 2, 3]);
    assert.ok(calls[1]!.url.includes("page=2"));
    assert.ok(calls[1]!.url.includes("per_page=200"));
  });

  it("pages CRM lists with the next page token", async () => {
    const { client, calls } = make(
      [
        () => reply(200, { data: [{ id: "a" }], info: { more_records: true, next_page_token: "tok2" } }),
        () => reply(200, { data: [{ id: "b" }], info: { more_records: false } }),
      ],
      { baseUrl: "https://www.zohoapis.in/crm/v8", orgParam: null },
    );
    const out: string[] = [];
    for await (const page of client.crmPages<{ id: string }>("/Accounts", { fields: "Account_Name" })) out.push(...page.map((p) => p.id));
    assert.deepEqual(out, ["a", "b"]);
    assert.ok(calls[1]!.url.includes("page_token=tok2"));
  });
});

describe("RateLimiter", () => {
  it("waits when a key has used its minute", async () => {
    let t = 0;
    const waits: number[] = [];
    const limiter = new RateLimiter(2, () => t, async (ms) => {
      waits.push(ms);
      t += ms;
    });
    await limiter.take("org");
    await limiter.take("org");
    await limiter.take("org");
    assert.equal(waits.length, 1);
    assert.ok(waits[0]! >= 60_000);
    await limiter.take("other");
    assert.equal(waits.length, 1);
  });
});

describe("ZohoClient in FINORCH (D-172)", () => {
  it("an empty token sends no Authorization header (ctx.authFetch adds it), and every call is a GET", async () => {
    const { client, calls } = make([() => reply(200, { code: 0 })], { getAccessToken: async () => "" });
    await client.get("/organizations");
    assert.equal(calls[0]!.auth, null);
    assert.equal(calls[0]!.method, "GET");
  });

  it("refreshOn401: false: a 401 is an error at once (the caller's fetch refreshed already)", async () => {
    const { client, calls } = make([() => reply(401, { code: 57 }), () => reply(200, { code: 0 })], { refreshOn401: false });
    await assert.rejects(client.get("/x"), (e) => e instanceof ZohoApiError && e.status === 401);
    assert.equal(calls.length, 1);
  });

  it("backoffMs sets the 429 wait", async () => {
    const { client, sleeps } = make([() => reply(429, {}, { "retry-after": "30" }), () => reply(200, { code: 0 })], { backoffMs: (ra) => Math.min(10_000, Number(ra) * 1000) });
    await client.get("/x");
    assert.deepEqual(sleeps, [10_000]);
  });

  it("an error message never holds Zoho's own text (it can quote a value, R2)", async () => {
    const { client } = make([() => reply(400, { code: 1001, message: "Customer Acme Traders has GSTIN 27AAACA1234A1Z5" })]);
    await assert.rejects(client.get("/x"), (e) => e instanceof ZohoApiError && e.message === "zoho_400_1001" && e.code === 1001);
    const { client: c2 } = make([() => reply(200, { code: 1002, message: "Organization Acme does not exist" })]);
    await assert.rejects(c2.get("/x"), (e) => e instanceof ZohoApiError && e.message === "zoho_code_1002");
  });
});

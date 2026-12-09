/** Feature #12 review M2: a manager's answer is bounded in time (headers AND body) and in size. */
import assert from "node:assert/strict";
import test from "node:test";
import { PM_BODY_MAX, pmGetJson } from "./http";
import { PmError } from "./types";

const why = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return e instanceof PmError ? e.why : `other: ${String(e)}`; } };
const f = (body: BodyInit | null, init: ResponseInit = {}) => (async () => new Response(body, init)) as unknown as typeof fetch;

test("pm http: a normal JSON answer is read", async () => {
  assert.deepEqual(await pmGetJson("https://x.test/a", {}, { fetch: f('{"a":1}') }), { a: 1 });
});

test("pm http: a body over the cap is refused (declared or streamed)", async () => {
  assert.equal(await why(pmGetJson("https://x.test/a", {}, { fetch: f("{}", { headers: { "content-length": String(PM_BODY_MAX + 1) } }) })), "bad_answer");
  const big = new ReadableStream<Uint8Array>({
    pull(c) { c.enqueue(new Uint8Array(512 * 1024)); }, // never ends: only the cap stops it
  });
  assert.equal(await why(pmGetJson("https://x.test/a", {}, { fetch: f(big) })), "bad_answer");
});

test("pm http: a body that trickles past the timeout is cut off", async () => {
  const slow = (async (_u: unknown, init: RequestInit = {}) => new Response(new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode('{"a":'));
      init.signal?.addEventListener("abort", () => c.error(new Error("aborted")));
    },
  }))) as unknown as typeof fetch;
  const t0 = Date.now();
  assert.equal(await why(pmGetJson("https://x.test/a", {}, { fetch: slow, timeoutMs: 50 })), "unreachable");
  assert.ok(Date.now() - t0 < 2000);
});

test("pm http: a passed deadline stops the next call before it starts", async () => {
  let called = false;
  const g = (async () => { called = true; return new Response("{}"); }) as unknown as typeof fetch;
  assert.equal(await why(pmGetJson("https://x.test/a", {}, { fetch: g, deadline: Date.now() - 1 })), "unreachable");
  assert.equal(called, false);
});

test("pm http: status codes map to code words; redirects are errors", async () => {
  let seen: RequestInit | undefined;
  const g = (async (_u: unknown, init?: RequestInit) => { seen = init; return new Response("{}", { status: 401 }); }) as unknown as typeof fetch;
  assert.equal(await why(pmGetJson("https://x.test/a", {}, { fetch: g })), "unauthorized");
  assert.equal(seen?.redirect, "error");
  assert.equal(await why(pmGetJson("https://x.test/a", {}, { fetch: f("{}", { status: 404 }) }, "not_found")), "not_found");
  assert.equal(await why(pmGetJson("https://x.test/a", {}, { fetch: f("{}", { status: 503 }) })), "unreachable");
});

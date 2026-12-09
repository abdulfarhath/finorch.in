/** @finorch/sdk: client tests with an injected fetch and sleep (no network). */
import test from "node:test";
import assert from "node:assert/strict";
import { FinorchClient, FinorchApiError, FinorchNetworkError } from "./index.ts";

const RUN = { id: "11111111-1111-4111-8111-111111111111", kind: "skill", skill_id: null, workflow_id: null, status: "queued", needs_owner: null, mode: "free", created_at: "t", ended_at: null, browser: "server" };
const json = (status: number, body: unknown, h: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...h } });
const err = (status: number, code: string, h: Record<string, string> = {}) => json(status, { error: { code, message: `m-${code}` } }, h);

interface Call { url: string; init: RequestInit }
function mk(responses: (Response | Error | ((init: RequestInit) => Promise<Response>))[]) {
  const calls: Call[] = [];
  const delays: number[] = [];
  let i = 0;
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses[Math.min(i++, responses.length - 1)]!;
    if (r instanceof Error) throw r;
    return typeof r === "function" ? r(init) : r.clone();
  }) as unknown as typeof fetch;
  const client = new FinorchClient({
    apiKey: "fo_abcdefgh_" + "x".repeat(43), baseUrl: "https://app.example.com/", fetch: fetchFn,
    sleep: async (ms) => { delays.push(ms); }, random: () => 1, timeoutMs: 50,
  });
  return { client, calls, delays };
}
const hdr = (c: Call, k: string) => (c.init.headers as Record<string, string>)[k];

test("sends bearer auth and builds the /api/v1 url", async () => {
  const { client, calls } = mk([json(200, { data: [] })]);
  assert.deepEqual(await client.listSkills(), []);
  assert.equal(calls[0]!.url, "https://app.example.com/api/v1/skills");
  assert.match(hdr(calls[0]!, "authorization")!, /^Bearer fo_abcdefgh_/);
});

test("retries 503 then succeeds with the SAME idempotency key", async () => {
  const { client, calls, delays } = mk([err(503, "internal"), err(502, "internal"), json(201, RUN)]);
  const run = await client.startRun({ skillId: "a" });
  assert.equal(run.id, RUN.id);
  assert.equal(calls.length, 3);
  const keys = new Set(calls.map((c) => hdr(c, "idempotency-key")));
  assert.equal(keys.size, 1);
  assert.ok([...keys][0]!.length >= 8);
  assert.deepEqual(delays, [500, 1000]); // random=1: full cap of each step
});

test("caller idempotency key is used", async () => {
  const { client, calls } = mk([json(201, RUN)]);
  await client.startRun({ workflowId: "w" }, { idempotencyKey: "my-key-12345" });
  assert.equal(hdr(calls[0]!, "idempotency-key"), "my-key-12345");
});

test("never retries 400 401 403 404 409 422", async () => {
  for (const [s, code] of [[400, "bad_request"], [401, "unauthorized"], [403, "forbidden_scope"], [404, "not_found"], [409, "conflict"], [422, "bad_request"]] as const) {
    const { client, calls, delays } = mk([err(s, code), json(200, RUN)]);
    await assert.rejects(client.getRun("x"), (e: unknown) => e instanceof FinorchApiError && e.status === s && e.code === code && e.message === `m-${code}`);
    assert.equal(calls.length, 1);
    assert.equal(delays.length, 0);
  }
});

test("429 honours retry-after", async () => {
  const { client, calls, delays } = mk([err(429, "rate_limited", { "retry-after": "7" }), json(200, { run: RUN, steps: [] })]);
  await client.getRun("x");
  assert.equal(calls.length, 2);
  assert.deepEqual(delays, [7000]);
});

test("gives up after maxRetries and throws the last api error with request id", async () => {
  const { client, calls } = mk([err(500, "internal", { "x-request-id": "req_1" })]);
  await assert.rejects(client.listSkills(), (e: unknown) => e instanceof FinorchApiError && e.status === 500 && e.requestId === "req_1");
  assert.equal(calls.length, 4);
});

test("network error is retried then thrown", async () => {
  const { client, calls } = mk([new TypeError("fetch failed")]);
  await assert.rejects(client.listSkills(), (e: unknown) => e instanceof FinorchNetworkError && !e.timedOut);
  assert.equal(calls.length, 4);
});

test("timeout aborts the request", async () => {
  const hang = (init: RequestInit) => new Promise<Response>((_, rej) => init.signal!.addEventListener("abort", () => rej(new Error("aborted"))));
  const calls: number[] = [];
  const client = new FinorchClient({
    apiKey: "k", baseUrl: "https://x", maxRetries: 0, timeoutMs: 20, sleep: async () => {},
    fetch: ((_u: string, init: RequestInit) => { calls.push(1); return hang(init); }) as unknown as typeof fetch,
  });
  await assert.rejects(client.listSkills(), (e: unknown) => e instanceof FinorchNetworkError && e.timedOut);
});

test("non-json error body still gives an api error", async () => {
  const { client } = mk([new Response("bad gateway html", { status: 404 })]);
  await assert.rejects(client.getRun("x"), (e: unknown) => e instanceof FinorchApiError && e.status === 404 && e.code === "internal");
});

test("startRun maps camelCase to snake_case body", async () => {
  const { client, calls } = mk([json(201, RUN)]);
  await client.startRun({ skillId: "s1", values: { "session.pan": "v" } });
  assert.deepEqual(JSON.parse(calls[0]!.init.body as string), { skill_id: "s1", values: { "session.pan": "v" } });
  assert.equal(calls[0]!.init.method, "POST");
  assert.equal(calls[0]!.url, "https://app.example.com/api/v1/runs");
  await client.startRun({ workflowId: "w1" });
  assert.deepEqual(JSON.parse(calls[1]!.init.body as string), { workflow_id: "w1" });
  assert.throws(() => client.startRun({}), /exactly one/);
  assert.throws(() => client.startRun({ skillId: "a", workflowId: "b" }), /exactly one/);
});

test("cancelRun posts with an idempotency key", async () => {
  const { client, calls } = mk([json(200, { ...RUN, status: "canceled" })]);
  const r = await client.cancelRun("abc");
  assert.equal(r.status, "canceled");
  assert.equal(calls[0]!.url, "https://app.example.com/api/v1/runs/abc/cancel");
  assert.ok(hdr(calls[0]!, "idempotency-key"));
});

test("listRunFiles and downloadRunFile", async () => {
  const { client, calls } = mk([
    json(200, { data: [{ id: "f1", kind: "receipt", name: "r.pdf", created_at: "t" }] }),
    new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "application/pdf", "content-disposition": 'attachment; filename="r.pdf"' } }),
    new Response(new Uint8Array([9]), { status: 200 }),
  ]);
  assert.equal((await client.listRunFiles("r1"))[0]!.name, "r.pdf");
  const f = await client.downloadRunFile("r1", "f1");
  assert.deepEqual([...f.bytes], [1, 2, 3]);
  assert.equal(f.contentType, "application/pdf");
  assert.equal(f.fileName, "r.pdf");
  assert.equal(calls[1]!.url, "https://app.example.com/api/v1/runs/r1/files/f1");
  const g = await client.downloadRunFile("r1", "f2");
  assert.equal(g.fileName, null);
  assert.equal(g.contentType, "application/octet-stream");
});

test("waitForRun stops on needs_owner and polls on running", async () => {
  const d = (status: string) => json(200, { run: { ...RUN, status, needs_owner: status === "needs_owner" ? { kind: "PAYMENT", opened_at: "t" } : null }, steps: [] });
  const { client, calls, delays } = mk([d("queued"), d("running"), d("needs_owner"), d("done")]);
  const r = await client.waitForRun("r1", { intervalMs: 100 });
  assert.equal(r.run.status, "needs_owner");
  assert.equal(r.run.needs_owner?.kind, "PAYMENT");
  assert.equal(calls.length, 3);
  assert.deepEqual(delays, [100, 100]);
});

test("waitForRun times out and honours until", async () => {
  const d = (status: string) => json(200, { run: { ...RUN, status }, steps: [] });
  const a = mk([d("running")]);
  await assert.rejects(a.client.waitForRun("r", { intervalMs: 10, timeoutMs: 25 }), /still running/);
  const b = mk([d("running"), d("paused")]);
  assert.equal((await b.client.waitForRun("r", { until: ["paused"] })).run.status, "paused");
});

test("api key never appears in errors", async () => {
  const { client } = mk([err(401, "unauthorized")]);
  try { await client.listSkills(); assert.fail("no throw"); } catch (e) {
    assert.ok(!JSON.stringify(e).includes("xxxx") && !(e as Error).message.includes("xxxx"));
  }
});

test("download timeout also covers reading the body", async () => {
  const stalled = (init: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(new Uint8Array([1])); init.signal!.addEventListener("abort", () => c.error(new Error("aborted"))); }, // never closes
    });
    return Promise.resolve(new Response(body, { status: 200 }));
  };
  const client = new FinorchClient({
    apiKey: "k", baseUrl: "https://x", maxRetries: 0, timeoutMs: 30, sleep: async () => {},
    fetch: ((_u: string, init: RequestInit) => stalled(init)) as unknown as typeof fetch,
  });
  await assert.rejects(client.downloadRunFile("r", "f"), (e: unknown) => e instanceof FinorchNetworkError && e.timedOut);
});

test("D-integ-api: waitForRun on a government run that ended before the owner's Submit stops at needs_owner SUBMIT, never done", async () => {
  const gov = { run: { ...RUN, status: "needs_owner", mode: "prepare", ended_at: "t", needs_owner: { kind: "SUBMIT", opened_at: "t" } }, steps: [] };
  const a = mk([json(200, gov)]);
  const r = await a.client.waitForRun("r1");
  assert.equal(r.run.status, "needs_owner");
  assert.equal(r.run.needs_owner?.kind, "SUBMIT");
  // Waiting for done only: the server keeps answering needs_owner, so the wait times out instead of reporting done.
  const b = mk([json(200, gov)]);
  await assert.rejects(b.client.waitForRun("r1", { until: ["done"], intervalMs: 10, timeoutMs: 25 }), /still needs_owner/);
});

test("D-integ-api: a workflow run comes back in the run shape", async () => {
  const wf = { ...RUN, id: "22222222-2222-4222-8222-222222222222", kind: "workflow", workflow_id: "33333333-3333-4333-8333-333333333333", mode: "workflow", status: "running" };
  const { client, calls } = mk([json(201, wf)]);
  const r = await client.startRun({ workflowId: wf.workflow_id, values: { pan: "v" } });
  assert.equal(r.kind, "workflow");
  assert.equal(r.workflow_id, wf.workflow_id);
  assert.deepEqual(JSON.parse(calls[0]!.init.body as string), { workflow_id: wf.workflow_id, values: { pan: "v" } });
});

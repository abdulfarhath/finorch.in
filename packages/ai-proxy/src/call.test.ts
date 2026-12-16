import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Message } from "@anthropic-ai/sdk/resources/messages";
import { z } from "zod";
import { APIError } from "@anthropic-ai/sdk";
import { AiError, call, isNoCredit, logNoCredit, NO_CREDIT_LOG_MS, QUALITY_RUN_TOKEN_CAP, requestTuning, setModelTransport } from "./call.ts";

afterEach(() => setModelTransport(null));

/** A fake tx: ai_usage rows given, one user, inserts counted. */
const fakeTx = (used: number) => {
  const rows = used ? [{ purpose: "explore", inputT: used, outputT: 0, cacheReadT: 0, cacheWriteT: 0 }] : [];
  return {
    query: {
      aiUsage: { findMany: async () => rows },
      aiModels: { findFirst: async () => ({ modelId: "small-x" }) },
      users: { findFirst: async () => ({ settings: { monthlyTokenLimit: 1e12 } }) },
      apiKeys: { findFirst: async () => undefined }, // no spare key
    },
    execute: async () => undefined,
    insert: () => ({ values: async () => undefined }),
  } as never;
};
const reply = (): Message => ({
  id: "m", type: "message", role: "assistant", model: "x", stop_reason: "tool_use", stop_sequence: null,
  content: [{ type: "tool_use", id: "t", name: "effect_check", input: { happened: "yes", reason: "ok" } }],
  usage: { input_tokens: 1, output_tokens: 1 },
} as unknown as Message);
const schema = z.object({ happened: z.enum(["yes", "no", "unsure"]), reason: z.string() });
const ctx = (used: number) => ({ tx: fakeTx(used), userId: "u", runId: "r" });
const req = (model?: string) => ({ purpose: "explore" as const, prompt: "check" as const, vars: { intent: "i", done: "d", snapshot: "s" }, schema, ...(model ? { model } : {}) });

test("M3: quality request shape (model set): explicit effort, roomy max_tokens, no thinking field, tool auto", async () => {
  let seen: Record<string, unknown> = {};
  setModelTransport(async ({ params }) => { seen = params as never; return reply(); });
  await call(req("claude-opus-5-5"), ctx(0));
  assert.deepEqual((seen.output_config as { effort: string }).effort, "high");
  assert.ok((seen.max_tokens as number) >= 8000);
  assert.equal("thinking" in seen, false);
  assert.equal((seen.tool_choice as { type: string }).type, "auto");
});

test("M3: OFF shape (no model): today's values exactly", async () => {
  let seen: Record<string, unknown> = {};
  setModelTransport(async ({ params }) => { seen = params as never; return reply(); });
  await call(req(), ctx(0));
  assert.equal(seen.max_tokens, 400);
  assert.equal("output_config" in seen, false);
  assert.deepEqual(requestTuning("explorer", { quality: false }), { max_tokens: 600, effort: "low" });
  assert.deepEqual(requestTuning("explorer", { quality: false, effortRejected: true }), { max_tokens: 600, effort: undefined });
});

test("FAST-LEARN C7: a request's own effort (a routine explorer step: low) beats the prompt's default, with or without quality", () => {
  assert.equal(requestTuning("explorer", { quality: true }).effort, "medium");
  assert.equal(requestTuning("explorer", { quality: true, effort: "low" }).effort, "low");
  assert.equal(requestTuning("explorer", { quality: true, effort: "low" }).max_tokens, 8000);
  assert.equal(requestTuning("explorer", { quality: false, effort: "medium" }).effort, "medium");
  assert.equal(requestTuning("explorer", { quality: true, effort: "low", effortRejected: true }).effort, undefined, "an API that refuses the option gets none");
});

test("FAST-LEARN C7: call() sends the effort the caller asked for", async () => {
  let seen: { output_config?: { effort?: string } } = {};
  setModelTransport(async ({ params }) => { seen = params as never; return reply(); });
  await call({ ...req("claude-sonnet-5-5"), effort: "low" as const }, ctx(0));
  assert.equal(seen.output_config?.effort, "low");
  await call(req("claude-sonnet-5-5"), ctx(0));
  assert.equal(seen.output_config?.effort, "high", "no request effort: the prompt's own (quality: check = high)");
});

test("M3: every prompt gets at least 8000 tokens and an effort in quality mode", () => {
  for (const p of ["brain", "plan", "check", "confirm", "explorer", "route-skill", "order-values"] as const) {
    const t = requestTuning(p, { quality: true });
    assert.ok(t.max_tokens >= 8000 && t.effort, p);
  }
});

test("M2: a quality call is not stopped by the 30k default run cap; the default cap is finite; OFF keeps 30k", async () => {
  setModelTransport(async () => reply());
  await call(req("claude-opus-5-5"), ctx(100_000)); // above 30k: fine in quality mode
  await assert.rejects(call(req("claude-opus-5-5"), ctx(QUALITY_RUN_TOKEN_CAP)), { code: "cap_run" });
  await assert.rejects(call(req(), ctx(31_000)), { code: "cap_run" });
});

// D-r15 (live run 14): "Your credit balance is too low to access the Anthropic API" came back as HTTP 400 and was shown as
// "[UNKNOWN] The AI service refused the request. Try again later." It is its own code, never retried.
const CREDIT_MSG = "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.";
const creditError = () => APIError.generate(400, { type: "error", error: { type: "invalid_request_error", message: CREDIT_MSG } }, CREDIT_MSG, new Headers());

test("D-r15: isNoCredit: 400 invalid_request_error naming the credit balance (any case), or 402; nothing else", () => {
  assert.equal(isNoCredit(400, "invalid_request_error", CREDIT_MSG), true);
  assert.equal(isNoCredit(400, "invalid_request_error", "your CREDIT BALANCE is too low"), true);
  assert.equal(isNoCredit(400, null, "400 credit balance is too low"), true, "an adapter error with no type");
  assert.equal(isNoCredit(402, null, "Payment Required"), true);
  assert.equal(isNoCredit(400, "invalid_request_error", "output_config effort is not supported"), false);
  assert.equal(isNoCredit(400, "authentication_error", CREDIT_MSG), false, "another type is not this case");
  assert.equal(isNoCredit(401, "authentication_error", "invalid x-api-key"), false);
  assert.equal(isNoCredit(429, "rate_limit_error", CREDIT_MSG), false);
  assert.equal(isNoCredit(undefined, null, CREDIT_MSG), false, "no answer is not no credit");
});

test("D-r15: call() maps the credit answer to no_credit after ONE request (no HTTP retry, no schema retry, no effort retry)", async () => {
  let n = 0;
  setModelTransport(async () => { n++; throw creditError(); });
  const err = console.error;
  console.error = () => {};
  try {
    await assert.rejects(call(req("claude-opus-5-5"), ctx(0)), (e: AiError) => e instanceof AiError && e.code === "no_credit");
    assert.equal(n, 1);
    n = 0;
    await assert.rejects(call(req(), ctx(0)), { code: "no_credit" }); // the small path too
    assert.equal(n, 1);
  } finally { console.error = err; }
});

test("D-r15: a 402 is no_credit too; another 400 stays api_rejected", async () => {
  const err = console.error;
  console.error = () => {};
  try {
    setModelTransport(async () => { throw APIError.generate(402, { type: "error", error: { type: "billing_error", message: "Payment Required" } }, "Payment Required", new Headers()); });
    await assert.rejects(call(req(), ctx(0)), { code: "no_credit" });
    setModelTransport(async () => { throw APIError.generate(400, { type: "error", error: { type: "invalid_request_error", message: "messages: bad" } }, "messages: bad", new Headers()); });
    await assert.rejects(call(req(), ctx(0)), { code: "api_rejected" });
  } finally { console.error = err; }
});

test("D-r15: the no-credit server line: at most once a minute, scrubbed (no key, no request body, no API message)", () => {
  const lines: string[] = [];
  const err = console.error;
  console.error = (...a: unknown[]) => { lines.push(a.map(String).join(" ")); };
  try {
    const t0 = 1e15; // far from any earlier line of this process
    assert.equal(logNoCredit("chat", "claude-opus-5-5", 400, "anthropic", t0), true);
    assert.equal(logNoCredit("route", "claude-opus-5-5", 400, "anthropic", t0 + 1_000), false);
    assert.equal(logNoCredit("route", "claude-opus-5-5", 400, "anthropic", t0 + NO_CREDIT_LOG_MS - 1), false);
    assert.equal(logNoCredit("explore", "claude-opus-5-5", 400, "anthropic", t0 + NO_CREDIT_LOG_MS), true);
    assert.equal(lines.length, 2);
    assert.match(lines[1]!, /no_credit/);
    assert.match(lines[1]!, /"notLogged":2/);
    for (const l of lines) assert.doesNotMatch(l, /sk-ant|Plans & Billing|messages/i);
  } finally { console.error = err; }
});

// ── D-research1: the one web-search request of the research prompt ─────────────────────────────────────────────────
const zResearch = z.object({ found: z.enum(["yes", "no"]), steps: z.array(z.string()), sources: z.array(z.string()) });
const researchReq = { purpose: "explore" as const, prompt: "research" as const, vars: { host: "web.example.test", task: "send {message} to {contact}" }, schema: zResearch, model: "claude-opus-5-5", webSearch: { maxUses: 4, timeoutMs: 200 } };
const researchReply = (input: unknown, extra: unknown[] = []): Message => ({
  id: "m", type: "message", role: "assistant", model: "x", stop_reason: "tool_use", stop_sequence: null,
  content: [...extra, { type: "tool_use", id: "t", name: "research_plan", input }],
  usage: { input_tokens: 1, output_tokens: 1, server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 } },
} as unknown as Message);

test("D-research1: the web search tool goes after the prompt's own tool, tool choice auto, the results' addresses come back", async () => {
  let seen: { tools?: { name: string; type?: string; max_uses?: number }[]; tool_choice?: { type: string } } = {};
  setModelTransport(async ({ params }) => {
    seen = params as never;
    return researchReply({ found: "yes", steps: ["Open the chat"], sources: ["https://help.example.test/a"] }, [
      { type: "text", text: "Searching." },
      { type: "web_search_tool_result", tool_use_id: "s1", content: [{ type: "web_search_result", url: "https://help.example.test/a", title: "A", encrypted_content: "x", page_age: null }] },
    ]);
  });
  const r = await call(researchReq, ctx(0));
  assert.equal(seen.tools?.[0]?.name, "research_plan");
  assert.deepEqual(seen.tools?.[1], { type: "web_search_20260318", name: "web_search", max_uses: 4 });
  assert.equal(seen.tool_choice?.type, "auto");
  assert.deepEqual(r.searched, { urls: ["https://help.example.test/a"], requests: 2 });
  assert.deepEqual(r.output.steps, ["Open the chat"]);
});

test("D-research1: a web-search call is ONE request: no schema retry, no HTTP retry, a slow answer ends as api", async () => {
  let n = 0;
  setModelTransport(async () => { n++; return researchReply({ found: "maybe" }); });
  await assert.rejects(call(researchReq, ctx(0)), { code: "invalid_output" });
  assert.equal(n, 1, "no schema retry");
  n = 0;
  setModelTransport(async () => { n++; throw new APIError(529, { error: { type: "overloaded_error", message: "busy" } }, "busy", new Headers()); });
  await assert.rejects(call(researchReq, ctx(0)), { code: "api" });
  assert.equal(n, 1, "no HTTP retry");
  setModelTransport(() => new Promise(() => undefined)); // never answers
  const t0 = Date.now();
  await assert.rejects(call(researchReq, ctx(0)), { code: "api" });
  assert.ok(Date.now() - t0 < 2_000, "gave up at the timeout");
});

test("D-research1: a call without webSearch sends no search tool (today's request)", async () => {
  let seen: { tools?: unknown[] } = {};
  setModelTransport(async ({ params }) => { seen = params as never; return reply(); });
  const r = await call(req("claude-opus-5-5"), ctx(0));
  assert.equal(seen.tools?.length, 1);
  assert.equal(r.searched, undefined);
});

/**
 * D-provider1: provider adapters with fetch mocked (no network, no real keys). Request shape, answer parsing, usage,
 * errors, the key tests, and call() end to end on OpenAI / Gemini / OpenAI-compatible (caps, schema retry, ai_usage row).
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { afterEach, test } from "node:test";
import type { MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages";
import { z } from "zod";
import { AiError, call } from "./call.ts";
import { decodeCallId, encodeCallId, fromGeminiResponse, toGeminiRequest, toGeminiSchema } from "./gemini.ts";
import { maskKey, sealApiKey, testApiKey, testStoredApiKey } from "./keys.ts";
import { fromChatResponse, toChatRequest } from "./openai.ts";
import { MIN_OUTPUT_TOKENS, ProviderError, sendToProvider, testProviderKey } from "./providers.ts";

process.env.KEY_PROVIDER = "local";
process.env.LOCAL_MASTER_KEY = randomBytes(32).toString("base64");
const KEY = `test-key-${"x".repeat(20)}WXYZ`; // a fake key: never a real one

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

type Seen = { url: string; init: RequestInit; body: Record<string, unknown> };
/** fetch answers in order; every request is recorded. */
const mockFetch = (...answers: (Record<string, unknown> | { status: number; body: unknown; headers?: Record<string, string> } | Error)[]) => {
  const seen: Seen[] = [];
  globalThis.fetch = (async (url: string | URL, init: RequestInit = {}) => {
    seen.push({ url: String(url), init, body: init.body ? JSON.parse(String(init.body)) : {} });
    const a = answers.shift();
    if (!a) throw new Error("no more mocked answers");
    if (a instanceof Error) throw a;
    const r = "status" in a && typeof a.status === "number" ? a as { status: number; body: unknown; headers?: Record<string, string> } : { status: 200, body: a };
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json", ...(r.headers ?? {}) } });
  }) as typeof fetch;
  return seen;
};

const TOOL = { name: "effect_check", description: "Say if it happened.", input_schema: {
  type: "object", additionalProperties: false, required: ["happened", "reason"],
  properties: { happened: { enum: ["yes", "no", "unsure"] }, reason: { type: "string", maxLength: 200 } },
} };
const params = (over: Partial<MessageCreateParamsNonStreaming> = {}): MessageCreateParamsNonStreaming => ({
  model: "m-large", max_tokens: 400, system: [{ type: "text", text: "You check.", cache_control: { type: "ephemeral" } }],
  tools: [TOOL as never], tool_choice: { type: "tool", name: "effect_check", disable_parallel_tool_use: true },
  messages: [{ role: "user", content: [{ type: "text", text: "Did it happen?" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }] }],
  output_config: { effort: "high" },
  ...over,
} as MessageCreateParamsNonStreaming);

// ── OpenAI Chat Completions ─────────────────────────────────────────────────

test("openai: request shape: system, image as data URL, forced function, one call, max_completion_tokens floor, no effort", () => {
  const b = toChatRequest(params(), "openai");
  assert.deepEqual(b.messages, [
    { role: "system", content: "You check." },
    { role: "user", content: [{ type: "text", text: "Did it happen?" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] },
  ]);
  assert.deepEqual(b.tools, [{ type: "function", function: { name: "effect_check", description: "Say if it happened.", parameters: TOOL.input_schema } }]);
  assert.deepEqual(b.tool_choice, { type: "function", function: { name: "effect_check" } });
  assert.equal(b.parallel_tool_calls, false);
  assert.equal(b.max_completion_tokens, MIN_OUTPUT_TOKENS);
  assert.equal("max_tokens" in b, false);
  assert.equal(JSON.stringify(b).includes("cache_control") || JSON.stringify(b).includes("effort"), false);
});

test("openai-compatible / OpenRouter: max_tokens; a generic server gets no parallel_tool_calls; auto stays auto", () => {
  const c = toChatRequest(params({ tool_choice: { type: "auto" }, max_tokens: 16_000 }), "openai_compat");
  assert.equal(c.max_tokens, 16_000);
  assert.equal(c.tool_choice, "auto");
  assert.equal("parallel_tool_calls" in c, false);
  assert.equal(toChatRequest(params(), "openrouter").parallel_tool_calls, false);
});

test("openai: a conversation: tool_use -> tool_calls, tool_result -> a tool message before the next user text", () => {
  const b = toChatRequest(params({ messages: [
    { role: "user", content: "start" },
    { role: "assistant", content: [{ type: "thinking", thinking: "x", signature: "s" }, { type: "tool_use", id: "c1", name: "effect_check", input: { happened: "no" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", is_error: true, content: "bad input" }, { type: "text", text: "page changed" }] },
  ] as never }), "openai");
  assert.deepEqual((b.messages as unknown[]).slice(1), [
    { role: "user", content: "start" },
    { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "effect_check", arguments: "{\"happened\":\"no\"}" } }] },
    { role: "tool", tool_call_id: "c1", content: "Error: bad input" },
    { role: "user", content: "page changed" },
  ]);
});

test("openai: answer -> Message: tool_use with parsed arguments, stop reason, usage with cached tokens", () => {
  const m = fromChatResponse({
    id: "chatcmpl-1", choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "call_9", type: "function", function: { name: "effect_check", arguments: "{\"happened\":\"yes\",\"reason\":\"ok\"}" } }] } }],
    usage: { prompt_tokens: 120, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 100 } },
  }, "m-large");
  assert.equal(m.stop_reason, "tool_use");
  assert.deepEqual(m.content, [{ type: "tool_use", id: "call_9", name: "effect_check", input: { happened: "yes", reason: "ok" } }]);
  assert.deepEqual(m.usage, { input_tokens: 20, output_tokens: 30, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 });
  const cut = fromChatResponse({ choices: [{ finish_reason: "length", message: { content: "" } }] }, "m");
  assert.equal(cut.stop_reason, "max_tokens");
  const bad = fromChatResponse({ choices: [{ finish_reason: "stop", message: { tool_calls: [{ id: "c", function: { name: "effect_check", arguments: "{oops" } }] } }] }, "m");
  assert.deepEqual((bad.content[0] as { input: unknown }).input, { invalid_json_arguments: true });
});

// ── Gemini generateContent ──────────────────────────────────────────────────

test("gemini: request shape: systemInstruction, inlineData, functionDeclarations, ANY with the one name, maxOutputTokens floor", () => {
  const b = toGeminiRequest(params());
  assert.deepEqual(b.systemInstruction, { parts: [{ text: "You check." }] });
  assert.deepEqual(b.contents, [{ role: "user", parts: [{ text: "Did it happen?" }, { inlineData: { mimeType: "image/png", data: "AAAA" } }] }]);
  assert.deepEqual(b.toolConfig, { functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["effect_check"] } });
  const decl = (b.tools as { functionDeclarations: { name: string; parameters: Record<string, unknown> }[] }[])[0]!.functionDeclarations[0]!;
  assert.equal(decl.name, "effect_check");
  assert.deepEqual(decl.parameters, {
    type: "OBJECT", required: ["happened", "reason"],
    properties: { happened: { type: "STRING", format: "enum", enum: ["yes", "no", "unsure"] }, reason: { type: "STRING" } },
  });
  assert.deepEqual(b.generationConfig, { maxOutputTokens: MIN_OUTPUT_TOKENS });
});

test("gemini: schema subset: $ref inlined, const -> enum, null types -> nullable, unknown keywords dropped", () => {
  const s = toGeminiSchema({
    $schema: "x", type: "object", definitions: { act: { type: "object", properties: { kind: { const: "CLICK" }, n: { type: ["integer", "null"], minimum: 0 } }, required: ["kind"], if: {}, then: {} } },
    properties: { acts: { type: "array", maxItems: 8, items: { $ref: "#/definitions/act" } }, any: { type: "object" }, flag: { const: true } },
    additionalProperties: false,
  });
  assert.deepEqual(s, {
    type: "OBJECT",
    properties: {
      acts: { type: "ARRAY", maxItems: 8, items: { type: "OBJECT", required: ["kind"], properties: { kind: { type: "STRING", format: "enum", enum: ["CLICK"] }, n: { type: "INTEGER", nullable: true, minimum: 0 } } } },
      any: { type: "STRING", description: "a JSON object, written as text" },
      flag: { type: "BOOLEAN", description: "must be true" },
    },
  });
});

test("gemini: a conversation keeps Gemini's call id and thought signature inside the tool_use id, and sends them back", () => {
  const msg = fromGeminiResponse({
    responseId: "r1",
    candidates: [{ finishReason: "STOP", content: { role: "model", parts: [
      { text: "thinking...", thought: true },
      { functionCall: { id: "fc-1", name: "effect_check", args: { happened: "no", reason: "r" } }, thoughtSignature: "c2lnbmF0dXJl+/=" },
    ] } }],
    usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10, thoughtsTokenCount: 5, cachedContentTokenCount: 20 },
  }, "g-large");
  assert.equal(msg.stop_reason, "tool_use");
  assert.equal(msg.content.length, 1, "the thought part is dropped");
  const use = msg.content[0] as { id: string; name: string; input: unknown };
  assert.match(use.id, /^gm_[A-Za-z0-9_-]+$/, "a plain id (base64url)");
  assert.deepEqual(decodeCallId(use.id), { id: "fc-1", sig: "c2lnbmF0dXJl+/=" });
  assert.deepEqual(msg.usage, { input_tokens: 30, output_tokens: 15, cache_read_input_tokens: 20, cache_creation_input_tokens: 0 });

  const next = toGeminiRequest(params({ messages: [
    { role: "user", content: "start" },
    { role: "assistant", content: msg.content as never },
    { role: "user", content: [{ type: "text", text: "now" }, { type: "tool_result", tool_use_id: use.id, content: "done" }] },
  ] as never }));
  assert.deepEqual((next.contents as unknown[]).slice(1), [
    { role: "model", parts: [{ functionCall: { id: "fc-1", name: "effect_check", args: { happened: "no", reason: "r" } }, thoughtSignature: "c2lnbmF0dXJl+/=" }] },
    { role: "user", parts: [{ functionResponse: { id: "fc-1", name: "effect_check", response: { result: "done" } } }, { text: "now" }] },
  ]);
  assert.equal(encodeCallId(undefined, undefined, 2), "gm_call_2");
  assert.deepEqual(decodeCallId("gm_call_2"), {});
});

test("gemini: MAX_TOKENS, a blocked prompt and a safety stop map to stop reasons", () => {
  assert.equal(fromGeminiResponse({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [] } }] }, "g").stop_reason, "max_tokens");
  assert.equal(fromGeminiResponse({ promptFeedback: { blockReason: "SAFETY" } }, "g").stop_reason, "refusal");
  assert.equal(fromGeminiResponse({ candidates: [{ finishReason: "SAFETY" }] }, "g").stop_reason, "refusal");
});

// ── HTTP: endpoints, headers, errors ────────────────────────────────────────

const target = (provider: "openai" | "gemini" | "openrouter" | "openai_compat", baseUrl?: string) =>
  ({ provider, apiKey: KEY, baseUrl: baseUrl ?? null, models: { small: "m-small", large: "m-large" } });

test("sendToProvider: each provider's URL and auth header; the key goes only in the header", async () => {
  const ok = { choices: [{ finish_reason: "stop", message: { content: "hi" } }] };
  const seen = mockFetch(ok, ok, ok, { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "hi" }] } }] });
  await sendToProvider(target("openai"), params());
  await sendToProvider(target("openrouter"), params());
  await sendToProvider(target("openai_compat", "https://llm.example.com/v1/"), params());
  await sendToProvider(target("gemini"), params({ model: "models/gemini-test" }));
  assert.deepEqual(seen.map((s) => s.url), [
    "https://api.openai.com/v1/chat/completions", "https://openrouter.ai/api/v1/chat/completions",
    "https://llm.example.com/v1/chat/completions", "https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent",
  ]);
  const h = seen.map((s) => s.init.headers as Record<string, string>);
  assert.equal(h[0]!.authorization, `Bearer ${KEY}`);
  assert.equal(h[3]!["x-goog-api-key"], KEY);
  assert.equal("authorization" in h[3]!, false);
  for (const s of seen) assert.equal(s.url.includes(KEY) || JSON.stringify(s.body).includes(KEY), false, "never in the URL or body");
});

test("sendToProvider: errors keep the status and the provider's short text; Gemini's bad key is a 401; no answer = no status", async () => {
  mockFetch({ status: 429, body: { error: { message: "slow down" } }, headers: { "retry-after": "2" } });
  await assert.rejects(sendToProvider(target("openai"), params()), (e: ProviderError) => e.status === 429 && e.message === "slow down" && e.headers?.get("retry-after") === "2");
  mockFetch({ status: 400, body: { error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } } });
  await assert.rejects(sendToProvider(target("gemini"), params()), (e: ProviderError) => e.status === 401);
  mockFetch({ error: { code: 502, message: "upstream failed" } });
  await assert.rejects(sendToProvider(target("openrouter"), params()), (e: ProviderError) => e.status === 502);
  mockFetch(new TypeError("fetch failed"));
  await assert.rejects(sendToProvider(target("openai"), params()), (e: ProviderError) => e.status === undefined);
});

test("openai-compatible: a local or http base URL is refused before any request", async () => {
  const seen = mockFetch();
  for (const u of ["http://llm.example.com/v1", "https://localhost/v1", "https://10.0.0.2/v1", "https://169.254.169.254"]) {
    await assert.rejects(sendToProvider(target("openai_compat", u), params()), (e: ProviderError) => e.status === 400);
    await assert.rejects(testProviderKey("openai_compat", KEY, u), ProviderError);
  }
  assert.equal(seen.length, 0);
});

test("key tests: the tiny no-token request per provider; 401/403 = refused, 404 / network = no answer", async () => {
  const seen = mockFetch({ data: [] }, { models: [] }, { data: {} }, { data: [] });
  assert.equal(await testApiKey(KEY, "openai"), true);
  assert.equal(await testApiKey(KEY, "gemini"), true);
  assert.equal(await testApiKey(KEY, "openrouter"), true);
  assert.equal(await testApiKey(KEY, "openai_compat", "https://llm.example.com/v1"), true);
  assert.deepEqual(seen.map((s) => `${s.init.method} ${s.url}`), [
    "GET https://api.openai.com/v1/models", "GET https://generativelanguage.googleapis.com/v1beta/models?pageSize=1",
    "GET https://openrouter.ai/api/v1/key", "GET https://llm.example.com/v1/models",
  ]);
  mockFetch({ status: 401, body: { error: { message: "Incorrect API key" } } }, { status: 403, body: {} }, { status: 400, body: { error: { message: "API key not valid", details: [{ reason: "API_KEY_INVALID" }] } } });
  assert.equal(await testApiKey(KEY, "openai"), false);
  assert.equal(await testApiKey(KEY, "openrouter"), false);
  assert.equal(await testApiKey(KEY, "gemini"), false);
  mockFetch({ status: 404, body: {} }, new TypeError("fetch failed"));
  await assert.rejects(testApiKey(KEY, "openai_compat", "https://llm.example.com/v1"), ProviderError);
  await assert.rejects(testApiKey(KEY, "openai"), ProviderError);
});

test("stored keys: sealed with the row id, tested per provider, shown as the last 4 only", async () => {
  const id = "0190a000-0000-7000-8000-0000000000aa";
  const sealed = await sealApiKey(id, KEY);
  assert.equal(sealed.keyLast4, "WXYZ");
  assert.equal(sealed.keyCiphertext.includes(KEY), false);
  assert.equal(maskKey(sealed.keyLast4), "…WXYZ");
  assert.equal(maskKey("ABCDEFGH"), "…EFGH");
  assert.equal((await sealApiKey(id, "short")).keyLast4, "", "a short value shows nothing");
  const seen = mockFetch({ data: [] });
  assert.equal(await testStoredApiKey({ id, keyCiphertext: sealed.keyCiphertext, provider: "openai" }), true);
  assert.equal((seen[0]!.init.headers as Record<string, string>).authorization, `Bearer ${KEY}`);
});

// ── call() end to end on another provider ───────────────────────────────────

const schema = z.object({ happened: z.enum(["yes", "no", "unsure"]), reason: z.string() });
const req = (model?: string) => ({ purpose: "explore" as const, prompt: "check" as const, vars: { intent: "i", done: "d", snapshot: "s" }, schema, ...(model ? { model } : {}) });

const providerTx = async (provider: string, opts: { baseUrl?: string; noKey?: boolean } = {}) => {
  const id = "0190a000-0000-7000-8000-0000000000bb";
  const sealed = await sealApiKey(id, KEY);
  const usage: Record<string, unknown>[] = [];
  const tx = {
    query: {
      aiUsage: { findMany: async () => [] },
      aiModels: { findFirst: async () => ({ modelId: "anthropic-small" }) },
      users: { findFirst: async () => ({ settings: { monthlyTokenLimit: 1e12, aiProvider: provider } }) },
      apiKeys: { findFirst: async () => (opts.noKey ? undefined : { id, keyCiphertext: sealed.keyCiphertext, baseUrl: opts.baseUrl ?? null, modelSmall: "p-small", modelLarge: "p-large" }) },
    },
    execute: async () => undefined,
    insert: () => ({ values: async (v: Record<string, unknown>) => { usage.push(v); } }),
  } as never;
  return { ctx: { tx, userId: "u", runId: "r" }, usage };
};
const chatTool = (args: string, usage = { prompt_tokens: 10, completion_tokens: 5 }) =>
  ({ choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "effect_check", arguments: args } }] } }], usage });

test("call() on OpenAI: the user's model per tier, a forced tool, the parsed answer, one ai_usage row with provider + model", async () => {
  const { ctx, usage } = await providerTx("openai");
  const seen = mockFetch(chatTool("{\"happened\":\"yes\",\"reason\":\"ok\"}"), chatTool("{\"happened\":\"no\",\"reason\":\"x\"}"));
  const out = await call({ ...req(), tier: "small" as const }, ctx);
  assert.deepEqual(out.output, { happened: "yes", reason: "ok" });
  assert.equal(out.model, "p-small", "code chose the small tier: the small model id from Settings");
  assert.equal(seen[0]!.body.model, "p-small");
  assert.equal((await call(req(), ctx)).model, "p-large", "check.md's own class is large");
  assert.deepEqual(seen[0]!.body.tool_choice, { type: "function", function: { name: "effect_check" } });
  assert.equal(usage.length, 2);
  assert.equal(usage[0]!.provider, "openai");
  assert.equal(usage[0]!.model, "p-small");
  assert.equal(usage[0]!.inputT, 10);
  assert.equal(usage[0]!.outputT, 5);
});

test("call() on another provider: code's exact (Anthropic) model choice means that provider's large model", async () => {
  const { ctx } = await providerTx("openrouter");
  const seen = mockFetch(chatTool("{\"happened\":\"no\",\"reason\":\"x\"}"));
  const out = await call(req("claude-opus-5-5"), ctx);
  assert.equal(out.model, "p-large");
  assert.equal(seen[0]!.body.model, "p-large");
});

test("call() on Gemini: a schema failure gets the one fix retry, with the call answered as a functionResponse", async () => {
  const { ctx, usage } = await providerTx("gemini");
  const call1 = { candidates: [{ finishReason: "STOP", content: { parts: [{ functionCall: { id: "a", name: "effect_check", args: { happened: "maybe" } } }] } }], usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3 } };
  const call2 = { candidates: [{ finishReason: "STOP", content: { parts: [{ functionCall: { id: "b", name: "effect_check", args: { happened: "unsure", reason: "r" } } }] } }], usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 4 } };
  const seen = mockFetch(call1, call2);
  const out = await call(req(), ctx);
  assert.equal(out.turns, 2);
  assert.deepEqual(out.output, { happened: "unsure", reason: "r" });
  const contents = seen[1]!.body.contents as { role: string; parts: Record<string, unknown>[] }[];
  assert.equal(contents.at(-2)!.role, "model");
  const fr = contents.at(-1)!.parts[0]!.functionResponse as { id: string; name: string; response: { error?: string } };
  assert.equal(fr.id, "a");
  assert.equal(fr.name, "effect_check");
  assert.match(fr.response.error ?? "", /Invalid tool input/);
  assert.deepEqual(usage.map((u) => [u.provider, u.inputT, u.outputT]), [["gemini", 7, 3], ["gemini", 9, 4]]);
});

test("call() on another provider: 5xx is retried, a 401 is api_rejected (no Anthropic spare), no key is no_key", async () => {
  const { ctx, usage } = await providerTx("openai_compat", { baseUrl: "https://llm.example.com/v1" });
  mockFetch({ status: 503, body: { error: { message: "busy" } }, headers: { "retry-after": "0.01" } }, chatTool("{\"happened\":\"yes\",\"reason\":\"ok\"}"));
  assert.equal((await call(req(), ctx)).output.happened, "yes");
  assert.deepEqual(usage.map((u) => u.provider), ["openai_compat", "openai_compat"], "the failed request has its row too (R11)");

  const bad = await providerTx("openai");
  mockFetch({ status: 401, body: { error: { message: "Incorrect API key provided" } } });
  await assert.rejects(call(req(), bad.ctx), (e: AiError) => e.code === "api_rejected" && !e.message.includes(KEY));

  const none = await providerTx("gemini", { noKey: true });
  await assert.rejects(call(req(), none.ctx), (e: AiError) => e.code === "no_key" && /Google Gemini/.test(e.message));
});

test("call(): no provider chosen (or an unknown one) stays on Anthropic: no fetch to another provider", async () => {
  const seen = mockFetch();
  const { ctx } = await providerTx("not-a-provider");
  // Anthropic path: the key lookup returns the stored row, so the request goes to the Anthropic SDK, not to fetch-mocked
  // providers. A transport stands in for the SDK here (the bench seam), and every request it gets is Anthropic-shaped.
  const { setModelTransport } = await import("./call.ts");
  let model = "";
  setModelTransport(async ({ params: p }) => { model = p.model; return { id: "m", type: "message", role: "assistant", model: p.model, stop_reason: "tool_use", stop_sequence: null, content: [{ type: "tool_use", id: "t", name: "effect_check", input: { happened: "yes", reason: "ok" } }], usage: { input_tokens: 1, output_tokens: 1 } } as never; });
  try {
    await call(req(), ctx);
  } finally {
    setModelTransport(null);
  }
  assert.equal(model, "anthropic-small");
  assert.equal(seen.length, 0);
});

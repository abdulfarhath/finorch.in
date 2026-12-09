import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Message } from "@anthropic-ai/sdk/resources/messages";
import { z } from "zod";
import { call, QUALITY_RUN_TOKEN_CAP, requestTuning, setModelTransport } from "./call.ts";

afterEach(() => setModelTransport(null));

/** A fake tx: ai_usage rows given, one user, inserts counted. */
const fakeTx = (used: number) => {
  const rows = used ? [{ purpose: "explore", inputT: used, outputT: 0, cacheReadT: 0, cacheWriteT: 0 }] : [];
  return {
    query: {
      aiUsage: { findMany: async () => rows },
      aiModels: { findFirst: async () => ({ modelId: "small-x" }) },
      users: { findFirst: async () => ({ settings: { monthlyTokenLimit: 1e12 } }) },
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

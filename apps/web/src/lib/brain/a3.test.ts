/** CORE3 A3: the prompt's own example parses; a bare intent word and a missing tools list parse; stop facts; cap weights. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runCapUsed, weightedTokens } from "@orchesh/ai-proxy";
import { CONTROL_TERMS } from "@orchesh/shared";
import { stopFact } from "./context";
import { zBrainOut } from "./tools";

const prompt = readFileSync(new URL("../../../../../prompts/system/brain.md", import.meta.url), "utf8");

test("the brain prompt's example output passes zBrainOut at once (one call per reply)", () => {
  const m = prompt.match(/```json\n([\s\S]*?)\n```/);
  assert.ok(m, "the prompt shows its example");
  const r = zBrainOut.safeParse(JSON.parse(m![1]!));
  assert.ok(r.success, r.success ? "" : r.error.message);
});

test("an answer with no tools list or a bare intent word is accepted (the first-call failure)", () => {
  const a = zBrainOut.parse({ reply: "Hi.", intent: "question" });
  assert.deepEqual(a.tools, []);
  assert.deepEqual(a.intent, { intent: "question" });
  assert.equal(zBrainOut.safeParse({ reply: "Hi.", intent: { intent: "question" }, tools: [] }).success, true);
});

test("cache reads count 0.1x and writes 1.25x in the caps; the raw columns are untouched", () => {
  assert.equal(weightedTokens({ inputT: 100, outputT: 100, cacheReadT: 1000, cacheWriteT: 800 }), 100 + 100 + 100 + 1000);
});

test("every failure code has a plain line and none is the which-task question", () => {
  for (const [code, line] of Object.entries(CONTROL_TERMS.thinkFailed)) {
    assert.ok(line.length > 10, code);
    assert.ok(!/which|new task/i.test(line), code);
  }
  assert.match(CONTROL_TERMS.thinkFailed.cap_run!, /token limit/);
  assert.match(CONTROL_TERMS.thinkFailed.api!, /did not answer/);
});

test("stop facts come from code fields only and never repeat a page-shaped reason", () => {
  const base = { status: "waiting_human", mode: "training", done: [] };
  assert.match(stopFact({ ...base, waitingFor: { kind: "gate", gate: "CAPTCHA" } })!, /gate waits/);
  assert.match(stopFact({ ...base, waitingFor: { kind: "stuck", intent: "x" }, tries: 3, op: "CLICK" })!, /tried 3.*CLICK/);
  assert.match(stopFact({ ...base, status: "failed" })!, /not known/);
  assert.equal(stopFact({ ...base, status: "running" }), null, "only while stopped or waiting");
  assert.equal(stopFact({ ...base, status: "running", current: "page did not respond" }), null);
  assert.ok(!/respond/i.test(stopFact({ ...base, status: "needs_repair", current: "the page did not respond" } as never)!));
});


test("CORE3 A3b: null fields, an unknown task_action, extra steps and a full-length reply pass at once (no retry)", () => {
  const r = zBrainOut.parse({
    reply: "x".repeat(600), intent: { intent: "steer", hint: "h" }, tools: [{ name: "none", value_name: null, label: null, options: null, input: null }],
    steps: Array.from({ length: 10 }, (_, i) => `step ${i}`), task_action: "browse", site: null,
  });
  assert.equal(r.task_action, "other");
  assert.equal(r.site, undefined);
  assert.equal(r.steps!.length, 8);
  assert.equal(r.tools[0]!.value_name, undefined);
  const n = zBrainOut.parse({ reply: "Hi.", intent: null, tools: null, steps: null, task_action: null });
  assert.deepEqual(n.tools, []);
  assert.equal(n.steps, undefined);
  assert.equal(zBrainOut.safeParse({ reply: "", tools: [] }).success, false, "an empty reply still fails");
});

test("CORE3 A3b: the run cap counts explorer rows and never the brain's chat rows", () => {
  const row = (purpose: string, inputT: number) => ({ purpose, inputT, outputT: 0, cacheReadT: 0, cacheWriteT: 0 });
  assert.equal(runCapUsed([row("chat", 900_000), row("explore", 1200)]), 1200);
  assert.equal(runCapUsed([row("explore", 20_000), row("explore", 11_000)]) >= 30_000, true, "explorer usage still reaches the cap");
});

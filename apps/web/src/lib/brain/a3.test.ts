/** CORE3 A3: the prompt's own example parses; a bare intent word and a missing tools list parse; stop facts; cap weights. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { weightedTokens } from "@orchesh/ai-proxy";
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

test("stop facts come from code and never say the page did not respond", () => {
  assert.match(stopFact("no element matched")!, /element was not found/);
  assert.match(stopFact("something odd")!, /not known/);
  assert.equal(stopFact(undefined), null);
  assert.ok(!/respond/i.test(stopFact("x")!));
});

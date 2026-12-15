/**
 * Panel feature 1: the brain's reply chips. The tool asks for 0-3 chips of <= 24 chars; code checks each again
 * (limits, the stop list, no personal data, no secret ask) before the controller may put them on the reply.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPrompt } from "@orchesh/ai-proxy";
import { INTENT_NAMES } from "../controller/intent";
import { brainTurn, type TurnDeps } from "./brain";
import { brainTool, zBrainOut, type BrainOut } from "./tools";

type Props = Record<string, { type?: string; maxItems?: number; items?: { maxLength?: number } }>;

test("brain_reply offers chips: an array of at most 3 strings of at most 24 chars, not required", () => {
  const schema = brainTool.input_schema as { properties: Props; required: string[] };
  assert.equal(schema.properties.chips?.type, "array");
  assert.equal(schema.properties.chips?.maxItems, 3);
  assert.equal(schema.properties.chips?.items?.maxLength, 24);
  assert.ok(!schema.required.includes("chips"));
  assert.match(loadPrompt("brain", brainTool).version, /^2\.8\./, "brain.md says how to use chips (version bumped)");
});

test("zBrainOut: chips are bounded, a null is none", () => {
  assert.deepEqual(zBrainOut.parse({ reply: "Which one?", intent: "question", tools: [], chips: ["A", "B"] }).chips, ["A", "B"]);
  assert.equal(zBrainOut.parse({ reply: "Ok.", intent: "question", tools: [], chips: null }).chips, undefined);
  assert.equal(zBrainOut.parse({ reply: "Ok.", intent: "question", tools: [], chips: Array(9).fill("A") }).chips?.length, 8, "cut, checked later");
});

function deps(out: BrainOut): TurnDeps {
  return {
    facts: async () => ({ facts: { turns: [], goal: null, site: null, run: null, rules: [] }, first: false }),
    saveValues: async () => [],
    appendUser: async () => {},
    think: async () => ({ out: zBrainOut.parse(out), tok: 1 }),
  };
}

test("brainTurn: code drops chips that are long, on the stop list, personal data or a secret ask", async () => {
  const out: BrainOut = {
    reply: "Which chat should I open?", intent: { intent: "question" }, tools: [],
    chips: ["Chinnu", "ABCPE1234F", "Pay now", "Type your password", "x".repeat(30), "Chinnu Work", "Chinnu Home"],
  };
  const pick = await brainTurn("open the chat", deps(out), { controller: "State: idle.", allowed: INTENT_NAMES });
  assert.deepEqual(pick?.chips, ["Chinnu", "Chinnu Work", "Chinnu Home"]);
  const none = await brainTurn("ok", deps({ reply: "Done.", intent: { intent: "question" }, tools: [] }), { controller: "State: idle.", allowed: INTENT_NAMES });
  assert.deepEqual(none?.chips, []);
});

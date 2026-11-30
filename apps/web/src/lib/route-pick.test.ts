/**
 * loop 9.4 (SPEC-2 §2): no agent choice in the chat. The router never emits `agent_suggest`, `agent_create` or
 * `subagent_pick`: a saved subagent that fits runs at once, otherwise it is a learning start (or the AI's other card).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiPick, keywordPick, REMOVED_KINDS, type RouteCatalog, type RoutePick } from "./route-pick";

const A1 = "11111111-1111-4111-8111-111111111111";
const S1 = "33333333-3333-4333-8333-333333333333";
const S2 = "44444444-4444-4444-8444-444444444444";
const S3 = "55555555-5555-4555-8555-555555555555";

const cat: RouteCatalog = {
  agents: [{ id: A1, name: "gst", keywords: ["gst"] }],
  subagents: [
    { id: S1, agentId: A1, name: "LUT filing", keywords: ["lut"], examples: ["file lut for this year"] },
    { id: S2, agentId: A1, name: "Company registration", keywords: ["company registration"], examples: [] },
    { id: S3, agentId: A1, name: "GSTR-1 return", keywords: ["gstr 1", "gst return"], examples: [] },
  ],
  versions: new Map([[S1, 2], [S3, 1]]), // S2 has no signed skill yet
};

const removed = new Set<string>(REMOVED_KINDS);
const kindOf = (p: RoutePick | null) => (p && "card" in p ? p.card.t : p ? "run" : "none");

test("keyword route: a signed subagent runs, an unsigned one learns, never a removed kind", () => {
  const orders = [
    "file lut for this year", "company registration for abc traders", "gst return for march", "gst", "lut gst return",
    "something unrelated", "", "gst registration gst return lut",
  ];
  for (const o of orders) assert.ok(!removed.has(kindOf(keywordPick(cat, o))), `order "${o}" gave ${kindOf(keywordPick(cat, o))}`);
  const lut = keywordPick(cat, "file lut for this year");
  assert.deepEqual(lut, { run: { subagentId: S1, agentId: A1 } });
  assert.equal(kindOf(keywordPick(cat, "company registration for abc traders")), "teach");
});

test("AI route: each removed kind the model may still pick becomes a run or a learning start", () => {
  const ai = [
    { t: "agent_suggest", v: 1, data: { agentId: A1, subagentId: S1, taskText: "lut", confidence: 0.9 } },
    { t: "agent_suggest", v: 1, data: { agentId: A1, subagentId: S2, taskText: "reg", confidence: 0.9 } },
    { t: "subagent_pick", v: 1, data: { taskText: "gst", options: [{ subagentId: S2, why: "x" }, { subagentId: S3, why: "y" }], allowTeachNew: true } },
    { t: "subagent_pick", v: 1, data: { taskText: "gst", options: [{ subagentId: S2, why: "x" }], allowTeachNew: true } },
    { t: "agent_create", v: 1, data: { taskText: "pf", suggestedName: "hr", description: "x" } },
  ] as const;
  const out = ai.map((c) => aiPick(cat, c, "order", null));
  for (const p of out) assert.ok(!removed.has(kindOf(p)), `gave ${kindOf(p)}`);
  assert.deepEqual(out.map(kindOf), ["run", "teach", "run", "teach", "teach"]);
  assert.deepEqual(out[2], { run: { subagentId: S3, agentId: A1 } });
  assert.equal(kindOf(aiPick(cat, { t: "text", v: 1, data: { markdown: "hi" } }, "order")), "text");
});

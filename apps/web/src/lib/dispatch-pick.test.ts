/**
 * loop 7.2: the router's pick (agent, subagent or "new") is posted with each order on Home (`giveOrder` in
 * `chat/actions.ts` builds it with `dispatchPick`). The event carries ids and names only: no order text, no value.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { dispatchPick } from "./dispatch-pick";

const A1 = "11111111-1111-4111-8111-111111111111";
const A2 = "22222222-2222-4222-8222-222222222222";
const S1 = "33333333-3333-4333-8333-333333333333";
const S2 = "44444444-4444-4444-8444-444444444444";
const ORDER = "file LUT for PAN ABCDE1234F, gstin 29ABCDE1234F1Z5";

// Rows as the DB gives them, with extra columns the event must not copy.
const agents = [
  { id: A1, name: "gst", palette: "gst" as const, keywords: ["gst"], slug: "gst" },
  { id: A2, name: "hr", palette: "hr" as const, keywords: ["hr"], slug: "hr" },
];
const subagents = [
  { id: S1, agentId: A1, name: "LUT filing", keywords: ["lut"], examples: [ORDER] },
  { id: S2, agentId: A1, name: "GST registration", keywords: [], examples: [] },
];

const ALLOWED = new Set(["agents", "agentId", "subagents", "subagentId", "id", "name", "palette"]);
function keysOf(x: unknown, out: string[] = []): string[] {
  if (Array.isArray(x)) x.forEach((v) => keysOf(v, out));
  else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) { out.push(k); keysOf(v, out); }
  return out;
}

test("the pick event built for a suggested subagent carries ids and names only", () => {
  const card = { t: "agent_suggest", v: 1, data: { agentId: A1, subagentId: S1, taskText: ORDER, confidence: 0.9 } };
  const ev = dispatchPick(card, agents, subagents);
  assert.ok(ev);
  assert.equal(ev.agentId, A1);
  assert.equal(ev.subagentId, S1);
  assert.deepEqual(ev.subagents.map((s) => s.id), [S1, S2]);
  assert.deepEqual(keysOf(ev).filter((k) => !ALLOWED.has(k)), []);
  const json = JSON.stringify(ev);
  assert.ok(!json.includes("ABCDE1234F") && !json.includes("file LUT"), "no order text in the event");
});

test("a teach card for a known agent picks the dashed new circle", () => {
  const ev = dispatchPick({ t: "teach", v: 1, data: { taskText: ORDER, agentId: A1 } }, agents, subagents);
  assert.equal(ev?.subagentId, "new");
  assert.equal(ev?.agentId, A1);
  assert.deepEqual(keysOf(ev).filter((k) => !ALLOWED.has(k)), []);
});

test("a card with no single pick (several options, an error) posts no event", () => {
  assert.equal(dispatchPick({ t: "subagent_pick", v: 1, data: { taskText: ORDER, options: [] } }, agents, subagents), null);
  assert.equal(dispatchPick({ t: "error", v: 1, data: { code: "UNKNOWN", message: "x" } }, agents, subagents), null);
});

test("an id not in the catalog posts no event", () => {
  const card = { t: "agent_suggest", v: 1, data: { agentId: A2, subagentId: "55555555-5555-4555-8555-555555555555", taskText: "x" } };
  assert.equal(dispatchPick(card, agents, subagents), null);
});

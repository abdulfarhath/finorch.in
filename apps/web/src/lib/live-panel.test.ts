import assert from "node:assert/strict";
import { test } from "node:test";
import { acronymOf, elapsedText, flowNodes, helperStates, jobState, plain, progressOf, pulsesBetween, recording } from "./live-panel.ts";
import type { RunView } from "./run-view.ts";

type Step = RunView["steps"][number];
const step = (o: Partial<Step> & { stepId: string }): Step => ({
  intent: o.stepId, method: "ai", turns: 1, tokens: null, state: "done", failure: null, gate: null, ms: null, waitingSince: null, thumb: null, ...o,
});
const view = (o: { steps?: Step[]; status?: RunView["run"]["status"]; live?: boolean; mode?: RunView["run"]["mode"]; expected?: number | null; saved?: number; done?: number }): RunView => ({
  now: "2026-12-07T10:00:00Z", screen: "progress",
  run: { id: "r", no: "0001", status: o.status ?? "running", mode: o.mode ?? "training", goal: null, live: o.live ?? true, startedAt: "2026-12-07T09:58:55Z", endedAt: null, createdAt: "2026-12-07T09:58:50Z", tokensTotal: 0, activeHumanS: 0, pauseReason: null },
  subagent: null, who: "gst", session: { id: "s", title: "t" }, extension: { connected: true, device: null }, site: "youtube.com",
  steps: o.steps ?? [], stepsSaved: o.saved ?? 0, stepsDone: o.done ?? 0, stepsExpected: o.expected ?? null,
  gate: null, review: null, result: null, draftSkillId: null,
  controls: { pause: true, resume: false, takeOver: false, stop: true, continue: false, confirm: false, runAgain: false }, yourTurn: [],
}) as RunView;

test("flow nodes map step states, gates and later steps", () => {
  const v = view({ expected: 5, done: 1, steps: [
    step({ stepId: "a", state: "saved", intent: "Click search" }),
    step({ stepId: "b", state: "working", intent: "Type search query" }),
    step({ stepId: "c", state: "your_turn", gate: "CAPTCHA" }),
    step({ stepId: "d", state: "your_turn", gate: "SUBMIT" }),
    step({ stepId: "e", state: "failed" }),
  ] });
  const { nodes } = flowNodes(v);
  assert.deepEqual(nodes.map((n) => n.state), ["done", "running", "you", "yes", "failed"]);
  assert.deepEqual(nodes.map((n) => n.kind).slice(0, 2), ["click", "type"]);
  const early = flowNodes(view({ expected: 4, steps: [step({ stepId: "a" })] }));
  assert.equal(early.nodes.length, 1);
  assert.equal(early.hiddenAfter, 3);
  assert.equal(nodes[0]!.label, "Click search");
});

test("ready to submit waits for your Yes", () => {
  const { nodes } = flowNodes(view({ status: "ready_to_submit", steps: [step({ stepId: "a" })] }));
  assert.equal(nodes.at(-1)?.state, "yes");
});

test("progress, elapsed time, recording and helpers", () => {
  const v = view({ expected: 4, done: 2, saved: 2 });
  assert.deepEqual(progressOf(v), { x: 3, n: 4, pct: 50 });
  assert.equal(elapsedText(v, Date.parse("2026-12-07T10:00:00Z")), "1:05");
  assert.deepEqual(recording(v), { on: true, saved: 2 });
  assert.equal(helperStates(v).tidy, "working");
  assert.equal(helperStates(view({ live: false, mode: "replay" })).explorer, "idle");
});

test("pulses follow events between two reads", () => {
  const a = view({ done: 0 });
  const b = view({ done: 1, saved: 1, steps: [step({ stepId: "x", state: "working" })] });
  assert.deepEqual(pulsesBetween(null, a), []);
  const p = pulsesBetween(a, b);
  assert.ok(p.includes("a-s") && p.includes("s-tidy") && p.includes("s-explorer"));
  assert.ok(pulsesBetween(a, view({ status: "waiting_human" })).includes("f-a"));
  assert.ok(pulsesBetween(null, a, true).includes("s-router"));
});

test("acronym", () => {
  assert.equal(acronymOf("Search YouTube"), "SY");
  assert.equal(acronymOf("GST"), "GST");
});

test("tags in a step become plain words and a bare step id becomes Step N", () => {
  assert.equal(plain("Type [session.search_query]"), "Type search query");
  const { nodes } = flowNodes(view({ steps: [step({ stepId: "s01" }), step({ stepId: "s02", intent: "Type [session.search_query]" })] }));
  assert.deepEqual(nodes.map((n) => n.label), ["Step 1", "Type search query"]);
});

test("chips tell the truth: no done for a failed run, router has no signal", () => {
  assert.equal(jobState(null), "idle");
  assert.equal(jobState(view({ status: "done", live: false })), "done");
  assert.equal(jobState(view({ status: "failed", live: false })), "blocked");
  assert.equal(jobState(view({ status: "stopped", live: false })), "blocked");
  assert.equal(jobState(view({ status: "needs_repair", live: false })), "blocked");
  assert.equal(jobState(view({ status: "running" })), "working");
  assert.equal(jobState(view({ status: "waiting_human" })), "waiting");
  assert.equal(helperStates(view({ live: false, status: "done" })).router, "idle");
  assert.equal(helperStates(view({ live: true })).router, "idle");
});

// Calm chat (owner, 15 Dec 2026): the side panel shows the chat's problem card for a stuck step and a compact step list.
import assert from "node:assert/strict";
import { test } from "node:test";
import { panelProblem, panelSteps } from "./panel-view.ts";
import type { RunView } from "./run-ui.ts";

const RUN = "00000000-0000-4000-8000-000000000001";

test("a stuck step: the chat's title, hint and What I tried; only done, I'll do it and stop", () => {
  const v: RunView = { runId: RUN, phase: "stuck", stuck: { intent: "open the first video", tries: 4 } };
  const p = panelProblem(v, "www.youtube.com");
  assert.ok(p);
  assert.equal(p.title, "Stuck on “open the first video”");
  assert.equal(p.hint, "Do it in the YouTube tab, then press done.");
  assert.deepEqual(p.tried, ["“open the first video”", "4 tries"]);
  assert.deepEqual(p.next, ["done", "self", "stop"], "no try again in the panel: the chat has it");
});

test("a page that did not load: its own title; a running run: no problem card", () => {
  const p = panelProblem({ runId: RUN, phase: "stuck", stuck: { intent: "x", load: true } }, undefined);
  assert.equal(p?.title, "The page did not answer");
  assert.equal(p?.hint, "Check the site tab (reload it if it is empty), then press done.");
  assert.equal(panelProblem({ runId: RUN, phase: "running" }, undefined), null);
  assert.equal(panelProblem(undefined, undefined), null);
});

test("the step list: +N done, the last 3 done, the step now; value names never show", () => {
  const v: RunView = {
    runId: RUN, phase: "running",
    progress: { saved: 5, steps: [
      ...["open youtube", "accept cookies", "click search", "type [session.song] in search", "press enter"].map((intent) => ({ intent, state: "saved" as const })),
      { intent: "open the first video", state: "working" },
    ] },
  };
  const s = panelSteps(v);
  assert.ok(s);
  assert.equal(s.hiddenDone, 2);
  assert.deepEqual(s.items.map((i) => [i.text, i.state]), [
    ["click search", "done"], ["type in search", "done"], ["press enter", "done"], ["open the first video", "now"],
  ]);
  assert.equal(panelSteps({ runId: RUN, phase: "running" }), null, "no steps yet: no list");
});

test("a step for you and a failed step keep their marks", () => {
  const s = panelSteps({ runId: RUN, phase: "running", progress: { saved: 1, steps: [
    { intent: "open the site", state: "done" }, { intent: "sign in", state: "next_gate" }, { intent: "x", state: "failed" },
  ] } });
  assert.deepEqual(s?.items.map((i) => i.state), ["done", "you", "fail"]);
});

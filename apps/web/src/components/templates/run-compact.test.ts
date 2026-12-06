/** M4 W2: the run card shows the current step and a small "N steps" toggle; small buttons, at most one primary. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { currentStep, ErrorTemplate, RunProgress } from "./renderers/run";
import type { ErrorData, RunProgressData } from "./schemas";

const s = (no: number, status: string) => ({ no, status });

test("currentStep: running or waiting first, then failed, then the next to do, then the last done", () => {
  assert.equal(currentStep([s(1, "done"), s(2, "waiting"), s(3, "todo")])?.no, 2);
  assert.equal(currentStep([s(1, "done"), s(2, "todo"), s(3, "running")])?.no, 3);
  assert.equal(currentStep([s(1, "done"), s(2, "failed"), s(3, "todo")])?.no, 2);
  assert.equal(currentStep([s(1, "done"), s(2, "todo"), s(3, "todo")])?.no, 2);
  assert.equal(currentStep([s(1, "done"), s(2, "done")])?.no, 2);
  assert.equal(currentStep([]), null);
});

const data = {
  runId: "00000000-0000-4000-8000-000000000001",
  facts: {
    runLabel: "run 1",
    title: "GST / registration",
    who: "gst",
    mode: "training",
    status: "running",
    steps: [
      { no: 1, title: "open the form", method: "rule", status: "done", tokens: 0 },
      { no: 2, title: "fill trade name", method: "ai", status: "running", tokens: 1200 },
      { no: 3, title: "sign in", method: null, status: "todo", tokens: null },
    ],
    totalSteps: 3,
    tokens: 1200,
    elapsedSec: 42,
  },
} as RunProgressData;

// M10 I7 (owner: "exactly like running an agent in Claude Code"): steps as small lines like tool calls.
test("I7: run card: done steps as past-tense lines with ✓, the working one with a spinner; no title, no primary", () => {
  const html = renderToStaticMarkup(createElement(RunProgress, { data, onAction: () => {} }));
  assert.match(html, /<li class="tpl-line is-ok">.*opened the form.*✓/);
  assert.match(html, /<li class="tpl-line is-work">.*filling trade name…/);
  assert.doesNotMatch(html, /sign in/, "steps still to do are not shown");
  assert.doesNotMatch(html, /<h3|<details|<img|av-circle/, "no title bar, no toggle, no icon tile");
  assert.doesNotMatch(html, /btn--primary/, "a running run has no primary button");
  const b = [...html.matchAll(/<button[^>]*class="([^"]*)"[^>]*>([^<]*)<\/button>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(b, [["tpl-tiny", "pause"], ["tpl-tiny", "stop"]]);
});

test("error card: never two primary buttons", () => {
  const err = {
    code: "KEY_FAILED", message: "The key failed.", canRetry: true, runId: data.runId,
    facts: { runLabel: "run 1", paused: true, stopped: false, stepNo: 2, stepTitle: "fill", at: "2026-12-06T10:00:00.000Z", retryCount: 0 },
  } as unknown as ErrorData;
  const html = renderToStaticMarkup(createElement(ErrorTemplate, { data: err, onAction: () => {} }));
  assert.equal((html.match(/btn--primary/g) ?? []).length, 1);
});

// M9 H6 + M10 I7 (owner, 6 Dec: mono chips "your turn", boxed "learning", "2 of 2"): no chip, no count, no bar.
test("I7: a waiting run shows its done lines only; an ended run says so on a last line and has no buttons", () => {
  const wait = { ...data, facts: { ...data.facts!, status: "waiting_human", steps: [
    { no: 1, title: "open the form", method: "rule", status: "done", tokens: 0 },
    { no: 2, title: "fill trade name", method: "ai", status: "done", tokens: 1200 },
  ], totalSteps: 2 } } as RunProgressData;
  const html = renderToStaticMarkup(createElement(RunProgress, { data: wait, onAction: () => {} }));
  assert.equal((html.match(/class="tpl-line /g) ?? []).length, 2);
  assert.doesNotMatch(html, /2 of 2|step 3/);
  assert.doesNotMatch(html, /class="readout|tpl-chip|tpl-badge|role="progressbar"|tpl-status/);
  const ended = renderToStaticMarkup(createElement(RunProgress, { data: { ...wait, facts: { ...wait.facts!, status: "stopped" } } as RunProgressData, onAction: () => {} }));
  assert.match(ended, /<li class="tpl-line is-fail">.*stopped/);
  assert.doesNotMatch(ended, /<button/);
});

test("I7: more than 4 lines: the last 3 show and '+N more' opens the rest", () => {
  const many = { ...data, facts: { ...data.facts!, status: "done", steps: Array.from({ length: 6 }, (_, i) => (
    { no: i + 1, title: `open page ${i + 1}`, method: "ai", status: "done", tokens: null })), totalSteps: 6 } } as RunProgressData;
  const html = renderToStaticMarkup(createElement(RunProgress, { data: many, onAction: () => {} }));
  assert.match(html, /aria-expanded="false"[^>]*>\+4 more<\/button>/, "6 steps + the end line = 7; 3 shown");
  assert.equal((html.match(/class="tpl-line /g) ?? []).length, 3);
  assert.doesNotMatch(html, /open page 3/);
});

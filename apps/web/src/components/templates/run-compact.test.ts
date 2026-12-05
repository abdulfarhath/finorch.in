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

test("run card: current step line, steps behind a toggle, no icon tile, small ghost buttons", () => {
  const html = renderToStaticMarkup(createElement(RunProgress, { data, onAction: () => {} }));
  assert.match(html, /class="tpl-now[^"]*"[^>]*>.*step 2: fill trade name<\/p>/);
  assert.match(html, /<details class="tpl-more"><summary>.*3 steps<\/summary><ol class="tpl-steps"/);
  assert.doesNotMatch(html, /<img|av-circle/, "no avatar or icon tile on the card");
  assert.doesNotMatch(html, /btn--primary/, "a running run has no primary button");
  for (const b of html.match(/<button[^>]*>/g) ?? []) assert.match(b, /class="btn tpl-btn btn--ghost"/);
});

test("error card: never two primary buttons", () => {
  const err = {
    code: "KEY_FAILED", message: "The key failed.", canRetry: true, runId: data.runId,
    facts: { runLabel: "run 1", paused: true, stopped: false, stepNo: 2, stepTitle: "fill", at: "2026-12-06T10:00:00.000Z", retryCount: 0 },
  } as unknown as ErrorData;
  const html = renderToStaticMarkup(createElement(ErrorTemplate, { data: err, onAction: () => {} }));
  assert.equal((html.match(/btn--primary/g) ?? []).length, 1);
});

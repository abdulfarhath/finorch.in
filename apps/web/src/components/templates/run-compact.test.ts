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
  assert.match(html, /class="tpl-status is-live">working · step 2<\/p>/);
  assert.match(html, /class="tpl-now[^"]*"[^>]*>.*fill trade name<\/p>/);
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

// M9 H6 (owner, 6 Dec: mono "your turn" chip, boxed "learning" chip, "2 of 2" next to the panel's "Step 3 of about 10").
test("H6: run card has one plain status line, no mono readout, no chip, no badge, no progress bar", () => {
  const wait = { ...data, facts: { ...data.facts!, status: "waiting_human", steps: [
    { no: 1, title: "open the form", method: "rule", status: "done", tokens: 0 },
    { no: 2, title: "fill trade name", method: "ai", status: "done", tokens: 1200 },
  ], totalSteps: 2 } } as RunProgressData;
  const html = renderToStaticMarkup(createElement(RunProgress, { data: wait, onAction: () => {} }));
  assert.equal((html.match(/class="tpl-status[^"]*"/g) ?? []).length, 1);
  assert.match(html, />your turn · step 3<\/p>/, "the step number is done + 1, as the panel counts");
  assert.doesNotMatch(html, /2 of 2/);
  assert.doesNotMatch(html, /class="readout|tpl-chip|tpl-badge|role="progressbar"/);
  assert.doesNotMatch(html, /class="tpl-now/, "no now line when the last row is a done one");
  const ended = renderToStaticMarkup(createElement(RunProgress, { data: { ...wait, facts: { ...wait.facts!, status: "done" } } as RunProgressData, onAction: () => {} }));
  assert.match(ended, /class="tpl-status is-live">done<\/p>/);
});

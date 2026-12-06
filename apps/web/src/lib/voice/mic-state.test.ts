/** U11 (D-170): the mic button's states: idle -> loading -> listening -> finishing -> idle, and the error paths. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { VOICE_TERMS as V } from "@orchesh/shared";
import { micLine, micSpoken, micStep, type MicEvent, type MicState } from "./mic-state";

const run = (events: MicEvent[], from: MicState = { kind: "idle" }) => events.reduce(micStep, from);

test("first use: idle -> loading (with %) -> listening -> finishing -> idle", () => {
  let s: MicState = { kind: "idle" };
  s = micStep(s, { type: "press", ready: false });
  assert.deepEqual(s, { kind: "loading", pct: null, first: true });
  s = micStep(s, { type: "progress", pct: 42 });
  assert.deepEqual(s, { kind: "loading", pct: 42, first: true });
  assert.equal(micLine(s), `${V.loading(42)} ${V.firstTime}`);
  assert.equal(micLine(s), "Getting the voice model ready… 42% First time only: the voice model downloads once and stays in this browser.");
  s = micStep(s, { type: "listening" });
  assert.deepEqual(s, { kind: "listening" });
  assert.equal(micLine(s), V.listening);
  s = micStep(s, { type: "press", ready: true });
  assert.deepEqual(s, { kind: "finishing" });
  s = micStep(s, { type: "done", heard: true });
  assert.deepEqual(s, { kind: "idle" });
  assert.equal(micLine(s), "");
});

test("model already loaded: no % line, no first-time note", () => {
  const s = micStep({ kind: "idle" }, { type: "press", ready: true });
  assert.deepEqual(s, { kind: "loading", pct: null, first: false });
  assert.equal(micLine(s), "");
});

test("silence stops listening like a second press", () => {
  assert.deepEqual(run([{ type: "press", ready: true }, { type: "listening" }, { type: "silence" }]), { kind: "finishing" });
});

test("nothing heard: idle with a short note", () => {
  const s = run([{ type: "press", ready: true }, { type: "listening" }, { type: "silence" }, { type: "done", heard: false }]);
  assert.deepEqual(s, { kind: "idle", note: "nothing" });
  assert.equal(micLine(s), V.heardNothing);
});

test("error paths: mic blocked, no mic, model failed, mic stopped", () => {
  for (const error of ["blocked", "nomic", "model", "unsupported", "failed"] as const) {
    const s = run([{ type: "press", ready: false }, { type: "fail", error }]);
    assert.deepEqual(s, { kind: "error", error });
    assert.equal(micLine(s), V.errors[error]);
  }
  assert.deepEqual(run([{ type: "press", ready: true }, { type: "listening" }, { type: "fail", error: "failed" }]), { kind: "error", error: "failed" });
  assert.deepEqual(run([{ type: "press", ready: true }, { type: "listening" }, { type: "press", ready: true }, { type: "fail", error: "model" }]), { kind: "error", error: "model" });
});

test("press in an error tries again", () => {
  assert.deepEqual(micStep({ kind: "error", error: "blocked" }, { type: "press", ready: true }), { kind: "loading", pct: null, first: false });
});

test("press while loading cancels; press while finishing is ignored; cancel always goes idle", () => {
  assert.deepEqual(micStep({ kind: "loading", pct: 10, first: true }, { type: "press", ready: false }), { kind: "idle" });
  assert.deepEqual(micStep({ kind: "finishing" }, { type: "press", ready: true }), { kind: "finishing" });
  for (const s of [{ kind: "listening" }, { kind: "finishing" }, { kind: "loading", pct: 1, first: true }] as MicState[]) {
    assert.deepEqual(micStep(s, { type: "cancel" }), { kind: "idle" });
  }
});

test("late events from an old step change nothing", () => {
  assert.deepEqual(micStep({ kind: "idle" }, { type: "progress", pct: 50 }), { kind: "idle" });
  assert.deepEqual(micStep({ kind: "idle" }, { type: "listening" }), { kind: "idle" });
  assert.deepEqual(micStep({ kind: "idle" }, { type: "done", heard: true }), { kind: "idle" });
  assert.deepEqual(micStep({ kind: "listening" }, { type: "progress", pct: 5 }), { kind: "listening" });
});

test("progress is kept between 0 and 100 and never goes back", () => {
  const s = run([{ type: "press", ready: false }, { type: "progress", pct: 60 }, { type: "progress", pct: 30 }, { type: "progress", pct: 140 }]);
  assert.deepEqual(s, { kind: "loading", pct: 100, first: true });
  assert.equal(micLine(s), V.loading(100), "no first-time note at 100%");
});

test("D-rev17: the screen reader hears progress only at 0, 50 and 100%; the screen shows the exact %", () => {
  const at = (pct: number | null): MicState => ({ kind: "loading", pct, first: true });
  assert.equal(micSpoken(at(null)), V.loading(0));
  assert.equal(micSpoken(at(1)), V.loading(0));
  assert.equal(micSpoken(at(49)), V.loading(0));
  assert.equal(micSpoken(at(50)), V.loading(50));
  assert.equal(micSpoken(at(99)), V.loading(50));
  assert.equal(micSpoken(at(100)), V.loading(100));
  assert.equal(micLine(at(42)), `${V.loading(42)} ${V.firstTime}`);
  assert.equal(micSpoken({ kind: "loading", pct: null, first: false }), "", "model already loaded: nothing to say");
  for (const s of [{ kind: "listening" }, { kind: "finishing" }, { kind: "error", error: "nomic" }, { kind: "idle", note: "nothing" }] as MicState[]) {
    assert.equal(micSpoken(s), micLine(s), "other states: the same words");
  }
});

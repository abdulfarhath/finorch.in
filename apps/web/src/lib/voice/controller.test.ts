/**
 * U11 (D-170): the voice controller with a FAKE engine and a FAKE mic (no package, no browser).
 * press -> loading -> listening -> words -> press or silence -> finishing -> idle; error paths; cancel.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { VoiceController, type MicHandle } from "./controller";
import type { SpeechEngine } from "./engine";
import { VoiceError } from "./mic-state";
import type { MicState } from "./mic-state";

const RATE = 16000;
const speech = (s: number) => Float32Array.from({ length: Math.round(RATE * s) }, (_, i) => 0.2 * Math.sin(i / 4));
const quiet = (s: number) => new Float32Array(Math.round(RATE * s));
const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(o: { loadFails?: boolean; micError?: unknown; text?: string; rate?: number } = {}) {
  const states: MicState[] = [];
  const texts: Array<[string, boolean]> = [];
  let loads = 0;
  let mics = 0;
  let stopped = 0;
  let disposed = 0;
  let feed: (f: Float32Array) => void = () => assert.fail("no mic open");
  const engine: SpeechEngine = {
    async load() {},
    async transcribe(a) {
      return o.text ?? `heard ${(a.length / RATE).toFixed(1)}s`;
    },
    dispose() {
      disposed++;
    },
  };
  let starts = 0;
  const c = new VoiceController({
    loadEngine: async (onProgress) => {
      loads++;
      onProgress(42);
      await tick();
      if (o.loadFails) throw new Error("fetch failed");
      return engine;
    },
    openMic: async (onFrames): Promise<MicHandle> => {
      mics++;
      if (o.micError) throw o.micError;
      feed = onFrames;
      return { sampleRate: o.rate ?? RATE, stop: () => void stopped++ };
    },
    onState: (s) => states.push(s),
    onText: (t, f) => texts.push([t, f]),
    onStart: () => void starts++,
  });
  return {
    c, states, texts,
    feed: (f: Float32Array) => feed(f),
    get loads() { return loads; }, get mics() { return mics; }, get stopped() { return stopped; },
    get disposed() { return disposed; }, get starts() { return starts; },
  };
}

async function until(f: () => boolean, what: string) {
  for (let i = 0; i < 200 && !f(); i++) await tick();
  assert.ok(f(), what);
}

test("press, talk, press: idle -> loading 42% -> listening -> finishing -> idle, words go out live and final", async () => {
  const t = setup();
  t.c.press();
  await until(() => t.c.state.kind === "listening", "listening");
  assert.deepEqual(t.states.map((s) => s.kind), ["loading", "loading", "listening"]);
  assert.deepEqual(t.states[1], { kind: "loading", pct: 42, first: true });
  assert.equal(t.starts, 1, "the box marks the caret when listening starts");
  t.feed(speech(2.1)); // 2 s of audio after the resampler's one-sample delay
  await until(() => t.texts.length > 0, "a partial");
  assert.deepEqual(t.texts[0], ["heard 2.1s", false]);
  t.feed(speech(0.5));
  t.c.press();
  assert.equal(t.c.state.kind, "finishing");
  await until(() => t.c.state.kind === "idle", "idle");
  assert.deepEqual(t.texts.at(-1), ["heard 2.6s", true]);
  assert.equal(t.stopped, 1, "the mic is closed");
  assert.deepEqual(t.states.at(-1), { kind: "idle" });
});

test("the engine loads once; the second press goes straight to the mic", async () => {
  const t = setup();
  t.c.press();
  await until(() => t.c.state.kind === "listening", "listening");
  t.c.press();
  await until(() => t.c.state.kind === "idle", "idle");
  t.c.press();
  assert.deepEqual(t.c.state, { kind: "loading", pct: null, first: false });
  await until(() => t.c.state.kind === "listening", "listening again");
  assert.equal(t.loads, 1);
  assert.equal(t.mics, 2);
});

test("silence for 1.5 s after speech stops listening on its own", async () => {
  const t = setup();
  t.c.press();
  await until(() => t.c.state.kind === "listening", "listening");
  t.feed(speech(0.6));
  t.feed(quiet(1.6));
  await until(() => t.c.state.kind === "idle", "idle after silence");
  assert.ok(t.states.some((s) => s.kind === "finishing"));
  assert.equal(t.texts.at(-1)?.[1], true);
});

test("mic audio at 48 kHz is resampled before the engine", async () => {
  const t = setup({ rate: 48000 });
  t.c.press();
  await until(() => t.c.state.kind === "listening", "listening");
  t.feed(new Float32Array(48000 * 2).fill(0.2));
  t.c.press();
  await until(() => t.c.state.kind === "idle", "idle");
  assert.equal(t.texts.at(-1)?.[0], "heard 2.0s");
});

test("nothing heard: idle with the note", async () => {
  const t = setup({ text: " " });
  t.c.press();
  await until(() => t.c.state.kind === "listening", "listening");
  t.feed(speech(1));
  t.c.press();
  await until(() => t.c.state.kind === "idle", "idle");
  assert.deepEqual(t.c.state, { kind: "idle", note: "nothing" });
});

test("mic blocked -> error blocked; press again tries again", async () => {
  const t = setup({ micError: new VoiceError("blocked") });
  t.c.press();
  await until(() => t.c.state.kind === "error", "error");
  assert.deepEqual(t.c.state, { kind: "error", error: "blocked" });
  t.c.press();
  assert.equal(t.c.state.kind, "loading");
  await until(() => t.c.state.kind === "error", "error again");
  assert.equal(t.mics, 2);
});

test("a mic error that is not a VoiceError is 'failed'", async () => {
  const t = setup({ micError: new Error("odd") });
  t.c.press();
  await until(() => t.c.state.kind === "error", "error");
  assert.deepEqual(t.c.state, { kind: "error", error: "failed" });
});

test("model failed -> error model; the mic is never opened", async () => {
  const t = setup({ loadFails: true });
  t.c.press();
  await until(() => t.c.state.kind === "error", "error");
  assert.deepEqual(t.c.state, { kind: "error", error: "model" });
  assert.equal(t.mics, 0);
});

test("press while loading cancels: no mic; the loaded engine is kept for next time", async () => {
  const t = setup();
  t.c.press();
  t.c.press();
  assert.deepEqual(t.c.state, { kind: "idle" });
  await tick();
  await tick();
  assert.equal(t.mics, 0);
  t.c.press();
  await until(() => t.c.state.kind === "listening", "listening");
  assert.equal(t.loads, 1);
});

test("cancel (the order was sent): mic closed, no final text", async () => {
  const t = setup();
  t.c.press();
  await until(() => t.c.state.kind === "listening", "listening");
  t.feed(speech(1));
  const before = t.texts.length;
  t.c.cancel();
  assert.deepEqual(t.c.state, { kind: "idle" });
  assert.equal(t.stopped, 1);
  t.feed(speech(3)); // late frames from the closed mic
  await tick();
  assert.equal(t.texts.length, before);
});

test("dispose closes the mic and the engine", async () => {
  const t = setup();
  t.c.press();
  await until(() => t.c.state.kind === "listening", "listening");
  t.c.dispose();
  assert.equal(t.stopped, 1);
  assert.equal(t.disposed, 1);
});

test("D-rev17: dispose while the model loads: the engine (its worker) is closed when the load ends", async () => {
  const t = setup();
  t.c.press();
  t.c.dispose();
  await tick();
  await tick();
  assert.equal(t.disposed, 1, "the late engine is disposed, not kept");
  assert.equal(t.mics, 0);
});

test("D-rev17: finish (Enter while listening): the last words are written first, then it resolves true", async () => {
  const t = setup();
  t.c.press();
  await until(() => t.c.state.kind === "listening", "listening");
  t.feed(speech(1.3)); // under 2 s: no partial yet, only the final run has these words
  assert.equal(t.texts.length, 0);
  const ok = await t.c.finish();
  assert.equal(ok, true);
  assert.deepEqual(t.texts.at(-1), ["heard 1.3s", true]);
  assert.equal(t.c.state.kind, "idle");
});

test("D-rev17: finish when idle resolves at once; while loading it cancels; after an error it is false", async () => {
  const t = setup();
  assert.equal(await t.c.finish(), true);
  t.c.press();
  assert.equal(t.c.state.kind, "loading");
  assert.equal(await t.c.finish(), true);
  assert.deepEqual(t.c.state, { kind: "idle" });
  const b = setup({ micError: new VoiceError("blocked") });
  b.c.press();
  await until(() => b.c.state.kind === "error", "error");
  assert.equal(await b.c.finish(), false);
});

test("D-rev17: finish while already finishing waits for the same end", async () => {
  const t = setup();
  t.c.press();
  await until(() => t.c.state.kind === "listening", "listening");
  t.feed(speech(0.5));
  t.c.press();
  assert.equal(t.c.state.kind, "finishing");
  assert.equal(await t.c.finish(), true);
  assert.equal(t.c.state.kind, "idle");
  assert.equal(t.texts.at(-1)?.[1], true);
});

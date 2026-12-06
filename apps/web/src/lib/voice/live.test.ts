/** U11 (D-170): live partial text about every 2 s of audio; long talk is cut into segments; stop gives the final text. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { LiveTranscriber } from "./live";
import type { SpeechEngine } from "./engine";

const RATE = 16000;
const audio = (s: number) => new Float32Array(Math.round(RATE * s)).fill(0.1);

/** A fake engine: the text names the audio length in seconds, so each call can be checked. */
function fakeEngine(o: { fail?: boolean; gate?: Promise<void> } = {}) {
  const calls: number[] = [];
  const engine: SpeechEngine = {
    async load() {},
    async transcribe(a) {
      calls.push(a.length / RATE);
      if (o.gate) await o.gate;
      if (o.fail) throw new Error("boom");
      return `s${a.length / RATE}`;
    },
    dispose() {},
  };
  return { engine, calls };
}

const noError = (e: unknown) => assert.fail(`engine error: ${String(e)}`);

function rec() {
  const out: Array<[string, boolean]> = [];
  return { out, onText: (t: string, f: boolean) => out.push([t, f]) };
}

test("a partial about every 2 s of audio; none before", async () => {
  const { engine, calls } = fakeEngine();
  const r = rec();
  const l = new LiveTranscriber(engine, { onText: r.onText, onError: noError });
  l.push(audio(1.5));
  await l.settled();
  assert.deepEqual(calls, []);
  l.push(audio(0.5));
  await l.settled();
  assert.deepEqual(r.out, [["s2", false]]);
  l.push(audio(2));
  await l.settled();
  assert.deepEqual(r.out.at(-1), ["s4", false], "the whole segment so far is transcribed again");
});

test("while the engine is busy, more audio waits for ONE next run (no pile-up)", async () => {
  let open!: () => void;
  const gate = new Promise<void>((res) => (open = res));
  const { engine, calls } = fakeEngine({ gate });
  const r = rec();
  const l = new LiveTranscriber(engine, { onText: r.onText, onError: noError });
  l.push(audio(2));
  await new Promise((res) => setTimeout(res, 0)); // run 1 starts and waits (frames come in separate tasks)
  l.push(audio(2));
  l.push(audio(2));
  l.push(audio(2));
  open();
  await l.settled();
  assert.deepEqual(calls, [2, 8], "one run for the 6 s that came while busy");
  assert.deepEqual(r.out.at(-1), ["s8", false]);
});

test("stop: the final text covers the rest of the audio", async () => {
  const { engine } = fakeEngine();
  const r = rec();
  const l = new LiveTranscriber(engine, { onText: r.onText, onError: noError });
  l.push(audio(2.5));
  const text = await l.finish();
  assert.equal(text, "s2.5");
  assert.deepEqual(r.out.at(-1), ["s2.5", true]);
});

test("stop with no audio: empty final text, no engine call", async () => {
  const { engine, calls } = fakeEngine();
  const r = rec();
  const l = new LiveTranscriber(engine, { onText: r.onText, onError: noError });
  assert.equal(await l.finish(), "");
  assert.deepEqual(calls, []);
  assert.deepEqual(r.out, [["", true]]);
});

test("long talk: a segment closes at 10 s (D-rev17: the partial window is at most ~10 s) and its text is kept", async () => {
  const { engine, calls } = fakeEngine();
  const r = rec();
  const l = new LiveTranscriber(engine, { onText: r.onText, onError: noError });
  for (let i = 0; i < 13; i++) {
    l.push(audio(2)); // 26 s
    await l.settled();
  }
  assert.equal(await l.finish(), "s10 s10 s6", "26 s in 2 s pushes: segments of 10 s");
  assert.ok(Math.max(...calls) <= 10, `no engine call over 10 s: ${calls.join(",")}`);
  const l2 = new LiveTranscriber(engine, { onText: r.onText, onError: noError });
  l2.push(audio(10));
  l2.push(audio(3));
  assert.equal(await l2.finish(), "s10 s3");
});

test("cut: audio before the cut is dropped; new text starts fresh", async () => {
  const { engine } = fakeEngine();
  const r = rec();
  const l = new LiveTranscriber(engine, { onText: r.onText, onError: noError });
  l.push(audio(10));
  l.push(audio(2));
  await l.settled();
  l.cut();
  l.push(audio(3));
  assert.equal(await l.finish(), "s3");
});

test("an engine error is reported once, as an error", async () => {
  const { engine } = fakeEngine({ fail: true });
  const errors: unknown[] = [];
  const r = rec();
  const l = new LiveTranscriber(engine, { onText: r.onText, onError: (e) => errors.push(e) });
  l.push(audio(2));
  await l.settled();
  assert.equal(errors.length, 1);
  assert.deepEqual(r.out, []);
});

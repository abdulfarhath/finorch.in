/** U11 (D-170): mic audio (any rate, any channels) becomes 16 kHz mono Float32 for Whisper. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { StreamResampler, toMono } from "./resample";
import { rms } from "./silence";

const sine = (hz: number, rate: number, seconds: number, amp = 0.5) =>
  Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));

function crossings(a: Float32Array): number {
  let n = 0;
  for (let i = 1; i < a.length; i++) if ((a[i - 1]! < 0) !== (a[i]! < 0)) n++;
  return n;
}

test("48 kHz to 16 kHz: one third of the samples, same tone", () => {
  const out = new StreamResampler(48000, 16000).push(sine(440, 48000, 1));
  assert.ok(Math.abs(out.length - 16000) <= 2, `length ${out.length}`);
  assert.ok(Math.abs(crossings(out) - 880) <= 4, `crossings ${crossings(out)}`);
  assert.ok(Math.abs(rms(out) - rms(sine(440, 48000, 1))) < 0.02, "the level stays");
});

test("44.1 kHz to 16 kHz keeps the length ratio", () => {
  const out = new StreamResampler(44100, 16000).push(sine(300, 44100, 2));
  assert.ok(Math.abs(out.length - 32000) <= 3, `length ${out.length}`);
  assert.ok(Math.abs(crossings(out) - 1200) <= 4);
});

test("chunks of 128 give the same samples as one big push", () => {
  const input = sine(523, 48000, 0.5);
  const whole = new StreamResampler(48000).push(input);
  const r = new StreamResampler(48000);
  const parts: number[] = [];
  for (let i = 0; i < input.length; i += 128) parts.push(...r.push(input.subarray(i, i + 128)));
  assert.equal(parts.length, whole.length);
  for (let i = 0; i < whole.length; i++) assert.ok(Math.abs(parts[i]! - whole[i]!) < 1e-5, `sample ${i}`);
});

test("16 kHz in: samples pass through unchanged (one sample later)", () => {
  const input = sine(200, 16000, 0.1);
  const out = new StreamResampler(16000).push(input);
  assert.equal(out.length, input.length - 1);
  for (let i = 0; i < out.length; i++) assert.ok(Math.abs(out[i]! - input[i]!) < 1e-6);
});

test("a tone above the new top frequency is made much quieter (no loud alias)", () => {
  const input = sine(12000, 48000, 0.5);
  const out = new StreamResampler(48000).push(input);
  assert.ok(rms(out) < rms(input) * 0.5, `in ${rms(input)} out ${rms(out)}`);
});

test("stereo becomes mono by the average of the channels", () => {
  const m = toMono([Float32Array.from([1, 0.5, -1]), Float32Array.from([0, 0.5, 1])]);
  assert.deepEqual([...m], [0.5, 0.5, 0]);
  const one = Float32Array.from([0.1, 0.2]);
  assert.equal(toMono([one]), one, "one channel is used as it is");
  assert.equal(toMono([]).length, 0);
});

test("a bad rate is refused", () => {
  assert.throws(() => new StreamResampler(0));
  assert.throws(() => new StreamResampler(Number.NaN));
});

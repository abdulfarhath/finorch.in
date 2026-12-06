/** U11 (D-170): silence for about 1.5 s after speech stops listening; no speech at all stops after the grace time. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { SilenceDetector, rms } from "./silence";

const RATE = 16000;
const tone = (s: number, amp = 0.1) => Float32Array.from({ length: Math.round(RATE * s) }, (_, i) => amp * Math.sin(i / 3));
const quiet = (s: number) => new Float32Array(Math.round(RATE * s));

test("rms of a known signal", () => {
  assert.equal(rms(new Float32Array(10)), 0);
  assert.equal(rms(Float32Array.from([1, -1, 1, -1])), 1);
  assert.equal(rms(new Float32Array(0)), 0);
});

test("speech, then 1.5 s of silence: stop", () => {
  const d = new SilenceDetector();
  assert.equal(d.push(tone(1)), false);
  assert.equal(d.push(quiet(1.4)), false, "1.4 s is not yet enough");
  assert.equal(d.push(quiet(0.15)), true);
  assert.equal(d.heard, true);
});

test("a pause shorter than 1.5 s does not stop; speech resets the count", () => {
  const d = new SilenceDetector();
  d.push(tone(0.5));
  assert.equal(d.push(quiet(1.2)), false);
  assert.equal(d.push(tone(0.3)), false);
  assert.equal(d.push(quiet(1.2)), false);
});

test("never any speech: stop after the grace time (6 s)", () => {
  const d = new SilenceDetector();
  assert.equal(d.push(quiet(5.9)), false);
  assert.equal(d.push(quiet(0.2)), true);
  assert.equal(d.heard, false);
});

test("low noise under the threshold counts as silence", () => {
  const d = new SilenceDetector();
  d.push(tone(0.5));
  assert.equal(d.push(tone(1.6, 0.004)), true);
});

test("small odd chunks give the same answer", () => {
  const d = new SilenceDetector();
  const all = new Float32Array([...tone(0.6), ...quiet(1.6)]);
  let stopAt = -1;
  for (let i = 0; i < all.length && stopAt < 0; i += 77) if (d.push(all.subarray(i, i + 77))) stopAt = i;
  assert.ok(stopAt > RATE * 0.6 + RATE * 1.4 && stopAt < all.length, `stop at ${stopAt}`);
});

test("options: hold and threshold", () => {
  const d = new SilenceDetector({ holdMs: 500, threshold: 0.2 });
  d.push(tone(0.3, 0.5));
  assert.equal(d.push(tone(0.6, 0.1)), true, "0.1 is under a 0.2 threshold");
});

test("D-rev17: auto gain lifts room noise over 0.01: the floor from the first 0.5 s sets the threshold, so silence still stops", () => {
  const noise = (s: number) => Float32Array.from({ length: Math.round(RATE * s) }, (_, i) => 0.03 * Math.sin(i / 2));
  const d = new SilenceDetector();
  assert.equal(d.push(noise(0.5)), false, "calibration");
  assert.equal(d.push(tone(1, 0.3)), false, "speech well over the noise");
  assert.equal(d.push(noise(1.4)), false);
  assert.equal(d.push(noise(0.15)), true, "1.5 s of noise-level audio after speech = silence");
});

test("D-rev17: speech in the first 0.5 s still counts as heard", () => {
  const d = new SilenceDetector();
  assert.equal(d.push(tone(0.5)), false);
  assert.equal(d.heard, true);
  assert.equal(d.push(quiet(1.55)), true);
});

test("D-rev17: noise only, never speech: the grace time still stops", () => {
  const noise = Float32Array.from({ length: RATE * 7 }, (_, i) => 0.03 * Math.sin(i / 2));
  const d = new SilenceDetector();
  let at = -1;
  for (let i = 0; i < noise.length && at < 0; i += 1600) if (d.push(noise.subarray(i, i + 1600))) at = i + 1600;
  assert.equal(at, RATE * 6);
  assert.equal(d.heard, false);
});

test("D-rev17: listening stops after 60 s even if the talk never pauses", () => {
  const d = new SilenceDetector();
  for (let s = 0; s < 59; s++) assert.equal(d.push(tone(1, 0.3)), false, `second ${s}`);
  assert.equal(d.push(tone(1.1, 0.3)), true);
  assert.equal(d.reason, "max");
});

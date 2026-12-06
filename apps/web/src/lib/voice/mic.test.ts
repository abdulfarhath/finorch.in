/** U11 (D-170): browser mic errors become plain-word error kinds. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { TAP_WORKLET, micErrorKind } from "./mic";

const dom = (name: string) => Object.assign(new Error(name), { name });

test("mic refusals and missing devices map to the right words", () => {
  assert.equal(micErrorKind(dom("NotAllowedError")), "blocked");
  assert.equal(micErrorKind(dom("SecurityError")), "blocked");
  assert.equal(micErrorKind(dom("NotFoundError")), "nomic");
  assert.equal(micErrorKind(dom("OverconstrainedError")), "nomic");
  assert.equal(micErrorKind(dom("NotReadableError")), "failed");
  assert.equal(micErrorKind("odd"), "failed");
});

test("the audio tap averages the channels and copies each frame", () => {
  // Run the worklet source with a fake AudioWorkletProcessor to check it.
  let Made: (new () => { port: { postMessage: (m: Float32Array) => void }; process: (i: Float32Array[][]) => boolean }) | undefined;
  const sent: Float32Array[] = [];
  class AudioWorkletProcessor {
    port = { postMessage: (m: Float32Array) => sent.push(m) };
  }
  new Function("AudioWorkletProcessor", "registerProcessor", TAP_WORKLET)(AudioWorkletProcessor, (_n: string, c: typeof Made) => (Made = c));
  assert.ok(Made);
  const p = new Made();
  const left = Float32Array.from([1, 0]);
  assert.equal(p.process([[left, Float32Array.from([0, 1])]]), true);
  assert.deepEqual([...sent[0]!], [0.5, 0.5]);
  assert.equal(p.process([[]]), true, "no input yet: keep running, send nothing");
  assert.equal(sent.length, 1);
});

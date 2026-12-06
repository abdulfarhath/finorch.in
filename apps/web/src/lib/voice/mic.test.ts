/** U11 (D-170): browser mic errors become plain-word error kinds. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { TAP_WORKLET, micErrorKind, openMic, type MicBrowser } from "./mic";
import { VoiceError } from "./mic-state";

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

/** A fake browser: counts stopped tracks and closed contexts; `fail` picks the step that throws. */
function fakeBrowser(fail: "context" | "module" | "mic" | "none", micError?: Error) {
  const seen = { stopped: 0, closed: 0, revoked: 0 };
  const stream = { getTracks: () => [{ stop: () => void seen.stopped++ }] } as unknown as MediaStream;
  const node = { port: { onmessage: null }, connect: (x: unknown) => x, disconnect() {} };
  const gain = { gain: { value: 1 }, connect: (x: unknown) => x };
  const b: MicBrowser = {
    getUserMedia: async () => {
      if (fail === "mic") throw micError;
      return stream;
    },
    hasWorklet: true,
    newContext: () => {
      if (fail === "context") throw new Error("no audio device");
      return {
        sampleRate: 48000,
        state: "running",
        destination: {},
        audioWorklet: { addModule: async () => { if (fail === "module") throw new Error("bad module"); } },
        createMediaStreamSource: () => ({ connect: (x: unknown) => x, disconnect() {} }),
        createGain: () => gain,
        close: async () => void seen.closed++,
      } as unknown as AudioContext;
    },
    newTap: () => node as unknown as AudioWorkletNode,
    workletUrl: () => "blob:tap",
    revoke: () => void seen.revoked++,
  };
  return { b, seen };
}

const kind = (k: string) => (e: unknown) => e instanceof VoiceError && e.kind === k;

test("D-rev17: the AudioContext cannot be made: the mic tracks are stopped", async () => {
  const f = fakeBrowser("context");
  await assert.rejects(openMic(() => {}, f.b), kind("unsupported"));
  assert.equal(f.seen.stopped, 1);
});

test("D-rev17: the worklet does not load: tracks stopped, context closed, blob URL freed", async () => {
  const f = fakeBrowser("module");
  await assert.rejects(openMic(() => {}, f.b), kind("unsupported"));
  assert.deepEqual(f.seen, { stopped: 1, closed: 1, revoked: 1 });
});

test("mic refused: blocked; no mic API: unsupported; all fine: a handle whose stop frees everything", async () => {
  await assert.rejects(openMic(() => {}, fakeBrowser("mic", Object.assign(new Error("x"), { name: "NotAllowedError" })).b), kind("blocked"));
  await assert.rejects(openMic(() => {}, { ...fakeBrowser("none").b, getUserMedia: undefined }), kind("unsupported"));
  const f = fakeBrowser("none");
  const h = await openMic(() => {}, f.b);
  assert.equal(h.sampleRate, 48000);
  assert.equal(f.seen.stopped, 0);
  h.stop();
  assert.deepEqual(f.seen, { stopped: 1, closed: 1, revoked: 1 });
});

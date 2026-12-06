/**
 * U11 (D-170): the Whisper worker's message handler (with a FAKE pipeline) and the page side engine that talks to it.
 * The real worker file only wires these to `self` and to the optional '@huggingface/transformers' import.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkerEngine, workerHandler, type FromWorker, type Loader, type ToWorker, type WorkerLike } from "./worker-core";

const LOAD = { model: "onnx-community/whisper-base", device: "wasm" as const, dtype: "q8" };

function fakeLoader(o: { fail?: boolean } = {}) {
  const seen: Array<{ language?: string; length: number }> = [];
  const loader: Loader = async (model, opts) => {
    opts.onProgress({ status: "progress", file: "encoder.onnx", loaded: 30, total: 100 });
    opts.onProgress({ status: "progress", file: "encoder.onnx", loaded: 100, total: 100 });
    if (o.fail) throw new Error(`cannot fetch ${model}`);
    return async (audio, language) => {
      seen.push({ language, length: audio.length });
      if (audio.length === 0) throw new Error("empty");
      return ` text of ${audio.length} `;
    };
  };
  return { loader, seen };
}

/** A fake Worker: messages go to the handler and answers come back on the next tick, like a real worker. */
function fakeWorker(loader: Loader): WorkerLike & { terminated: boolean; sent: ToWorker[] } {
  const w = {
    onmessage: null as ((e: { data: FromWorker }) => void) | null,
    terminated: false,
    sent: [] as ToWorker[],
    postMessage(m: ToWorker) {
      w.sent.push(m);
      void handle(m);
    },
    terminate() {
      w.terminated = true;
    },
  };
  const handle = workerHandler(loader, (m) => setTimeout(() => w.onmessage?.({ data: m }), 0));
  return w;
}

test("handler: load sends progress then ready; transcribe sends trimmed text with the request id", async () => {
  const out: FromWorker[] = [];
  const h = workerHandler(fakeLoader().loader, (m) => out.push(m));
  await h({ type: "load", ...LOAD });
  assert.deepEqual(out, [{ type: "progress", pct: 30 }, { type: "progress", pct: 100 }, { type: "ready" }]);
  await h({ type: "transcribe", id: 7, audio: new Float32Array(16) });
  assert.deepEqual(out.at(-1), { type: "text", id: 7, text: "text of 16" });
});

test("handler: a load error is a loadError; transcribe before load is a textError", async () => {
  const out: FromWorker[] = [];
  const h = workerHandler(fakeLoader({ fail: true }).loader, (m) => out.push(m));
  await h({ type: "transcribe", id: 1, audio: new Float32Array(4) });
  assert.deepEqual(out.at(-1), { type: "textError", id: 1, message: "not loaded" });
  await h({ type: "load", ...LOAD });
  assert.deepEqual(out.at(-1), { type: "loadError", message: "cannot fetch onnx-community/whisper-base" });
});

test("handler: a second load while loading waits for the same pipeline", async () => {
  let made = 0;
  const loader: Loader = async () => {
    made++;
    await new Promise((r) => setTimeout(r, 5));
    return async () => "x";
  };
  const out: FromWorker[] = [];
  const h = workerHandler(loader, (m) => out.push(m));
  await Promise.all([h({ type: "load", ...LOAD }), h({ type: "load", ...LOAD })]);
  assert.equal(made, 1);
  assert.equal(out.filter((m) => m.type === "ready").length, 2);
});

test("handler: the language goes to the pipeline (auto = none)", async () => {
  const f = fakeLoader();
  const h = workerHandler(f.loader, () => {});
  await h({ type: "load", ...LOAD });
  await h({ type: "transcribe", id: 1, audio: new Float32Array(2) });
  await h({ type: "load", ...LOAD, language: "hi" });
  await h({ type: "transcribe", id: 2, audio: new Float32Array(3) });
  assert.deepEqual(f.seen, [{ language: undefined, length: 2 }, { language: "hi", length: 3 }]);
});

test("engine: load resolves after ready with progress; transcribe answers match their ids", async () => {
  const w = fakeWorker(fakeLoader().loader);
  const e = createWorkerEngine(w, LOAD);
  const pcts: number[] = [];
  await e.load((p) => pcts.push(p));
  assert.deepEqual(pcts, [30, 100]);
  const [a, b] = await Promise.all([e.transcribe(new Float32Array(10)), e.transcribe(new Float32Array(20))]);
  assert.equal(a, "text of 10");
  assert.equal(b, "text of 20");
  await assert.rejects(e.transcribe(new Float32Array(0)), /empty/);
  e.dispose();
  assert.equal(w.terminated, true);
  await assert.rejects(e.transcribe(new Float32Array(5)), /closed/);
});

test("engine: the audio sent is a copy (the caller's array stays usable)", async () => {
  const w = fakeWorker(fakeLoader().loader);
  const e = createWorkerEngine(w, LOAD);
  await e.load(() => {});
  const mine = new Float32Array(8).fill(1);
  await e.transcribe(mine);
  const sent = w.sent.find((m) => m.type === "transcribe");
  assert.ok(sent && sent.type === "transcribe" && sent.audio !== mine);
  assert.equal(mine.length, 8);
});

test("engine: a load error rejects load", async () => {
  const e = createWorkerEngine(fakeWorker(fakeLoader({ fail: true }).loader), LOAD);
  await assert.rejects(e.load(() => {}), /cannot fetch/);
});

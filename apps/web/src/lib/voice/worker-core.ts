/**
 * U11 (D-170): the Whisper worker's message protocol. `workerHandler` runs inside the Web Worker (voice.worker.ts)
 * with the real loader (transformers-load.ts); `createWorkerEngine` is the page side SpeechEngine that talks to it.
 * Both are plain functions so tests run them with a fake pipeline and a fake Worker.
 */
import { ProgressTracker, type ProgressEvent, type SpeechEngine } from "./engine";

export type LoadRequest = { model: string; device: "webgpu" | "wasm"; dtype: string | Record<string, string>; language?: string };

export type ToWorker = ({ type: "load" } & LoadRequest) | { type: "transcribe"; id: number; audio: Float32Array };

export type FromWorker =
  | { type: "progress"; pct: number }
  | { type: "ready" }
  | { type: "loadError"; message: string }
  | { type: "text"; id: number; text: string }
  | { type: "textError"; id: number; message: string };

/** 16 kHz audio (and an optional language code; none = the library's default) to text. */
export type Asr = (audio: Float32Array, language?: string) => Promise<string>;

/** Loads the model; `onProgress` gets the library's raw progress events. */
export type Loader = (
  model: string,
  o: { device: LoadRequest["device"]; dtype: LoadRequest["dtype"]; onProgress: (e: ProgressEvent) => void },
) => Promise<Asr>;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function workerHandler(load: Loader, post: (m: FromWorker) => void): (m: ToWorker) => Promise<void> {
  let asr: Promise<Asr> | null = null;
  let language: string | undefined;
  return async (m) => {
    if (m.type === "load") {
      language = m.language;
      if (!asr) {
        const tracker = new ProgressTracker();
        asr = load(m.model, {
          device: m.device,
          dtype: m.dtype,
          onProgress: (e) => {
            const pct = tracker.update(e);
            if (pct !== null && e.status === "progress") post({ type: "progress", pct });
          },
        });
        asr.catch(() => (asr = null)); // a failed load can be tried again
      }
      try {
        await asr;
        post({ type: "ready" });
      } catch (e) {
        post({ type: "loadError", message: messageOf(e) });
      }
      return;
    }
    if (!asr) return post({ type: "textError", id: m.id, message: "not loaded" });
    try {
      const text = await (await asr)(m.audio, language);
      post({ type: "text", id: m.id, text: text.replace(/\s+/g, " ").trim() });
    } catch (e) {
      post({ type: "textError", id: m.id, message: messageOf(e) });
    }
  };
}

/** The parts of a Worker used here (a fake in tests). */
export type WorkerLike = {
  onmessage: ((e: { data: FromWorker }) => void) | null;
  postMessage: (m: ToWorker, transfer?: Transferable[]) => void;
  terminate: () => void;
};

export function createWorkerEngine(w: WorkerLike, req: LoadRequest): SpeechEngine {
  let nextId = 1;
  let closed = false;
  const waiting = new Map<number, { ok: (t: string) => void; fail: (e: Error) => void }>();
  let loadWait: { ok: () => void; fail: (e: Error) => void; progress: (pct: number) => void } | null = null;

  w.onmessage = ({ data: m }) => {
    if (m.type === "progress") loadWait?.progress(m.pct);
    else if (m.type === "ready") loadWait?.ok();
    else if (m.type === "loadError") loadWait?.fail(new Error(m.message));
    else {
      const p = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.type === "text") p?.ok(m.text);
      else p?.fail(new Error(m.message));
    }
  };

  return {
    load(onProgress) {
      return new Promise<void>((ok, fail) => {
        loadWait = { ok, fail, progress: onProgress };
        w.postMessage({ type: "load", ...req });
      });
    },
    transcribe(audio) {
      if (closed) return Promise.reject(new Error("voice engine closed"));
      const id = nextId++;
      const copy = audio.slice(); // the copy's buffer moves to the worker; the caller keeps its array
      return new Promise<string>((ok, fail) => {
        waiting.set(id, { ok, fail });
        w.postMessage({ type: "transcribe", id, audio: copy }, [copy.buffer]);
      });
    },
    dispose() {
      closed = true;
      w.onmessage = null;
      w.terminate();
      for (const p of waiting.values()) p.fail(new Error("voice engine closed"));
      waiting.clear();
    },
  };
}

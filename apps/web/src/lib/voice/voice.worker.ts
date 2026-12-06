/**
 * U11 (D-170): the voice Web Worker. Whisper runs here so the page stays smooth. Messages: worker-core.ts.
 * Started by whisper-engine.ts with `new Worker(new URL("./voice.worker.ts", import.meta.url), { type: "module" })`.
 */
import { loadWhisper } from "./transformers-load";
import { workerHandler, type FromWorker, type ToWorker } from "./worker-core";

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage: (m: FromWorker) => void;
};

const handle = workerHandler(loadWhisper, (m) => scope.postMessage(m));
scope.onmessage = (e) => void handle(e.data);

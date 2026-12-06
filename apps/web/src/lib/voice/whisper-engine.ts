/**
 * U11 (D-170): the browser SpeechEngine: Whisper in the voice worker. Picks the model for this device (engine.ts),
 * and remembers when whisper-base was slower than real time here, so the next start uses whisper-tiny. D-rev17: the
 * note holds the time it was written and ends after 7 days (SLOW_DAYS), so base is measured again.
 * Loaded by the order box only when the feature check passes and the user presses the mic.
 */
import { pickModel, slowDevice, slowFlagActive, type SpeechEngine } from "./engine";
import { WHISPER_RATE } from "./resample";
import { createWorkerEngine, type WorkerLike } from "./worker-core";

const SLOW_KEY = "finorch.voice.slow";

function wasSlow(): boolean {
  try {
    return slowFlagActive(localStorage.getItem(SLOW_KEY), Date.now());
  } catch {
    return false;
  }
}

export function createWhisperEngine(): SpeechEngine {
  const nav = navigator as Navigator & { gpu?: unknown; deviceMemory?: number };
  const pick = pickModel({ webgpu: !!nav.gpu, cores: nav.hardwareConcurrency || undefined, memoryGb: nav.deviceMemory, wasSlow: wasSlow() });
  const worker = new Worker(new URL("./voice.worker.ts", import.meta.url), { type: "module" });
  // A Worker has every WorkerLike member; its onmessage is typed for any MessageEvent, ours for the protocol's.
  const engine = createWorkerEngine(worker as unknown as WorkerLike, pick);
  const runs: { audioS: number; tookS: number }[] = [];
  return {
    load: engine.load,
    dispose: engine.dispose,
    async transcribe(audio) {
      const t0 = performance.now();
      const text = await engine.transcribe(audio);
      runs.push({ audioS: audio.length / WHISPER_RATE, tookS: (performance.now() - t0) / 1000 });
      if (runs.length > 6) runs.shift();
      if (slowDevice(runs)) {
        try {
          if (!wasSlow()) localStorage.setItem(SLOW_KEY, String(Date.now()));
        } catch {
          // private mode: the check runs again next time
        }
      }
      return text;
    },
  };
}

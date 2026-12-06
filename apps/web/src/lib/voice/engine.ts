/**
 * U11 (D-170): talk instead of typing. The speech engine contract, the model choice and the feature check.
 * Speech-to-text runs in the browser (Whisper via transformers.js in a Web Worker); the audio never leaves the computer.
 * The browser's Web Speech API is NOT used: Brave turns it off and Chrome sends the audio to Google.
 * Docs: docs/product/VOICE.md.
 */

/** Speech to text. `transcribe` takes 16 kHz mono samples and gives plain text (may be empty). */
export interface SpeechEngine {
  /** Downloads (first use; then the browser cache) and starts the model. `onProgress` gets 0-100. */
  load(onProgress: (pct: number) => void): Promise<void>;
  transcribe(audio16k: Float32Array): Promise<string>;
  dispose(): void;
}

/** Multilingual models (English, Hindi; Hinglish comes out in Latin letters). ONNX weights, MIT (OpenAI Whisper). */
export const MODELS = {
  base: "onnx-community/whisper-base",
  tiny: "onnx-community/whisper-tiny",
} as const;

export type ModelPick = {
  model: string;
  device: "webgpu" | "wasm";
  /** transformers.js v3 `dtype`: one for all parts, or per part (WebGPU: fp32 encoder, q4 decoder). */
  dtype: string | Record<string, string>;
};

/**
 * whisper-base by default; whisper-tiny on a slow device (no WebGPU and 4 cores or fewer, or under 4 GB memory),
 * or when base was slower than real time here before. Unknown cores or memory (Brave hides them) count as enough.
 */
export function pickModel(d: { webgpu: boolean; cores?: number; memoryGb?: number; wasSlow?: boolean }): ModelPick {
  const weak = !d.webgpu && ((d.cores !== undefined && d.cores <= 4) || (d.memoryGb !== undefined && d.memoryGb < 4));
  const model = d.wasSlow || weak ? MODELS.tiny : MODELS.base;
  return d.webgpu
    ? { model, device: "webgpu", dtype: { encoder_model: "fp32", decoder_model_merged: "q4" } }
    : { model, device: "wasm", dtype: "q8" };
}

/** True when 3 or more runs were seen and most took longer than the audio they covered. */
export function slowDevice(runs: { audioS: number; tookS: number }[]): boolean {
  if (runs.length < 3) return false;
  return runs.filter((r) => r.tookS > r.audioS).length * 2 > runs.length;
}

/** D-rev17: the "base was too slow here" note lasts this many days; then base is tried again. */
export const SLOW_DAYS = 7;

/** `stored` = the time (ms) the device was found slow, as saved in localStorage. */
export function slowFlagActive(stored: string | null, now: number): boolean {
  if (!stored || !/^\d{10,}$/.test(stored)) return false;
  const at = Number(stored);
  return at <= now && now - at < SLOW_DAYS * 24 * 3600 * 1000;
}

/** A transformers.js `progress_callback` event (only the fields used here). */
export type ProgressEvent = { status: string; file?: string; loaded?: number; total?: number };

/** One 0-100 number for all model files together (bytes); it never goes back. null before any byte count. */
export class ProgressTracker {
  private files = new Map<string, { loaded: number; total: number }>();
  private last: number | null = null;

  update(e: ProgressEvent): number | null {
    if (e.status === "ready") return this.set(100);
    if (!e.file) return this.last;
    if (e.status === "done") {
      const f = this.files.get(e.file);
      if (f) f.loaded = f.total;
    } else if (e.status === "progress" && Number.isFinite(e.loaded) && Number.isFinite(e.total) && e.total! > 0) {
      this.files.set(e.file, { loaded: Math.min(e.loaded!, e.total!), total: e.total! });
    }
    let loaded = 0;
    let total = 0;
    for (const f of this.files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    return total > 0 ? this.set((loaded / total) * 100) : this.last;
  }

  private set(p: number): number {
    this.last = Math.round(Math.max(this.last ?? 0, Math.min(100, p)));
    return this.last;
  }
}

/**
 * The feature check: the mic button shows only when the owner set NEXT_PUBLIC_VOICE=1 AND the package is installed
 * (next.config.ts sets NEXT_PUBLIC_VOICE_ENGINE=1 when `@huggingface/transformers` is in apps/web/node_modules).
 */
export function voiceEnabled(env: { NEXT_PUBLIC_VOICE?: string; NEXT_PUBLIC_VOICE_ENGINE?: string }): boolean {
  return env.NEXT_PUBLIC_VOICE === "1" && env.NEXT_PUBLIC_VOICE_ENGINE === "1";
}

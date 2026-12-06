/**
 * U11 (D-170): the real Whisper loader, used only inside the voice worker. With the feature off, the worker is not
 * in the bundle at all (build-time branch in components/deck/use-voice.ts, D-rev17), so neither webpack nor
 * Turbopack resolves this import. `turbopackOptional` is a second guard for Turbopack only (a build with
 * NEXT_PUBLIC_VOICE=1 but no package still passes; the button stays hidden because NEXT_PUBLIC_VOICE_ENGINE=0). Model files come from the Hugging Face hub on first use and stay
 * in the browser's Cache API ("transformers-cache"); later loads read the cache.
 */
import type { Loader } from "./worker-core";

export const loadWhisper: Loader = async (model, o) => {
  const t = await import(/* turbopackOptional: true */ "@huggingface/transformers");
  t.env.allowLocalModels = false; // never ask our own server for /models/...
  t.env.useBrowserCache = true;
  const asr = await t.pipeline("automatic-speech-recognition", model, {
    device: o.device,
    dtype: o.dtype,
    progress_callback: o.onProgress,
  });
  return async (audio, language) => {
    const out = await asr(audio, { task: "transcribe", ...(language ? { language } : {}), chunk_length_s: 30, stride_length_s: 5 });
    return Array.isArray(out) ? out.map((x) => x.text).join(" ") : out.text;
  };
};

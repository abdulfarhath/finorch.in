/**
 * U11 (D-170): the real Whisper loader, used only inside the voice worker. The package import is optional:
 * `turbopackOptional` lets the app build while '@huggingface/transformers' is not installed (Next 16 Turbopack; the
 * mic button is hidden then, so this never runs). Model files come from the Hugging Face hub on first use and stay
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

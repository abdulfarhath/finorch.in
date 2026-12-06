# Voice input: talk instead of typing (U11, D-170)

The order box has a mic button left of send. Press it and talk. Your words appear in the box while you talk.
Press again, or stay silent for about 1.5 s, and it stops. Then read the words, change them if needed, and send.

**Status: built, OFF.** The button is hidden until the owner does the enable steps below.
Nothing was downloaded or installed to build it.

## How it works

```
 mic (getUserMedia)
   |  AudioWorklet tap: mono Float32 frames at the mic's rate (44.1 / 48 kHz)
   v
 resampler (lib/voice/resample.ts) -> 16 kHz mono
   |------------------------------> silence check (lib/voice/silence.ts): 1.5 s quiet after speech = stop
   v
 live text (lib/voice/live.ts): every ~2 s of new audio, the current segment is read again
   |  (a segment closes at 25 s; Whisper reads at most 30 s)
   v
 voice Web Worker (lib/voice/voice.worker.ts): Whisper via transformers.js (WebGPU, else WASM)
   |
   v
 order box (components/deck/use-voice.ts + lib/voice/box-merge.ts): the words go in at the caret,
 each partial replaces the last one; what you type before or after them stays
```

| Part | File |
|---|---|
| Engine contract `SpeechEngine { load(onProgress), transcribe(16 kHz Float32) -> text, dispose }`, model choice, feature check | `apps/web/src/lib/voice/engine.ts` |
| Worker messages (page side engine + worker handler) | `apps/web/src/lib/voice/worker-core.ts` |
| Worker entry, real loader (the only place the package is imported) | `voice.worker.ts`, `transformers-load.ts` |
| Types for the package (so typecheck passes without it) | `transformers.d.ts` |
| Mic, resampler, silence check | `mic.ts`, `resample.ts`, `silence.ts` |
| Button states, controller | `mic-state.ts`, `controller.ts` |
| Button, hook, order box | `components/deck/MicButton.tsx`, `use-voice.ts`, `OrderBox.tsx` |
| Words on screen | `VOICE_TERMS` in `packages/shared/src/terms.ts` |
| "Is the package installed?" (read by `next.config.ts`) | `installed.ts` |

**Button states:** idle -> loading (first use: "Getting the voice model ready… 42%") -> listening (pulsing red dot,
`aria-pressed="true"`, "Listening… Press the mic again to stop.") -> finishing ("Writing your last words…") -> idle.
Errors (plain words): mic blocked, no mic, browser cannot record, model did not load, mic stopped. A press on an
error tries again. A press while loading cancels. The status line is the order box's `aria-live` line.

**Model:** `onnx-community/whisper-base` (multilingual). A slow device (no WebGPU and 4 cores or fewer, or under
4 GB memory, or base was slower than real time here before) uses `onnx-community/whisper-tiny`. WebGPU: fp32
encoder + q4 decoder; WASM: q8.

**Language:** the request asks for "auto". transformers.js v3 does not detect the language itself: with no
language it uses English. In practice: English works; Hinglish comes out in Latin letters (good for orders like
"chinnu ko hi bolo"); pure Hindi in Devanagari needs `language: "hi"` (the worker accepts it in the load message;
a setting for it can come later).

**"Send at once":** `OrderBox` has a `voiceSendAtOnce` prop, off by default. When on, the box's own send runs
after the final words are in the box.

## Privacy

- The audio never leaves the browser. It goes from the mic to the worker in the same tab and is then dropped.
  No audio is stored, logged or sent to our server or to any AI.
- Only the text goes anywhere, and only when you press send. It is the same text box as typing, so it gets the
  same PII check (`giveOrder` -> `scanPii` + `hintHasSecret` in `app/(app)/chat/actions.ts`). R2/R3 stay as they are.
- The browser's Web Speech API is NOT used: Brave turns it off, and Chrome sends the audio to Google.
- What the browser downloads on first use: the model files from huggingface.co (Hugging Face CDN) and the ONNX
  Runtime WASM files from cdn.jsdelivr.net (the transformers.js default). Both are files only; no audio goes out.
  They stay in the browser's Cache API ("transformers-cache"), so later uses work from the cache.

## Sizes (approximate)

| Model | Download (quantised, approximate) | Speed |
|---|---|---|
| whisper-tiny | about 40 MB | fast on most laptops (WASM) |
| whisper-base | about 75-150 MB (depends on the dtype mix: q8 on WASM, fp32 encoder + q4 decoder on WebGPU) | good with WebGPU; on WASM a few seconds per partial |
| ONNX Runtime WASM | about 10-25 MB | once, then cached |

These numbers are from memory of the published files, not measured here. Measure them on the first real run.

## Licences

| What | Licence |
|---|---|
| transformers.js (`@huggingface/transformers` v3) | Apache-2.0 |
| ONNX Runtime Web (a dependency of it) | MIT |
| Whisper weights (OpenAI; ONNX copies under `onnx-community/`) | MIT |

All allow commercial use. When the package is installed it is a normal dependency (lockfile), not copied code,
so no `THIRD_PARTY_NOTICES.md` row is needed for it.

## Enable steps (for the owner)

1. Approve the download, then install the package (Apache-2.0) in the web app:
   ```
   pnpm --filter @orchesh/web add @huggingface/transformers
   ```
   (`pnpm --filter web …` also works when pnpm matches the short name.) This writes `apps/web/package.json` and
   `pnpm-lock.yaml`; commit both.
2. Add this line to the root `.env` (the dev server reads it):
   ```
   NEXT_PUBLIC_VOICE=1
   ```
   For a production build, set it in the build environment too: `NEXT_PUBLIC_*` values are fixed at build time.
3. Restart the app (dev: stop and start `pnpm dev`; prod: build again). `next.config.ts` sees the package and
   sets `NEXT_PUBLIC_VOICE_ENGINE=1`; with step 2 the mic button shows.
4. First press in the browser: allow the mic. The model downloads once (progress in the status line).

**To turn it off again:** remove `NEXT_PUBLIC_VOICE=1` (the button hides), or also `pnpm --filter @orchesh/web
remove @huggingface/transformers`.

**After step 1, check:** `pnpm typecheck && pnpm test && pnpm --filter @orchesh/web build`. The test
`lib/voice/installed.test.ts` does not depend on the package being there or not. Typecheck uses the declaration in
`lib/voice/transformers.d.ts` (TypeScript reads an ambient module declaration before node_modules). If the build
then fails on `sharp` or `onnxruntime-node` in the browser bundle, add to `next.config.ts`:
`turbopack: { resolveAlias: { sharp: { browser: "./src/lib/voice/empty.ts" }, "onnxruntime-node": { browser: "./src/lib/voice/empty.ts" } } }`
with an empty `empty.ts` (`export {};`). This was not needed to build without the package and could not be tried.

## Build without the package

The only import of the package is `import(/* turbopackOptional: true */ "@huggingface/transformers")` in
`transformers-load.ts`, inside the worker. Next 16 Turbopack (used by `next build` and the dev server) then builds
with no error and the import throws "Cannot find module" if it ever runs. It never runs while the package is
missing, because the button is hidden (`NEXT_PUBLIC_VOICE_ENGINE=0`). Webpack does not support
`turbopackOptional`; this repo does not use webpack.

## Options looked at

| Option | Verdict | Why |
|---|---|---|
| Browser Web Speech API | no | Brave turns it off; Chrome sends audio to Google (breaks "audio stays here") |
| transformers.js + Whisper (as in xenova/whisper-web) | **adopt** | Apache-2.0 / MIT, runs in the browser (WebGPU or WASM), multilingual, cached |
| whisper.cpp compiled to WASM | later, maybe | MIT and fast, but needs a WASM build step and serving the model files ourselves |
| Moonshine (Useful Sensors) | no for now | fast and small, but the open models are English first; Hindi is the need |
| Vosk (WASM) | no | Apache-2.0, small Hindi model, but lower accuracy and no Hinglish |
| A cloud speech API | no | audio would leave the computer; costs money |

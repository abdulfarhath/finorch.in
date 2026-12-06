/**
 * U11 (D-170): the small part of '@huggingface/transformers' (v3, Apache-2.0) that lib/voice uses. The package is
 * optional and not installed until the owner approves it (docs/product/VOICE.md); this declaration lets typecheck
 * pass without it. TypeScript reads this ambient declaration before node_modules, so it also holds after install.
 */
declare module "@huggingface/transformers" {
  export const env: { allowLocalModels: boolean; useBrowserCache: boolean };
  export type ProgressInfo = { status: string; file?: string; loaded?: number; total?: number; progress?: number };
  export type AsrOutput = { text: string } | { text: string }[];
  export function pipeline(
    task: "automatic-speech-recognition",
    model: string,
    options?: {
      device?: "webgpu" | "wasm";
      dtype?: string | Record<string, string>;
      progress_callback?: (p: ProgressInfo) => void;
    },
  ): Promise<(audio: Float32Array, options?: { task?: "transcribe"; language?: string; chunk_length_s?: number; stride_length_s?: number }) => Promise<AsrOutput>>;
}

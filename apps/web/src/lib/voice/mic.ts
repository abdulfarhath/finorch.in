/**
 * U11 (D-170): the mic in the browser. getUserMedia -> AudioWorklet (the tap below, loaded from a Blob URL, no file
 * to serve) -> mono Float32 frames at the mic's own rate. The controller resamples them to 16 kHz. Audio stays in
 * this page and the voice worker; nothing is sent anywhere.
 */
import type { MicHandle } from "./controller";
import { VoiceError, type VoiceErrorKind } from "./mic-state";

/** AudioWorklet source: averages the channels of each 128-sample block and posts a copy to the page. */
export const TAP_WORKLET = `
class FinorchTap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0];
    if (ch && ch.length && ch[0]) {
      const n = ch[0].length;
      const m = new Float32Array(n);
      for (const c of ch) for (let i = 0; i < n; i++) m[i] += c[i] / ch.length;
      this.port.postMessage(m, [m.buffer]);
    }
    return true;
  }
}
registerProcessor("finorch-tap", FinorchTap);
`;

export function micErrorKind(e: unknown): VoiceErrorKind {
  const name = e && typeof e === "object" && "name" in e ? String((e as { name: unknown }).name) : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "blocked";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "nomic";
  return "failed";
}

export async function openMic(onFrames: (frames: Float32Array) => void): Promise<MicHandle> {
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === "undefined") throw new VoiceError("unsupported");
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (e) {
    throw new VoiceError(micErrorKind(e));
  }
  const stopTracks = () => stream.getTracks().forEach((t) => t.stop());
  const ctx = new AudioContext();
  try {
    const url = URL.createObjectURL(new Blob([TAP_WORKLET], { type: "text/javascript" }));
    try {
      await ctx.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    const src = ctx.createMediaStreamSource(stream);
    const tap = new AudioWorkletNode(ctx, "finorch-tap");
    // A silent gain to the speakers keeps the tap running in every browser; nothing is heard.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    tap.port.onmessage = (e: MessageEvent<Float32Array>) => onFrames(e.data);
    src.connect(tap).connect(mute).connect(ctx.destination);
    if (ctx.state === "suspended") await ctx.resume();
    return {
      sampleRate: ctx.sampleRate,
      stop() {
        tap.port.onmessage = null;
        src.disconnect();
        tap.disconnect();
        stopTracks();
        void ctx.close();
      },
    };
  } catch {
    stopTracks();
    void ctx.close();
    throw new VoiceError("unsupported");
  }
}

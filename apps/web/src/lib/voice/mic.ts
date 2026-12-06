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

/** The browser parts openMic uses (fakes in tests). */
export type MicBrowser = {
  getUserMedia: ((c: MediaStreamConstraints) => Promise<MediaStream>) | undefined;
  hasWorklet: boolean;
  newContext: () => AudioContext;
  newTap: (ctx: AudioContext) => AudioWorkletNode;
  workletUrl: () => string;
  revoke: (url: string) => void;
};

function browser(): MicBrowser {
  const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
  return {
    getUserMedia: md?.getUserMedia ? (c) => md.getUserMedia(c) : undefined,
    hasWorklet: typeof AudioWorkletNode !== "undefined",
    newContext: () => new AudioContext(),
    newTap: (ctx) => new AudioWorkletNode(ctx, "finorch-tap"),
    workletUrl: () => URL.createObjectURL(new Blob([TAP_WORKLET], { type: "text/javascript" })),
    revoke: (url) => URL.revokeObjectURL(url),
  };
}

export async function openMic(onFrames: (frames: Float32Array) => void, b: MicBrowser = browser()): Promise<MicHandle> {
  if (!b.getUserMedia || !b.hasWorklet) throw new VoiceError("unsupported");
  let stream: MediaStream;
  try {
    stream = await b.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (e) {
    throw new VoiceError(micErrorKind(e));
  }
  const stopTracks = () => stream.getTracks().forEach((t) => t.stop());
  // D-rev17: from here on, ANY failure (also `new AudioContext()` itself) stops the mic tracks.
  let ctx: AudioContext | null = null;
  try {
    ctx = b.newContext();
    const url = b.workletUrl();
    try {
      await ctx.audioWorklet.addModule(url);
    } finally {
      b.revoke(url);
    }
    const c = ctx;
    const src = c.createMediaStreamSource(stream);
    const tap = b.newTap(c);
    // A silent gain to the speakers keeps the tap running in every browser; nothing is heard.
    const mute = c.createGain();
    mute.gain.value = 0;
    tap.port.onmessage = (e: MessageEvent<Float32Array>) => onFrames(e.data);
    src.connect(tap).connect(mute).connect(c.destination);
    if (c.state === "suspended") await c.resume();
    return {
      sampleRate: c.sampleRate,
      stop() {
        tap.port.onmessage = null;
        src.disconnect();
        tap.disconnect();
        stopTracks();
        void c.close();
      },
    };
  } catch {
    stopTracks();
    void ctx?.close();
    throw new VoiceError("unsupported");
  }
}

/**
 * U11 (D-170): the voice controller. Framework-free: the React hook (components/deck/use-voice.ts) wraps it, and
 * tests drive it with a fake engine and a fake mic. One press starts (model, then mic), the next press or 1.5 s of
 * silence stops; the words go out live through `onText` and end with one final call.
 */
import type { SpeechEngine } from "./engine";
import { LiveTranscriber } from "./live";
import { VoiceError, micStep, type MicEvent, type MicState } from "./mic-state";
import { StreamResampler } from "./resample";
import { SilenceDetector } from "./silence";

export type MicHandle = { sampleRate: number; stop: () => void };

export type ControllerDeps = {
  /** Creates and loads the engine (called once; the engine is kept). `onProgress` gets 0-100. */
  loadEngine: (onProgress: (pct: number) => void) => Promise<SpeechEngine>;
  /** Asks for the mic and starts sending mono frames at the mic's own rate. Throws VoiceError on a refusal. */
  openMic: (onFrames: (frames: Float32Array) => void) => Promise<MicHandle>;
  onState: (s: MicState) => void;
  /** The whole voice text of this listening turn (it replaces the last one); `final` once at the end. */
  onText: (text: string, final: boolean) => void;
  /** Listening starts: the box marks where the words go. */
  onStart: () => void;
};

/** One listening turn: the mic, the resampler, the silence check and the live text. */
type Turn = { mic: MicHandle; live: LiveTranscriber; closed: boolean };

export class VoiceController {
  state: MicState = { kind: "idle" };
  private engine: SpeechEngine | null = null;
  private loading: Promise<SpeechEngine> | null = null;
  /** Grows on every start and cancel: work from an older press stops when it sees a new number. */
  private run = 0;
  private turn: Turn | null = null;
  /** Model progress goes to the newest press only (a cancelled press's load keeps going and is kept). */
  private progress: (pct: number) => void = () => {};
  /** D-rev17: set by dispose; an engine whose load ends later is closed at once (its worker would leak). */
  private disposed = false;
  /** Waiting `finish` calls: told true when a turn ends idle, false when it ends in an error. */
  private ends: Array<(ok: boolean) => void> = [];

  constructor(private readonly d: ControllerDeps) {}

  press(): void {
    const k = this.state.kind;
    if (k === "listening") return void this.stop(false);
    if (k === "loading") {
      this.run++;
      this.emit({ type: "press", ready: this.engine !== null });
      return;
    }
    if (k === "idle" || k === "error") {
      this.emit({ type: "press", ready: this.engine !== null });
      void this.start(++this.run);
    }
  }

  /**
   * D-rev17: stop and wait for the last words (Enter while listening: the final run covers the audio since the
   * last partial, so nothing is lost). Resolves true when the turn ended idle, false on an error.
   * Idle: true at once. Loading: cancels, true. Error: false.
   */
  finish(): Promise<boolean> {
    const k = this.state.kind;
    if (k === "idle") return Promise.resolve(true);
    if (k === "error") return Promise.resolve(false);
    if (k === "loading") {
      this.cancel();
      return Promise.resolve(true);
    }
    const end = new Promise<boolean>((res) => this.ends.push(res));
    if (k === "listening") void this.stop(false);
    return end;
  }

  /** The user took the voice words (edited inside them): drop the audio so far, keep listening. */
  cut(): void {
    this.turn?.live.cut();
  }

  /** Stops at once with no final text (the order was sent, or the page closes). */
  cancel(): void {
    this.run++;
    this.close();
    if (this.state.kind !== "idle") this.emit({ type: "cancel" });
  }

  dispose(): void {
    this.disposed = true;
    this.cancel();
    this.engine?.dispose();
    this.engine = null;
  }

  private kind(): MicState["kind"] {
    return this.state.kind;
  }

  private emit(e: MicEvent): void {
    const next = micStep(this.state, e);
    if (next === this.state) return;
    this.state = next;
    this.d.onState(next);
    if (next.kind === "idle" || next.kind === "error") {
      const ends = this.ends;
      this.ends = [];
      for (const f of ends) f(next.kind === "idle");
    }
  }

  private async start(run: number): Promise<void> {
    let engine: SpeechEngine;
    try {
      this.progress = (pct) => {
        if (run === this.run) this.emit({ type: "progress", pct });
      };
      engine = await this.getEngine();
    } catch {
      if (run === this.run) this.emit({ type: "fail", error: "model" });
      return;
    }
    if (run !== this.run) return;
    const resampler: { r: StreamResampler | null } = { r: null };
    const silence = new SilenceDetector();
    const live = new LiveTranscriber(engine, {
      onText: (t, final) => {
        if (run === this.run) this.d.onText(t, final);
      },
      onError: () => {
        if (run !== this.run) return;
        this.close();
        this.emit({ type: "fail", error: "model" });
      },
    });
    let mic: MicHandle;
    try {
      mic = await this.d.openMic((frames) => {
        const t = this.turn;
        if (run !== this.run || !t || t.closed || !resampler.r) return;
        const pcm = resampler.r.push(frames);
        live.push(pcm);
        if (silence.push(pcm)) void this.stop(true);
      });
    } catch (e) {
      if (run === this.run) this.emit({ type: "fail", error: e instanceof VoiceError ? e.kind : "failed" });
      return;
    }
    if (run !== this.run) return void mic.stop();
    resampler.r = new StreamResampler(mic.sampleRate);
    this.turn = { mic, live, closed: false };
    this.d.onStart();
    this.emit({ type: "listening" });
  }

  private getEngine(): Promise<SpeechEngine> {
    if (this.engine) return Promise.resolve(this.engine);
    if (!this.loading) {
      this.loading = this.d.loadEngine((pct) => this.progress(pct)).then(
        (e) => {
          if (this.disposed) {
            e.dispose();
            throw new Error("voice controller disposed");
          }
          return (this.engine = e);
        },
        (err: unknown) => {
          this.loading = null;
          throw err;
        },
      );
    }
    return this.loading;
  }

  private async stop(bySilence: boolean): Promise<void> {
    const t = this.turn;
    if (!t || this.state.kind !== "listening") return;
    const run = this.run;
    this.close();
    this.emit(bySilence ? { type: "silence" } : { type: "press", ready: true });
    const text = await t.live.finish();
    // Read again through a call: the state changed while the last words were written.
    if (run === this.run && this.kind() === "finishing") this.emit({ type: "done", heard: text.trim() !== "" });
  }

  /** Closes the mic of the current turn (the live text may still finish). */
  private close(): void {
    const t = this.turn;
    if (!t) return;
    t.closed = true;
    t.mic.stop();
    this.turn = null;
  }
}

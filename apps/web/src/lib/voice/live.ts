/**
 * U11 (D-170): live partial text. 16 kHz audio comes in; about every 2 s of new audio the current segment is
 * transcribed again and the whole text so far goes out (`final` false). A segment closes at 10 s and its text is
 * kept (D-rev17: a partial run reads at most ~10 s, so it stays quick on WASM; Whisper could read 30 s). `finish` transcribes the rest and sends the final text. One engine call at a
 * time: audio that comes while the engine is busy waits for ONE next run.
 */
import type { SpeechEngine } from "./engine";
import { WHISPER_RATE } from "./resample";

export type LiveOptions = {
  onText: (text: string, final: boolean) => void;
  onError: (e: unknown) => void;
  /** Seconds of new audio between partial runs. */
  stepS?: number;
  /** A segment closes at this length (seconds). */
  segmentS?: number;
};

export class LiveTranscriber {
  private done: string[] = [];
  private partial = "";
  private chunks: Float32Array[] = [];
  private segLen = 0;
  private sinceRun = 0;
  /** Current segment id: grows when a segment closes or the text is cut. */
  private seg = 0;
  /** Grows on `cut`: answers from before a cut are dropped. */
  private epoch = 0;
  /** Closed segments whose text is not back yet. */
  private closing = 0;
  private chain: Promise<void> = Promise.resolve();
  private queued = false;
  private failed = false;
  private readonly step: number;
  private readonly max: number;

  constructor(private readonly engine: SpeechEngine, private readonly o: LiveOptions) {
    this.step = Math.round((o.stepS ?? 2) * WHISPER_RATE);
    this.max = Math.round((o.segmentS ?? 10) * WHISPER_RATE);
  }

  push(samples: Float32Array): void {
    if (this.failed || samples.length === 0) return;
    this.chunks.push(samples);
    this.segLen += samples.length;
    this.sinceRun += samples.length;
    if (this.segLen >= this.max) this.closeSegment();
    else if (this.sinceRun >= this.step) this.queuePartial();
  }

  /** Drops the audio and text so far (the user took the words); the next words start a fresh text. */
  cut(): void {
    this.epoch++;
    this.seg++;
    this.done = [];
    this.partial = "";
    this.chunks = [];
    this.segLen = 0;
    this.sinceRun = 0;
  }

  /** Resolves when no engine call is waiting or running. */
  async settled(): Promise<void> {
    let c: Promise<void>;
    do {
      c = this.chain;
      await c;
    } while (c !== this.chain);
  }

  /** Transcribes the rest and sends the final text; resolves with it. */
  async finish(): Promise<string> {
    if (this.segLen > 0) this.closeSegment();
    await this.settled();
    const text = this.text();
    if (!this.failed) this.o.onText(text, true);
    return text;
  }

  private text(): string {
    return [...this.done, this.partial].filter((t) => t).join(" ");
  }

  private audio(): Float32Array {
    const a = new Float32Array(this.segLen);
    let at = 0;
    for (const c of this.chunks) {
      a.set(c, at);
      at += c.length;
    }
    return a;
  }

  private queuePartial(): void {
    if (this.queued) return;
    this.queued = true;
    this.enqueue(async () => {
      this.queued = false;
      // A closed segment's text comes first; the next partial runs after it (on the next ~2 s of audio).
      if (this.segLen === 0 || this.closing > 0) return;
      const seg = this.seg;
      this.sinceRun = 0;
      const t = (await this.engine.transcribe(this.audio())).trim();
      if (seg !== this.seg) return; // the segment closed or was cut meanwhile
      this.partial = t;
      this.o.onText(this.text(), false);
    });
  }

  private closeSegment(): void {
    const audio = this.audio();
    const epoch = this.epoch;
    this.seg++;
    this.closing++;
    this.chunks = [];
    this.segLen = 0;
    this.sinceRun = 0;
    this.partial = "";
    this.enqueue(async () => {
      try {
        const t = (await this.engine.transcribe(audio)).trim();
        if (epoch !== this.epoch) return;
        this.done.push(t);
        this.o.onText(this.text(), false);
      } finally {
        this.closing--;
      }
    });
  }

  private enqueue(job: () => Promise<void>): void {
    this.chain = this.chain.then(async () => {
      if (this.failed) return;
      try {
        await job();
      } catch (e) {
        this.failed = true;
        this.o.onError(e);
      }
    });
  }
}

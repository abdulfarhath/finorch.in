/**
 * U11 (D-170): stop listening on silence. 30 ms frames; a frame is speech when its RMS level is at or over the
 * threshold. After speech, `holdMs` of silence stops; with no speech at all, `graceMs` stops; `maxMs` always stops.
 * D-rev17: the browser's auto gain lifts room noise, often over a fixed 0.01. So the first 0.5 s sets a noise floor
 * (the quietest frame) and the threshold is 2.5 x that floor, kept between 0.01 and 0.05 (the top limit keeps
 * speech in the first 0.5 s counting as speech). A fixed `threshold` option turns this off. Pure, 16 kHz input.
 */

export function rms(a: Float32Array, from = 0, to = a.length): number {
  if (to <= from) return 0;
  let s = 0;
  for (let i = from; i < to; i++) s += a[i]! * a[i]!;
  return Math.sqrt(s / (to - from));
}

export type SilenceOptions = { sampleRate?: number; threshold?: number; holdMs?: number; graceMs?: number; maxMs?: number };

const MIN_THRESHOLD = 0.01;
const MAX_THRESHOLD = 0.05;
const FLOOR_TIMES = 2.5;
const CALIBRATE_MS = 500;

export class SilenceDetector {
  heard = false;
  /** Why it stopped: after speech, no speech at all, or the length limit. */
  reason: "silence" | "grace" | "max" | null = null;
  private readonly frame: number;
  private readonly frameMs: number;
  private threshold: number | null;
  private readonly holdMs: number;
  private readonly graceMs: number;
  private readonly maxMs: number;
  private pending = new Float32Array(0);
  /** Frame levels of the first 0.5 s, judged once the threshold is known. */
  private early: number[] = [];
  private quietMs = 0;
  private totalMs = 0;

  constructor(o: SilenceOptions = {}) {
    const rate = o.sampleRate ?? 16000;
    this.frame = Math.round(rate * 0.03);
    this.frameMs = (this.frame / rate) * 1000;
    this.threshold = o.threshold ?? null;
    this.holdMs = o.holdMs ?? 1500;
    this.graceMs = o.graceMs ?? 6000;
    this.maxMs = o.maxMs ?? 60000;
  }

  /** Feeds samples; true when listening should stop. */
  push(samples: Float32Array): boolean {
    const a = new Float32Array(this.pending.length + samples.length);
    a.set(this.pending);
    a.set(samples, this.pending.length);
    let i = 0;
    let stop = false;
    for (; i + this.frame <= a.length; i += this.frame) {
      const level = rms(a, i, i + this.frame);
      if (this.threshold === null) {
        this.early.push(level);
        if (this.early.length < Math.floor(CALIBRATE_MS / this.frameMs)) continue; // 16 frames = 480 ms
        const floor = Math.min(...this.early);
        this.threshold = Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, floor * FLOOR_TIMES));
        for (const l of this.early) stop = this.judge(l) || stop;
        this.early = [];
        continue;
      }
      stop = this.judge(level) || stop;
    }
    this.pending = a.slice(i);
    return stop;
  }

  private judge(level: number): boolean {
    this.totalMs += this.frameMs;
    if (level >= this.threshold!) {
      this.heard = true;
      this.quietMs = 0;
    } else this.quietMs += this.frameMs;
    if (this.totalMs >= this.maxMs - 1e-6) this.reason = "max";
    else if (this.heard && this.quietMs >= this.holdMs - 1e-6) this.reason = "silence";
    else if (!this.heard && this.totalMs >= this.graceMs - 1e-6) this.reason = "grace";
    return this.reason !== null;
  }
}

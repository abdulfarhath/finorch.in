/**
 * U11 (D-170): stop listening on silence. 30 ms frames; a frame is speech when its RMS level is at or over the
 * threshold. After speech, `holdMs` of silence stops; with no speech at all, `graceMs` stops. Pure, 16 kHz input.
 */

export function rms(a: Float32Array, from = 0, to = a.length): number {
  if (to <= from) return 0;
  let s = 0;
  for (let i = from; i < to; i++) s += a[i]! * a[i]!;
  return Math.sqrt(s / (to - from));
}

export type SilenceOptions = { sampleRate?: number; threshold?: number; holdMs?: number; graceMs?: number };

export class SilenceDetector {
  heard = false;
  private readonly frame: number;
  private readonly frameMs: number;
  private readonly threshold: number;
  private readonly holdMs: number;
  private readonly graceMs: number;
  private pending = new Float32Array(0);
  private quietMs = 0;
  private totalMs = 0;

  constructor(o: SilenceOptions = {}) {
    const rate = o.sampleRate ?? 16000;
    this.frame = Math.round(rate * 0.03);
    this.frameMs = (this.frame / rate) * 1000;
    // 0.01 RMS is about -40 dBFS: room noise with the browser's noise suppression stays under it.
    this.threshold = o.threshold ?? 0.01;
    this.holdMs = o.holdMs ?? 1500;
    this.graceMs = o.graceMs ?? 6000;
  }

  /** Feeds samples; true when listening should stop. */
  push(samples: Float32Array): boolean {
    const a = new Float32Array(this.pending.length + samples.length);
    a.set(this.pending);
    a.set(samples, this.pending.length);
    let i = 0;
    let stop = false;
    for (; i + this.frame <= a.length; i += this.frame) {
      this.totalMs += this.frameMs;
      if (rms(a, i, i + this.frame) >= this.threshold) {
        this.heard = true;
        this.quietMs = 0;
      } else this.quietMs += this.frameMs;
      if (this.heard ? this.quietMs >= this.holdMs - 1e-6 : this.totalMs >= this.graceMs - 1e-6) stop = true;
    }
    this.pending = a.slice(i);
    return stop;
  }
}

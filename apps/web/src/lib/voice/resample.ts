/**
 * U11 (D-170): mic audio to the 16 kHz mono Float32 that Whisper takes. Pure functions, no browser API.
 * Downsampling first averages `step` neighbour samples (a small box low-pass, so high tones do not fold down
 * loudly), then reads between samples by straight-line interpolation. Works on a stream of small chunks
 * (an AudioWorklet gives 128 samples at a time) with the same output as one big push.
 */

export const WHISPER_RATE = 16000;

/** Average of the channels (one channel is returned as it is). */
export function toMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0]!;
  const n = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) out[i]! += c[i]! / channels.length;
  return out;
}

export class StreamResampler {
  private buf = new Float32Array(0);
  /** Where the next output sample sits, in `buf` positions. */
  private pos: number;
  private readonly step: number;
  /** Half width of the averaging window (0 when not downsampling). */
  private readonly half: number;

  constructor(from: number, to = WHISPER_RATE) {
    if (!(from > 0) || !(to > 0)) throw new RangeError("sample rate must be a positive number");
    this.step = from / to;
    this.half = this.step > 1 ? Math.floor(this.step / 2) : 0;
    this.pos = this.half;
  }

  push(input: Float32Array): Float32Array {
    const buf = new Float32Array(this.buf.length + input.length);
    buf.set(this.buf);
    buf.set(input, this.buf.length);
    const out: number[] = [];
    for (;;) {
      const i = Math.floor(this.pos);
      if (i + 1 + this.half >= buf.length) break;
      const f = this.pos - i;
      out.push(this.avg(buf, i) * (1 - f) + this.avg(buf, i + 1) * f);
      this.pos += this.step;
    }
    const keep = Math.max(0, Math.floor(this.pos) - this.half);
    this.buf = buf.slice(Math.min(keep, buf.length));
    this.pos -= keep;
    return Float32Array.from(out);
  }

  private avg(buf: Float32Array, i: number): number {
    if (this.half === 0) return buf[i]!;
    let s = 0;
    for (let k = i - this.half; k <= i + this.half; k++) s += buf[k]!;
    return s / (2 * this.half + 1);
  }
}

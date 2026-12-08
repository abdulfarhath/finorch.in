/**
 * Q6: a small PNG reader / writer (8-bit, non-interlaced, gray / RGB / RGBA), so the server can look at the pixels of a
 * screenshot before any model gets it. Anything else (palette, 16-bit, interlaced) is "unsupported": the caller sends no
 * image (fail closed). The writer is for tests and the bench only.
 */
import { deflateSync, inflateSync } from "node:zlib";

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Decoded size cap: w*h pixels. 3840x2400 covers 3840x2160 (8.29M); the extension sends <= 1568 px on the long edge. */
export const MAX_PIXELS = 3840 * 2400;

export function decodePng(buf: Buffer): { w: number; h: number; rgba: Uint8Array } | null {
  try {
    if (buf.length < 33 || !buf.subarray(0, 8).equals(SIG)) return null;
    let w = 0, h = 0, ct = 0;
    const idat: Buffer[] = [];
    for (let p = 8; p + 8 <= buf.length;) {
      const len = buf.readUInt32BE(p);
      const type = buf.toString("latin1", p + 4, p + 8);
      const data = buf.subarray(p + 8, p + 8 + len);
      if (type === "IHDR") {
        w = data.readUInt32BE(0); h = data.readUInt32BE(4);
        if (data[8] !== 8 || data[12] !== 0) return null; // 8-bit, not interlaced
        ct = data[9]!;
      } else if (type === "IDAT") idat.push(data);
      else if (type === "IEND") break;
      p += 12 + len;
    }
    const ch = ct === 6 ? 4 : ct === 2 ? 3 : ct === 0 ? 1 : 0;
    if (!ch || w < 1 || h < 1 || w * h > MAX_PIXELS) return null;
    const stride = w * ch;
    // a PNG bomb (small compressed, huge inflated): inflate stops at the size the header promises (+1 byte so a longer stream is seen)
    const raw = inflateSync(Buffer.concat(idat), { maxOutputLength: (stride + 1) * h + 1 });
    if (raw.length < (stride + 1) * h) return null;
    const out = new Uint8Array(w * h * 4);
    let prev = new Uint8Array(stride);
    for (let y = 0; y < h; y++) {
      const f = raw[y * (stride + 1)]!;
      const line = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
      for (let i = 0; i < stride; i++) {
        const a = i >= ch ? line[i - ch]! : 0, b = prev[i]!, c = i >= ch ? prev[i - ch]! : 0;
        const pr = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? paeth(a, b, c) : 0;
        if (f > 4) return null;
        line[i] = (line[i]! + pr) & 255;
      }
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (ch === 4) { out[o] = line[x * 4]!; out[o + 1] = line[x * 4 + 1]!; out[o + 2] = line[x * 4 + 2]!; out[o + 3] = line[x * 4 + 3]!; }
        else if (ch === 3) { out[o] = line[x * 3]!; out[o + 1] = line[x * 3 + 1]!; out[o + 2] = line[x * 3 + 2]!; out[o + 3] = 255; }
        else { out[o] = out[o + 1] = out[o + 2] = line[x]!; out[o + 3] = 255; }
      }
      prev = line;
    }
    return { w, h, rgba: out };
  } catch {
    return null;
  }
}

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer) => {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
};

/** Tests / bench: an RGBA PNG (filter 0). */
export function encodePng(w: number, h: number, rgba: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(rgba.subarray(y * w * 4, (y + 1) * w * 4)).copy(raw, y * (w * 4 + 1) + 1);
  return Buffer.concat([SIG, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

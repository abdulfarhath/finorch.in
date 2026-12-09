/**
 * Lean tab: the size of a baseline / progressive JPEG from its header only (no pixel decode: the server has no JPEG decoder).
 * Used by acceptShot to refuse a file that is not a JPEG or whose size is not the one the frame claims. The pixels of a JPEG
 * shot were checked black in the extension after the last encode (page/vision.ts), not here.
 */
export function jpegSize(buf: Buffer): { w: number; h: number } | null {
  try {
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null; // SOI
    let p = 2;
    while (p + 4 <= buf.length) {
      if (buf[p] !== 0xff) return null;
      const m = buf[p + 1]!;
      if (m === 0xff) { p++; continue; } // fill byte
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { p += 2; continue; } // markers with no length
      if (m === 0xd9 || m === 0xda) return null; // EOI / start of scan before any frame header
      const len = buf.readUInt16BE(p + 2);
      if (len < 2) return null;
      if ((m >= 0xc0 && m <= 0xcf) && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { // SOFn
        if (p + 9 > buf.length) return null;
        const h = buf.readUInt16BE(p + 5);
        const w = buf.readUInt16BE(p + 7);
        return w > 0 && h > 0 ? { w, h } : null;
      }
      p += 2 + len;
    }
    return null;
  } catch {
    return null;
  }
}

/** A tiny valid baseline JPEG header of a given size (tests and the bench only: it has a frame header and no image data). */
export function fakeJpeg(w: number, h: number): Buffer {
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x01, 0x01, 0x11, 0x00]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.from([0xff, 0xd9])]);
}

// Q6 (D-vision): pure pixel check for a masked screenshot. Used by the extension worker (after captureVisibleTab, on the
// decoded RGBA) and by the server (lib/ai/shot.ts, on the decoded PNG) before any image goes to a model. No DOM, no Node.

/** A cover box in viewport CSS pixels: x, y, width, height. */
export type Rect = readonly [number, number, number, number];

/** Image pixels at most this dark count as black (a lossless PNG of an opaque #000 box is exactly 0). */
const BLACK_MAX = 8;

/**
 * Every masked rectangle is black in the image. Samples a 5x5 grid inside each rectangle (clipped to the image, scaled by
 * `dpr`); one non-black sample fails the whole check. A rectangle fully outside the image is not in the picture: skipped.
 * `rgba` is 4 bytes per pixel, row by row.
 */
export function verifyBlack(rgba: ArrayLike<number>, w: number, h: number, rects: readonly Rect[], dpr: number, lossy?: { inset: number; max: number }): { ok: boolean; checked: number; bad: number } {
  // `lossy` (lean tab: a JPEG): the colours near a box edge bleed a little, so the grid is inset from the edge by `inset` px and
  // black is `max` or less. The box must still be wholly dark inside; a box too small to inset is checked at its centre.
  const inset = lossy?.inset ?? 0;
  const blackMax = lossy?.max ?? BLACK_MAX;
  if (rgba.length < w * h * 4 || w < 1 || h < 1) return { ok: false, checked: 0, bad: 1 };
  let checked = 0;
  let bad = 0;
  for (const [rx, ry, rw, rh] of rects) {
    let x0 = Math.max(0, Math.ceil(rx * dpr));
    let y0 = Math.max(0, Math.ceil(ry * dpr));
    let x1 = Math.min(w - 1, Math.floor((rx + rw) * dpr) - 1);
    let y1 = Math.min(h - 1, Math.floor((ry + rh) * dpr) - 1);
    if (x1 < x0 || y1 < y0) continue; // off the picture (or thinner than a pixel)
    if (inset > 0) {
      const ix = Math.min(inset, Math.floor((x1 - x0) / 2));
      const iy = Math.min(inset, Math.floor((y1 - y0) / 2));
      x0 += ix; x1 -= ix; y0 += iy; y1 -= iy;
    }
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
      const x = x0 + Math.round(((x1 - x0) * i) / 4);
      const y = y0 + Math.round(((y1 - y0) * j) / 4);
      const o = (y * w + x) * 4;
      checked++;
      if (rgba[o]! > blackMax || rgba[o + 1]! > blackMax || rgba[o + 2]! > blackMax || rgba[o + 3]! < 255) bad++;
    }
  }
  return { ok: bad === 0, checked, bad };
}

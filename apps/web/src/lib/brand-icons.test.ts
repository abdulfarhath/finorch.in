/**
 * D-155 (owner, 6 Dec 2026: "make the logo a bit bigger in the extension and the tab"): every FINORCH icon is the O on
 * a dark rounded tile that fills the whole square. The tile shows as: corners transparent (rounded), centre and the
 * middle row opaque across almost the whole width. Same files in the app, the extension and the logo folder.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { inflateSync } from "node:zlib";

const ROOT = join(import.meta.dirname, "../../../..");
const SIZES = [16, 32, 48, 128, 180];
const FOLDERS = ["apps/web/public/brand", "apps/extension/static/brand", "docs/design/logo/final"];

/** A tiny PNG reader for 8-bit RGBA, non-interlaced files (what derive.py writes). Returns the alpha channel. */
function alphaOf(file: string): { w: number; h: number; a: (x: number, y: number) => number } {
  const buf = readFileSync(file);
  assert.equal(buf.toString("latin1", 1, 4), "PNG", `${file} is not a PNG`);
  let at = 8;
  let w = 0, h = 0;
  const idat: Buffer[] = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      assert.equal(data[8], 8, `${file}: 8-bit`);
      assert.equal(data[9], 6, `${file}: RGBA`);
      assert.equal(data[12], 0, `${file}: not interlaced`);
    }
    if (type === "IDAT") idat.push(data);
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = 4, stride = w * bpp;
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? px[y * stride + i - bpp]! : 0;
      const up = y > 0 ? px[(y - 1) * stride + i]! : 0;
      const ul = y > 0 && i >= bpp ? px[(y - 1) * stride + i - bpp]! : 0;
      const p = left + up - ul;
      const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - ul);
      const paeth = pa <= pb && pa <= pc ? left : pb <= pc ? up : ul;
      const pred = [0, left, up, (left + up) >> 1, paeth][f];
      assert.notEqual(pred, undefined, `${file}: filter ${f}`);
      px[y * stride + i] = (line[i]! + pred!) & 255;
    }
  }
  return { w, h, a: (x, y) => px[y * stride + x * bpp + 3]! };
}

for (const folder of FOLDERS) {
  for (const n of SIZES) {
    test(`${folder}/finorch-icon-${n}.png is the O on a full rounded tile`, () => {
      const { w, h, a } = alphaOf(join(ROOT, folder, `finorch-icon-${n}.png`));
      assert.deepEqual([w, h], [n, n]);
      assert.equal(a(0, 0), 0, "top-left corner is rounded off");
      assert.equal(a(n - 1, n - 1), 0, "bottom-right corner is rounded off");
      assert.equal(a(n >> 1, n >> 1), 255, "the centre is opaque");
      const mid = n >> 1;
      let opaque = 0;
      for (let x = 0; x < n; x++) if (a(x, mid) > 200) opaque++;
      assert.ok(opaque >= 0.9 * n, `the tile fills the width (${opaque} of ${n} px)`);
      let top = 0;
      for (let y = 0; y < n; y++) if (a(mid, y) > 200) top++;
      assert.ok(top >= 0.9 * n, `the tile fills the height (${top} of ${n} px)`);
    });
  }
}

test("the browser tab icon is the 32 px tile", () => {
  assert.ok(readFileSync(join(ROOT, "apps/web/src/app/icon.png")).equals(readFileSync(join(ROOT, "docs/design/logo/final/finorch-icon-32.png"))));
});

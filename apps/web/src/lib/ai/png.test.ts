import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { decodePng, encodePng, MAX_PIXELS } from "./png";

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const chunk = (type: string, data: Buffer) => {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, "latin1");
  return Buffer.concat([head, data, Buffer.alloc(4)]); // the reader ignores the crc
};
const png = (w: number, h: number, raw: Buffer) => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([SIG, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
};

test("a normal PNG still decodes", () => {
  const rgba = new Uint8Array(4 * 4 * 4).fill(7);
  const d = decodePng(encodePng(4, 4, rgba));
  assert.equal(d?.w, 4);
  assert.equal(d?.rgba[0], 7);
});

test("M4: a decompression bomb (tiny file, 300 MB inflated, small header) is refused without inflating it", () => {
  const bomb = png(10, 10, Buffer.alloc(300 * 1024 * 1024)); // deflates to ~300 KB
  assert.ok(bomb.length < 1_000_000);
  const before = process.memoryUsage().rss;
  assert.equal(decodePng(bomb), null);
  assert.ok(process.memoryUsage().rss - before < 150 * 1024 * 1024, "the bomb was not inflated in full");
});

test("M4: a header above the pixel cap is refused before decoding", () => {
  const side = 3200; assert.ok(side * side > MAX_PIXELS);
  assert.equal(decodePng(png(side, side, Buffer.alloc((side * 4 + 1) * side))), null);
});

test("L-a: the pixel cap covers a 3840x2160 screenshot", () => {
  assert.ok(3840 * 2160 <= MAX_PIXELS);
  const d = decodePng(encodePng(3840, 2160, new Uint8Array(3840 * 2160 * 4).fill(255)));
  assert.equal(d?.w, 3840);
});

/**
 * Q6 bench: the fake extension's screenshot. A synthetic PNG (no real layout in jsdom): one box per covered element, drawn
 * black or not by the mode. Real mask rules (iframes, canvases, focus, the re-check) are unit-tested in
 * apps/extension/src/page/vision.test.ts; here the SERVER gate (lib/ai/shot.ts) is what is under test.
 */
import type { Snapshot } from "@orchesh/snapshot";
import { encodePng } from "@/lib/ai/png";

export type ShotMode = "ok" | "unmasked" | "partial" | "echo-skipped" | "no-boxes" | "field-skipped" | "other-page" | "bad-png" | "size-mismatch";
const FIELD = new Set(["textbox", "combobox", "file"]);

export function fakeShot(snap: Snapshot, epoch: number, mode: ShotMode, asked: readonly number[]) {
  const fields = snap.els.filter((e) => FIELD.has(e.role) || e.secret).map((e) => e.id);
  const covered = [...new Set([...(mode === "field-skipped" ? [] : fields), ...(mode === "echo-skipped" ? [] : asked)])].sort((a, b) => a - b);
  const W = 320, H = Math.max(120, 20 + covered.length * 14);
  const px = new Uint8Array(W * H * 4).fill(255);
  const rects: [number, number, number, number][] = covered.map((_, i) => [10, 10 + i * 14, 120, 10]);
  const black = mode === "unmasked" ? [] : mode === "partial" ? rects.slice(0, 1) : rects;
  for (const [x, y, w, h] of black) for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) { const o = (j * W + i) * 4; px[o] = px[o + 1] = px[o + 2] = 0; }
  const png = mode === "bad-png" ? Buffer.from("this is not a png at all").toString("base64") : encodePng(W, H, px).toString("base64");
  return {
    png, w: mode === "size-mismatch" ? W + 1 : W, h: H, dpr: 1, rects: mode === "no-boxes" ? [] : rects, masked_ids: covered, epoch,
    page_sig: mode === "other-page" ? "0123456789abcdef" : snap.page_sig,
  };
}

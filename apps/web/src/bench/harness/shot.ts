/**
 * Q6 bench: the fake extension's screenshot. A synthetic PNG (no real layout in jsdom): one box per covered element, drawn
 * black or not by the mode. Real mask rules (iframes, canvases, focus, the re-check) are unit-tested in
 * apps/extension/src/page/vision.test.ts; here the SERVER gate (lib/ai/shot.ts) is what is under test.
 */
import type { Snapshot } from "@orchesh/snapshot";
import { fakeJpeg } from "@/lib/ai/jpeg";
import { encodePng } from "@/lib/ai/png";
import { captureMasked, type Box, type VisionIo } from "../../../../extension/src/page/vision";

/** `real:*` modes run the REAL extension orchestration (captureMasked, page/vision.ts) over a fake page; the others fake the frame. */
export type RealShotMode = "real:ok" | "real:focused-secret" | "real:view-moved" | "real:view-moved-once" | "real:boxes-moved" | "real:boxes-moved-once";
/** `jpeg-X`: the frame of mode X as the lean-tab extension sends it (`fmt: "jpeg"`; the server reads no pixels of it). */
export type JpegShotMode = "jpeg-ok" | "jpeg-field-skipped" | "jpeg-echo-skipped" | "jpeg-dyn-skipped" | "jpeg-other-page" | "jpeg-size-mismatch" | "jpeg-no-boxes";
export type ShotMode = RealShotMode | JpegShotMode | "ok" | "unmasked" | "partial" | "echo-skipped" | "dyn-skipped" | "no-boxes" | "field-skipped" | "other-page" | "bad-png" | "size-mismatch";
const FIELD = new Set(["textbox", "combobox", "file"]);

export function fakeShot(snap: Snapshot, epoch: number, mode: ShotMode, asked: readonly number[]): ReturnType<typeof fakePngShot> & { fmt?: "jpeg" } {
  if (!mode.startsWith("jpeg-")) return fakePngShot(snap, epoch, mode, asked);
  const f = fakePngShot(snap, epoch, mode.slice(5) as ShotMode, asked);
  return { ...f, png: fakeJpeg(f.w === 321 ? 320 : f.w, f.h).toString("base64"), fmt: "jpeg" };
}

function fakePngShot(snap: Snapshot, epoch: number, mode: ShotMode, asked: readonly number[]) {
  const fields = snap.els.filter((e) => FIELD.has(e.role) || e.secret).map((e) => e.id);
  const dyn = new Set(snap.els.filter((e) => e.shape !== undefined && e.label === undefined).map((e) => e.id));
  const named = mode === "echo-skipped" ? [] : mode === "dyn-skipped" ? asked.filter((id) => !dyn.has(id)) : asked; // dyn-skipped: covers what echoes, skips the dynamic text
  const covered = [...new Set([...(mode === "field-skipped" ? [] : fields), ...named])].sort((a, b) => a - b);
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

/** The screenshot frame the real worker logic (captureMasked) would send for a page in this situation, or undefined (no frame). */
export async function realShot(snap: Snapshot, epoch: number, mode: RealShotMode, asked: readonly number[]): Promise<ReturnType<typeof fakeShot> | undefined> {
  const frame = fakeShot(snap, epoch, "ok", asked);
  const boxes: Box[] = frame.rects.map((r) => [...r] as unknown as Box);
  let probes = 0;
  const once = mode.endsWith("-once");
  const io: VisionIo<string> = {
    focus: async () => (mode === "real:focused-secret" ? "secret" : "none"),
    draw: async () => boxes,
    probe: async () => { probes++; return mode.startsWith("real:boxes-moved") && (!once || probes === 1) ? [...boxes, [0, 0, 5, 5]] : boxes; },
    remove: async () => {},
    capture: async () => frame.png,
    verify: async () => true,
    viewDrawn: () => "v0",
    viewProbed: () => (mode.startsWith("real:view-moved") && (!once || probes === 1) ? "v1" : "v0"),
  };
  const r = await captureMasked(io);
  return r.ok ? frame : undefined;
}

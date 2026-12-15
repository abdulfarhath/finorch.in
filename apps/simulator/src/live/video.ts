// Side-by-side film per live case (owner, 15 Dec 2026): from the moment the order is typed until the case ends, every
// ~1 s one JPEG of the app page (FINORCH's chat, left) and one of the case's site tab (right). At the end ffmpeg puts each
// pair side by side and encodes <case>.mp4 at 2 fps (so a 1 s capture plays at double speed). No ffmpeg on the runner:
// the frames stay in <case>-frames/ instead. Screenshots only READ a page; nothing here acts on a site.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Anything that can take a JPEG screenshot (a Playwright Page; a fake in tests). */
export interface Shooter { screenshot(o: { path: string; type: "jpeg"; quality: number; timeout: number }): Promise<unknown> }

export interface FilmOpts {
  /** Capture period. */
  everyMs?: number;
  /** Cap on frames per case (each frame is one pair). */
  maxFrames?: number;
  /** Width of one panel in the video (the pair is 2x this). */
  panelW?: number;
  panelH?: number;
  fps?: number;
  quality?: number;
  /** Keep the JPEG frames after a good encode. */
  keepFrames?: boolean;
}

export interface FilmResult { how: "mp4" | "frames" | "none"; file: string | null; frames: number; detail: string }

const pad = (n: number) => String(n).padStart(4, "0");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const hasFfmpeg = (): boolean => spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;

/** ffmpeg arguments: two numbered JPEG series (NNNN-a.jpg app, NNNN-b.jpg site) side by side, H.264 (or MPEG-4 part 2). */
export function ffmpegArgs(frameDir: string, out: string, o: { fps: number; w: number; h: number; codec: "libx264" | "mpeg4" }): string[] {
  const fit = (i: number, tag: string) =>
    `[${i}:v]scale=${o.w}:${o.h}:force_original_aspect_ratio=decrease,pad=${o.w}:${o.h}:(ow-iw)/2:(oh-ih)/2:color=white,setsar=1[${tag}]`;
  const codec = o.codec === "libx264" ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "32"] : ["-c:v", "mpeg4", "-q:v", "8"];
  return [
    "-y", "-loglevel", "error",
    "-framerate", String(o.fps), "-i", path.join(frameDir, "%04d-a.jpg"),
    "-framerate", String(o.fps), "-i", path.join(frameDir, "%04d-b.jpg"),
    "-filter_complex", `${fit(0, "a")};${fit(1, "b")};[a][b]hstack=inputs=2,format=yuv420p[v]`,
    "-map", "[v]", ...codec, "-movflags", "+faststart", out,
  ];
}

/**
 * Frame numbers whose site half is missing get the previous site frame, else the next one, else `blank` (so the two
 * series always pair up). Returns the copies to make as [from, to] file names. Pure.
 */
export function fillPlan(n: number, haveB: ReadonlySet<number>, blank: string | null): [string, string][] {
  const out: [string, string][] = [];
  let last: number | null = null;
  const firstB = [...haveB].sort((a, b) => a - b)[0] ?? null;
  for (let i = 1; i <= n; i++) {
    if (haveB.has(i)) { last = i; continue; }
    const from = last ?? firstB;
    if (from !== null) out.push([`${pad(from)}-b.jpg`, `${pad(i)}-b.jpg`]);
    else if (blank) out.push([blank, `${pad(i)}-b.jpg`]);
  }
  return out;
}

/** One case's film. `start()` begins capturing in the background; `stop()` ends it and encodes. */
export class CaseFilm {
  readonly frameDir: string;
  private n = 0;
  private haveB = new Set<number>();
  private running = false;
  private loop: Promise<void> | null = null;
  private readonly o: Required<FilmOpts>;

  constructor(private readonly outDir: string, private readonly caseId: string, opts: FilmOpts = {}) {
    this.o = {
      everyMs: opts.everyMs ?? 1000, maxFrames: opts.maxFrames ?? 600, panelW: opts.panelW ?? 640, panelH: opts.panelH ?? 450,
      fps: opts.fps ?? 2, quality: opts.quality ?? 50, keepFrames: opts.keepFrames ?? false,
    };
    this.frameDir = path.join(outDir, `${caseId}-frames`);
  }

  get frames(): number { return this.n; }

  start(app: () => Shooter, site: () => Shooter | null): void {
    fs.mkdirSync(this.frameDir, { recursive: true });
    this.running = true;
    this.loop = (async () => {
      while (this.running && this.n < this.o.maxFrames) {
        const t0 = Date.now();
        await this.shoot(app(), site());
        await sleep(Math.max(50, this.o.everyMs - (Date.now() - t0)));
      }
    })();
  }

  /** One pair now (also used for the last frame at the end). A failed shot is skipped, never fatal. */
  async shoot(app: Shooter, site: Shooter | null): Promise<void> {
    if (this.n >= this.o.maxFrames) return;
    const i = this.n + 1;
    const shot = (s: Shooter, tag: "a" | "b") =>
      s.screenshot({ path: path.join(this.frameDir, `${pad(i)}-${tag}.jpg`), type: "jpeg", quality: this.o.quality, timeout: 3000 }).then(() => true, () => false);
    const [a, b] = await Promise.all([shot(app, "a"), site ? shot(site, "b") : Promise.resolve(false)]);
    if (!a) { fs.rmSync(path.join(this.frameDir, `${pad(i)}-b.jpg`), { force: true }); return; }
    this.n = i;
    if (b) this.haveB.add(i);
  }

  async stop(last?: { app: Shooter; site: Shooter | null }): Promise<FilmResult> {
    this.running = false;
    await this.loop;
    if (last) await this.shoot(last.app, last.site);
    if (!this.n) { fs.rmSync(this.frameDir, { recursive: true, force: true }); return { how: "none", file: null, frames: 0, detail: "no frame was captured" }; }
    if (!hasFfmpeg()) return { how: "frames", file: path.basename(this.frameDir), frames: this.n, detail: "ffmpeg is not installed: frames kept as JPEGs" };
    let blank: string | null = null;
    if (!this.haveB.size) {
      blank = path.join(this.frameDir, "blank.jpg");
      spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", `color=c=white:s=${this.o.panelW}x${this.o.panelH}`, "-frames:v", "1", blank], { stdio: "ignore" });
      if (!fs.existsSync(blank)) blank = null;
    }
    for (const [from, to] of fillPlan(this.n, this.haveB, blank)) fs.copyFileSync(path.isAbsolute(from) ? from : path.join(this.frameDir, from), path.join(this.frameDir, to));
    const out = path.join(this.outDir, `${this.caseId}.mp4`);
    let err = "";
    for (const codec of ["libx264", "mpeg4"] as const) {
      const r = spawnSync("ffmpeg", ffmpegArgs(this.frameDir, out, { fps: this.o.fps, w: this.o.panelW, h: this.o.panelH, codec }), { encoding: "utf8", timeout: 10 * 60_000 });
      if (r.status === 0 && fs.existsSync(out) && fs.statSync(out).size > 0) {
        if (!this.o.keepFrames) fs.rmSync(this.frameDir, { recursive: true, force: true });
        return { how: "mp4", file: path.basename(out), frames: this.n, detail: `${this.n} frames, ${codec}, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB` };
      }
      err = `${r.stderr ?? ""}`.trim().split("\n").at(-1) ?? "";
    }
    return { how: "frames", file: path.basename(this.frameDir), frames: this.n, detail: `ffmpeg failed (${err.slice(0, 160)}): frames kept` };
  }
}

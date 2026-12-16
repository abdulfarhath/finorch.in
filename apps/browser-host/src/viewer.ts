// D-srv viewer: Page.startScreencast JPEG frames to one client, one frame in flight (the next is acked to Chrome only
// when the client acked the last), quality adapts to the client's round trip. Input (mouse, wheel, keys, paste) goes to
// Input.* ONLY while the user holds takeover; otherwise it is dropped and counted. The agent's own clicks do not pass
// here: they come from the extension worker (and its gates).
import { z } from "zod";
import type { CdpEvent, CdpLike } from "./cdp.ts";

const num = z.number().finite().min(-100000).max(100000);
export const zClientMsg = z.discriminatedUnion("k", [
  z.strictObject({ k: z.literal("ack"), seq: z.int().min(0) }),
  z.strictObject({ k: z.literal("mouse"), type: z.enum(["move", "down", "up"]), x: num, y: num, button: z.enum(["left", "middle", "right", "none"]).default("none"), clicks: z.int().min(0).max(3).default(0), mods: z.int().min(0).max(15).default(0) }),
  z.strictObject({ k: z.literal("wheel"), x: num, y: num, dx: num, dy: num }),
  z.strictObject({ k: z.literal("key"), type: z.enum(["down", "up"]), key: z.string().max(32), code: z.string().max(32), text: z.string().max(8).optional(), mods: z.int().min(0).max(15).default(0), vk: z.int().min(0).max(255).optional() }),
  z.strictObject({ k: z.literal("paste"), text: z.string().min(1).max(10_000) }),
  /** D-cloudrun5: the run page is visible (Page Visibility API) or not. Hidden: no frames at all. */
  z.strictObject({ k: z.literal("vis"), on: z.boolean() }),
]);
export type ClientMsg = z.infer<typeof zClientMsg>;

export type ViewerOut =
  | { t: "hello"; w: number; h: number; takeover: boolean; until?: number }
  | { t: "frame"; seq: number; data: string; w: number; h: number }
  | { t: "takeover"; on: boolean; until?: number }
  | { t: "end"; why: string };

export interface ViewerDeps {
  cdp: CdpLike;
  /** CDP session of the tab to show (the front tab), or undefined. */
  session: () => string | undefined;
  out: (m: ViewerOut) => void;
  takeover: () => boolean;
  now?: () => number;
  /** Tests: a fake timer for the agent-mode frame gap. */
  setTimer?: (fn: () => void, ms: number) => () => void;
}

const Q_MIN = 30;
const Q_MAX = 80;
/** D-cloudrun5 (G9): while the agent works the user only watches: 2 frames a second at quality 40. */
export const AGENT_Q = 40;
export const AGENT_GAP_MS = 500;
/** When the user takes control: full rate, the quality starts here and adapts up to Q_MAX. */
const TAKEOVER_Q = 60;

const defaultTimer = (fn: () => void, ms: number): (() => void) => {
  const t = setTimeout(fn, ms);
  t.unref?.();
  return () => clearTimeout(t);
};

export class Viewer {
  quality = AGENT_Q;
  ignoredInput = 0;
  /** The page that shows this viewer is hidden: the screencast is stopped. */
  hidden = false;
  private lastPushAt = Number.NEGATIVE_INFINITY;
  private cancelFlush: (() => void) | undefined;
  private shown: string | undefined; // session the screencast runs on
  private seq = 0;
  private inflight: { seq: number; ackId: number; at: number; session: string } | undefined;
  private ended = false;
  private lastAdapt = Number.NEGATIVE_INFINITY;
  private off: () => void;
  private readonly now: () => number;

  constructor(private readonly d: ViewerDeps) {
    this.now = d.now ?? Date.now;
    this.quality = d.takeover() ? TAKEOVER_Q : AGENT_Q;
    this.off = d.cdp.on((e) => this.onEvent(e));
  }

  get isEnded(): boolean {
    return this.ended;
  }

  /** Begin (or move to the front tab). Safe to call often. */
  async refresh(): Promise<void> {
    if (this.ended || this.hidden) return;
    const s = this.d.session();
    if (s === this.shown) return;
    if (this.shown) await this.d.cdp.send("Page.stopScreencast", {}, this.shown).catch(() => undefined);
    this.shown = s;
    this.inflight = undefined;
    this.waiting = undefined;
    if (!s) return;
    try {
      await this.d.cdp.send("Page.startScreencast", { format: "jpeg", quality: this.quality, maxWidth: 1280, maxHeight: 800, everyNthFrame: 1 }, s);
    } catch {
      // The tab was not ready ("Not attached to an active page") or is gone: forget it, so the next refresh (the host ticks every 500 ms) tries again.
      // Before, `shown` stayed set and the screencast never started for that tab (the flaky smoke test: no frames at all).
      if (this.shown === s) this.shown = undefined;
    }
  }

  private onEvent(e: CdpEvent): void {
    if (this.ended || e.method !== "Page.screencastFrame" || !e.sessionId || e.sessionId !== this.shown) return;
    const p = e.params as { data: string; sessionId: number; metadata?: { deviceWidth?: number; deviceHeight?: number } };
    const frame = { ackId: p.sessionId, session: e.sessionId, data: p.data, w: p.metadata?.deviceWidth ?? 1280, h: p.metadata?.deviceHeight ?? 800 };
    if (this.inflight) {
      // One in flight: keep only the newest waiting frame; the older one is acked to Chrome so it keeps sending.
      if (this.waiting) void this.d.cdp.send("Page.screencastFrameAck", { sessionId: this.waiting.ackId }, this.waiting.session).catch(() => undefined);
      this.waiting = frame;
      return;
    }
    this.push(frame);
  }

  private waiting: { ackId: number; session: string; data: string; w: number; h: number } | undefined;
  private push(f: { ackId: number; session: string; data: string; w: number; h: number }): void {
    // Agent at work: at most one frame per AGENT_GAP_MS. The newest frame waits for the gap; the older ones are acked away.
    const gap = this.d.takeover() ? 0 : AGENT_GAP_MS - (this.now() - this.lastPushAt);
    if (gap > 0) {
      if (this.waiting && this.waiting !== f) void this.d.cdp.send("Page.screencastFrameAck", { sessionId: this.waiting.ackId }, this.waiting.session).catch(() => undefined);
      this.waiting = f;
      if (!this.cancelFlush) this.cancelFlush = (this.d.setTimer ?? defaultTimer)(() => this.flush(), gap);
      return;
    }
    const seq = ++this.seq;
    this.lastPushAt = this.now();
    this.inflight = { seq, ackId: f.ackId, at: this.now(), session: f.session };
    this.d.out({ t: "frame", seq, data: f.data, w: f.w, h: f.h });
  }

  private flush(): void {
    this.cancelFlush = undefined;
    if (this.ended || this.inflight || !this.waiting) return;
    const n = this.waiting;
    this.waiting = undefined;
    this.push(n);
  }

  /** The cap of the quality now: 40 while the agent works, up to 80 while the user holds control. */
  get qualityCap(): number {
    return this.d.takeover() ? Q_MAX : AGENT_Q;
  }

  /** Takeover moved: restart the screencast at the mode's quality (agent: 40; user: from 60, adapting up to 80). */
  private async applyMode(): Promise<void> {
    const q = this.d.takeover() ? Math.max(this.quality, TAKEOVER_Q) : AGENT_Q;
    if (q === this.quality) return;
    this.quality = q;
    const s = this.shown;
    if (s) await this.d.cdp.send("Page.startScreencast", { format: "jpeg", quality: q, maxWidth: 1280, maxHeight: 800, everyNthFrame: 1 }, s).catch(() => undefined);
  }

  /** A client message (already JSON-parsed). Returns what was done, for the tests. */
  async onClient(raw: unknown): Promise<"ack" | "input" | "ignored" | "bad"> {
    const m = zClientMsg.safeParse(raw);
    if (!m.success || this.ended) return "bad";
    const c = m.data;
    if (c.k === "vis") {
      if (c.on === !this.hidden) return "ack";
      this.hidden = !c.on;
      if (this.hidden) {
        const s = this.shown;
        this.shown = undefined;
        this.inflight = undefined;
        this.waiting = undefined;
        this.cancelFlush?.();
        this.cancelFlush = undefined;
        if (s) await this.d.cdp.send("Page.stopScreencast", {}, s).catch(() => undefined);
      } else await this.refresh();
      return "ack";
    }
    if (c.k === "ack") {
      const f = this.inflight;
      if (!f || f.seq !== c.seq) return "ack";
      this.inflight = undefined;
      this.adapt(this.now() - f.at);
      await this.d.cdp.send("Page.screencastFrameAck", { sessionId: f.ackId }, f.session).catch(() => undefined);
      const next = this.waiting;
      this.waiting = undefined;
      if (next && !this.ended) this.push(next);
      return "ack";
    }
    // Input: only while the user holds takeover (the engine has paused the agent). Never otherwise.
    if (!this.d.takeover()) {
      this.ignoredInput++;
      return "ignored";
    }
    const s = this.shown;
    if (!s) return "ignored";
    const mouseType = { move: "mouseMoved", down: "mousePressed", up: "mouseReleased" } as const;
    if (c.k === "mouse") await this.d.cdp.send("Input.dispatchMouseEvent", { type: mouseType[c.type], x: c.x, y: c.y, button: c.button, clickCount: c.clicks, modifiers: c.mods }, s);
    else if (c.k === "wheel") await this.d.cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: c.x, y: c.y, deltaX: c.dx, deltaY: c.dy }, s);
    else if (c.k === "key")
      await this.d.cdp.send("Input.dispatchKeyEvent", { type: c.type === "down" ? (c.text ? "keyDown" : "rawKeyDown") : "keyUp", key: c.key, code: c.code, modifiers: c.mods, ...(c.text && c.type === "down" ? { text: c.text } : {}), ...(c.vk ? { windowsVirtualKeyCode: c.vk } : {}) }, s);
    else await this.d.cdp.send("Input.insertText", { text: c.text }, s);
    return "input";
  }

  private adapt(rtt: number): void {
    const t = this.now();
    if (t - this.lastAdapt < 1500) return;
    const q = rtt > 350 ? Math.max(Q_MIN, this.quality - 15) : rtt < 120 ? Math.min(this.qualityCap, this.quality + 10) : Math.min(this.qualityCap, this.quality);
    if (q === this.quality) return;
    this.quality = q;
    this.lastAdapt = t;
    const s = this.shown;
    if (s) void this.d.cdp.send("Page.startScreencast", { format: "jpeg", quality: q, maxWidth: 1280, maxHeight: 800, everyNthFrame: 1 }, s).catch(() => undefined);
  }

  /** A message from the host (the takeover was released by the time limit, ...). */
  notify(m: ViewerOut): void {
    if (this.ended) return;
    this.d.out(m);
    if (m.t === "takeover") void this.applyMode();
  }

  /** The run is over (or the client left): stop the screencast, send nothing more. */
  async end(why: string): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    this.off();
    this.cancelFlush?.();
    this.cancelFlush = undefined;
    const s = this.shown;
    this.shown = undefined;
    this.inflight = undefined;
    this.waiting = undefined;
    if (s) await this.d.cdp.send("Page.stopScreencast", {}, s).catch(() => undefined);
    this.d.out({ t: "end", why });
  }
}

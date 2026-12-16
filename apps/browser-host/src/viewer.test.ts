import assert from "node:assert/strict";
import { test } from "node:test";
import type { CdpEvent, CdpLike } from "./cdp.ts";
import { chromeArgs, profileName } from "./chrome-launch.ts";
import { BrowserHost, secretOk } from "./host.ts";
import { AGENT_GAP_MS, AGENT_Q, Viewer, type ViewerOut } from "./viewer.ts";

function fake() {
  const calls: { method: string; params: Record<string, unknown>; sessionId?: string }[] = [];
  const handlers = new Set<(e: CdpEvent) => void>();
  const cdp: CdpLike = {
    send: async (method, params, sessionId) => (calls.push({ method, params: (params ?? {}) as Record<string, unknown>, ...(sessionId ? { sessionId } : {}) }), {}),
    on: (h) => (handlers.add(h), () => void handlers.delete(h)),
    close: () => undefined,
  };
  const frame = (ackId: number) => handlers.forEach((h) => h({ method: "Page.screencastFrame", sessionId: "S1", params: { data: "AAAA", sessionId: ackId, metadata: { deviceWidth: 1280, deviceHeight: 800 } } }));
  return { cdp, calls, frame };
}
const input = (t: "mouse" | "key" | "paste" | "wheel") =>
  t === "mouse" ? { k: "mouse", type: "down", x: 5, y: 6, button: "left", clicks: 1 }
  : t === "key" ? { k: "key", type: "down", key: "a", code: "KeyA", text: "a" }
  : t === "wheel" ? { k: "wheel", x: 1, y: 1, dx: 0, dy: 100 }
  : { k: "paste", text: "hello" };

// input-ignored-without-takeover
test("viewer: mouse, keys, wheel and paste are ignored without takeover and sent with it", async () => {
  const f = fake();
  const out: ViewerOut[] = [];
  let takeover = false;
  const v = new Viewer({ cdp: f.cdp, session: () => "S1", out: (m) => out.push(m), takeover: () => takeover });
  await v.refresh();
  for (const t of ["mouse", "key", "wheel", "paste"] as const) assert.equal(await v.onClient(input(t)), "ignored");
  assert.equal(f.calls.filter((c) => c.method.startsWith("Input.")).length, 0, "no Input.* command without takeover");
  assert.equal(v.ignoredInput, 4);
  takeover = true;
  for (const t of ["mouse", "key", "wheel", "paste"] as const) assert.equal(await v.onClient(input(t)), "input");
  assert.deepEqual(f.calls.filter((c) => c.method.startsWith("Input.")).map((c) => c.method), ["Input.dispatchMouseEvent", "Input.dispatchKeyEvent", "Input.dispatchMouseEvent", "Input.insertText"]);
  assert.equal(await v.onClient({ k: "mouse", type: "down", x: "x" }), "bad", "a malformed message is refused");
});

// frames-stop-on-run-end
test("viewer: when the run ends the screencast stops and no frame goes out after", async () => {
  const f = fake();
  const out: ViewerOut[] = [];
  const v = new Viewer({ cdp: f.cdp, session: () => "S1", out: (m) => out.push(m), takeover: () => false });
  await v.refresh();
  f.frame(1);
  assert.equal(out.filter((m) => m.t === "frame").length, 1);
  await v.end("run_ended");
  assert.ok(f.calls.some((c) => c.method === "Page.stopScreencast" && c.sessionId === "S1"));
  f.frame(2);
  f.frame(3);
  assert.equal(out.filter((m) => m.t === "frame").length, 1, "no frame after the end");
  assert.equal(out.at(-1)?.t, "end");
  assert.equal(await v.onClient({ k: "ack", seq: 1 }), "bad", "nothing is accepted after the end");
});

// D-cloudrun5: in-flight and adaptive quality are the full-rate mode's (the user holds control); the agent mode is below.
test("viewer: one frame in flight; the newest waits and goes out on the ack", async () => {
  const f = fake();
  const out: ViewerOut[] = [];
  const v = new Viewer({ cdp: f.cdp, session: () => "S1", out: (m) => out.push(m), takeover: () => true });
  await v.refresh();
  f.frame(1);
  f.frame(2);
  f.frame(3);
  assert.equal(out.filter((m) => m.t === "frame").length, 1);
  await v.onClient({ k: "ack", seq: 1 });
  const frames = out.filter((m): m is Extract<ViewerOut, { t: "frame" }> => m.t === "frame");
  assert.equal(frames.length, 2, "the newest waiting frame goes out");
  const acks = f.calls.filter((c) => c.method === "Page.screencastFrameAck").map((c) => c.params.sessionId);
  assert.deepEqual(acks, [2, 1], "the superseded frame is acked to Chrome at once, the shown one when the client acks");
});

test("viewer: quality drops on a slow client and rises on a fast one", async () => {
  const f = fake();
  let now = 0;
  const v = new Viewer({ cdp: f.cdp, session: () => "S1", out: () => undefined, takeover: () => true, now: () => now });
  await v.refresh();
  f.frame(1);
  now = 800;
  await v.onClient({ k: "ack", seq: 1 });
  assert.equal(v.quality, 45);
  now = 2800;
  f.frame(2);
  now = 2850;
  await v.onClient({ k: "ack", seq: 2 });
  assert.equal(v.quality, 55);
});

// stream-throttle
test("viewer throttle: agent at work 2 fps at quality 40; the user in control full rate up to 80; a hidden page gets no frames", async () => {
  const f = fake();
  const out: ViewerOut[] = [];
  let now = 0;
  let takeover = false;
  const timers: { fn: () => void; ms: number }[] = [];
  const v = new Viewer({ cdp: f.cdp, session: () => "S1", out: (m) => out.push(m), takeover: () => takeover, now: () => now, setTimer: (fn, ms) => (timers.push({ fn, ms }), () => undefined) });
  await v.refresh();
  assert.equal(v.quality, AGENT_Q);
  assert.equal(f.calls.find((c) => c.method === "Page.startScreencast")?.params.quality, 40);
  const frames = () => out.filter((m) => m.t === "frame").length;
  f.frame(1);
  await v.onClient({ k: "ack", seq: 1 });
  now = 100;
  f.frame(2);
  f.frame(3);
  assert.equal(frames(), 1, "within 500 ms of the last frame nothing more goes out");
  assert.equal(timers.at(-1)?.ms, AGENT_GAP_MS - 100);
  now = AGENT_GAP_MS;
  timers.at(-1)!.fn();
  assert.equal(frames(), 2, "the newest frame goes out when the gap is over");
  assert.ok(f.calls.some((c) => c.method === "Page.screencastFrameAck" && c.params.sessionId === 2), "the superseded frame is acked to Chrome");
  // A fast client cannot push the quality past 40 while the agent works.
  now = AGENT_GAP_MS + 10;
  await v.onClient({ k: "ack", seq: 2 });
  assert.equal(v.quality, AGENT_Q);
  // The user takes control: full rate, from 60 up to 80.
  takeover = true;
  v.notify({ t: "takeover", on: true });
  await new Promise((r) => setImmediate(r));
  assert.equal(v.quality, 60);
  for (let i = 0; i < 4; i++) {
    now += 2000;
    f.frame(10 + i);
    now += 10;
    await v.onClient({ k: "ack", seq: 3 + i });
  }
  assert.equal(v.quality, 80, "adapts up to 80, never above");
  const before = frames();
  now += 10;
  f.frame(20);
  assert.equal(frames(), before + 1, "no gap while the user holds control");
  await v.onClient({ k: "ack", seq: before + 1 });
  takeover = false;
  v.notify({ t: "takeover", on: false });
  await new Promise((r) => setImmediate(r));
  assert.equal(v.quality, AGENT_Q, "back to the agent's quality");
  // Hidden page: the screencast stops; visible again: it starts again.
  assert.equal(await v.onClient({ k: "vis", on: false }), "ack");
  assert.equal(f.calls.at(-1)?.method, "Page.stopScreencast");
  const n = frames();
  f.frame(30);
  await v.refresh();
  assert.equal(frames(), n, "no frames while hidden, and refresh does not restart it");
  await v.onClient({ k: "vis", on: true });
  assert.equal(f.calls.at(-1)?.method, "Page.startScreencast");
});

test("host: idle sessions close after 15 minutes, busy ones stay; the CDP port is 127.0.0.1 only", async () => {
  let killed = 0;
  const host = new BrowserHost({ profileRoot: "/x", dist: { extId: "a".repeat(32), version: "1", background: "", content: "", hook: "" }, appOrigin: "http://localhost", extOrigin: "chrome-extension://" + "a".repeat(32), secret: "s".repeat(20) });
  const mk = (id: string, last: number, viewers = 0) => {
    const s = { userId: id, lastActive: last, viewerCount: viewers, viewers: new Map(), cdp: { close() {} }, worker: { close() {}, browser: {} }, kill: () => void killed++ };
    host.sessions.set(id, s as never);
  };
  const t = 10_000_000;
  mk("idle", t - 16 * 60_000);
  mk("fresh", t - 60_000);
  mk("watched", t - 60 * 60_000, 1);
  assert.deepEqual(await host.sweep(t), ["idle"]);
  assert.equal(killed, 1);
  assert.deepEqual([...host.sessions.keys()].sort(), ["fresh", "watched"]);
  const args = chromeArgs("/d", { noSandbox: false }).join(" ");
  assert.match(args, /--remote-debugging-address=127\.0\.0\.1/);
  assert.match(args, /--remote-debugging-port=0/);
  assert.match(profileName("../../etc/passwd"), /^______etc_passwd-[0-9a-f]{12}$/);
  assert.notEqual(profileName("a/b"), profileName("a_b"), "two ids that clean to the same text get different profiles");
  assert.equal(profileName("user-1"), profileName("user-1"));
  assert.equal(secretOk("x".repeat(20), "x".repeat(20)), true);
  assert.equal(secretOk("y".repeat(20), "x".repeat(20)), false);
  assert.equal(secretOk(undefined, "x".repeat(20)), false);
  assert.equal(secretOk("short", "short"), false, "a short secret never authenticates");
});

// viewer-retry-start
test("viewer: a screencast that failed to start (tab not attached yet) is tried again on the next refresh", async () => {
  const calls: string[] = [];
  let fail = true;
  const cdp: CdpLike = {
    send: async (method) => {
      calls.push(method);
      if (method === "Page.startScreencast" && fail) throw new Error("Not attached to an active page");
      return {};
    },
    on: () => () => undefined,
    close: () => undefined,
  };
  const v = new Viewer({ cdp, session: () => "S1", out: () => undefined, takeover: () => false });
  await v.refresh(); // fails
  fail = false;
  await v.refresh(); // must try again
  assert.equal(calls.filter((m) => m === "Page.startScreencast").length, 2);
  await v.refresh(); // started: no third call
  assert.equal(calls.filter((m) => m === "Page.startScreencast").length, 2);
});

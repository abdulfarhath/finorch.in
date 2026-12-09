import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import WebSocket, { WebSocketServer } from "ws";
import { Browser } from "./browser.ts";
import type { CdpEvent, CdpLike } from "./cdp.ts";
import { chmodSync, mkdtempSync as mk, statSync, writeFileSync as wf } from "node:fs";
import { chromeEnv, chromeIds, launchChrome } from "./chrome-launch.ts";
import { BrowserHost, createControlServer, takeSecret, takeoverKey } from "./host.ts";
import { FRAME_GUARD, pageSource } from "./page-shim.ts";
import * as netMod from "node:net";
import { engineRewrite } from "./worker-vm.ts";

const RUN1 = "11111111-1111-4111-8111-111111111111";
const RUN2 = "22222222-2222-4222-8222-222222222222";
const SECRET = "s".repeat(24);

/** A host with one fake session. `log` is what the fake worker and the fake Chrome saw, in order. */
function rig() {
  const log: string[] = [];
  const sent: { method: string; params: Record<string, unknown> }[] = [];
  const handlers = new Set<(e: CdpEvent) => void>();
  const cdp: CdpLike = { send: async (method, params) => (sent.push({ method, params: (params ?? {}) as Record<string, unknown> }), {}), on: (h) => (handlers.add(h), () => void handlers.delete(h)), close() {} };
  const host = new BrowserHost({ takeoverGraceMs: 40, profileRoot: "/x", dist: { extId: "a".repeat(32), version: "1", background: "", content: "", hook: "" }, appOrigin: "http://localhost", extOrigin: `chrome-extension://${"a".repeat(32)}`, secret: SECRET });
  const hostRef = host;
  const worker = {
    panel: async (m: { t: string }) => {
      log.push(`panel:${m.t} input_allowed=${hostRef.takeovers.has(takeoverKey("u1", RUN1))}`);
      return { ok: true };
    },
    close() {},
    browser: { front: () => ({ sessionId: "S1" }) },
    storage: new Map<string, unknown>([["run", { runId: RUN1, phase: "running" }]]), // the worker's run view
  };
  const session = (id: string) => {
    const s = { userId: id, lastActive: Date.now(), viewers: new Map(), touch() {}, get viewerCount() { return [...this.viewers.values()].reduce((n, x) => n + x.size, 0); }, cdp, worker, kill() {} };
    host.sessions.set(id, s as never);
    return s;
  };
  /** A viewer websocket the host talks to. */
  const socket = () => {
    const on = new Map<string, (d?: unknown) => void>();
    const out: Record<string, unknown>[] = [];
    const ws = { OPEN: 1, readyState: 1, send: (m: string) => void out.push(JSON.parse(m)), on: (ev: string, f: (d?: unknown) => void) => void on.set(ev, f) };
    return { ws: ws as never, out, say: (m: unknown) => on.get("message")?.(JSON.stringify(m)), close: () => on.get("close")?.() };
  };
  return { host, log, sent, session, socket };
}
const click = { k: "mouse", type: "down", x: 1, y: 1, button: "left", clicks: 1 };
const inputs = (sent: { method: string }[]) => sent.filter((c) => c.method.startsWith("Input.")).length;
const tick = () => new Promise((r) => setTimeout(r, 10));

// takeover-reset-without-viewer
test("takeover: a run that ends with NO viewer connected clears the flag; the next run starts with input refused", async () => {
  const r = rig();
  r.session("u1");
  assert.equal(await r.host.setTakeover("u1", RUN1, true), true);
  assert.equal(r.host.takeovers.has(takeoverKey("u1", RUN1)), true);
  await r.host.endRun("u1", RUN1); // no viewer attached: this used to return before the reset
  assert.equal(r.host.takeovers.size, 0);
  const a = r.socket();
  await r.host.attachViewer("u1", RUN2, a.ws);
  assert.equal(a.out[0]?.takeover, false, "hello says no takeover");
  a.say(click);
  await tick();
  assert.equal(inputs(r.sent), 0, "a click of the next run is refused");
  a.close();
});

test("takeover: keyed by user AND run; one user's takeover never lets another user's input through", async () => {
  const r = rig();
  r.session("u1");
  r.session("u2");
  await r.host.setTakeover("u1", RUN1, true);
  const mine = r.socket();
  const other = r.socket();
  const sameRunOtherRun = r.socket();
  await r.host.attachViewer("u1", RUN1, mine.ws);
  await r.host.attachViewer("u2", RUN1, other.ws);
  await r.host.attachViewer("u1", RUN2, sameRunOtherRun.ws);
  mine.say(click);
  await tick();
  assert.equal(inputs(r.sent), 1, "the owner of the takeover can click");
  other.say(click);
  sameRunOtherRun.say(click);
  await tick();
  assert.equal(inputs(r.sent), 1, "same run id for another user, and another run of the same user, are refused");
  for (const x of [mine, other, sameRunOtherRun]) x.close();
});

// takeover-grace
test("takeover: the last viewer leaving HOLDS the takeover; a returning viewer sees it in hello; nobody back in time = the agent gets the run (resume)", async () => {
  const r = rig();
  r.session("u1");
  await r.host.setTakeover("u1", RUN1, true);
  const a = r.socket();
  await r.host.attachViewer("u1", RUN1, a.ws);
  a.close();
  assert.equal(r.host.takeovers.has(takeoverKey("u1", RUN1)), true, "held, not dropped");
  const back = r.socket();
  await r.host.attachViewer("u1", RUN1, back.ws);
  assert.equal(back.out[0]?.takeover, true, "hello of the new viewer says: taken over (the page shows Give back)");
  await new Promise((res) => setTimeout(res, 90));
  assert.equal(r.host.takeovers.has(takeoverKey("u1", RUN1)), true, "a viewer is there: the grace timer was cancelled");
  back.close();
  await new Promise((res) => setTimeout(res, 120));
  assert.equal(r.host.takeovers.size, 0, "nobody came back: input is off");
  assert.ok(r.log.at(-1)?.startsWith("panel:resume"), `and the worker got resume: ${r.log}`);
});

test("takeover: closing the session and ending the run clear the flag and the timer", async () => {
  const r = rig();
  r.session("u1");
  await r.host.setTakeover("u1", RUN1, true);
  const a = r.socket();
  await r.host.attachViewer("u1", RUN1, a.ws);
  a.close(); // grace timer running
  await r.host.closeUser("u1");
  assert.equal(r.host.takeovers.size, 0, "session closed");
  await new Promise((res) => setTimeout(res, 90));
  assert.equal(r.log.filter((l) => l.startsWith("panel:resume")).length, 0, "the timer died with the session");
});

// takeover-needs-run
test("takeover: refused when the worker has no run, or another run than the request's", async () => {
  const r = rig();
  const s = r.session("u1");
  assert.equal(await r.host.setTakeover("u1", RUN2, true), false, "the worker's run is RUN1");
  (s.worker.storage as Map<string, unknown>).delete("run");
  assert.equal(await r.host.setTakeover("u1", RUN1, true), false, "no run at all");
  assert.equal(r.host.takeovers.size, 0);
  assert.deepEqual(r.log, [], "the worker was never told to take over");
});

// takeover-parity-order
test("takeover: the worker gets take_over BEFORE input is allowed; on give back input goes off BEFORE resume", async () => {
  const r = rig();
  r.session("u1");
  assert.equal(await r.host.setTakeover("u1", RUN1, true), true);
  assert.equal(await r.host.setTakeover("u1", RUN1, false), true);
  assert.deepEqual(r.log, ["panel:take_over input_allowed=false", "panel:resume input_allowed=false"]);
  assert.equal(await r.host.setTakeover("nobody", RUN1, true), false, "no browser: refused");
});

test("takeover: if the worker refuses take_over, input stays off", async () => {
  const r = rig();
  const s = r.session("u1");
  (s.worker as { panel: unknown }).panel = async () => ({ ok: false });
  assert.equal(await r.host.setTakeover("u1", RUN1, true), false);
  assert.equal(r.host.takeovers.size, 0);
});

// control-server-auth
test("control server: no secret gives 401 on HTTP and a WebSocket upgrade without it is destroyed; /health says ok only", async () => {
  const r = rig();
  const server = createControlServer(r.host);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const port = (server.address() as { port: number }).port;
  try {
    for (const path of ["/sessions/start", "/sessions/takeover", "/sessions/end"]) {
      const bad = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", body: "{}" });
      assert.equal(bad.status, 401, path);
      const wrong = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", body: "{}", headers: { "x-host-secret": "x".repeat(24) } });
      assert.equal(wrong.status, 401, `${path} wrong secret`);
    }
    const h = await fetch(`http://127.0.0.1:${port}/health`);
    assert.deepEqual(await h.json(), { ok: true });
    const fail = (url: string, headers: Record<string, string> = {}) =>
      new Promise<string>((res) => {
        const ws = new WebSocket(url, { headers });
        ws.on("open", () => (ws.close(), res("open")));
        ws.on("error", (e) => res(e.message));
      });
    const q = `userId=u1&runId=${RUN1}`;
    assert.match(await fail(`ws://127.0.0.1:${port}/stream?${q}`), /socket hang up|ECONNRESET/, "no secret: the socket is destroyed");
    assert.match(await fail(`ws://127.0.0.1:${port}/stream?${q}`, { "x-host-secret": "y".repeat(24) }), /socket hang up|ECONNRESET/, "wrong secret");
    assert.match(await fail(`ws://127.0.0.1:${port}/stream?userId=u1&runId=nope`, { "x-host-secret": SECRET }), /socket hang up|ECONNRESET/, "bad run id");
  } finally {
    server.closeAllConnections();
    await new Promise((res) => server.close(res));
  }
});

// chrome-env-no-secret
test("chrome launch: the spawn env holds no secret, the sandbox is on by default, and the host secret is taken out of process.env", async () => {
  delete process.env.DISPLAY;
  process.env.BROWSER_HOST_SECRET = SECRET;
  process.env.AWS_SECRET_ACCESS_KEY = "aws-secret-value";
  process.env.DATABASE_URL = "postgres://u:p@h/db";
  const calls: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
  const fakeSpawn = ((_bin: string, args: string[], o: { env: NodeJS.ProcessEnv }) => {
    calls.push({ args, env: o.env });
    writeFileSync(join(args.find((a) => a.startsWith("--user-data-dir="))!.slice(16), "DevToolsActivePort"), "4321\n/devtools/browser/abc\n");
    return { exitCode: null, kill() {} };
  }) as never;
  try {
    const root = mkdtempSync(join(tmpdir(), "finorch-launch-"));
    await launchChrome(root, "user-1", "/bin/chrome", fakeSpawn);
    const { args, env } = calls[0]!;
    assert.ok(!Object.keys(env).some((k) => /SECRET|KEY|TOKEN|DATABASE|PASSWORD/i.test(k)), `env keys: ${Object.keys(env)}`);
    assert.ok(!JSON.stringify(env).includes(SECRET) && !JSON.stringify(env).includes("aws-secret-value"));
    assert.deepEqual(Object.keys(env).sort(), ["HOME", "PATH", "TMPDIR"]);
    assert.ok(!args.includes("--no-sandbox"), "the sandbox is on by default");
    process.env.CHROME_NO_SANDBOX = "1";
    await launchChrome(root, "user-2", "/bin/chrome", fakeSpawn);
    assert.ok(calls[1]!.args.includes("--no-sandbox"), "only when asked for on purpose");
    assert.equal(chromeEnv("/p", { PATH: "/a", DISPLAY: ":1", BROWSER_HOST_SECRET: "x" }).DISPLAY, ":1");
    const env2: NodeJS.ProcessEnv = { BROWSER_HOST_SECRET: SECRET };
    assert.equal(takeSecret(env2), SECRET);
    assert.equal(env2.BROWSER_HOST_SECRET, undefined, "removed from the env once read");
    assert.throws(() => takeSecret({ BROWSER_HOST_SECRET: "short" }));
  } finally {
    for (const k of ["BROWSER_HOST_SECRET", "AWS_SECRET_ACCESS_KEY", "DATABASE_URL", "CHROME_NO_SANDBOX"]) delete process.env[k];
  }
});

// subframe-guard
test("page source: no shim and no content in a cross-origin or opaque subframe; the top frame and same-origin children get them", () => {
  const src = pageSource("a".repeat(32), "globalThis.__content = 1;");
  assert.ok(src.startsWith(FRAME_GUARD));
  const frame = (o: { top: boolean; topOrigin?: string | "throw"; origin?: string }) => {
    const g: Record<string, unknown> = { location: { origin: o.origin ?? "https://a.example", href: "https://a.example/" } };
    g.self = g;
    g.top = o.top ? g : { get location(): never { throw new Error("SecurityError"); } };
    if (!o.top && o.topOrigin !== "throw") g.top = { location: { origin: o.topOrigin ?? "https://a.example" } };
    const ctx = vm.createContext(g);
    let threw = false;
    try {
      vm.runInContext(src, ctx);
    } catch {
      threw = true;
    }
    return { ran: g.__content === 1, shim: g.__fhShim === 1, threw };
  };
  assert.deepEqual(frame({ top: true }), { ran: true, shim: true, threw: false }, "top frame");
  assert.deepEqual(frame({ top: false }), { ran: true, shim: true, threw: false }, "same-origin child");
  assert.deepEqual(frame({ top: false, topOrigin: "https://other.example" }), { ran: false, shim: false, threw: true }, "other origin");
  assert.deepEqual(frame({ top: false, topOrigin: "throw" }), { ran: false, shim: false, threw: true }, "top not readable (cross-origin)");
  assert.deepEqual(frame({ top: false, topOrigin: "null", origin: "null" }), { ran: false, shim: false, threw: true }, "opaque origin");
});

/** A Browser on a fake CDP: events come in with `emit`, commands go out in `sent`. */
async function browserRig(net: { allowPrivate?: boolean } = {}) {
  const handlers = new Set<(e: CdpEvent) => void>();
  const sent: { method: string; params: Record<string, unknown>; sessionId?: string }[] = [];
  const cdp: CdpLike = {
    send: async (method, params, sessionId) => {
      sent.push({ method, params: (params ?? {}) as Record<string, unknown>, ...(sessionId ? { sessionId } : {}) });
      return method === "Page.getFrameTree" ? { frameTree: { frame: { id: "MAIN" } } } : {};
    },
    on: (h) => (handlers.add(h), () => void handlers.delete(h)),
    close() {},
  };
  const resolve = async (h: string) => (h === "rebind.example" ? ["10.0.0.9"] : ["93.184.216.34"]);
  const b = new Browser(cdp, { extId: "a".repeat(32), content: "", hook: "" }, { ...net, resolve });
  const emit = (e: CdpEvent) => handlers.forEach((h) => h(e));
  emit({ method: "Target.attachedToTarget", params: { sessionId: "S1", targetInfo: { type: "page", targetId: "T1", url: "about:blank" } } });
  for (let i = 0; i < 100 && !sent.some((c) => c.method === "Runtime.runIfWaitingForDebugger"); i++) await tick(); // setup is finished
  const ctx = (id: number, frameId: string) => emit({ method: "Runtime.executionContextCreated", sessionId: "S1", params: { context: { id, name: "finorch", auxData: { frameId } } } });
  return { b, sent, emit, ctx };
}

// subframe-frame-ids
test("browser: a message names its frame (0 = top only); an unknown or cross-origin frame's call is ignored; replies go back to that frame", async () => {
  const r = await browserRig();
  const got: { msg: unknown; frame: number }[] = [];
  r.b.onContentMessage = async (_t, msg, frame) => (got.push({ msg, frame }), { echo: frame });
  r.ctx(11, "MAIN");
  r.ctx(12, "CHILD");
  const call = (ctxId: number, payload: string) => r.emit({ method: "Runtime.bindingCalled", sessionId: "S1", params: { name: "__fhSend", executionContextId: ctxId, payload } });
  call(11, JSON.stringify({ k: 1, m: { a: 1 } }));
  call(12, JSON.stringify({ k: 2, m: { a: 2 } }));
  call(99, JSON.stringify({ k: 3, m: { a: 3 } })); // a context we never made: no content script was installed there
  for (let i = 0; i < 50 && got.length < 2; i++) await tick();
  await tick();
  assert.deepEqual(got.map((g) => g.frame), [0, 1], "the top frame is 0, a child is not 0");
  const replies = r.sent.filter((c) => c.method === "Runtime.evaluate" && String(c.params.expression).startsWith("__fhReply"));
  assert.deepEqual(replies.map((c) => c.params.contextId), [11, 12]);
  // chrome.tabs.sendMessage(tab, msg, {frameId: 1}) goes to the child's world, frameId 5 has none
  const tabId = [...r.b.tabs.keys()][0]!;
  void r.b.sendMessage(tabId, { t: "x" }, 1).catch(() => undefined);
  await tick();
  assert.ok(r.sent.some((c) => c.method === "Runtime.evaluate" && c.params.contextId === 12 && String(c.params.expression).startsWith("__fhDeliver")));
  await assert.rejects(r.b.sendMessage(tabId, { t: "x" }, 5), /Receiving end does not exist/);
});

// binding-k-integer
test("browser: a binding call whose k is not a whole number is dropped (it is pasted into an evaluated expression)", async () => {
  const r = await browserRig();
  let calls = 0;
  r.b.onContentMessage = async () => (calls++, undefined);
  r.ctx(11, "MAIN");
  for (const k of ['1);globalThis.pwned=1;(0', "1.5", null, "7", 1e30]) r.emit({ method: "Runtime.bindingCalled", sessionId: "S1", params: { name: "__fhSend", executionContextId: 11, payload: JSON.stringify({ k, m: {} }) } });
  await tick();
  await tick();
  assert.equal(calls, 1, "only the whole number (1e30) got through; strings, fractions and null were dropped");
  assert.ok(!r.sent.some((c) => c.method === "Runtime.evaluate" && String(c.params.expression).includes("pwned")));
});

// ssrf-intercept
test("browser: every request is paused; private, metadata and rebinding targets are refused, public ones continue; iframes' sessions are covered", async () => {
  const r = await browserRig();
  assert.ok(r.sent.some((c) => c.method === "Fetch.enable" && c.sessionId === "S1"), "Fetch is on for the page");
  r.emit({ method: "Target.attachedToTarget", params: { sessionId: "S2", targetInfo: { type: "iframe", targetId: "T2", url: "" } } });
  await tick();
  assert.ok(r.sent.some((c) => c.method === "Fetch.enable" && c.sessionId === "S2"), "and for an iframe's own process");
  const paused = (id: string, url: string, sid = "S1") => r.emit({ method: "Fetch.requestPaused", sessionId: sid, params: { requestId: id, request: { url } } });
  paused("a", "http://169.254.169.254/latest/meta-data/");
  paused("b", "https://portal.example/login");
  paused("c", "http://rebind.example/");
  paused("d", "http://127.0.0.1:3100/api/x", "S2");
  await tick();
  await tick();
  const verdict = (id: string) => r.sent.find((c) => c.method.startsWith("Fetch.") && c.params.requestId === id && c.method !== "Fetch.enable")?.method;
  assert.equal(verdict("a"), "Fetch.failRequest");
  assert.equal(verdict("b"), "Fetch.continueRequest");
  assert.equal(verdict("c"), "Fetch.failRequest");
  assert.equal(verdict("d"), "Fetch.failRequest");
  const dev = await browserRig({ allowPrivate: true });
  assert.ok(!dev.sent.some((c) => c.method === "Fetch.enable"), "the dev flag turns it off");
});

test("engine rewrite: only the app's own origin moves to the dev container's engine address", () => {
  const to = engineRewrite("http://localhost:3100", "http://host.docker.internal:3100");
  assert.equal(to("http://localhost:3100/api/extension/pair?a=1"), "http://host.docker.internal:3100/api/extension/pair?a=1");
  assert.equal(to("ws://localhost:3100/ws?token=x"), "ws://host.docker.internal:3100/ws?token=x", "same host and port; the scheme stays");
  assert.equal(to("https://example.com/x"), "https://example.com/x");
  assert.equal(engineRewrite("http://localhost:3100", undefined)("http://localhost:3100/x"), "http://localhost:3100/x");
});

// chrome-other-uid
test("chrome launch: Chrome is spawned under another uid and gid than the host, in an owner-only profile dir, through the egress proxy", async () => {
  const calls: { args: string[]; o: { uid?: number; gid?: number } }[] = [];
  const fakeSpawn = ((_b: string, args: string[], o: { uid?: number; gid?: number }) => {
    calls.push({ args, o });
    writeFileSync(join(args.find((a) => a.startsWith("--user-data-dir="))!.slice(16), "DevToolsActivePort"), "1\n/x\n");
    return { exitCode: null, kill() {} };
  }) as never;
  const root = mkdtempSync(join(tmpdir(), "finorch-uid-"));
  const chowned: [string, number, number][] = [];
  const host = 4242; // fixed, so the test does not depend on the runner's uid (root in CI sandboxes)
  const ids = { uid: 4243, gid: 4243 };
  await launchChrome(root, "user-1", "/bin/chrome", fakeSpawn, { ids, proxy: "http://127.0.0.1:9", fsOps: { chown: ((p: string, u: number, g: number) => void chowned.push([p, u, g])) as never, chmod: chmodSync } });
  const c = calls[0]!;
  assert.notEqual(c.o.uid, host, "not the host's uid");
  assert.equal(c.o.uid, ids.uid);
  assert.equal(c.o.gid, ids.gid);
  assert.ok(c.args.includes("--proxy-server=http://127.0.0.1:9") && c.args.includes("--proxy-bypass-list=<-loopback>"));
  for (const f of ["--disable-quic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"]) assert.ok(c.args.includes(f), f);
  // and without a proxy the flags are absent (so the test above really sees them from `proxy`)
  await launchChrome(root, "user-2", "/bin/chrome", fakeSpawn, { ids, fsOps: { chown: (() => undefined) as never, chmod: chmodSync } });
  assert.ok(!calls[1]!.args.some((a) => a.startsWith("--proxy-server")));
  const dir = c.args.find((a) => a.startsWith("--user-data-dir="))!.slice(16);
  assert.equal(statSync(dir).mode & 0o777, 0o700, "profile dir: owner only");
  assert.deepEqual(chowned.at(-1), [dir, ids.uid, ids.gid], "owned by the chrome uid in the end");
  assert.throws(() => chromeIds({ CHROME_UID: "4242" } as never, host), /differ/);
  assert.throws(() => chromeIds({ CHROME_UID: "0" } as never, host), /above 0/);
  assert.deepEqual(chromeIds({ CHROME_UID: "1001" } as never, host), { uid: 1001, gid: 1001 });
  assert.deepEqual(chromeIds({ CHROME_UID: "1001", CHROME_GID: "2002" } as never, host), { uid: 1001, gid: 2002 });
  assert.equal(chromeIds({} as never, host), undefined);
});

// secret-file-mode
test("host secret: read from a file that only its owner can read; a group- or world-readable file is refused; env is the dev fallback", () => {
  const dir = mk(join(tmpdir(), "finorch-secret-"));
  const f = join(dir, "secret");
  wf(f, `${SECRET}\n`, { mode: 0o600 });
  chmodSync(f, 0o600);
  const env: NodeJS.ProcessEnv = { BROWSER_HOST_SECRET_FILE: f };
  assert.equal(takeSecret(env), SECRET, "trailing newline dropped");
  assert.equal(env.BROWSER_HOST_SECRET_FILE, undefined);
  for (const mode of [0o640, 0o604, 0o644]) {
    chmodSync(f, mode);
    assert.throws(() => takeSecret({ BROWSER_HOST_SECRET_FILE: f }), /owner only/, mode.toString(8));
  }
  chmodSync(f, 0o400);
  assert.equal(takeSecret({ BROWSER_HOST_SECRET_FILE: f }), SECRET);
  assert.equal(takeSecret({ BROWSER_HOST_SECRET: SECRET }), SECRET);
});

test("engine rewrite: another host or another port is NOT rewritten", () => {
  const to = engineRewrite("http://localhost:3100", "http://host.docker.internal:3100");
  for (const u of ["http://localhost:3101/x", "http://127.0.0.1:3100/x", "http://evil.localhost:3100/x", "https://localhost:3100/x", "ws://localhost:3101/ws", "http://localhost.evil.com:3100/x"]) assert.equal(to(u), new URL(u).href, u);
});

// host-open-passes-proxy
test("host: opening a user's Chrome starts the egress proxy and hands its URL to the launcher", async () => {
  // A stand-in DevTools endpoint: answers every command with an empty result.
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((r) => wss.on("listening", r));
  wss.on("connection", (ws) => ws.on("message", (d) => ws.send(JSON.stringify({ id: (JSON.parse(String(d)) as { id: number }).id, result: { targetInfos: [] } }))));
  const wsUrl = `ws://127.0.0.1:${(wss.address() as { port: number }).port}/devtools`;
  const seen: { user: string; proxy?: string | undefined }[] = [];
  const host = new BrowserHost({
    takeoverGraceMs: 40,
    profileRoot: "/x",
    dist: { extId: "a".repeat(32), version: "1", background: "", content: "", hook: "" },
    appOrigin: "http://localhost",
    extOrigin: `chrome-extension://${"a".repeat(32)}`,
    secret: SECRET,
    launch: (async (_root: string, user: string, _bin: unknown, _sp: unknown, o: { proxy?: string }) => (seen.push({ user, proxy: o.proxy }), { proc: {}, wsUrl, kill() {} })) as never,
  });
  try {
    await host.session("u1");
    assert.equal(seen.length, 1);
    assert.match(seen[0]!.proxy ?? "", /^http:\/\/127\.0\.0\.1:\d+$/, "the launcher got the proxy URL");
    const port = Number(new URL(seen[0]!.proxy!).port);
    // and it is the real proxy: a CONNECT to a metadata address is refused by it
    const answer = await new Promise<string>((res) => {
      const c = netMod.connect(port, "127.0.0.1", () => c.write("CONNECT 169.254.169.254:80 HTTP/1.1\r\nHost: x\r\n\r\n"));
      c.on("data", (d: Buffer) => (res(String(d)), c.destroy()));
    });
    assert.match(answer, /^HTTP\/1.1 403/);
    await host.session("u2");
    assert.equal(seen[1]!.proxy, seen[0]!.proxy, "one proxy for every Chrome");
  } finally {
    await host.closeAll();
    wss.close();
  }
});

// grace-timer-guards
test("takeover grace: a rejoin cancels the timer; and a timer that fires with a viewer present does nothing", async () => {
  const r = rig();
  r.session("u1");
  await r.host.setTakeover("u1", RUN1, true);
  const a = r.socket();
  await r.host.attachViewer("u1", RUN1, a.ws);
  a.close(); // grace timer (40 ms) starts
  const b = r.socket();
  await r.host.attachViewer("u1", RUN1, b.ws); // rejoin
  assert.equal((r.host as unknown as { graceTimers: Map<string, unknown> }).graceTimers.size, 0, "the rejoin cleared the timer");
  b.close(); // a new timer
  // a viewer slips in WITHOUT going through attachViewer (so nothing cleared the timer): the guard in the callback must hold
  const s = r.host.sessions.get("u1")!;
  s.viewers.get(RUN1)!.add({ refresh() {}, end: async () => undefined, notify() {} } as never);
  await new Promise((res) => setTimeout(res, 120));
  assert.equal(r.host.takeovers.has(takeoverKey("u1", RUN1)), true, "still held: a viewer is present");
  assert.equal(r.log.filter((l) => l.startsWith("panel:resume")).length, 0);
});

// takeover-max-hold
test("takeover: released after the longest hold even while a viewer keeps reconnecting; the viewer is told, and hello shows the time left", async () => {
  const r = rig();
  const host = new BrowserHost({ takeoverGraceMs: 10_000, takeoverMaxMs: 80, profileRoot: "/x", dist: { extId: "a".repeat(32), version: "1", background: "", content: "", hook: "" }, appOrigin: "http://localhost", extOrigin: `chrome-extension://${"a".repeat(32)}`, secret: SECRET });
  const s = { userId: "u1", lastActive: Date.now(), viewers: new Map(), touch() {}, get viewerCount() { return 1; }, cdp: { send: async () => ({}), on: () => () => undefined, close() {} }, worker: { panel: async (m: { t: string }) => (r.log.push(`panel:${m.t}`), { ok: true }), close() {}, browser: { front: () => ({ sessionId: "S1" }) }, storage: new Map([["run", { runId: RUN1 }]]) }, kill() {} };
  host.sessions.set("u1", s as never);
  const v = r.socket();
  await host.setTakeover("u1", RUN1, true);
  await host.attachViewer("u1", RUN1, v.ws);
  const hello = v.out[0] as { takeover: boolean; until?: number };
  assert.equal(hello.takeover, true);
  assert.ok(hello.until && hello.until > Date.now() && hello.until <= Date.now() + 80, "hello carries the deadline");
  // the user keeps the page open and reconnects: the hold is NOT extended
  v.close();
  const v2 = r.socket();
  await host.attachViewer("u1", RUN1, v2.ws);
  await new Promise((res) => setTimeout(res, 160));
  assert.equal(host.takeovers.size, 0, "released at the limit");
  assert.ok(r.log.includes("panel:resume"), "the agent got the run back");
  assert.ok(v2.out.some((m) => m.t === "takeover" && m.on === false), "the viewer was told");
  v2.close();
  await host.closeAll();
});

// egress-seam-unreachable
test("egress extra ports: not settable from a request body, the page, the worker vm or Chrome's env", async () => {
  const r = rig();
  const server = createControlServer(r.host);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const port = (server.address() as { port: number }).port;
  const post = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", body: JSON.stringify(body), headers: { "x-host-secret": SECRET } });
  try {
    for (const key of ["egressExtraPorts", "EGRESS_EXTRA_PORTS", "extraPorts", "allowPrivate"]) {
      assert.equal((await post("/sessions/start", { userId: "u1", start: {}, [key]: [25, 5432] })).status, 400, `start refuses ${key}`);
      assert.equal((await post("/sessions/takeover", { userId: "u1", runId: RUN1, on: true, [key]: [25] })).status, 400, `takeover refuses ${key}`);
    }
  } finally {
    server.closeAllConnections();
    await new Promise((res) => server.close(res));
  }
  // Chrome (and so a page that breaks into it) never gets the variable; the worker's context has no process or env
  assert.equal(chromeEnv("/p", { PATH: "/a", EGRESS_EXTRA_PORTS: "25", BROWSER_ALLOW_PRIVATE: "1" }).EGRESS_EXTRA_PORTS, undefined);
  const { membraneContext } = await import("./membrane.ts");
  const ctx = membraneContext({ fetch: (u: string) => fetch(u), chrome: {} });
  for (const code of ["typeof process", "typeof globalThis.process", `fetch.constructor.constructor("return typeof process")()`, `this.constructor.constructor("return typeof process")()`]) assert.equal(vm.runInContext(code, ctx), "undefined", code);
  // and the proxy reads the variable once, when it starts: a later change does not open a port
  const { startEgressProxy } = await import("./egress-proxy.ts");
  delete process.env.EGRESS_EXTRA_PORTS;
  const p = await startEgressProxy({ allowPrivate: true, resolve: async () => ["127.0.0.1"] });
  try {
    process.env.EGRESS_EXTRA_PORTS = "25";
    const a = await new Promise<string>((res) => {
      const c = netMod.connect(Number(new URL(p.url).port), "127.0.0.1", () => c.write("CONNECT example.com:25 HTTP/1.1\r\nHost: x\r\n\r\n"));
      c.on("data", (d: Buffer) => (res(String(d)), c.destroy()));
    });
    assert.match(a, /^HTTP\/1.1 403/);
  } finally {
    delete process.env.EGRESS_EXTRA_PORTS;
    await p.close();
  }
});

// chmod-before-chown
test("chrome launch: chown to root, chmod, chown to chrome (root keeps no CAP_FOWNER), and the 700 mode is set either way", async () => {
  const order: string[] = [];
  const fakeSpawn = ((_b: string, args: string[]) => {
    writeFileSync(join(args.find((a) => a.startsWith("--user-data-dir="))!.slice(16), "DevToolsActivePort"), "1\n/x\n");
    return { exitCode: null, kill() {} };
  }) as never;
  const root = mkdtempSync(join(tmpdir(), "finorch-order-"));
  await launchChrome(root, "user-1", "/bin/chrome", fakeSpawn, { ids: { uid: process.getuid!() + 1, gid: 7 }, fsOps: { chown: (() => void order.push("chown")) as never, chmod: ((p: string, m: number) => (order.push("chmod"), chmodSync(p, m))) as never } });
  assert.deepEqual(order, ["chown", "chmod", "chown"], "root first takes the dir (CAP_CHOWN), chmods its own dir, then hands it to chrome");
});

// relaunch-no-fowner
test("chrome launch: a dir already 700 and owned by the chrome uid is left alone (root has no CAP_FOWNER); any other state goes chown-chmod-chown", async () => {
  const fakeSpawn = ((_b: string, args: string[]) => {
    writeFileSync(join(args.find((a) => a.startsWith("--user-data-dir="))!.slice(16), "DevToolsActivePort"), "1\n/x\n");
    return { exitCode: null, kill() {} };
  }) as never;
  const root = mkdtempSync(join(tmpdir(), "finorch-relaunch-"));
  const ids = { uid: 4243, gid: 4244 };
  // a fake file owner: root (uid 0) may chmod only what it owns, like a root without CAP_FOWNER
  const st = { mode: 0o40700, uid: ids.uid, gid: ids.gid };
  const log: string[] = [];
  const fsOps = {
    stat: () => ({ ...st }),
    chown: ((_p: string, u: number, g: number) => (log.push(`chown ${u}`), (st.uid = u), (st.gid = g))) as never,
    chmod: ((_p: string, m: number) => {
      if (st.uid !== 0) throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      log.push("chmod");
      st.mode = 0o40000 | m;
    }) as never,
  };
  await launchChrome(root, "u", "/bin/chrome", fakeSpawn, { ids, fsOps });
  assert.deepEqual(log, [], "already 700 and the chrome uid's: no chmod, no chown");
  st.mode = 0o40755; // wrong mode, owned by chrome: must not throw EPERM
  await launchChrome(root, "u", "/bin/chrome", fakeSpawn, { ids, fsOps });
  assert.deepEqual(log, ["chown 0", "chmod", `chown ${ids.uid}`]);
  assert.equal(st.mode & 0o777, 0o700);
  log.length = 0;
  st.uid = 99; // another owner
  await launchChrome(root, "u", "/bin/chrome", fakeSpawn, { ids, fsOps });
  assert.deepEqual(log, ["chown 0", "chmod", `chown ${ids.uid}`]);
});

// takeover-hold-not-renewable
test("takeover: asking again while held does NOT restart the 30 minute clock", async () => {
  const r = rig();
  const host = new BrowserHost({ takeoverGraceMs: 10_000, takeoverMaxMs: 120, profileRoot: "/x", dist: { extId: "a".repeat(32), version: "1", background: "", content: "", hook: "" }, appOrigin: "http://localhost", extOrigin: `chrome-extension://${"a".repeat(32)}`, secret: SECRET });
  const s = { userId: "u1", lastActive: Date.now(), viewers: new Map(), touch() {}, get viewerCount() { return 0; }, cdp: { send: async () => ({}), on: () => () => undefined, close() {} }, worker: { panel: async (m: { t: string }) => (r.log.push(`panel:${m.t}`), { ok: true }), close() {}, browser: { front: () => ({ sessionId: "S1" }) }, storage: new Map([["run", { runId: RUN1 }]]) }, kill() {} };
  host.sessions.set("u1", s as never);
  await host.setTakeover("u1", RUN1, true);
  await new Promise((res) => setTimeout(res, 70));
  await host.setTakeover("u1", RUN1, true); // a second click / retried request
  await new Promise((res) => setTimeout(res, 100)); // 170 ms after the first: past the 120 ms max
  assert.equal(host.takeovers.size, 0, "released at the original deadline");
  assert.ok(r.log.includes("panel:resume"));
  await host.closeAll();
});

// D-cloudrun2: the one-run host dials home and is driven only over that link. A real WebSocket server plays the app; the
// Chrome and the worker are fakes (the real ones: smoke.test.ts and server-hands.test.ts, which need Chrome).
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { WebSocketServer, type WebSocket } from "ws";
import type { CdpLike } from "./cdp.ts";
import { OneRun, RUN_USER, cookieOfSite, dialUrlOk } from "./one-run.ts";

const RUN = "88888888-8888-4888-8888-888888888888";
const TICKET = "t".repeat(43);

async function app() {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((r) => wss.once("listening", r));
  const got: Record<string, unknown>[] = [];
  const auth: (string | undefined)[] = [];
  let sock: WebSocket | undefined;
  const waiters: { pred: (m: Record<string, unknown>) => boolean; res: (m: Record<string, unknown>) => void }[] = [];
  wss.on("connection", (ws, req) => {
    sock = ws;
    auth.push(req.headers.authorization);
    ws.on("message", (d) => {
      const m = JSON.parse(String(d)) as Record<string, unknown>;
      got.push(m);
      for (const w of [...waiters]) if (w.pred(m)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.res(m);
      }
    });
  });
  return {
    url: `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/api/browser/host`,
    got, auth,
    send: (m: unknown) => sock!.send(JSON.stringify(m)),
    drop: () => sock!.terminate(),
    wait: (pred: (m: Record<string, unknown>) => boolean) => {
      const have = got.find(pred);
      return have ? Promise.resolve(have) : new Promise<Record<string, unknown>>((res) => waiters.push({ pred, res }));
    },
    close: () => new Promise((r) => wss.close(r)),
  };
}

function oneRun(url: string, o: { startWithinMs?: number } = {}) {
  const log: string[] = [];
  const cookies = [
    { name: "sid", value: "v1", domain: ".portal.example", path: "/", secure: true },
    { name: "x", value: "v2", domain: "other.example", path: "/" },
  ];
  const cdp: CdpLike = {
    send: async (method, params) => {
      log.push(method === "Storage.setCookies" ? `${method}:${(params as { cookies: unknown[] }).cookies.length}` : method);
      return method === "Storage.getCookies" ? { cookies } : {};
    },
    on: () => () => undefined,
    close() {},
  };
  const one = new OneRun({ dialUrl: url, ticket: TICKET, runId: RUN, meterEveryMs: 20, ...o, dist: { extId: "a".repeat(32), version: "1", background: "", content: "", hook: "" }, appOrigin: "http://localhost", extOrigin: `chrome-extension://${"a".repeat(32)}` });
  const worker = {
    app: async (m: { t: string }) => (log.push(`app:${m.t}`), { ok: true }),
    panel: async (m: { t: string }) => (log.push(`panel:${m.t}`), { ok: true }),
    close: () => void log.push("worker:close"),
    browser: { front: () => ({ sessionId: "S1" }) },
    storage: new Map<string, unknown>([["run", { runId: RUN }]]),
  };
  const s = { userId: RUN_USER, lastActive: Date.now(), openedAt: Date.now(), viewers: new Map(), touch() {}, get viewerCount() { return 0; }, cdp, worker, kill: () => void log.push("chrome:kill") };
  one.host.sessions.set(RUN_USER, s as never);
  return { one, log };
}

test("dial URL: wss only, ws:// only to a loopback address; no credentials, query or fragment in it", () => {
  assert.equal(dialUrlOk("wss://app.example.in/api/browser/host"), true);
  assert.equal(dialUrlOk("ws://app.example.in/api/browser/host"), false, "plain ws to the internet");
  assert.equal(dialUrlOk("ws://127.0.0.1:3100/api/browser/host"), true);
  assert.equal(dialUrlOk("ws://host.docker.internal:3100/x", true), true, "dev container with private addresses allowed");
  assert.equal(dialUrlOk("wss://u:p@app.example.in/x"), false);
  assert.equal(dialUrlOk("wss://app.example.in/x?ticket=1"), false, "the ticket never rides in a URL");
  assert.equal(dialUrlOk("https://app.example.in/x"), false);
  assert.throws(() => new OneRun({ dialUrl: "wss://a.example/x", ticket: "short", runId: RUN, dist: { extId: "", version: "", background: "", content: "", hook: "" }, appOrigin: "http://x", extOrigin: "x" }), /malformed/);
});

// one-run-dial-home
test("one run: dials OUT with the ticket in a header, says hello, and is driven only over the link (start, viewer, takeover, meter, end)", async () => {
  const a = await app();
  const { one, log } = oneRun(a.url);
  const profile = one.profileRoot;
  assert.ok(existsSync(profile), "an ephemeral profile dir (G7)");
  try {
    await one.dial();
    assert.deepEqual(await a.wait((m) => m.t === "hello"), { t: "hello", v: 1, run_id: RUN });
    assert.deepEqual(a.auth, [`Bearer ${TICKET}`]);
    a.send({ t: "start", id: 1, start: { t: "start", run_id: RUN, mode: "training" }, pairCode: "ABCD2345" });
    assert.deepEqual(await a.wait((m) => m.t === "reply" && m.id === 1), { t: "reply", id: 1, ok: true });
    assert.deepEqual(log.filter((l) => /^(app|panel):/.test(l)), ["panel:unpair", "app:pair", "app:start"], "pairs anew for this run (G6), then starts");
    a.send({ t: "view_open", vid: "v1" });
    const hello = await a.wait((m) => m.t === "view_out" && (m.m as { t?: string }).t === "hello");
    assert.equal(hello.vid, "v1");
    assert.ok(one.host.streamBytes > 0, "bytes to the viewer are counted (G9)");
    a.send({ t: "takeover", id: 2, on: true });
    assert.equal((await a.wait((m) => m.t === "reply" && m.id === 2)).ok, true);
    a.send({ t: "state_out", id: 3, sites: ["portal.example"] });
    const st = await a.wait((m) => m.t === "reply" && m.id === 3);
    assert.deepEqual((st.data as { cookies: { name: string }[] }).cookies.map((c) => c.name), ["sid"], "only the asked site's cookies");
    a.send({ t: "state_in", cookies: [{ name: "sid", value: "v", domain: "portal.example", path: "/" }] });
    const meter = await a.wait((m) => m.t === "meter" && (m.browser_ms as number) > 0);
    assert.equal(typeof meter.stream_bytes, "number");
    a.send({ t: "end", why: "ended" });
    assert.deepEqual(await a.wait((m) => m.t === "bye"), { t: "bye", why: "ended" });
    assert.equal(await one.done, "ended");
    const metersBeforeBye = a.got.slice(0, a.got.findIndex((m) => m.t === "bye")).filter((m) => m.t === "meter");
    assert.ok(metersBeforeBye.length >= 1, "the last meter goes home before bye");
    assert.ok(log.includes("Storage.setCookies:1"));
    assert.ok(log.includes("chrome:kill"), "Chrome is closed");
    assert.equal(existsSync(profile), false, "the profile is deleted (nothing of the run stays)");
  } finally {
    await one.finish("test");
    await a.close();
  }
});

test("one run: no start within its time ends the host (not_started); a lost link ends it too (no redial: the ticket is spent)", async () => {
  const a = await app();
  const { one } = oneRun(a.url, { startWithinMs: 30 });
  await one.dial();
  assert.deepEqual(await a.wait((m) => m.t === "bye"), { t: "bye", why: "not_started" });
  assert.equal(await one.done, "not_started");
  const b = oneRun(a.url);
  await b.one.dial();
  await a.wait((m) => m.t === "hello" && a.got.filter((x) => x.t === "hello").length === 2);
  a.drop();
  assert.equal(await b.one.done, "link_lost");
  await a.close();
});

test("cookie of site: the site itself and its subdomains only", () => {
  assert.equal(cookieOfSite(".portal.example", "portal.example"), true);
  assert.equal(cookieOfSite("www.portal.example", "portal.example"), true);
  assert.equal(cookieOfSite("evilportal.example", "portal.example"), false);
  assert.equal(cookieOfSite("portal.example.evil", "portal.example"), false);
});

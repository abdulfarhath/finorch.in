// D-cloudrun3: the app's end of the dial-home link. A real WebSocket server and client; the ticket claim is a fake whose
// database rules (single use, 60 s) are proven in packages/db browser-runs.test.ts.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import WebSocket, { WebSocketServer } from "ws";
import { HostLink, type LinkSocket, bearerOf, handleHostUpgrade, linkAuthOf } from "./link";

const RUN = "66666666-6666-4666-8666-666666666666";
const GOOD = "g".repeat(43);
const task = { taskId: "task-1", userId: "user-a", runId: RUN, start: { t: "start", run_id: RUN } };

function fakeSocket() {
  const sent: Record<string, unknown>[] = [];
  const fns: { message: ((d: unknown) => void)[]; close: (() => void)[] } = { message: [], close: [] };
  const s: LinkSocket & { sent: typeof sent; up: (m: unknown) => void; drop: () => void } = {
    readyState: 1, OPEN: 1, sent,
    send: (d) => void sent.push(JSON.parse(d) as Record<string, unknown>),
    close: () => fns.close.forEach((f) => f()),
    on: ((ev: "message" | "close", fn: never) => void fns[ev].push(fn)) as LinkSocket["on"],
    up: (m) => fns.message.forEach((f) => f(JSON.stringify(m))),
    drop: () => fns.close.forEach((f) => f()),
  };
  return s;
}

test("bearer: only an Authorization header, never a query string", () => {
  assert.equal(bearerOf({ url: "/api/browser/host", headers: { authorization: `Bearer ${GOOD}` } }), GOOD);
  assert.equal(bearerOf({ url: `/api/browser/host?ticket=${GOOD}`, headers: { authorization: `Bearer ${GOOD}` } }), null);
  assert.equal(bearerOf({ url: "/api/browser/host", headers: { authorization: "Bearer short" } }), null);
  assert.equal(bearerOf({ url: "/api/browser/host", headers: {} }), null);
  // D-cloudrun10: a redial token rides in its own scheme, never as a ticket, never in the query string.
  assert.equal(bearerOf({ url: "/api/browser/host", headers: { authorization: `Redial ${GOOD}` } }), null);
  assert.deepEqual(linkAuthOf({ url: "/api/browser/host", headers: { authorization: `Redial ${GOOD}` } }), { kind: "redial", secret: GOOD });
  assert.deepEqual(linkAuthOf({ url: "/api/browser/host", headers: { authorization: `Bearer ${GOOD}` } }), { kind: "ticket", secret: GOOD });
  assert.equal(linkAuthOf({ url: `/api/browser/host?r=1`, headers: { authorization: `Redial ${GOOD}` } }), null);
  assert.equal(linkAuthOf({ url: "/api/browser/host", headers: { authorization: `Basic ${GOOD}` } }), null, "another scheme");
});

test("host link: requests get their own reply; viewers get only their own frames; a dropped link answers every open request", async (t) => {
  // The link's request timer is unref'd (it must not hold the app open), so the test holds the loop open while it waits.
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  const s = fakeSocket();
  const link = new HostLink(task, s, 50);
  const a = link.request({ t: "takeover", on: true });
  const b = link.request({ t: "state_out", sites: ["portal.example"] });
  assert.deepEqual(s.sent.map((m) => [m.t, m.id]), [["takeover", 1], ["state_out", 2]]);
  s.up({ t: "reply", id: 2, ok: true, data: { cookies: [] } });
  s.up({ t: "reply", id: 1, ok: false, error: "busy" });
  assert.deepEqual(await a, { ok: false, error: "busy" });
  assert.deepEqual(await b, { ok: true, data: { cookies: [] } });
  assert.deepEqual(await link.request({ t: "takeover", on: false }), { ok: false, error: "no answer" }, "timeout");

  const v1 = link.openViewer();
  const v2 = link.openViewer();
  const got1: unknown[] = [];
  const got2: unknown[] = [];
  v1.onMessage((m) => got1.push(m));
  v2.onMessage((m) => got2.push(m));
  const opens = s.sent.filter((m) => m.t === "view_open").map((m) => m.vid as string);
  assert.equal(opens.length, 2);
  s.up({ t: "view_out", vid: opens[0], m: { t: "frame", n: 1 } });
  s.up({ t: "view_out", vid: "nobody", m: { t: "frame" } });
  assert.deepEqual(got1, [{ t: "frame", n: 1 }]);
  assert.deepEqual(got2, []);
  v1.send(JSON.stringify({ t: "click", x: 1 }));
  v1.send("not json");
  assert.deepEqual(s.sent.filter((m) => m.t === "view_in"), [{ t: "view_in", vid: opens[0], m: { t: "click", x: 1 } }]);
  assert.equal(link.viewerCount, 2);
  v1.close();
  assert.equal(link.viewerCount, 1);
  assert.deepEqual(s.sent.at(-1), { t: "view_close", vid: opens[0] });
  const ups: unknown[] = [];
  link.onUp((m) => ups.push(m));
  s.up({ t: "meter", browser_ms: 10, stream_bytes: 5 });
  s.up({ t: "bogus" });
  assert.deepEqual(ups, [{ t: "meter", browser_ms: 10, stream_bytes: 5 }], "only valid frames");
  let v2closed = false;
  v2.onClose(() => (v2closed = true));
  const pending = link.request({ t: "takeover", on: true });
  s.drop();
  assert.deepEqual(await pending, { ok: false, error: "link closed" });
  assert.equal(v2closed, true);
  assert.equal(link.closed, true);
});

// host-link-upgrade
test("host upgrade: no ticket or a spent one is refused before the socket opens; the first frame must be hello for the ticket's run", async () => {
  const wss = new WebSocketServer({ noServer: true });
  const used = new Set<string>();
  const links: HostLink[] = [];
  const server = createServer();
  server.on("upgrade", (req, socket, head) => void handleHostUpgrade(wss, req, socket, head, {
    claim: async (t) => (t === GOOD && !used.has(t) ? (used.add(t), task) : null),
    onLink: (l) => void links.push(l),
    helloWithinMs: 100,
  }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/api/browser/host`;
  const dial = (auth?: string) => new WebSocket(url, auth ? { headers: { authorization: auth } } : {});
  const status = (ws: WebSocket) => new Promise<number | "open">((r) => (ws.once("unexpected-response", (_q, res) => r(res.statusCode ?? 0)), ws.once("open", () => r("open"))));
  const closed = (ws: WebSocket) => new Promise<number>((r) => ws.once("close", (c) => r(c)));
  try {
    assert.equal(await status(dial()), 401, "no ticket");
    assert.equal(await status(dial(`Bearer ${"b".repeat(43)}`)), 401, "unknown ticket");
    const wrong = dial(`Bearer ${GOOD}`);
    assert.equal(await status(wrong), "open");
    wrong.send(JSON.stringify({ t: "hello", v: 1, run_id: "99999999-9999-4999-8999-999999999999" }));
    assert.equal(await closed(wrong), 4401, "hello for another run");
    assert.equal(await status(dial(`Bearer ${GOOD}`)), 401, "the ticket is spent");
    used.clear();
    const silent = dial(`Bearer ${GOOD}`);
    assert.equal(await status(silent), "open");
    assert.equal(await closed(silent), 4401, "no hello in time");
    used.clear();
    const ok = dial(`Bearer ${GOOD}`);
    await status(ok);
    ok.send(JSON.stringify({ t: "hello", v: 1, run_id: RUN }));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(links.length, 1);
    assert.equal(links[0]!.runId, RUN);
    ok.close();
  } finally {
    wss.close();
    server.close();
  }
});

// host-link-redial-upgrade
test("host upgrade (D-cloudrun10): a redial token is claimed by its own claim, once; the link comes up as a redial; no redial claim = refused", async () => {
  const wss = new WebSocketServer({ noServer: true });
  const spent = new Set<string>();
  const links: { l: HostLink; again: boolean }[] = [];
  const server = createServer();
  let redialOn = true;
  server.on("upgrade", (req, socket, head) => void handleHostUpgrade(wss, req, socket, head, {
    claim: async () => null,
    ...(redialOn ? { redial: async (t: string) => (t === GOOD && !spent.has(t) ? (spent.add(t), task) : null) } : {}),
    onLink: (l, again) => void links.push({ l, again }),
    helloWithinMs: 100,
  }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/api/browser/host`;
  const dial = (auth: string) => new WebSocket(url, { headers: { authorization: auth } });
  const status = (ws: WebSocket) => new Promise<number | "open">((r) => (ws.once("unexpected-response", (_q, res) => r(res.statusCode ?? 0)), ws.once("open", () => r("open"))));
  try {
    assert.equal(await status(dial(`Bearer ${GOOD}`)), 401, "a redial token is not a start ticket");
    const ok = dial(`Redial ${GOOD}`);
    assert.equal(await status(ok), "open");
    ok.send(JSON.stringify({ t: "hello", v: 1, run_id: RUN }));
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(links.map((x) => [x.l.runId, x.again]), [[RUN, true]]);
    assert.equal(await status(dial(`Redial ${GOOD}`)), 401, "single use");
    ok.close();
    redialOn = false;
    spent.clear();
    assert.equal(await status(dial(`Redial ${GOOD}`)), 401, "a server with no redial claim refuses it");
  } finally {
    wss.close();
    server.close();
  }
});

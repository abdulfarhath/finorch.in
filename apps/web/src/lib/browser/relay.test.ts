// D-cloudrun11: the relay between web processes over a bus (an in-memory one here; LISTEN/NOTIFY in the app, PGlite in
// two-process.test.ts): messages longer than one notification are cut and put together again; a takeover, a stop and a viewer
// asked on one process reach the link held by another; nothing but a takeover is relayed as a request.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HostLink, type LinkSocket } from "./link";
import { type Bus, NOTIFY_MAX_BYTES, Parts, Relay, processChannel, taskChannel, toPayloads } from "./relay";

const RUN = "77777777-7777-4777-8777-777777777777";
const TASK = "0190b000-0000-7000-8000-0000000000a1";

/** Postgres-like: delivery after the publish returns, in publish order, only to listeners; payloads under 8000 bytes. */
function memoryBus(): Bus & { sent: { ch: string; bytes: number }[] } {
  const subs = new Map<string, Set<(p: string) => void>>();
  const sent: { ch: string; bytes: number }[] = [];
  return {
    sent,
    publish: async (ch, p) => {
      const bytes = Buffer.byteLength(p);
      if (bytes >= 8000) throw new Error("payload string too long");
      sent.push({ ch, bytes });
      setImmediate(() => subs.get(ch)?.forEach((f) => f(p)));
    },
    listen: async (ch, fn) => {
      const set = subs.get(ch) ?? new Set();
      subs.set(ch, set);
      set.add(fn);
      return async () => void set.delete(fn);
    },
  };
}

function fakeLink() {
  const sent: Record<string, unknown>[] = [];
  const fns: { message: ((d: unknown) => void)[]; close: (() => void)[] } = { message: [], close: [] };
  const ws: LinkSocket = {
    readyState: 1, OPEN: 1,
    send: (d) => void sent.push(JSON.parse(d) as Record<string, unknown>),
    close: () => fns.close.forEach((f) => f()),
    on: ((ev: "message" | "close", fn: never) => void fns[ev].push(fn)) as LinkSocket["on"],
  };
  const l = new HostLink({ taskId: TASK, userId: "user-a", runId: RUN, start: {} }, ws);
  return { l, sent, up: (m: unknown) => fns.message.forEach((f) => f(JSON.stringify(m))) };
}

const until = async (pred: () => boolean) => {
  for (let i = 0; i < 200 && !pred(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(pred(), "timed out");
};

test("relay payloads: a short message is one notification; a long one is cut under the limit and put together in any order", () => {
  assert.deepEqual(toPayloads({ k: "stop", why: "ended" }), ['{"k":"stop","why":"ended"}']);
  const big = { k: "vout", vid: "v1", m: { t: "frame", data: "x".repeat(30_000), word: "naïve" } };
  const ps = toPayloads(big);
  assert.ok(ps.length >= 5);
  for (const p of ps) assert.ok(Buffer.byteLength(p) <= NOTIFY_MAX_BYTES);
  const parts = new Parts();
  const order = ps.map((_, i) => i).reverse();
  let out: Record<string, unknown> | null = null;
  for (const i of order) out = parts.take(ps[i]!) ?? out;
  assert.deepEqual(out, big);
  // A message with a part missing is dropped after its time; a broken part is ignored.
  let t = 0;
  const p2 = new Parts(() => t);
  for (const p of ps.slice(1)) assert.equal(p2.take(p), null);
  t += 11_000;
  assert.equal(p2.take(ps[0]!), null, "the other parts are gone: never put together half");
  assert.equal(p2.take('{"k":"part","id":"a","i":5,"n":2,"d":"x"}'), null);
  assert.equal(p2.take("not json"), null);
  assert.match(taskChannel(TASK), /^finorch_t_[0-9a-f]{32}$/);
  assert.match(processChannel("any process id"), /^finorch_p_[0-9a-f]{32}$/);
});

// relay-two-processes
test("relay: a takeover, a viewer and a stop asked on one process reach the link held by another", async (t) => {
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  const bus = memoryBus();
  const h = fakeLink();
  const stops: string[] = [];
  const owner = new Relay(bus, "proc-b", { linkOfTask: (id) => (id === TASK ? h.l : null), stopTask: async (id, why) => void stops.push(`${id}:${why}`) });
  const asker = new Relay(bus, "proc-a", { linkOfTask: () => null, stopTask: async () => undefined }, { replyMs: 2_000 });
  await owner.serve(TASK);

  const r = asker.request(TASK, { t: "takeover", on: true });
  await until(() => h.sent.some((m) => m.t === "takeover"));
  const req = h.sent.find((m) => m.t === "takeover")!;
  assert.equal(req.on, true);
  h.up({ t: "reply", id: req.id, ok: true });
  assert.deepEqual(await r, { ok: true });
  assert.deepEqual(await asker.request(TASK, { t: "end", why: "ended" } as never), { ok: false, error: "not relayed" }, "only a takeover is a relayed request");

  const v = asker.openViewer(TASK);
  const got: Record<string, unknown>[] = [];
  let closed = false;
  v.onMessage((m) => void got.push(m));
  v.onClose(() => void (closed = true));
  await until(() => h.sent.some((m) => m.t === "view_open"));
  const hostVid = h.sent.find((m) => m.t === "view_open")!.vid as string;
  const frame = { t: "frame", data: "j".repeat(40_000) };
  h.up({ t: "view_out", vid: hostVid, m: { t: "hello" } });
  h.up({ t: "view_out", vid: hostVid, m: frame });
  await until(() => got.length === 2);
  assert.deepEqual(got, [{ t: "hello" }, frame], "in order, the long frame whole");
  v.send(JSON.stringify({ k: "vis", on: false }));
  await until(() => h.sent.some((m) => m.t === "view_in"));
  assert.deepEqual(h.sent.find((m) => m.t === "view_in")!.m, { k: "vis", on: false });
  assert.equal(h.l.watchers, 0, "the owner's link counts a hidden remote page as not watching");
  assert.deepEqual(owner.viewers, { remote: 0, owned: 1 });
  v.close();
  await until(() => h.sent.some((m) => m.t === "view_close"));
  assert.equal(closed, true);

  await asker.stop(TASK, "ended");
  await until(() => stops.length === 1);
  assert.deepEqual(stops, [`${TASK}:ended`]);

  // The owner's link goes: a viewer open across processes ends too.
  const v2 = asker.openViewer(TASK);
  let closed2 = false;
  v2.onClose(() => void (closed2 = true));
  await until(() => owner.viewers.owned === 1);
  await owner.unserve(TASK);
  await until(() => closed2);
});

test("relay: no process holds the link: a request answers no, a viewer ends (a process with no link answers no request)", async (t) => {
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  const bus = memoryBus();
  const lost = new Relay(bus, "proc-c", { linkOfTask: () => null, stopTask: async () => undefined }); // listens, holds no link (dialling again)
  await lost.serve(TASK);
  const asker = new Relay(bus, "proc-a", { linkOfTask: () => null, stopTask: async () => undefined }, { replyMs: 100, openMs: 100 });
  assert.deepEqual(await asker.request(TASK, { t: "takeover", on: false }), { ok: false, error: "no answer" });
  const v = asker.openViewer(TASK);
  let closed = false;
  v.onClose(() => void (closed = true));
  await until(() => closed);
});

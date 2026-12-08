// Feature #7: the service worker's relay of `extract` frames (no chrome.*: dependencies are injected).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type OutFrame, type ServerFrame, zExtractionMap, zServerFrame } from "@orchesh/shared";
import { READ_RETRIES, relayExtract, type ExtractDeps } from "./extract-relay.ts";

const map = zExtractionMap.parse({
  v: 1, source: { kind: "table", headers: ["A"], index: 0 }, columns: [{ header: "A", field: "a", type: "text" }], format: "csv",
});
type F = Extract<ServerFrame, { t: "extract" }>;
const frame = (op: F["op"], withMap = true): F => ({ t: "extract", run_id: "r1", seq: 1, req_id: "req-12345678", op, ...(withMap ? { map } : {}) });
const KEY = "0123456789abcdef";

function deps(over: Partial<ExtractDeps> & { answer?: unknown } = {}) {
  const sent: OutFrame[] = [];
  const asked: unknown[] = [];
  const d: ExtractDeps = {
    findTab: async () => 7,
    gateOpen: async () => false,
    ask: async (_t, m) => { asked.push(m); return over.answer; },
    send: (f) => { sent.push(f); },
    ...over,
  };
  return { d, sent, asked };
}

test("scan: asks the tab, replies with the structure", async () => {
  const structure = { url_path: "/x", sources: [], controls: [] };
  const { d, sent, asked } = deps({ answer: { ok: true, structure } });
  await relayExtract(frame("scan", false), d);
  assert.deepEqual(asked, [{ type: "extract_scan" }]);
  assert.deepEqual(sent, [{ t: "extract_reply", req_id: "req-12345678", ok: true, structure }]);
});

test("read: the page's result goes back as it is", async () => {
  const result = { ok: true, missing: [], rows: [["x"]], next: "absent", page_key: KEY };
  const { d, sent, asked } = deps({ answer: { ok: true, result } });
  await relayExtract(frame("read"), d);
  assert.deepEqual(asked, [{ type: "extract_read", map }]);
  assert.deepEqual(sent, [{ t: "extract_reply", req_id: "req-12345678", ok: true, result }]);
});

test("next: clicked flag; refused while a gate is open", async () => {
  const a = deps({ answer: { ok: true, clicked: true } });
  await relayExtract(frame("next"), a.d);
  assert.deepEqual(a.sent, [{ t: "extract_reply", req_id: "req-12345678", ok: true, clicked: true }]);
  const g = deps({ gateOpen: async () => true, answer: { ok: true, clicked: true } });
  await relayExtract(frame("next"), g.d);
  assert.deepEqual(g.asked, []);
  assert.deepEqual(g.sent, [{ t: "extract_reply", req_id: "req-12345678", ok: false, error: "gate" }]);
});

test("no tab, no map, a bad page reply and a throw all answer with a short code", async () => {
  const codes = async (d: ReturnType<typeof deps>, f: F) => { await relayExtract(f, d.d); return d.sent.map((s) => (s as { error?: string }).error); };
  assert.deepEqual(await codes(deps({ findTab: async () => undefined }), frame("scan", false)), ["no_page"]);
  assert.deepEqual(await codes(deps(), frame("read", false)), ["bad_request"]);
  assert.deepEqual(await codes(deps({ answer: { ok: true, junk: 1 } }), frame("scan", false)), ["bad_reply"]);
  assert.deepEqual(await codes(deps({ answer: { ok: true, clicked: true } }), frame("scan", false)), ["bad_reply"]);
  assert.deepEqual(await codes(deps({ ask: async () => { throw new Error("SECRET page text"); } }), frame("scan", false)), ["no_page"]);
  assert.deepEqual(await codes(deps({ answer: { ok: false, error: "bad_request" } }), frame("scan", false)), ["bad_request"]);
  assert.deepEqual(await codes(deps({ answer: { ok: false, error: "Some Page Text!" } }), frame("scan", false)), ["read_failed"]);
});

test("protocol: the extract frame and its reply parse; read and next need a map", async () => {
  const { zClientFrame } = await import("@orchesh/shared");
  assert.ok(zServerFrame.safeParse(frame("scan", false)).success);
  assert.ok(zServerFrame.safeParse(frame("read")).success);
  assert.ok(!zServerFrame.safeParse(frame("read", false)).success);
  assert.ok(!zServerFrame.safeParse(frame("next", false)).success);
  assert.ok(!zServerFrame.safeParse({ ...frame("scan", false), req_id: "short" }).success);
  assert.ok(!zServerFrame.safeParse({ ...frame("scan", false), op: "other" }).success);
  const ok = { t: "extract_reply", run_id: "r1", seq: 2, req_id: "req-12345678", ok: true, clicked: false };
  assert.ok(zClientFrame.safeParse(ok).success);
  assert.ok(!zClientFrame.safeParse({ ...ok, error: "Has Spaces" }).success);
  assert.ok(!zClientFrame.safeParse({ ...ok, result: { ok: true } }).success);
});

test("read right after a successful next is retried while the new page loads", async () => {
  let t = 1_000_000;
  const n = deps({ answer: { ok: true, clicked: true }, now: () => t, sleep: async (ms) => { t += ms; } });
  await relayExtract(frame("next"), n.d);
  const result = { ok: true, missing: [], rows: [["x"]], next: "absent", page_key: KEY };
  let calls = 0;
  const sent: OutFrame[] = [];
  const d: ExtractDeps = {
    ...n.d,
    send: (f) => { sent.push(f); },
    ask: async () => { if (++calls < 3) throw new Error("Could not establish connection. Receiving end does not exist."); return { ok: true, result }; },
  };
  await relayExtract(frame("read"), d);
  assert.equal(calls, 3);
  assert.deepEqual(sent, [{ t: "extract_reply", req_id: "req-12345678", ok: true, result }]);
  // a page that never comes back: bounded retries, then the error
  calls = 0;
  sent.length = 0;
  d.ask = async () => { calls++; throw new Error("gone"); };
  await relayExtract(frame("read"), d);
  assert.equal(calls, READ_RETRIES);
  assert.deepEqual(sent, [{ t: "extract_reply", req_id: "req-12345678", ok: false, error: "no_page" }]);
  // long after the next: no retry
  t += 60_000;
  calls = 0;
  sent.length = 0;
  await relayExtract(frame("read"), d);
  assert.equal(calls, 1);
});

test("a page that does not answer in time is replied as \"timeout\" for every op", async () => {
  for (const op of ["scan", "read", "next"] as const) {
    const sent: OutFrame[] = [];
    const d: ExtractDeps = { findTab: async () => 7, gateOpen: async () => false, ask: () => new Promise(() => undefined), send: (f) => { sent.push(f); }, timeoutMs: 15 };
    await relayExtract(frame(op, op !== "scan"), d);
    assert.deepEqual(sent, [{ t: "extract_reply", req_id: "req-12345678", ok: false, error: "timeout" }], op);
  }
});

test("a read that timed out right after a next is NOT retried (only fast failures are)", async () => {
  let t = 2_000_000;
  const n = deps({ answer: { ok: true, clicked: true }, now: () => t, sleep: async (ms) => { t += ms; } });
  await relayExtract(frame("next"), n.d);
  let calls = 0;
  const sent: OutFrame[] = [];
  const d: ExtractDeps = { ...n.d, send: (f) => { sent.push(f); }, timeoutMs: 15, ask: () => { calls++; return new Promise(() => undefined); } };
  await relayExtract(frame("read"), d);
  assert.equal(calls, 1, "one wait, no second one");
  assert.deepEqual(sent, [{ t: "extract_reply", req_id: "req-12345678", ok: false, error: "timeout" }]);
  // a fast failure first, then a timeout: the retry stops at the timeout (a 700 ms budget for the whole op: room for one retry)
  calls = 0;
  sent.length = 0;
  d.timeoutMs = 700;
  d.ask = () => { calls++; return calls === 1 ? Promise.reject(new Error("no receiver")) : new Promise(() => undefined); };
  await relayExtract(frame("read"), d);
  assert.equal(calls, 2);
  assert.deepEqual(sent, [{ t: "extract_reply", req_id: "req-12345678", ok: false, error: "timeout" }]);
});

test("round-4 L1: one deadline for the whole read: a LATE failure is not retried with a fresh full wait", async () => {
  let t = 3_000_000;
  const n = deps({ answer: { ok: true, clicked: true }, now: () => t, sleep: async (ms) => { t += ms; } });
  await relayExtract(frame("next"), n.d);
  let calls = 0;
  const sent: OutFrame[] = [];
  // a 20 s budget; the page answers "no" only after 19.5 s (still inside the retry window after the next): no time is left
  const d: ExtractDeps = { ...n.d, send: (f) => { sent.push(f); }, timeoutMs: 20_000, ask: async () => { calls++; t += 19_500; throw new Error("late"); } };
  await relayExtract(frame("read"), d);
  assert.equal(calls, 1, "no second full wait after a late failure");
  assert.deepEqual(sent, [{ t: "extract_reply", req_id: "req-12345678", ok: false, error: "no_page" }]);
});

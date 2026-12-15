import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtractionMap } from "@orchesh/shared";
import { PortLost } from "@orchesh/shared";
import { dropExtractWaits, extractReplied, gatewayExtractPort, type ExtractReply } from "./extract-port";

const RUN = "run-1";
const map: ExtractionMap = { v: 1, source: { kind: "table", headers: ["A"], index: 0 }, columns: [{ header: "A", field: "a", type: "text" }], format: "csv" };
const KEY = "0123456789abcdef";

/** A fake socket: records frames; `reply` answers each one (or stays silent). */
function rig(reply?: (f: { req_id: string; op: string }) => Partial<ExtractReply> | undefined, o: { timeoutMs?: number; alive?: () => Promise<boolean> } = {}) {
  const sent: { req_id: string; op: string; map?: unknown }[] = [];
  const send = ((_run: string, f: { t: string; req_id: string; op: string; map?: unknown }) => {
    sent.push(f);
    const r = reply?.(f);
    if (r) setImmediate(() => extractReplied(RUN, { t: "extract_reply", run_id: RUN, seq: 1, req_id: f.req_id, ok: true, ...r } as ExtractReply));
    return true;
  }) as never;
  const t = o.timeoutMs ?? 50;
  return { sent, port: gatewayExtractPort(RUN, { send, timeoutMs: { scan: t, read: t, next: t }, ...(o.alive ? { alive: o.alive } : {}) }) };
}

test("scan: a good structure comes back; a bad one is undefined", async () => {
  const s = { url_path: "/x", sources: [], controls: [] };
  assert.deepEqual(await rig(() => ({ structure: s })).port.scan(), s);
  assert.equal(await rig(() => ({ structure: { nope: 1 } as never })).port.scan(), undefined);
  assert.equal(await rig(() => ({ ok: false, error: "no_page" })).port.scan(), undefined);
});

test("read: sends the map; a result is parsed; a bad reply is read_failed", async () => {
  const good = { ok: true, missing: [], rows: [["x"]], next: "absent" as const, page_key: KEY };
  const a = rig(() => ({ result: good }));
  assert.deepEqual(await a.port.read(map), good);
  assert.deepEqual(a.sent[0]!.map, map);
  const bad = await rig(() => ({ result: { ok: true, rows: "no" } as never })).port.read(map);
  assert.equal(bad.ok, false);
  assert.equal(bad.error, "read_failed");
});

const lost = (e: unknown) => e instanceof PortLost;

test("timeout: no reply ends the call as PortLost (M1: not a verdict on the page)", async () => {
  const r = rig(undefined, { timeoutMs: 10 });
  await assert.rejects(r.port.scan(), lost);
  await assert.rejects(r.port.read(map), lost);
  await assert.rejects(r.port.next(map), lost);
});

test("a relay timeout reply (error timeout) is lost too; no_page is a page answer (undefined)", async () => {
  await assert.rejects(rig(() => ({ ok: false, error: "timeout" })).port.scan(), lost);
  assert.equal(await rig(() => ({ ok: false, error: "no_page" })).port.scan(), undefined);
});

test("next: clicked true only on ok + clicked; alive() false skips the frame", async () => {
  assert.equal(await rig(() => ({ clicked: true })).port.next(map), true);
  assert.equal(await rig(() => ({ clicked: false })).port.next(map), false);
  const dead = rig(() => ({ clicked: true }), { alive: async () => false });
  assert.equal(await dead.port.next(map), false);
  assert.equal(dead.sent.length, 0);
});

test("dropExtractWaits ends a waiting call; a late or unknown reply is ignored", async () => {
  const r = rig(undefined, { timeoutMs: 5_000 });
  const p = r.port.scan();
  await new Promise((x) => setImmediate(x));
  dropExtractWaits(RUN);
  await assert.rejects(p, lost);
  assert.equal(extractReplied(RUN, { t: "extract_reply", run_id: RUN, seq: 2, req_id: r.sent[0]!.req_id, ok: true }), false);
});

test("a reply for another run does not resolve this run's call", async () => {
  const r = rig(undefined, { timeoutMs: 30 });
  const p = r.port.scan();
  await new Promise((x) => setImmediate(x));
  assert.equal(extractReplied("other", { t: "extract_reply", run_id: "other", seq: 1, req_id: r.sent[0]!.req_id, ok: true }), false);
  await assert.rejects(p, lost);
});

test("a socket that is gone fails at once", async () => {
  const port = gatewayExtractPort(RUN, { send: (() => false) as never });
  await assert.rejects(port.scan(), lost);
});

test("server waits are never shorter than the relay's worst case (L2)", async () => {
  const { EXTRACT_TIMEOUTS, EXTRACT_READ_RETRY: R } = await import("@orchesh/shared");
  for (const op of ["scan", "read", "next"] as const) assert.ok(EXTRACT_TIMEOUTS.server[op] > EXTRACT_TIMEOUTS.relay[op]);
  // The relay's true worst case for a read: one full wait, plus every retry's fast failure and pause.
  const worst = EXTRACT_TIMEOUTS.relay.read + R.tries * (R.fastFailMs + R.pauseMs);
  assert.ok(EXTRACT_TIMEOUTS.server.read > worst, `server read ${EXTRACT_TIMEOUTS.server.read} must exceed the relay's worst case ${worst}`);
});

test("run 4: the page never gets the map's pick (code's question about the rows; an older extension's strict schema would refuse it)", async () => {
  const good = { ok: true, missing: [], rows: [["x"]], next: "absent" as const, page_key: KEY };
  const a = rig(() => ({ result: good }));
  await a.port.read({ ...map, pick: { header: "A", want: "max" } });
  assert.deepEqual(a.sent[0]!.map, map);
  const { zExtractionMap } = await import("@orchesh/shared");
  assert.ok(zExtractionMap.safeParse(a.sent[0]!.map).success);
});

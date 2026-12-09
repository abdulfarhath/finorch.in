import assert from "node:assert/strict";
import { test } from "node:test";
import { EXTRACT_LIMITS, type ExtractionMap, type ExtractPort, type ReadResult } from "@orchesh/shared";
import { runExtract, SETTLE_TRIES } from "./driver";

const map = (max = 50, paginate = true): ExtractionMap => ({
  v: 1, source: { kind: "table", headers: ["A"], index: 0 }, columns: [{ header: "A", field: "a", type: "text" }],
  ...(paginate ? { pagination: { next: { role: "button" as const, label: "Next" }, max_pages: max } } : {}), format: "csv",
});
const key = (n: number) => n.toString(16).padStart(16, "0");
const page = (n: number, next: ReadResult["next"], rows = 2, extra: Partial<ReadResult> = {}): ReadResult =>
  ({ ok: true, missing: [], rows: Array.from({ length: rows }, (_, i) => [`p${n}r${i}`]), next, page_key: key(n), ...extra });

function port(reads: (ReadResult | Error)[], nextOk: boolean | boolean[] = true) {
  let i = 0, j = 0;
  const calls = { next: 0 };
  const p: ExtractPort = {
    scan: async () => undefined,
    read: async () => { const r = reads[Math.min(i++, reads.length - 1)]!; if (r instanceof Error) throw r; return r; },
    next: async () => { calls.next++; return Array.isArray(nextOk) ? nextOk[j++] ?? false : nextOk; },
  };
  return { p, calls };
}

test("3 pages then next disabled: all rows", async () => {
  const { p } = port([page(1, "enabled"), page(2, "enabled"), page(3, "disabled")]);
  const seen: number[] = [];
  const o = await runExtract(p, map(), { onPage: (n, r) => seen.push(n * 100 + r) });
  assert.equal(o.stop, "end");
  assert.equal(o.pages, 3);
  assert.equal(o.rows.length, 6);
  assert.deepEqual(seen, [102, 204, 306]);
});

test("a repeated page_key stops and the repeated rows are not added", async () => {
  const { p } = port([page(1, "enabled"), page(2, "enabled"), page(2, "enabled")]);
  const o = await runExtract(p, map(), { settleMs: 0 });
  assert.equal(o.stop, "repeat");
  assert.equal(o.pages, 2);
  assert.equal(o.rows.length, 4);
});

test("max_pages stops while next is still enabled", async () => {
  const { p, calls } = port([page(1, "enabled"), page(2, "enabled"), page(3, "enabled")]);
  const o = await runExtract(p, map(2));
  assert.equal(o.stop, "max_pages");
  assert.equal(o.pages, 2);
  assert.equal(calls.next, 1);
});

test("next click that fails: next_failed; next absent: end", async () => {
  const a = await runExtract(port([page(1, "enabled")], false).p, map());
  assert.equal(a.stop, "next_failed");
  assert.equal(a.rows.length, 2);
  const b = await runExtract(port([page(1, "absent")]).p, map());
  assert.equal(b.stop, "end");
  const c = await runExtract(port([page(1, "enabled")]).p, map(50, false));
  assert.equal(c.stop, "end");
});

test("row limit cuts and says so", async () => {
  const big = EXTRACT_LIMITS.rowsTotal - 1;
  const { p } = port([page(1, "enabled", 0, { rows: Array.from({ length: big }, () => ["x"]) }), page(2, "enabled", 5)]);
  const o = await runExtract(p, map());
  assert.equal(o.stop, "limit");
  assert.equal(o.cut, true);
  assert.equal(o.rows.length, EXTRACT_LIMITS.rowsTotal);
});

test("a page cut at the per-page limit marks cut", async () => {
  const o = await runExtract(port([page(1, "absent", 2, { cut: true })]).p, map());
  assert.equal(o.cut, true);
  assert.equal(o.stop, "end");
});

test("no_source, bad_map and read errors stop without values; missing is collected", async () => {
  const a = await runExtract(port([{ ok: false, error: "no_source", missing: ["A"], rows: [], next: "absent", page_key: key(9) }]).p, map());
  assert.equal(a.stop, "no_source");
  assert.deepEqual(a.missing, ["A"]);
  assert.equal(a.pages, 0);
  const b = await runExtract(port([new Error("secret cell 12345")]).p, map());
  assert.equal(b.stop, "read_failed");
  assert.ok(!JSON.stringify(b).includes("12345"));
  const c = await runExtract(port([{ ok: false, error: "bad_map", missing: [], rows: [], next: "absent", page_key: key(8) }]).p, map());
  assert.equal(c.stop, "bad_map");
});

test("missing headers from a good read are kept", async () => {
  const o = await runExtract(port([page(1, "absent", 1, { missing: ["B"] })]).p, map());
  assert.deepEqual(o.missing, ["B"]);
});

test("after next, the same page is re-read until the new page shows (slow load)", async () => {
  const { p } = port([page(1, "enabled"), page(1, "enabled"), page(1, "enabled"), page(2, "disabled")]);
  const o = await runExtract(p, map(), { settleMs: 0 });
  assert.equal(o.stop, "end");
  assert.equal(o.pages, 2);
  assert.equal(o.rows.length, 4);
});

test("after next, a read that fails while the page loads is retried", async () => {
  const bad: ReadResult = { ok: false, error: "read_failed", missing: [], rows: [], next: "absent", page_key: key(0) };
  const { p } = port([page(1, "enabled"), new Error("no receiver"), bad, page(2, "disabled")]);
  const o = await runExtract(p, map(), { settleMs: 0 });
  assert.equal(o.stop, "end");
  assert.equal(o.pages, 2);
});

test("after next, a page that never changes is repeat after SETTLE_TRIES reads; a page that never loads is its error", async () => {
  let reads = 0;
  const same: ExtractPort = { scan: async () => undefined, read: async () => { reads++; return page(1, "enabled"); }, next: async () => true };
  const o = await runExtract(same, map(), { settleMs: 0 });
  assert.equal(o.stop, "repeat");
  assert.equal(reads, 1 + SETTLE_TRIES);
  const bad: ReadResult = { ok: false, error: "read_failed", missing: [], rows: [], next: "absent", page_key: key(0) };
  const o2 = await runExtract(port([page(1, "enabled"), bad]).p, map(), { settleMs: 0 });
  assert.equal(o2.stop, "read_failed");
  assert.equal(o2.pages, 1);
});

test("PortLost on read or next ends as lost (not read_failed / next_failed)", async () => {
  const { PortLost } = await import("@orchesh/shared");
  const a = await runExtract({ scan: async () => undefined, read: async () => { throw new PortLost(); }, next: async () => true }, map(), { settleMs: 0 });
  assert.equal(a.stop, "lost");
  const { p } = port([page(1, "enabled")]);
  const b = await runExtract({ ...p, next: async () => { throw new PortLost(); } }, map(), { settleMs: 0 });
  assert.equal(b.stop, "lost");
  assert.equal(b.rows.length, 2);
});

test("alive() false ends as stopped before a read and before a next click (L3)", async () => {
  const { p, calls } = port([page(1, "enabled"), page(2, "disabled")]);
  let n = 0;
  const o = await runExtract(p, map(), { settleMs: 0, alive: async () => ++n <= 1 }); // alive for the first read only
  assert.equal(o.stop, "stopped");
  assert.equal(calls.next, 0);
  const none = await runExtract(port([page(1, "disabled")]).p, map(), { alive: async () => false });
  assert.equal(none.stop, "stopped");
  assert.equal(none.rows.length, 0);
});

test("firstPageOnly reads one page and never presses next; a next page left is first_page", async () => {
  const { p, calls } = port([page(1, "enabled"), page(2, "disabled")]);
  const o = await runExtract(p, map(), { firstPageOnly: true });
  assert.equal(o.stop, "first_page");
  assert.equal(calls.next, 0);
  assert.equal(o.pages, 1);
  const single = await runExtract(port([page(1, "disabled")]).p, map(), { firstPageOnly: true });
  assert.equal(single.stop, "end");
});

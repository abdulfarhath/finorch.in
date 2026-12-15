// CORE3-B5: the status of the main document, read from the navigation entry. Pure: a fake Performance.
import assert from "node:assert/strict";
import { test } from "node:test";
import { navStatus } from "./snapshot.ts";

const perf = (entry: unknown) => ({ getEntriesByType: () => (entry === undefined ? [] : [entry]) }) as unknown as Pick<Performance, "getEntriesByType">;

test("the status is the navigation entry's responseStatus; a missing, zero or odd value is no status", () => {
  assert.equal(navStatus(perf({ responseStatus: 403 })), 403);
  assert.equal(navStatus(perf({ responseStatus: 200 })), 200);
  assert.equal(navStatus(perf({ responseStatus: 0 })), undefined, "0 = the browser does not say");
  assert.equal(navStatus(perf({})), undefined, "an older browser has no field");
  assert.equal(navStatus(perf(undefined)), undefined);
  assert.equal(navStatus({ getEntriesByType: () => { throw new Error("x"); } }), undefined);
});

test("live run 5: a JSON or text document the browser draws itself is a raw document; an HTML page is not", async () => {
  const { rawDocument } = await import("./snapshot.ts");
  assert.equal(rawDocument({ contentType: "application/json" }), true, "httpbin's /post echo");
  assert.equal(rawDocument({ contentType: "text/plain" }), true);
  assert.equal(rawDocument({ contentType: "text/html" }), false);
  assert.equal(rawDocument({ contentType: "application/xhtml+xml" }), false);
  assert.equal(rawDocument({ contentType: "" }), false, "unknown: treated as a normal page (the wait stays)");
});

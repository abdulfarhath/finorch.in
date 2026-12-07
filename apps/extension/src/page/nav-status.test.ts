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

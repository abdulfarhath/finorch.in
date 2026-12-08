// Feature #8 (D-dl-2): the client label edit sends PATCH { clientRef } (trimmed, max 80; empty = null) same-origin.
import assert from "node:assert/strict";
import { test } from "node:test";
import { saveStoredFileClient } from "./StoredFileActions.tsx";

test("client label: PATCH with the trimmed label, empty clears it, a non-204 or a throw is a failure", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const real = globalThis.fetch;
  let status = 204;
  globalThis.fetch = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(null, { status }); }) as typeof fetch;
  try {
    assert.equal(await saveStoredFileClient("f1", "  ABC Traders "), true);
    assert.equal(calls[0]!.url, "/api/stored-files/f1");
    assert.equal(calls[0]!.init.method, "PATCH");
    assert.equal(calls[0]!.init.credentials, "same-origin");
    assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), { clientRef: "ABC Traders" });
    assert.equal(await saveStoredFileClient("f1", "   "), true);
    assert.deepEqual(JSON.parse(String(calls[1]!.init.body)), { clientRef: null });
    assert.equal(JSON.parse(String((await (saveStoredFileClient("f1", "x".repeat(200))), calls[2]!.init.body))).clientRef.length, 80);
    status = 404;
    assert.equal(await saveStoredFileClient("f1", "x"), false);
    globalThis.fetch = (async () => { throw new Error("offline"); }) as typeof fetch;
    assert.equal(await saveStoredFileClient("f1", "x"), false);
  } finally {
    globalThis.fetch = real;
  }
});

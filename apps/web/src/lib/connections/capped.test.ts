/**
 * D-161: the copied size cap (firm-os http.ts readCappedBytes). Cases ported from firm-os
 * tests/core/httpHardening.test.ts ("refuses an oversized Content-Length before reading the body", "still enforces the
 * limit on bytes actually read when Content-Length lies or is absent"), vitest -> node:test.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { TooLargeError, readCappedBytes, readCappedText } from "./capped";

const streamOf = (chunks: number[], size: number) => {
  let pulled = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (pulled >= chunks.length) return c.close();
      c.enqueue(new Uint8Array(chunks[pulled++]!).fill(size));
    },
    cancel() { cancelled = true; },
  });
  return { body, pulled: () => pulled, cancelled: () => cancelled };
};

test("D-161: an answer within the cap comes back whole", async () => {
  assert.equal(await readCappedText(new Response("hello"), 100), "hello");
  assert.equal((await readCappedBytes(new Response(null), 10)).length, 0);
});

test("D-161: a declared content-length over the cap is refused before the body is read", async () => {
  const s = streamOf([10, 10, 10], 1);
  const r = new Response(s.body, { headers: { "content-length": "500" } });
  await assert.rejects(readCappedBytes(r, 100), TooLargeError);
  assert.equal(s.pulled() <= 1, true, "the body is not read through");
});

test("D-161: the counted bytes are capped when content-length lies or is absent; the stream is cancelled", async () => {
  const lying = streamOf([60, 60, 60, 60], 2);
  await assert.rejects(readCappedBytes(new Response(lying.body, { headers: { "content-length": "5" } }), 100), TooLargeError);
  assert.ok(lying.cancelled(), "the rest is not downloaded");
  const absent = streamOf([60, 60], 3);
  await assert.rejects(readCappedBytes(new Response(absent.body), 100), TooLargeError);
  const fits = streamOf([50, 50], 4);
  assert.equal((await readCappedBytes(new Response(fits.body), 100)).length, 100, "exactly the cap is fine");
});

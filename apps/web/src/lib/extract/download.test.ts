import assert from "node:assert/strict";
import { test } from "node:test";
import { uuidv7 } from "@orchesh/db";
import { attachment, extractDownload } from "./download.ts";
import { memoryFileStore } from "./file-store.ts";
import { EXTRACT_MIME } from "./write.ts";

test("download: owner gets the bytes as an attachment, no-store; another user and a bad id get 404", async () => {
  const store = memoryFileStore();
  const a = uuidv7();
  const b = uuidv7();
  const f = await store.put(a, { runId: uuidv7(), name: "invoices-20261208.csv", mime: EXTRACT_MIME.csv, bytes: Buffer.from("x,y\r\n"), rows: 1, problems: 0 });
  const ok = await extractDownload(store, a, f.id);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers["content-type"], EXTRACT_MIME.csv);
  assert.equal(ok.headers["cache-control"], "no-store");
  assert.equal(ok.headers["content-length"], "5");
  assert.match(ok.headers["content-disposition"]!, /^attachment; filename="invoices-20261208\.csv"; filename\*=UTF-8''invoices-20261208\.csv$/);
  assert.equal(ok.headers["x-content-type-options"], "nosniff");
  assert.deepEqual(ok.body, Buffer.from("x,y\r\n"));
  const other = await extractDownload(store, b, f.id);
  assert.equal(other.status, 404);
  assert.equal(other.headers["cache-control"], "no-store");
  assert.ok(!String(other.body).includes("invoices"));
  assert.equal((await extractDownload(store, null, f.id)).status, 404);
  assert.equal((await extractDownload(store, a, "not-a-uuid")).status, 404);
  assert.equal((await extractDownload(store, a, uuidv7())).status, 404);
});

test("download: an unknown stored type is a plain download; the name header is RFC 5987 safe", async () => {
  const store = memoryFileStore();
  const a = uuidv7();
  const f = await store.put(a, { runId: uuidv7(), name: "a\"b'(c)é.csv", mime: "text/html", bytes: Buffer.from("<b>"), rows: 0, problems: 0 });
  const r = await extractDownload(store, a, f.id);
  assert.equal(r.headers["content-type"], "application/octet-stream");
  assert.equal(r.headers["content-disposition"], attachment("a\"b'(c)é.csv"));
  assert.match(r.headers["content-disposition"]!, /filename="a_b'\(c\)_\.csv"; filename\*=UTF-8''a%22b%27%28c%29%C3%A9\.csv/);
});

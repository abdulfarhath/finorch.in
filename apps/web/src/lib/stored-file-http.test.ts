import assert from "node:assert/strict";
import { test } from "node:test";
import { attachmentDisposition, fileHeaders, safeMime, sameOrigin, zClientPatch, zFileId, zListQuery } from "./stored-file-http";

const req = (h: Record<string, string>) => new Request("http://app.test/api/stored-files/x", { method: "DELETE", headers: h });

test("ids and client label are checked at the boundary", () => {
  assert.equal(zFileId.safeParse("nope").success, false);
  assert.equal(zFileId.safeParse(crypto.randomUUID()).success, true);
  assert.equal(zClientPatch.safeParse({ clientRef: "" }).success, false);
  assert.equal(zClientPatch.safeParse({ clientRef: "   " }).success, false);
  assert.equal(zClientPatch.safeParse({ clientRef: "x".repeat(81) }).success, false);
  assert.equal(zClientPatch.safeParse({ clientRef: "x".repeat(80) }).success, true);
  assert.equal(zClientPatch.safeParse({ clientRef: null }).success, true);
  assert.equal(zClientPatch.safeParse({ clientRef: "a", extra: 1 }).success, false);
  assert.equal(zListQuery.safeParse({ run: "bad" }).success, false);
});

test("only kept download types keep their mime; html and svg become octet-stream", () => {
  assert.equal(safeMime("application/pdf"), "application/pdf");
  assert.equal(safeMime("Application/PDF; charset=x"), "application/pdf");
  for (const m of ["text/html", "image/svg+xml", "application/javascript", ""]) assert.equal(safeMime(m), "application/octet-stream");
});

test("content-disposition is an attachment with a safe ascii name and an RFC 5987 utf-8 name", () => {
  const d = attachmentDisposition('GSTR-2B "may"\r\n../xé;.pdf');
  assert.match(d, /^attachment; filename="[\x20-\x7e]*"; filename\*=UTF-8''[A-Za-z0-9%._~!-]*$/);
  assert.ok(!/[\r\n]/.test(d), "no header injection");
  assert.ok(!d.includes("../"), "no path");
  assert.ok(d.includes("%C3%A9"), "utf-8 form keeps the letter");
  assert.match(attachmentDisposition(""), /filename="file"/);
  assert.ok(attachmentDisposition("a'b(c).pdf").includes("%27"), "quote is encoded in filename*");
});

test("file headers: attachment, nosniff, no-store, sandbox, safe type", () => {
  const h = fileHeaders({ name: "a.html", mime: "text/html" }, 5);
  assert.equal(h["content-type"], "application/octet-stream");
  assert.equal(h["x-content-type-options"], "nosniff");
  assert.equal(h["cache-control"], "no-store");
  assert.match(h["content-security-policy"]!, /^sandbox/);
  assert.match(h["content-disposition"]!, /^attachment;/);
  assert.equal(h["content-length"], "5");
});

test("same-origin guard: a foreign or missing origin is refused", () => {
  assert.equal(sameOrigin(req({ origin: "http://app.test" })), true);
  assert.equal(sameOrigin(req({ origin: "http://evil.test" })), false);
  assert.equal(sameOrigin(req({ origin: "not a url" })), false);
  assert.equal(sameOrigin(req({})), false);
  assert.equal(sameOrigin(req({ "sec-fetch-site": "same-origin" })), true);
  assert.equal(sameOrigin(req({ "sec-fetch-site": "cross-site", origin: "http://app.test" })), false);
});

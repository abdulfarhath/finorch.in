import assert from "node:assert/strict";
import { test } from "node:test";
import { sameSite } from "./same-site.ts";

test("equal hosts, case and a trailing dot", () => {
  assert.ok(sameSite("youtube.com", "youtube.com"));
  assert.ok(sameSite("YouTube.com", "youtube.com"));
  assert.ok(sameSite("youtube.com.", "youtube.com"));
});
test("www and bare are the same site, both ways", () => {
  assert.ok(sameSite("www.youtube.com", "youtube.com"));
  assert.ok(sameSite("youtube.com", "www.youtube.com"));
  assert.ok(sameSite("www.youtube.com.", "youtube.com"));
});
test("nothing broader", () => {
  assert.equal(sameSite("m.youtube.com", "youtube.com"), false);
  assert.equal(sameSite("m.youtube.com", "www.youtube.com"), false);
  assert.equal(sameSite("evil-youtube.com", "youtube.com"), false);
  assert.equal(sameSite("youtube.com.evil.test", "youtube.com"), false);
  assert.equal(sameSite("www.www.youtube.com", "youtube.com"), false, "only ONE www");
  assert.equal(sameSite("", ""), false);
});
test("a port must match", () => {
  assert.ok(sameSite("a.test:8443", "www.a.test:8443"));
  assert.equal(sameSite("a.test:8443", "a.test"), false);
  assert.equal(sameSite("a.test:8443", "a.test:9443"), false);
});

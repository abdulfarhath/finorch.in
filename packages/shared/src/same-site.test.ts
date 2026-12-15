import assert from "node:assert/strict";
import { test } from "node:test";
import { registrableDomain, sameRegistrableSite, sameSite } from "./same-site.ts";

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

// Run 4 (15 Dec, live): the Wikipedia portal's search went to en.wikipedia.org, a GitHub link to docs.github.com.
test("run 4: registrableDomain keeps the label before the public suffix", () => {
  assert.equal(registrableDomain("en.wikipedia.org"), "wikipedia.org");
  assert.equal(registrableDomain("www.wikipedia.org"), "wikipedia.org");
  assert.equal(registrableDomain("docs.github.com"), "github.com");
  assert.equal(registrableDomain("services.gst.gov.in"), "gst.gov.in");
  assert.equal(registrableDomain("www.shop.co.in"), "shop.co.in");
  assert.equal(registrableDomain("a.b.example.co.uk"), "example.co.uk");
  assert.equal(registrableDomain("user.github.io"), "user.github.io");
  assert.equal(registrableDomain("docs.user.github.io"), "user.github.io");
  assert.equal(registrableDomain("Mail.Google.com."), "google.com");
  for (const h of ["co.in", "github.io", "gov.in", "com", "localhost", "127.0.0.1", ""]) assert.equal(registrableDomain(h), undefined, h);
});

test("run 4: sameRegistrableSite: subdomains and siblings of the run's site are the same site", () => {
  assert.ok(sameRegistrableSite("en.wikipedia.org", "www.wikipedia.org"));
  assert.ok(sameRegistrableSite("docs.github.com", "github.com"));
  assert.ok(sameRegistrableSite("github.com", "gist.github.com"));
  assert.ok(sameRegistrableSite("m.youtube.com", "www.youtube.com"));
  assert.ok(sameRegistrableSite("localhost:3000", "localhost:3000"));
});

test("run 4: never through a shared suffix, a look-alike or another port", () => {
  assert.equal(sameRegistrableSite("a.github.io", "b.github.io"), false);
  assert.equal(sameRegistrableSite("shop.co.in", "other.co.in"), false);
  assert.equal(sameRegistrableSite("gst.gov.in", "incometax.gov.in"), false);
  assert.equal(sameRegistrableSite("my.vercel.app", "evil.vercel.app"), false);
  assert.equal(sameRegistrableSite("github.com.evil.test", "github.com"), false);
  assert.equal(sameRegistrableSite("evil-github.com", "github.com"), false);
  assert.equal(sameRegistrableSite("wikipedia.org", "wikimedia.org"), false);
  assert.equal(sameRegistrableSite("localhost:3000", "localhost:3001"), false);
  assert.equal(sameRegistrableSite("a.example.com:8443", "b.example.com"), false);
  assert.equal(sameRegistrableSite("github.io", "x.github.io"), false);
});

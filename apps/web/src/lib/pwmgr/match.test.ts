import assert from "node:assert/strict";
import test from "node:test";
import { bestMatch, hostOf, siteScore, topMatches } from "./match";

test("pm match: same host = 2, parent domain = 1, other = 0", () => {
  assert.equal(siteScore("https://portal.test/login", "https://portal.test/lite/login"), 2);
  assert.equal(siteScore("gst.gov.in", "https://services.gst.gov.in/services/login"), 1);
  assert.equal(siteScore("https://evil-gst.gov.in", "https://gst.gov.in/"), 0);
  assert.equal(siteScore("https://gst.gov.in.evil.test", "https://gst.gov.in/"), 0);
  assert.equal(siteScore("https://other.test", "https://portal.test"), 0);
  assert.equal(siteScore("javascript:alert(1)", "https://portal.test"), 0);
  assert.equal(siteScore("ftp://portal.test", "https://portal.test"), 0);
  assert.equal(siteScore("in", "https://gst.gov.in"), 0, "a one-label item never matches a page by suffix");
});

test("pm match: host parsing", () => {
  assert.equal(hostOf("Portal.Test:8443/x"), "portal.test");
  assert.equal(hostOf(""), null);
  assert.equal(hostOf("not a url"), null);
});

test("pm match: best match prefers the exact host and keeps the manager's order on a tie", () => {
  const items = [{ id: "a", u: ["gst.gov.in"] }, { id: "b", u: ["https://services.gst.gov.in"] }, { id: "c", u: ["https://services.gst.gov.in"] }];
  assert.equal(bestMatch(items, (i) => i.u, "https://services.gst.gov.in/login")?.id, "b");
  assert.equal(bestMatch(items, (i) => i.u, "https://nothing.test"), null);
});

test("pm match (review L2): a parent under a two-letter country TLD needs three labels", async () => {
  assert.equal(siteScore("gov.in", "https://services.gst.gov.in"), 0, "a suffix-shaped item never matches a sub-site");
  assert.equal(siteScore("github.io", "https://someone.github.io"), 0);
  assert.equal(siteScore("gst.gov.in", "https://services.gst.gov.in"), 1);
  assert.equal(siteScore("example.com", "https://login.example.com"), 1);
});

test("pm match: topMatches returns every tied best item, in order, capped", () => {
  const items = [{ id: "a", u: ["portal.test"] }, { id: "b", u: ["https://portal.test"] }, { id: "c", u: ["other.test"] }];
  assert.deepEqual(topMatches(items, (i) => i.u, "https://portal.test/x", 5).map((i) => i.id), ["a", "b"]);
  assert.deepEqual(topMatches(items, (i) => i.u, "https://portal.test/x", 1).map((i) => i.id), ["a"]);
  assert.deepEqual(topMatches(items, (i) => i.u, "https://none.test", 5), []);
});

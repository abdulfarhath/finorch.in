import assert from "node:assert/strict";
import test from "node:test";
import { bestMatch, hostOf, siteScore } from "./match";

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

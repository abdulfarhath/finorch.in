import assert from "node:assert/strict";
import { test } from "node:test";
import { fillChecked, fillTemplate, searchTemplateFor } from "./search-template";

test("a real site has a template; an unknown host has none", () => {
  const r = searchTemplateFor("www.youtube.com");
  assert.ok(r.ok && r.template.includes("{session.q}"));
  assert.deepEqual(searchTemplateFor("example.org"), { ok: false, why: "none" });
});
test("a template that is not https, or on another host, or has no single slot, is refused", () => {
  const t = (url: string) => searchTemplateFor("a.test", [{ host: "a.test", url }]);
  assert.equal(t("https://a.test/s?q={session.q}").ok, true);
  for (const bad of ["http://a.test/s?q={session.q}", "https://evil.test/s?q={session.q}", "https://a.test/s", "https://a.test/s?q={session.q}&r={session.r}", "https://u:p@a.test/s?q={session.q}", "https://a.test.evil.test/?q={session.q}"]) {
    assert.deepEqual(t(bad), { ok: false, why: "refused" }, bad);
  }
});
test("fill URL-encodes the value", () => {
  assert.equal(fillTemplate("https://a.test/s?q={session.q}", "a&b=c d/é"), "https://a.test/s?q=a%26b%3Dc%20d%2F%C3%A9");
});
test("www and bare host are the same site; the slot must sit in the query", () => {
  assert.equal(searchTemplateFor("youtube.com").ok, true);
  const t = (url: string) => searchTemplateFor("a.test", [{ host: "a.test", url }]);
  assert.deepEqual(t("https://a.test/{session.q}/x"), { ok: false, why: "refused" });
  assert.deepEqual(t("https://a.test/s?x=1#{session.q}"), { ok: false, why: "refused" });
});
test("the filled address is checked again", () => {
  assert.ok(fillChecked("https://a.test/s?q={session.q}", "a.test", "x@evil.test/\\y"));
  assert.equal(fillChecked("https://a.test/s?q={session.q}", "other.test", "v"), undefined);
});

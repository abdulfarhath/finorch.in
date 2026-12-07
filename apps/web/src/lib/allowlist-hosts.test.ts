import assert from "node:assert/strict";
import { test } from "node:test";
import { allowlistHosts, type RuleRow } from "./allowlist-hosts";

const row = (domain: string, verdict = "allow", o: Partial<RuleRow> = {}): RuleRow => ({ domain, verdict, approvedAt: new Date(), reviewNeeded: false, ...o });

test("an allowed host brings its www / bare sibling when the sibling has no rule", () => {
  assert.deepEqual(allowlistHosts([row("x.com")]), ["www.x.com", "x.com"]);
  assert.deepEqual(allowlistHosts([row("www.x.com")]), ["www.x.com", "x.com"]);
});
test("a STOP rule on the sibling keeps it off the list", () => {
  assert.deepEqual(allowlistHosts([row("x.com"), row("www.x.com", "stop")]), ["x.com"]);
});
test("a sibling that waits for re-review or is not approved yet stays off the list", () => {
  assert.deepEqual(allowlistHosts([row("x.com"), row("www.x.com", "allow", { reviewNeeded: true })]), ["x.com"]);
  assert.deepEqual(allowlistHosts([row("x.com"), row("www.x.com", "allow", { approvedAt: null })]), ["x.com"]);
});
test("a sibling with its own allow rule is on the list once; no other subdomain is added", () => {
  assert.deepEqual(allowlistHosts([row("x.com"), row("www.x.com")]), ["www.x.com", "x.com"]);
  assert.equal(allowlistHosts([row("x.com")]).includes("m.x.com"), false);
});
test("a stop-only host and a bad name give nothing", () => {
  assert.deepEqual(allowlistHosts([row("x.com", "stop"), row("localhost"), row("bad_host.com")]), []);
});

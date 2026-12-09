import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedWithRefetch as check } from "./allow-check.ts";

const isAllowedUrl = (u: string, hosts: string[]) => hosts.includes(new URL(u).hostname);
const allowedWithRefetch = (u: string, load: () => Promise<string[]>, drop: () => void) => check(u, load, drop, isAllowedUrl);

// A cache like background.ts loadAllowlist: kept until dropped; `server` is what GET /api/extension/allowlist returns now.
function cache(server: { hosts: string[] }) {
  let held: Promise<string[]> | null = null;
  let fetches = 0;
  return {
    load: () => (held ??= Promise.resolve((fetches++, [...server.hosts]))),
    drop: () => { held = null; },
    get fetches() { return fetches; },
  };
}

test("a host the cache lacks but the server now lists is allowed after one refetch", async () => {
  const server = { hosts: ["teams.microsoft.com"] };
  const c = cache(server);
  await c.load(); // the run started: the cache holds the old list
  server.hosts.push("teams.cloud.microsoft"); // free mode wrote the rule mid-run
  const r = await allowedWithRefetch("https://teams.cloud.microsoft/", c.load, c.drop);
  assert.equal(r.ok, true);
  assert.equal(c.fetches, 2, "one extra fetch");
});

test("a host both lists lack is refused after exactly one refetch", async () => {
  const c = cache({ hosts: ["a.test"] });
  const r = await allowedWithRefetch("https://evil.test/", c.load, c.drop);
  assert.equal(r.ok, false);
  assert.equal(c.fetches, 2);
});

test("a host the cache has costs no fetch", async () => {
  const c = cache({ hosts: ["a.test"] });
  await allowedWithRefetch("https://a.test/", c.load, c.drop);
  assert.equal(c.fetches, 1);
});

import assert from "node:assert/strict";
import { test } from "node:test";
Object.assign(globalThis, { __APP_URL__: "http://localhost:3000", __SITE_ACCESS__: "all", __EXT_BUILD__: "test" }); // the build defines these (config.ts)
const { isAllowedUrl } = await import("./allowlist.ts");

test("www and bare are the same site when the other is on the list", () => {
  assert.ok(isAllowedUrl("https://www.youtube.com/results?q=1", ["youtube.com"]));
  assert.ok(isAllowedUrl("https://youtube.com/results", ["www.youtube.com"]));
  assert.ok(isAllowedUrl("https://youtube.com/", ["youtube.com"]));
});
test("another subdomain, a look-alike or another scheme is not allowed", () => {
  assert.equal(isAllowedUrl("https://m.youtube.com/", ["youtube.com"]), false);
  assert.equal(isAllowedUrl("https://evil-youtube.com/", ["youtube.com"]), false);
  assert.equal(isAllowedUrl("http://youtube.com/", ["youtube.com"]), false);
  assert.equal(isAllowedUrl("https://youtube.com/", []), false);
});

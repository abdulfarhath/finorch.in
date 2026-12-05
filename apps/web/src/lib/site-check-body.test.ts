import assert from "node:assert/strict";
import { test } from "node:test";
import { SITE_CHECK_MAX_HOSTS, zSiteCheckBody } from "./site-check-body";

const CHAT = "6f1c2b0a-7d1e-4c55-9a3b-2b8f0c4d5e6f";

test("M8: the site check takes the chat the order came from", () => {
  assert.deepEqual(zSiteCheckBody.parse({ hosts: ["web.whatsapp.com"], chatId: CHAT }), { hosts: ["web.whatsapp.com"], chatId: CHAT });
  assert.deepEqual(zSiteCheckBody.parse({ hosts: ["web.whatsapp.com"] }), { hosts: ["web.whatsapp.com"] }, "old pages: newest chat");
});

test("M8: a bad chat id, no host, too many hosts or an extra key is refused", () => {
  assert.equal(zSiteCheckBody.safeParse({ hosts: ["a.com"], chatId: "not-a-uuid" }).success, false);
  assert.equal(zSiteCheckBody.safeParse({ hosts: [] }).success, false);
  assert.equal(zSiteCheckBody.safeParse({ hosts: Array(SITE_CHECK_MAX_HOSTS + 1).fill("a.com") }).success, false);
  assert.equal(zSiteCheckBody.safeParse({ hosts: ["a.com"], x: 1 }).success, false);
});

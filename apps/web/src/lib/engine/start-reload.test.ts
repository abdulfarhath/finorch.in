import assert from "node:assert/strict";
import { test } from "node:test";
import { forgetStartSigs, knownStartSig, noteStartSig, tabIsOnStartPage } from "./start-reload";

const base = { startUrl: "https://web.whatsapp.test/", startHost: "web.whatsapp.test", tabHost: "web.whatsapp.test", urlPath: "/", controls: 12, minControls: 2, sig: "aaaa", cleanSig: "aaaa" };
test("lean tab: the start page loaded in the tab is not reloaded; every other case is", () => {
  assert.equal(tabIsOnStartPage(base), true);
  assert.equal(tabIsOnStartPage({ ...base, urlPath: "/send" }), false, "another page of the site");
  assert.equal(tabIsOnStartPage({ ...base, tabHost: "other.test" }), false, "another host");
  assert.equal(tabIsOnStartPage({ ...base, tabHost: undefined }), false, "host unknown");
  assert.equal(tabIsOnStartPage({ ...base, sig: "bbbb" }), false, "the page is not the one the last reload showed (a chat left open)");
  assert.equal(tabIsOnStartPage({ ...base, cleanSig: undefined }), false, "no reload seen yet: reload once");
  assert.equal(tabIsOnStartPage({ ...base, controls: 1 }), false, "still loading");
  assert.equal(tabIsOnStartPage({ ...base, status: 503 }), false, "an error page");
  assert.equal(tabIsOnStartPage({ ...base, startUrl: undefined }), false);
  assert.equal(tabIsOnStartPage({ ...base, startUrl: "not a url" }), false);
});

test("lean tab: the clean start page is remembered per user and host", () => {
  forgetStartSigs();
  assert.equal(knownStartSig("u1", "a.test"), undefined);
  noteStartSig("u1", "a.test", "s1");
  assert.equal(knownStartSig("u1", "a.test"), "s1");
  assert.equal(knownStartSig("u2", "a.test"), undefined, "another user");
  assert.equal(knownStartSig("u1", "b.test"), undefined, "another host");
  noteStartSig("u1", "a.test", "s2");
  assert.equal(knownStartSig("u1", "a.test"), "s2");
});

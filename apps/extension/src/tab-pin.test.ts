// CORE2-5 A2 / A4 (C5): one hands-run per browser; a run is pinned to its tab and never moves to "the allowed tab used
// last". Pure decisions of the worker (background.ts), tested without chrome.*.
import { test } from "node:test";
import assert from "node:assert/strict";
import { needsNavigate, useThisTab, noTabFailure, pinnedTab, sameSite, startKind, startTab, type TabSeen } from "./tab-pin.ts";

const allowed = (u?: string) => !!u && /^https:\/\/(web\.whatsapp\.com|www\.youtube\.com)\//.test(u);
const wa1: TabSeen = { id: 11, url: "https://web.whatsapp.com/", lastAccessed: 100 };
const wa2: TabSeen = { id: 12, url: "https://web.whatsapp.com/", lastAccessed: 900 }; // used last
const yt: TabSeen = { id: 13, url: "https://www.youtube.com/", lastAccessed: 500 };
const away: TabSeen = { id: 14, url: "https://accounts.example.com/login", lastAccessed: 950 };

test("A4: a pinned run uses its pinned tab, even when another tab of the same site was used later", () => {
  assert.equal(pinnedTab(11, wa1, allowed), 11);
});

test("A4: a pinned tab that is gone or left the allowed sites gives no tab: never another tab", () => {
  assert.equal(pinnedTab(11, null, allowed), undefined);
  assert.equal(pinnedTab(14, away, allowed), undefined);
  assert.equal(pinnedTab(11, { ...wa2, id: 12 }, allowed), undefined, "a tab with another id is not the pin");
});

test("A2: the app re-sends `start` with the run's pin (reconnect on demand): the pinned tab, no new tab", () => {
  assert.deepEqual(startTab({ pin: 11, tabs: [wa1, wa2, yt], allowed, hasStartUrl: true }), { tab: 11 });
  assert.deepEqual(startTab({ pin: 11, tabs: [wa2, yt], allowed, hasStartUrl: true }), { gone: true });
});

test("A4: a new run of a chat prefers the chat's kept tab (hint) over the tab used last", () => {
  assert.deepEqual(startTab({ hint: 11, tabs: [wa1, wa2, yt], allowed, hasStartUrl: false }), { tab: 11 });
  assert.deepEqual(startTab({ hint: 11, tabs: [wa1, wa2, yt], allowed, hasStartUrl: true }), { tab: 11, navigate: true });
});

test("a hint that is gone is only a hint: the run starts the old way (start page, else the tab used last)", () => {
  assert.deepEqual(startTab({ hint: 99, tabs: [wa1, wa2, yt], allowed, hasStartUrl: true }), { open: true });
  assert.deepEqual(startTab({ hint: 99, tabs: [wa1, wa2, yt, away], allowed, hasStartUrl: false }), { tab: 12 });
  assert.deepEqual(startTab({ tabs: [away], allowed, hasStartUrl: false }), { none: true });
});

// ── D-rev20 review fixes ────────────────────────────────────────────────────────────────────────────────────────────

test("review 3: Chrome reuses tab ids after a restart: the pin needs the same site too (runs.tab_origin)", () => {
  assert.equal(pinnedTab(11, wa1, allowed, "web.whatsapp.com"), 11);
  assert.equal(pinnedTab(13, yt, allowed, "web.whatsapp.com"), undefined, "tab 13 is now YouTube: not the pinned WhatsApp tab");
  assert.deepEqual(startTab({ pin: 13, origin: "web.whatsapp.com", tabs: [wa1, yt], allowed, hasStartUrl: true }), { gone: true });
  assert.deepEqual(startTab({ pin: 11, origin: "whatsapp.com", tabs: [wa1], allowed, hasStartUrl: true }), { tab: 11 }, "same site");
  assert.equal(pinnedTab(11, wa1, allowed), 11, "an old pin without an origin still works");
});

test("review 3: same site = same host, or one is a sub-host of the other, or the same base domain", () => {
  assert.equal(sameSite("web.whatsapp.com", "web.whatsapp.com"), true);
  assert.equal(sameSite("web.whatsapp.com", "whatsapp.com"), true);
  assert.equal(sameSite("mail.google.com", "accounts.google.com"), true);
  assert.equal(sameSite("services.gst.gov.in", "www.gst.gov.in"), true);
  assert.equal(sameSite("www.youtube.com", "web.whatsapp.com"), false);
  assert.equal(sameSite("evilwhatsapp.com", "whatsapp.com"), false);
  assert.equal(sameSite("www.incometax.gov.in", "www.gst.gov.in"), false);
});

test("review 2: a pinned run with no tab never opens or picks another one: OPEN and every act answer `tab_gone`", () => {
  assert.equal(noTabFailure({ pinned: true, away: undefined, open: true }), "tab_gone");
  assert.equal(noTabFailure({ pinned: true, away: "accounts.google.com", open: true }), "tab_gone", "OPEN on a sign-in page: no new tab");
  assert.equal(noTabFailure({ pinned: true, away: undefined, open: false }), "tab_gone");
  assert.equal(noTabFailure({ pinned: true, away: "accounts.google.com", open: false }), "away", "a sign-in in the pinned tab: the run waits there");
  assert.equal(noTabFailure({ pinned: false, away: "accounts.google.com", open: false }), "away");
  assert.equal(noTabFailure({ pinned: false, away: undefined, open: false }), "no_page");
  assert.equal(noTabFailure({ pinned: false, away: undefined, open: true }), null, "not pinned: OPEN may open the page");
});

test("D-rev23: a run that had a tab and now finds none (no allowed tab open at all) answers `tab_gone`, a fact", () => {
  // The server pins a run from its first snapshot; the extension's view may not know that pin (its start had none).
  // Its tab closed and no allowed tab is open: that is no tab, not a slow page (`no_page`).
  assert.equal(noTabFailure({ pinned: false, away: undefined, open: false, hadTab: true }), "tab_gone");
  assert.equal(noTabFailure({ pinned: false, away: undefined, open: false, hadTab: false }), "no_page", "no tab yet (a new run): no_page as before");
  assert.equal(noTabFailure({ pinned: false, away: "accounts.google.com", open: false, hadTab: true }), "away", "a sign-in page: the run waits there");
  assert.equal(noTabFailure({ pinned: false, away: undefined, open: true, hadTab: true }), null, "not pinned: OPEN may open the page");
});

test("review 1 (busy rule): a new run's start always takes the browser; the same run's start only reconnects", () => {
  assert.equal(startKind(undefined, "run-a"), "new");
  assert.equal(startKind("run-a", "run-a"), "same");
  assert.equal(startKind("run-a", "run-b"), "take_over", "B takes over; the server holds A (waiting for the browser)");
});

test("phase 2: the chat's kept tab goes to the start page when it shows another page (same site, other path)", () => {
  assert.equal(needsNavigate("https://portal.test/lite/result", "https://portal.test/lite/login"), true);
  assert.equal(needsNavigate("https://web.whatsapp.com/", "https://web.whatsapp.com/"), false, "WhatsApp Web is not reloaded");
  assert.equal(needsNavigate("https://web.whatsapp.com/?chat=1", "https://web.whatsapp.com/"), false, "a query is the same page");
  assert.equal(needsNavigate("https://www.youtube.com/watch?v=1", "https://web.whatsapp.com/"), true);
  assert.equal(needsNavigate(undefined, "https://web.whatsapp.com/"), true);
});

test("CORE2-5 phase 2 [use this tab]: the run re-pins to the allowed tab the user used last (the one in front)", () => {
  const ok = (u?: string) => !!u && u.startsWith("https://web.whatsapp.com/");
  const tabs: TabSeen[] = [
    { id: 4, url: "https://web.whatsapp.com/", lastAccessed: 10 },
    { id: 9, url: "https://web.whatsapp.com/", lastAccessed: 30 },
    { id: 7, url: "https://news.example.com/", lastAccessed: 50 },
  ];
  assert.deepEqual(useThisTab(tabs, ok), { tab: 9, origin: "web.whatsapp.com" });
  assert.equal(useThisTab([{ id: 7, url: "https://news.example.com/", lastAccessed: 5 }], ok), undefined, "no allowed tab: nothing to pin");
});

test("D-rev21 [use this tab]: only a tab on the run's own site: a GST tab cannot take a WhatsApp run", () => {
  const ok = () => true;
  const tabs: TabSeen[] = [
    { id: 4, url: "https://web.whatsapp.com/", lastAccessed: 10 },
    { id: 7, url: "https://services.gst.gov.in/", lastAccessed: 50 },
  ];
  assert.deepEqual(useThisTab(tabs, ok, "web.whatsapp.com"), { tab: 4, origin: "web.whatsapp.com" });
  assert.equal(useThisTab([tabs[1]!], ok, "web.whatsapp.com"), undefined, "the GST tab in front is not used");
});

test("run 4: the server's OPEN `back` takes the run's own away tab back (pinned or not); never without a tab or an away page", () => {
  assert.equal(noTabFailure({ pinned: true, away: "docs.other.test", open: true, hadTab: true, back: true }), null, "pinned: its own tab goes back");
  assert.equal(noTabFailure({ pinned: false, away: "docs.other.test", open: true, hadTab: true, back: true }), null);
  assert.equal(noTabFailure({ pinned: true, away: undefined, open: true, hadTab: true, back: true }), "tab_gone", "no away page: nothing to take back");
  assert.equal(noTabFailure({ pinned: true, away: "docs.other.test", open: true, hadTab: false, back: true }), "tab_gone", "no remembered tab");
  assert.equal(noTabFailure({ pinned: true, away: "docs.other.test", open: false, hadTab: true, back: true }), "away", "only an OPEN");
  assert.equal(noTabFailure({ pinned: true, away: "docs.other.test", open: true, hadTab: true }), "tab_gone", "without `back` as before");
});

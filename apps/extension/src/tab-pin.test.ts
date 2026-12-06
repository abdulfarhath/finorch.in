// CORE2-5 A2 / A4 (C5): one hands-run per browser; a run is pinned to its tab and never moves to "the allowed tab used
// last". Pure decisions of the worker (background.ts), tested without chrome.*.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pinnedTab, startTab, type TabSeen } from "./tab-pin.ts";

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

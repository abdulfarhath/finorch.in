/**
 * loop 9.1 (SPEC-2 §2) had Home, Agents, Settings. Menu plan (owner, 6 Dec 2026, D-142) added your turn, library and
 * activity. Phase 3 (owner, 6 Dec night, D-165): home is the chat (no "new chat" row: the chat header has the icon),
 * a "chats" row opens the chat list beside an icon rail, "your turn" is gone. D-168: settings in one place: the user's
 * avatar + name, a settings icon and a help icon at the bottom; no memory, usage or files rows.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_CHATS_HREF, BOTTOM_LINKS, NAV, PROFILE_HREF, chatHref } from "./nav";

test("D-165: the menu rows are home, chats, agents, workflows, connectors, activity (D-166: no library row)", () => {
  assert.deepEqual(NAV.map((n) => n.id), ["home", "chats", "agents", "workflows", "connectors", "runs"]);
  assert.equal(NAV.find((n) => n.id === "home")?.href, "/");
  assert.equal(NAV.find((n) => n.id === "runs")?.href, "/runs");
});

test("D-165: chats is a button (it opens the chat list), not a page link", () => {
  const chats = NAV.find((n) => n.id === "chats");
  assert.ok(chats);
  assert.equal(chats.href, null);
});

test("D-165: no your-turn row, no new-chat row", () => {
  const hrefs: string[] = NAV.flatMap((n) => (n.href ? [n.href] : []));
  assert.ok(!hrefs.includes("/your-turn"));
  assert.ok(!NAV.some((n) => /your|new/i.test(n.label)));
});

test("D-168: the bottom of the menu links settings and help only (no memory, usage or files)", () => {
  assert.deepEqual(BOTTOM_LINKS.map((l) => l.href), ["/settings", "/help"]);
  const all: string[] = [...NAV.flatMap((n) => (n.href ? [n.href] : [])), ...BOTTOM_LINKS.map((l) => l.href)];
  for (const gone of ["/memory", "/usage", "/files", "/settings#memory"]) assert.ok(!all.includes(gone), gone);
  assert.equal(PROFILE_HREF, "/settings");
});

test("chat links open the chat on home; 'all chats' has one target", () => {
  assert.equal(chatHref("0f3a"), "/?chat=0f3a");
  assert.match(ALL_CHATS_HREF, /^\//);
});

test("every nav item has a label", () => {
  for (const n of NAV) assert.ok(n.label.length > 0);
  for (const l of BOTTOM_LINKS) assert.ok(l.label.length > 0);
});

// M9 H8 (owner, 6 Dec: "the side navbar should be open. Not only icons, I need the names as well."): the 56px icon
// rail (M4 W3) is superseded by an open nav of about 184px with 36px rows and 14px names; on a phone a tab bar <= 56px.
// D-165 (owner, 6 Dec night): only while the chat list is open does the menu shrink to icons; hovering it shows the
// open menu with names again.
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("./shell.css", import.meta.url), "utf8");
const nav = readFileSync(new URL("./SideNav.tsx", import.meta.url), "utf8");

test("H8: the side nav is open (184px), not a 56px icon rail", () => {
  assert.match(css, /\.app\.shell \{ --side: 184px;/);
  assert.doesNotMatch(css, /--side: 56px/);
  assert.doesNotMatch(nav, /rail-tip|className="side rail"/, "no icon-only rail with tooltips");
});

test("H8: each row is icon + visible name, 36px tall, 14px text", () => {
  assert.match(css, /\.snav-row \{[^}]*height: 36px;[^}]*font-size: 0\.875rem;/);
  // every menu row (link or the chats button) carries its name as visible text
  assert.equal((nav.match(/\{ICONS\[n\.icon\]\}\s*<span className="nav-name">\{n\.label\}<\/span>/g) ?? []).length, 2);
  assert.doesNotMatch(nav, /NewChatButton|T\.newChat/, "U1: no new chat row in the menu");
});

test("D-165: the chats row is a button with aria-expanded and aria-controls", () => {
  assert.match(nav, /aria-expanded=\{rail\.panel\}/);
  assert.match(nav, /aria-controls=\{CHATS_PANEL_ID\}/);
});

test("H8: on a phone the top bar is a tab bar no taller than 56px, names 11px under the icons", () => {
  const phone = css.slice(css.indexOf("@media (max-width: 60rem) {\n  /* Rows hug"));
  assert.match(phone, /\.shell \.side\.snav \{[^}]*height: 56px;/);
  assert.match(phone, /\.snav-row \{[^}]*flex-direction: column;[^}]*font-size: 0\.6875rem;/);
});

// D-rev18 (5): sign out is back in the avatar block, as an icon with a name for screen readers.
test("D-rev18: the avatar block has a sign-out icon with an aria-label", () => {
  assert.match(nav, /<SignOutButton icon \/>/);
  const btn = readFileSync(new URL("./SignOutButton.tsx", import.meta.url), "utf8");
  assert.match(btn, /aria-label=\{T\.signOut\} title=\{T\.signOut\}/);
});

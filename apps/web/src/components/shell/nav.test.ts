/**
 * loop 9.1 (SPEC-2 §2) had Home, Agents, Settings. Menu plan (owner, 6 Dec 2026, D-142): home, your turn, agents,
 * library, activity; settings, files, usage, memory and help sit in the user menu.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NAV, USER_LINKS } from "./nav";

// D-156 (owner, 6 Dec): connectors after library.
test("nav list has exactly the 6 hrefs of the menu plan", () => {
  assert.deepEqual(NAV.map((n) => n.href), ["/", "/your-turn", "/agents", "/library", "/connectors", "/runs"]);
});

test("the user menu links settings, files, usage, memory and help", () => {
  assert.deepEqual(USER_LINKS.map((l) => l.href), ["/files", "/usage", "/settings#memory", "/settings", "/help"]);
});

test("every nav item has a label", () => {
  for (const n of NAV) assert.ok(n.label.length > 0);
});

// M9 H8 (owner, 6 Dec: "the side navbar should be open. Not only icons, I need the names as well."): the 56px icon
// rail (M4 W3) is superseded by an open nav of about 184px with 36px rows and 14px names; on a phone a tab bar <= 56px.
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
  // every row carries its name as visible text (new chat button and the 3 menu links)
  assert.equal((nav.match(/<span className="nav-name">/g) ?? []).length, 2);
  assert.match(nav, /\{ICONS\[n\.icon\]\}\s*<span className="nav-name">\{n\.label\}<\/span>/);
  assert.match(nav, /\{ICONS\.newChat\}\s*<span className="nav-name">\{T\.newChat\}<\/span>/);
});

test("H8: on a phone the top bar is a tab bar no taller than 56px, names 11px under the icons", () => {
  const phone = css.slice(css.indexOf("@media (max-width: 60rem) {\n  /* Rows hug"));
  assert.match(phone, /\.shell \.side\.snav \{[^}]*height: 56px;/);
  assert.match(phone, /\.snav-row \{[^}]*flex-direction: column;[^}]*font-size: 0\.6875rem;/);
});

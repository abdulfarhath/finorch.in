/**
 * loop 9.1 (SPEC-2 §2): the menu is Home, Agents, Settings and nothing else.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NAV } from "./nav";

test("nav list has exactly the 3 hrefs", () => {
  assert.deepEqual(NAV.map((n) => n.href), ["/", "/agents", "/settings"]);
});

test("every nav item has a label", () => {
  for (const n of NAV) assert.ok(n.label.length > 0);
});

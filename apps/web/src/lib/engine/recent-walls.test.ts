import assert from "node:assert/strict";
import { test } from "node:test";
import { botWallAgainMessage } from "@orchesh/snapshot";
import { clearWalls, noteWall, recentWall, RECENT_WALL_MS } from "./recent-walls.ts";

// Live run 8 (ae-search-l1 walled at automationexercise.com; ae-contact-l1's start page there then never loaded and the run said
// "A safety rule stopped me"). A site that walled this browser a short while ago, whose page now does not load, is the same refusal.
test("live run 8: a recent bot wall on the same site (www or not) is remembered for 30 minutes, then forgotten", () => {
  clearWalls();
  const t0 = 1_000_000;
  assert.equal(recentWall("automationexercise.com", t0), false);
  noteWall("automationexercise.com", t0);
  assert.equal(recentWall("automationexercise.com", t0 + 60_000), true);
  assert.equal(recentWall("www.automationexercise.com", t0 + 60_000), true, "www is the same site");
  assert.equal(recentWall("demoqa.com", t0 + 60_000), false, "another site is not walled");
  assert.equal(recentWall("automationexercise.com", t0 + RECENT_WALL_MS + 1), false, "an old wall says nothing now");
  assert.equal(recentWall(null, t0), false);
  noteWall(undefined, t0);
  clearWalls();
});

test("live run 8: the again-message is the plain bot-wall refusal (the harness and the chat read it as one)", () => {
  const m = botWallAgainMessage("automationexercise.com");
  assert.match(m, /^automationexercise\.com is blocking automated browsing: /);
  assert.match(m, /bot check a short while ago, and now its page does not load/);
  assert.match(m, /FINORCH never tries to get past a bot check/);
});

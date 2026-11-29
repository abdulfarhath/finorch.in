/**
 * loop 6.2 (SPEC-2 §2, §3.1): the avatar roles are the four new words, and the palette enum is the agent's.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENUMS } from "./enums.ts";
import * as zod from "./gen/enums.zod.ts";

test("avatarRole is orchestrator, agent, subagent, helper", () => {
  assert.deepEqual([...ENUMS.avatarRole], ["orchestrator", "agent", "subagent", "helper"]);
});

test("the palette enum is agentPalette (no officerPalette) and the zod enum follows it", () => {
  assert.ok("agentPalette" in ENUMS);
  assert.ok(!("officerPalette" in ENUMS));
  assert.ok("zAgentPalette" in zod);
  assert.ok(!("zOfficerPalette" in zod));
  assert.equal(zod.zAvatarRole.safeParse("soldier").success, false);
  assert.equal(zod.zAvatarRole.safeParse("helper").success, true);
});

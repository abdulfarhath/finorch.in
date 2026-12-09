import assert from "node:assert/strict";
import { test } from "node:test";
import { ruleWaits } from "./load";

test("a run waits for the user to allow a host only while no allow rule exists", () => {
  assert.equal(ruleWaits("teams.cloud.microsoft", ["teams.microsoft.com"]), true);
  assert.equal(ruleWaits("teams.cloud.microsoft", ["teams.microsoft.com", "teams.cloud.microsoft"]), false);
});

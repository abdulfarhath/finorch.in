// L-b: the change-summary call of a quality run carries the run's proper token cap; OFF keeps today's context (no cap key).
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { QUALITY_RUN_TOKEN_CAP } from "@orchesh/ai-proxy";
import type { Tx } from "@orchesh/db";
import { setQualityFirst } from "../policy";
import { summaryCtx } from "./replay-repair";

afterEach(() => setQualityFirst(null));
const tx = { select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ s: {} }] }) }) }) } as unknown as Tx;

test("quality on: the summary call gets the quality run cap, not the 30k default", async () => {
  setQualityFirst(true);
  const c = await summaryCtx(tx, "u", "r");
  assert.ok(c.runTokenCap !== undefined && c.runTokenCap > 30_000, `cap ${c.runTokenCap}`);
  assert.ok(c.runTokenCap <= QUALITY_RUN_TOKEN_CAP * 10);
});

test("quality off: no runTokenCap key at all (identical to today)", async () => {
  setQualityFirst(false);
  const c = await summaryCtx(tx, "u", "r");
  assert.equal("runTokenCap" in c, false);
  assert.deepEqual(Object.keys(c).sort(), ["runId", "tx", "userId"]);
});

/** Credits: the estimate service reads the price book and a skill's own past runs (a chain fake answers each query in order). */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Tx } from "@orchesh/db";
import type { PriceRow } from "@orchesh/shared";
import { estimateCredits, skillHistory } from "./estimate";

const AT = new Date("2026-12-01T00:00:00Z");
const NOW = new Date("2026-12-16T00:00:00Z");
const BOOK: PriceRow[] = [
  { resource: "claude-opus-5-5", unit: "mtok_input", usdPerUnit: "4", validFrom: AT },
  { resource: "claude-opus-5-5", unit: "mtok_cache_write", usdPerUnit: "5", validFrom: AT },
  { resource: "claude-opus-5-5", unit: "mtok_cache_read", usdPerUnit: "0.2", validFrom: AT },
  { resource: "claude-opus-5-5", unit: "mtok_output", usdPerUnit: "20", validFrom: AT },
  { resource: "browser", unit: "start", usdPerUnit: "0.005", validFrom: AT },
  { resource: "browser", unit: "minute", usdPerUnit: "0.001", validFrom: AT },
];

/** Each awaited query gets the next answer; `log` keeps the table each select started from. */
function chainTx(answers: unknown[][]) {
  const log: string[] = [];
  const chain = (): unknown => new Proxy(() => undefined, {
    get(_t, p) {
      if (p === "then") return (res: (v: unknown) => void) => res(answers.shift() ?? []);
      return (...args: unknown[]) => {
        if (p === "from") log.push(String((args[0] as Record<symbol, string>)[Symbol.for("drizzle:Name")]));
        return chain();
      };
    },
  });
  return { tx: { select: () => chain() } as unknown as Tx, log };
}

const use = (runId: string, inputT: number, outputT: number) => ({ runId, model: "claude-opus-5-5", inputT, outputT, cacheReadT: 0, cacheWriteT: 0, createdAt: NOW });

test("a skill's past: AI credits per done run at list price, every version counts, the median step count", async () => {
  const { tx, log } = chainTx([
    [{ subagentId: "sa" }],
    [{ id: "r1" }, { id: "r2" }, { id: "r3" }],
    [use("r1", 5_000, 500), use("r1", 5_000, 500), use("r2", 2_500, 0), use("r3", 0, 0)], // r1: $0.06, r2: $0.01, r3: 0
    [{ runId: "r1", n: 7 }, { runId: "r2", n: 5 }, { runId: "r3", n: 6 }],
  ]);
  const h = await skillHistory(tx, { skillId: "v2" }, BOOK);
  assert.deepEqual(h, { credits: [60, 10, 0], steps: 6 });
  assert.deepEqual(log, ["skills", "runs", "ai_usage", "run_steps"]);
});

test("a skill never run (done) before: no history, so the plan or class estimate", async () => {
  const { tx } = chainTx([[{ subagentId: "sa" }], []]);
  assert.deepEqual(await skillHistory(tx, { skillId: "v1" }, BOOK), { credits: [] });
  const { tx: tx2 } = chainTx([[{ subagentId: "sa" }], []]);
  assert.deepEqual(await estimateCredits(tx2, { skillId: "v1", planSteps: 3, where: "local" }, BOOK), { low: 36, likely: 60, high: 90, basis: "plan", cls: "short" });
});

test("estimateCredits: history first; BYOK has no AI part; the live browser adds its start and minutes", async () => {
  const answers = () => [[{ id: "r1" }, { id: "r2" }, { id: "r3" }], [use("r1", 5_000, 500), use("r2", 10_000, 1_000), use("r3", 7_500, 750)], [{ runId: "r1", n: 3 }, { runId: "r2", n: 3 }, { runId: "r3", n: 3 }]];
  const a = await estimateCredits(chainTx(answers()).tx, { subagentId: "sa", where: "local", now: NOW }, BOOK);
  assert.deepEqual(a, { low: 30, likely: 45, high: 60, basis: "history", cls: "short" });
  const b = await estimateCredits(chainTx(answers()).tx, { subagentId: "sa", where: "server", aiBilled: false, now: NOW }, BOOK);
  assert.deepEqual([b.low, b.likely, b.high], [9, 9, 9], "BYOK live: 5 to start + 4 minutes of a short task");
});

test("estimateCredits: a new task with no plan and no skill reads nothing but the price book; a government portal host is a portal task", async () => {
  const { tx, log } = chainTx([]);
  assert.deepEqual(await estimateCredits(tx, { where: "local" }, BOOK), { low: 60, likely: 100, high: 250, basis: "class", cls: "form" });
  assert.deepEqual(log, []);
  assert.equal((await estimateCredits(tx, { planSteps: 4, host: "services.example.gov.in", where: "local" }, BOOK)).likely, 250);
  assert.equal((await estimateCredits(tx, { planSteps: 4, host: "gov.in.example.com", where: "local" }, BOOK)).likely, 100);
});

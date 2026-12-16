/**
 * CORE2-0 bench: `scenario(name, options, fn)`. One fresh world per scenario; after `fn`, the global invariants
 * (invariants.ts `checkAll`) run unless the scenario turns some off; then the world closes.
 *
 * Strict known-red (D-bench1): `knownRed: "CORE2-n"` marks a scenario that reproduces an audited bug the item
 * CORE2-n fixes. It RUNS every time. When it fails (the bug is still there) it is reported as a node:test TODO with
 * the reason, so `pnpm test` stays green for both chats. When it PASSES, the bench FAILS: "known red but passed:
 * remove knownRed" — the item that fixes the bug removes the flag in the same commit, and the scenario is then a normal
 * test that must pass. A known-red scenario is not a skip: it can never turn green silently. Only an assertion counts
 * as the known bug: a crash (TypeError, a harness "bench: …" error, world not idle) fails the bench.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { benchEnv } from "./env";
import { assertInvariants, noEmptySend, type CheckOptions } from "./invariants";
import { world, type World, type WorldOptions } from "./world";
import { setFreeModeForTest, setLeanShots, setQualityFirst, setResearch, setStepCalls } from "@/lib/policy";
import { setModelTier } from "@/lib/ai/models";

/**
 * main-green: the process-wide test switches (quality mode, lean shots, model tier, free mode, the page-model env) a row
 * sets. They hold for the row's WHOLE life: its body, `w.idle()`, the invariants and `w.close()` (the run's own work that
 * is still going when the body returns, such as a step check off the hot path, must see the same switches), and are reset
 * here after the world closed, so nothing leaks into the next row of the file. A row sets them in `before` (or its body).
 */
export function resetTestSwitches(): void {
  setQualityFirst(null);
  setLeanShots(null);
  setStepCalls(null);
  setResearch(null);
  setModelTier(null);
  setFreeModeForTest(null);
  delete process.env.QUALITY_PAGE_MODEL;
  process.env.FINORCH_STOP_HOSTS = benchEnv.FINORCH_STOP_HOSTS!; // D-stop: the bench's extra stop sites again (shippedStopList clears them)
}

/**
 * D-stop: this row sees the SHIPPED stop list only (lib/stop-policy.ts): the bench's extra stop sites (whatsapp.test, portal.test,
 * harness/env.ts FINORCH_STOP_HOSTS) are cleared until the row ends (resetTestSwitches puts them back).
 */
export function shippedStopList(): void {
  delete process.env.FINORCH_STOP_HOSTS;
}

/** D-stop: the bench's extra stop sites back after shippedStopList (a row that turns free mode OFF again tests the approve card). */
export function benchStopList(): void {
  process.env.FINORCH_STOP_HOSTS ??= benchEnv.FINORCH_STOP_HOSTS!;
}

/** D-stop: one more stop site for this row (FINORCH_STOP_HOSTS only adds; resetTestSwitches puts the bench's list back). */
export function alsoStopSite(host: string): void {
  process.env.FINORCH_STOP_HOSTS = [process.env.FINORCH_STOP_HOSTS, host].filter(Boolean).join(",");
}

export interface ScenarioOptions {
  /** The CORE2 item(s) whose fix turns this scenario green ("CORE2-1", or "CORE2-1+CORE2-3" when both are needed). */
  knownRed?: `CORE2-${string}`;
  world?: WorldOptions;
  invariants?: CheckOptions | false;
  timeout?: number;
  /** Sets the row's test switches (setQualityFirst, setLeanShots, ...) before its world is made; reset after it closed. */
  before?: () => void;
}

const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 6).join(" | ").slice(0, 600);

export function scenario(name: string, o: ScenarioOptions, fn: (w: World, t: TestContext) => Promise<void>): void {
  test(name, { timeout: o.timeout ?? 60_000 }, async (t) => {
    resetTestSwitches(); // a row starts from the env's switches, whatever an earlier test of the file left
    o.before?.();
    let w: World;
    try { w = await world(o.world); } catch (e) { resetTestSwitches(); throw e; }
    let err: unknown;
    // The server's own waits (the A4 hello wait in ws/gateway.ts) are unref'd timers: in the bench nothing else may hold
    // the event loop open, and node then ends the test as "Promise resolution is still pending". A live server always has
    // sockets; this ref'd timer stands in for them for the scenario's life.
    const keepAlive = setInterval(() => undefined, 1000);
    try {
      await fn(w, t);
      await w.idle();
      if (o.invariants !== false) await assertInvariants(w, o.invariants ?? {});
      // I6b (D-rev36) has its own key: `invariants: false` does not turn it off.
      else assert.deepEqual(noEmptySend(w), [], "I6b: Send clicked on an empty box");
    } catch (e) {
      err = e;
    } finally {
      clearInterval(keepAlive);
      await w.close().finally(resetTestSwitches);
    }
    if (o.knownRed) {
      // Only a failed CHECK is the known bug. A crash of the scenario or the harness (TypeError, "bench: no … card",
      // world not idle) would hide a broken bench behind the TODO, so it fails the bench even when known red.
      if (err && !(err instanceof assert.AssertionError)) {
        throw new Error(`"${name}" (known red ${o.knownRed}) failed with a crash, not a check: ${short(err)}`, { cause: err });
      }
      if (err) {
        t.todo(`known red (${o.knownRed}): ${short(err)}`);
        return;
      }
      throw new Error(`"${name}" is marked knownRed ${o.knownRed} but it PASSED: the bug no longer shows. Remove knownRed (the fixing item does this).`);
    }
    if (err) throw err;
  });
}

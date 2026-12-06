/**
 * CORE2-0 bench: `scenario(name, options, fn)`. One fresh world per scenario; after `fn`, the global invariants
 * (invariants.ts `checkAll`) run unless the scenario turns some off; then the world closes.
 *
 * Strict known-red (D-bench1): `knownRed: "CORE2-n"` marks a scenario that reproduces an audited bug the item
 * CORE2-n fixes. It RUNS every time. When it fails (the bug is still there) it is reported as a node:test TODO with
 * the reason, so `pnpm test` stays green for both chats. When it PASSES, the bench FAILS: "known red but passed:
 * remove knownRed" — the item that fixes the bug removes the flag in the same commit, and the scenario is then a normal
 * test that must pass. A known-red scenario is not a skip: it can never turn green silently.
 */
import { test, type TestContext } from "node:test";
import { assertInvariants, type CheckOptions } from "./invariants";
import { world, type World, type WorldOptions } from "./world";

export interface ScenarioOptions {
  /** The CORE2 item(s) whose fix turns this scenario green ("CORE2-1", or "CORE2-1+CORE2-3" when both are needed). */
  knownRed?: `CORE2-${string}`;
  world?: WorldOptions;
  invariants?: CheckOptions | false;
  timeout?: number;
}

const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 6).join(" | ").slice(0, 600);

export function scenario(name: string, o: ScenarioOptions, fn: (w: World, t: TestContext) => Promise<void>): void {
  test(name, { timeout: o.timeout ?? 60_000 }, async (t) => {
    const w = await world(o.world);
    let err: unknown;
    try {
      await fn(w, t);
      await w.idle();
      if (o.invariants !== false) await assertInvariants(w, o.invariants ?? {});
    } catch (e) {
      err = e;
    } finally {
      await w.close();
    }
    if (o.knownRed) {
      if (err) {
        t.todo(`known red (${o.knownRed}): ${short(err)}`);
        return;
      }
      throw new Error(`"${name}" is marked knownRed ${o.knownRed} but it PASSED: the bug no longer shows. Remove knownRed (the fixing item does this).`);
    }
    if (err) throw err;
  });
}

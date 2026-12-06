/**
 * CORE2-5 follow-up (D-core2-5h): a held run with NO tab open at all. The run's pinned tab and every other tab close;
 * the run waits ("the tab closed") and the bench still goes idle (the world settles, the scenario ends). Before the
 * fix the replay looked again every 5 s for ever on `no_page` (a short timer: the bench clock never settled). D-rev23:
 * the extension now answers `tab_gone` (a fact: the run had a tab, no allowed tab is open), so the gateway holds it at once.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { q } from "../harness/checks";
import { approveSend, lastRun, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";

const WA = "message chinnu saying hi on whatsapp";

scenario("runs:held-run-with-no-tab-still-ends", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  await waOrder(w, WA, { save: true });
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const mark = w.ext.acts.length;
  for (const t of w.browser.liveTabs()) w.browser.close(t);
  assert.equal(w.browser.liveTabs().length, 0, "no tab is open");
  await approveSend(w);
  await w.idle();
  const [held] = await q<{ status: string; step_id: string | null }>(w,
    `select r.status, g.step_id from runs r join gate_events g on g.run_id = r.id and g.closed_at is null where r.id = '${run.id}'`);
  assert.deepEqual(held, { status: "waiting_human", step_id: "~hold:tab" }, "the run waits for its tab");
  assert.equal(w.ext.acts.slice(mark).filter((a) => a.runId === run.id).length, 0, "no act (no new tab opened) while it has no tab");
  assert.equal(w.browser.liveTabs().length, 0, "the run never opened a tab by itself");
  assert.match(JSON.stringify((await w.human.cards()).filter((c) => c.t === "your_turn").at(-1)?.data), /the tab closed/);
});

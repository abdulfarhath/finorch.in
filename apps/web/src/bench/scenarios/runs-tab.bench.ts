/**
 * CORE2-5 phase 2: [use this tab] (its own file: a fresh world, so no page signature seen by another scenario makes
 * the replay stop as "page changed" before the tab closes).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { q } from "../harness/checks";
import { approveSend, lastCard, lastRun, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";
import { HOSTS } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";

scenario("runs:use-this-tab-repins", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  // CORE2-5 phase 2: the run's pinned tab closes mid-run. The run waits ("the tab closed") and never acts in another tab
  // by itself (I4). [use this tab] re-pins it to the WhatsApp tab in front; the hold ends and the run works there only.
  await waOrder(w, WA, { save: true });
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const [pin] = await q<{ tab_id: number | null }>(w, `select tab_id from runs where id = '${run.id}'`);
  assert.ok(pin?.tab_id != null, "the replay is pinned to its tab");
  w.browser.close(w.browser.tab(pin!.tab_id!)!);
  // Every WhatsApp tab is gone (the learning run's tab too): only another site's tab is left.
  for (const t of w.browser.liveTabs()) if (new URL(t.url).host === HOSTS.wa) w.browser.close(t);
  const portal = await w.browser.open(`https://${HOSTS.lite}/lite/login`);
  w.browser.focus(portal);
  const before = w.ext.acts.length;
  await approveSend(w);
  const [held] = await q<{ status: string; step_id: string | null }>(w,
    `select r.status, g.step_id from runs r join gate_events g on g.run_id = r.id and g.closed_at is null where r.id = '${run.id}'`);
  assert.deepEqual(held, { status: "waiting_human", step_id: "~hold:tab" }, "the run waits for its tab");
  assert.ok(w.ext.acts.slice(before).every((a) => a.runId !== run.id || a.tabId === pin!.tab_id), "no act in another tab before the user says so");
  const card = await lastCard(w, "your_turn");
  assert.equal(card?.data.useTab, true, "the hold card offers [use this tab]");
  // D-rev21: a tab of another site never takes the run (a portal tab cannot take a WhatsApp run).
  const mark = w.ext.acts.length;
  await w.human.action({ type: "use_tab", runId: run.id });
  const [still] = await q<{ tab_id: number | null; n: number }>(w,
    `select r.tab_id, (select count(*)::int from gate_events g where g.run_id = r.id and g.closed_at is null and g.step_id like '~hold:tab%') as n from runs r where r.id = '${run.id}'`);
  assert.ok(still!.tab_id !== portal.id && still!.n === 1, `the portal tab is not used and the run still waits: ${JSON.stringify(still)}`);
  assert.ok(w.ext.acts.slice(mark).every((a) => a.runId !== run.id), "no act while no tab of its site is chosen");
  // A WhatsApp tab in front: [use this tab] re-pins there; the replay restarts from its start page and goes on.
  const other = await w.browser.open(`https://${HOSTS.wa}/`);
  w.browser.focus(other);
  await w.human.action({ type: "use_tab", runId: run.id });
  await approveSend(w);
  const [now] = await q<{ status: string; tab_id: number | null }>(w, `select status, tab_id from runs where id = '${run.id}'`);
  assert.equal(now!.tab_id, other.id, "the run is pinned to the WhatsApp tab in front");
  const [hold] = await q<{ n: number }>(w, `select count(*)::int as n from gate_events where run_id = '${run.id}' and closed_at is null and step_id like '~hold:%'`);
  assert.equal(hold!.n, 0, "the tab hold ended with the re-pin");
  const after = w.ext.acts.slice(mark).filter((a) => a.runId === run.id);
  assert.ok(after.length > 0 && after.every((a) => a.tabId === other.id), `every act after the re-pin is in the new tab: ${JSON.stringify(after.map((a) => a.tabId))}`);
  assert.ok(["running", "done"].includes(now!.status), `the re-pinned replay goes on: ${now!.status}`);
});

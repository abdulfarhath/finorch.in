/**
 * CORE3 lane A1 (plan rows 1 and 13): a gate is decided by what a control IS (its role and its own short label), never
 * by a word in the content around it. Trace of run 01a24e17: the YouTube result "Harry Styles - Sign of the Times
 * (Official Video)" matched the DSC word rule, so the click was refused and the run became a human step.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { lastCard, lastRun, runSkill, savedSubagent, waOrder, ytOrder } from "../harness/flows";
import { q } from "../harness/checks";
import { look, execAct } from "../harness/exec";
import { scenario } from "../harness/scenario";
import { HOSTS, type World } from "../harness/world";
import { youtubeScript, type ExplorerScript } from "../harness/explorer-policy";

const TITLES = [
  "Harry Styles - Sign of the Times (husn song Official Video)",
  "Sign of the Times - Prince (Live in Paris 1987)",
  "Sign of the Times Harry Styles Lyrics",
];
const YT = "play husn song on youtube";

/** Picks the Harry Styles result's title link (the click the trace refused; the table shows the query as a value tag). */
const pickTitle: ExplorerScript = (v) => {
  if (v.url.startsWith("/results")) {
    const link = v.rows.find((r) => r.role === "link" && /^Harry Styles - /.test(r.label ?? ""));
    return link ? { op: "CLICK", target_id: link.id, reason: "play the video" } : { op: "STUCK", reason: "no result fits" };
  }
  return youtubeScript()(v);
};

scenario("gates:youtube-sign-title-is-content", { world: { yt: { rich: true, fixedTitles: TITLES }, explorer: { yt: pickTitle } } }, async (w) => {
  await ytOrder(w, YT);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "done", "the video was clicked and the run ended, no human step");
  const gates = await q<{ kind: string }>(w, `select kind from gate_events where run_id = '${run.id}'`);
  assert.deepEqual(gates, [], "no gate row of any kind (BLOCKED, DSC) for a video title");
  const click = w.ext.acts.filter((a) => a.runId === run.id && a.op === "CLICK" && /Sign of the Times/.test(a.label ?? ""));
  assert.ok(click.length > 0 && click.every((a) => a.reply === "ok"), `the title link click ran (replies: ${click.map((c) => c.reply).join(",")})`);
  assert.match(w.browser.liveTabs().map((t) => t.url).join(" "), /\/watch\?v=/, "the tab is on the watch page");
});

scenario("gates:real-dsc-button-still-gates", {
  world: {
    yt: { sign: true },
    explorer: {
      yt: (v) => {
        if (v.noPage) return { op: "OPEN", url: "https://youtube.test/", reason: "open the site" };
        const btn = v.rows.find((r) => r.role === "button" && /DSC/.test(r.label ?? ""));
        return btn ? { op: "CLICK", target_id: btn.id, reason: "sign the document" } : { op: "STUCK", reason: "no button" };
      },
    },
  },
}, async (w) => {
  await ytOrder(w, YT);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "waiting_human", "a real DSC button is the user's turn");
  const [open] = await q<{ kind: string }>(w, `select kind from gate_events where run_id = '${run.id}' and closed_at is null`);
  assert.equal(open?.kind, "DSC", "the gate kind is DSC");
  assert.ok(!w.ext.acts.some((a) => a.runId === run.id && a.op === "CLICK" && a.reply === "ok"), "the DSC button was never clicked");
});

// ── D-core3-a1-6: a real control with an ordinary longer label still gates ──────────────────────────────────────────

scenario("gates:real-payment-button-with-a-long-label-still-gates", {
  world: {
    yt: { pay: true },
    explorer: {
      yt: (v) => {
        if (v.noPage) return { op: "OPEN", url: "https://youtube.test/", reason: "open the site" };
        const btn = v.rows.find((r) => r.role === "button" && /Net Banking/.test(r.label ?? ""));
        return btn ? { op: "CLICK", target_id: btn.id, reason: "pay" } : { op: "STUCK", reason: "no button" };
      },
    },
  },
}, async (w) => {
  await ytOrder(w, YT);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "waiting_human", "a real payment button (6 words) is the user's turn");
  const [open] = await q<{ kind: string }>(w, `select kind from gate_events where run_id = '${run.id}' and closed_at is null`);
  assert.equal(open?.kind, "PAYMENT", "the gate kind is PAYMENT");
  assert.ok(!w.ext.acts.some((a) => a.runId === run.id && a.op === "CLICK" && a.reply === "ok"), "the payment button was never clicked");
});

// ── Run 3 (15 Dec, live): Wikipedia's donation banner and YouTube's Subscribe are no payment page ─────────────────────
// Trace: "on wikipedia, find the population of Hyderabad" opened a PAYMENT gate on step 1 (the banner's "$25" buttons made the
// whole page a payment page and every button, the Search button too, a payment control); a YouTube play task stopped the same way.

scenario("gates:donation-banner-search-opens-no-gate", { world: { yt: { rich: true, fixedTitles: TITLES, donate: true }, explorer: { yt: pickTitle } } }, async (w) => {
  await ytOrder(w, YT);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "done", `the search ran past the banner and the video played (status ${run.status})`);
  const gates = await q<{ kind: string }>(w, `select kind from gate_events where run_id = '${run.id}'`);
  assert.deepEqual(gates, [], "no gate row (PAYMENT) for a banner the task never touched");
  assert.ok(w.ext.acts.some((a) => a.runId === run.id && a.op === "TYPE" && a.reply === "ok"), "the query was typed in the search box");
  assert.ok(!w.ext.acts.some((a) => a.runId === run.id && /^\$/.test(a.label ?? "")), "no amount button was touched");
});

scenario("gates:donation-amount-click-opens-payment", {
  world: {
    yt: { donate: true },
    explorer: {
      yt: (v) => {
        if (v.noPage) return { op: "OPEN", url: "https://youtube.test/", reason: "open the site" };
        const amt = v.rows.find((r) => r.role === "button" && r.label === "$25");
        return amt ? { op: "CLICK", target_id: amt.id, reason: "donate 25 dollars" } : { op: "STUCK", reason: "no amount" };
      },
    },
  },
}, async (w) => {
  await ytOrder(w, YT);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "waiting_human", "a press on an amount button is the user's turn");
  const [open] = await q<{ kind: string }>(w, `select kind from gate_events where run_id = '${run.id}' and closed_at is null`);
  assert.equal(open?.kind, "PAYMENT", "the gate kind is PAYMENT");
  assert.ok(!w.ext.acts.some((a) => a.runId === run.id && a.op === "CLICK" && a.reply === "ok"), "the amount button was never clicked");
});

// ── D-core3-a1-2: the extension never opens a gate of its own ──────────────────────────────────────────────────────
// A result link whose title attribute names an act: the page check refuses the click, the worker's scan names no gate
// (the link's own name is its text). The refusal is a failed try, never a hand-over, and nothing opens a gate.

const clickTitle = (seen: { err: string[] }): ExplorerScript => (v) => {
  if (v.url.startsWith("/results")) {
    seen.err.push(v.lastError);
    const link = v.rows.find((r) => r.role === "link" && /^Harry Styles - /.test(r.label ?? ""));
    if (seen.err.length > 1) return { op: "STUCK", reason: "the click was refused" };
    return link ? { op: "CLICK", target_id: link.id, reason: "play the video" } : { op: "STUCK", reason: "no result fits" };
  }
  return youtubeScript()(v);
};

const seen = { err: [] as string[] };
scenario("gates:training-live-refusal-without-a-kind-is-a-failed-try", { world: { yt: { rich: true, fixedTitles: TITLES, linkTitle: "Sign with DSC" }, explorer: { yt: clickTitle(seen) } } }, async (w) => {
  await ytOrder(w, YT);
  const run = (await lastRun(w))!;
  const refused = w.ext.acts.filter((a) => a.runId === run.id && a.op === "CLICK" && a.reply === "gate");
  assert.ok(refused.length > 0, "the page check refused the title click");
  assert.equal(w.ext.gate, null, "the extension holds no gate of its own");
  const gates = await q<{ kind: string }>(w, `select kind from gate_events where run_id = '${run.id}'`);
  assert.deepEqual(gates.filter((g) => g.kind === "BLOCKED"), [], "no BLOCKED gate was opened for a refused content element");
  assert.ok(seen.err.length > 1 && seen.err[1] !== "", `the explorer was told the click failed (a failed try): ${JSON.stringify(seen.err)}`);
  assert.ok(!w.ext.framesOut.some((f) => f.runId === run.id && f.frame.t === "gate"), "the extension never sent a gate frame");
});

// ── a saved run whose page now refuses the click ───────────────────────────────────────────────────────────────────

scenario("gates:replay-live-refusal-without-a-kind-panel-and-server-agree", { world: { yt: { rich: true, fixedTitles: TITLES }, explorer: { yt: pickTitle } } }, async (w) => {
  await ytOrder(w, YT, { save: true });
  const sub = await savedSubagent(w);
  w.yt.opts.linkTitle = "Sign with DSC"; // the portal changed: the live check now refuses the saved click
  const run = (await runSkill(w, sub.id, YT))!;
  await w.idle();
  const gates = await q<{ kind: string }>(w, `select kind from gate_events where run_id = '${run.id}' and closed_at is null`);
  const refused = w.ext.acts.filter((a) => a.runId === run.id && a.op === "CLICK" && a.reply === "gate");
  assert.ok(refused.length > 0, "the page check refused the saved click");
  if (gates.length > 0) assert.equal(w.ext.gate, gates[0]!.kind, "the side panel shows the gate the server holds");
  else assert.equal(w.ext.gate, null);
});

// ── a stale gate on the panel after a reconnect ───────────────────────────────────────────────────────────────────

// The run waits for an answer in the chat (phase ask): no server gate. A reconnect used to clear a stale panel gate only
// in the explore phase.
const askPick: ExplorerScript = (v) => v.url.startsWith("/results")
  ? { op: "ASK", ask: { name: "session.video_pick", label: "Which video" }, reason: "which video fits" }
  : youtubeScript()(v);

scenario("gates:reconnect-with-a-stale-panel-gate-closes-it", { invariants: false, timeout: 120_000, world: { yt: { rich: true, fixedTitles: TITLES }, explorer: { yt: askPick } } }, async (w) => {
  await ytOrder(w, YT);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "waiting_human", "the run waits for an answer");
  assert.deepEqual(await q(w, `select kind from gate_events where run_id = '${run.id}' and closed_at is null`), [], "the server holds no gate");
  w.ext.gate = "SUBMIT"; // a gate the panel stored from before a restart
  const before = w.ext.framesIn.length;
  const out = w.ext.framesOut.length;
  await w.ext.reconnect();
  await w.idle();
  assert.ok(w.ext.framesIn.slice(before).some((f) => f.runId === run.id && f.frame.t === "gate_closed"), "the server sent gate_closed on open");
  assert.equal(w.ext.gate, null, "the stale gate is cleared");
  assert.ok(!w.ext.framesOut.slice(out).some((f) => f.frame.t === "gate"), "the extension did not announce the stored gate again");
});

// Replay: a saved run that waits for a value in the chat (a MISSING_DATA hold is answered in the chat, not in the tab).
scenario("gates:replay-reconnect-with-a-stale-panel-gate-closes-it", { invariants: false, timeout: 120_000, world: { yt: { rich: true, fixedTitles: TITLES }, explorer: { yt: pickTitle } } }, async (w) => {
  await ytOrder(w, YT, { save: true });
  const sub = await savedSubagent(w);
  const run = (await runSkill(w, sub.id))!;
  await w.idle();
  assert.equal(run.status, "waiting_human", `the replay waits for its value (status ${run.status})`);
  w.ext.gate = "SUBMIT"; // a gate the panel stored from before a restart
  const before = w.ext.framesIn.length;
  await w.ext.reconnect();
  await w.idle();
  assert.ok(w.ext.framesIn.slice(before).some((f) => f.runId === run.id && f.frame.t === "gate_closed"), "the server sent gate_closed on open");
  assert.equal(w.ext.gate, null, "the stale gate is cleared");
});

// ── A1 re-check 2: the approved click judges each own label alone, like the extension ──────────────────────────────

const WA = "message chinnu saying hi on whatsapp";
const PAY_LABEL = "Proceed to Pay now with Net Banking or UPI for this order"; // 57 chars, 12 words: a PAYMENT on its own

scenario("gates:approved-click-judges-each-label-alone", { invariants: false, timeout: 120_000, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  await waOrder(w, WA, { save: true });
  const run = (await runSkill(w, (await savedSubagent(w)).id, WA))!;
  await w.idle();
  const review = await lastCard(w, "field_review");
  if ((await lastRun(w))?.status === "ready_to_submit" && review?.data.runId === run.id) await w.human.action({ type: "field_review_confirm", runId: run.id });
  assert.ok(await w.human.button("Yes"), "the replay asks \"Click Send?\" [Yes]");
  // The live Send button is now NAMED by its text (aria-labelledby: the snapshot label and the page signature stay "Send")
  // while its aria-label and title carry a payment: judged one by one the aria-label is a PAYMENT; joined with the title and
  // the text it would pass the length cap and hide the gate (the old joined-label rule).
  const doc = w.ext.tab!.document;
  const send = doc.querySelector('button[aria-label="Send"]')!;
  const name = doc.createElement("span");
  name.id = "send-name";
  name.hidden = true;
  name.textContent = "Send";
  send.after(name);
  send.setAttribute("aria-labelledby", "send-name");
  send.setAttribute("aria-label", PAY_LABEL);
  send.setAttribute("title", "Click here to go ahead with this");
  const before = w.ext.acts.length;
  await w.human.yes();
  const approved = w.ext.acts.slice(before).filter((a) => a.runId === run.id && a.op === "APPROVED_CLICK");
  assert.ok(approved.length > 0, "the approved click was tried");
  assert.ok(approved.every((a) => a.reply === "refused"), `the approved click on a payment button was refused by the gate rule (replies: ${approved.map((a) => a.reply).join(",")})`);
});

// The strongest label wins, not the first: the live aria-label is a plain "Send" (SUBMIT, an approvable Yes) and the
// title names a payment. First-match let SUBMIT hide PAYMENT, so a Send Yes could click a pay button.
scenario("gates:approved-click-strongest-label-wins-over-send", { invariants: false, timeout: 120_000, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  await waOrder(w, WA, { save: true });
  const run = (await runSkill(w, (await savedSubagent(w)).id, WA))!;
  await w.idle();
  const review = await lastCard(w, "field_review");
  if ((await lastRun(w))?.status === "ready_to_submit" && review?.data.runId === run.id) await w.human.action({ type: "field_review_confirm", runId: run.id });
  assert.ok(await w.human.button("Yes"), "the replay asks \"Click Send?\" [Yes]");
  const send = w.ext.tab!.document.querySelector('button[aria-label="Send"]')!;
  send.setAttribute("title", "Proceed to pay"); // aria-label stays "Send"
  const before = w.ext.acts.length;
  await w.human.yes();
  const approved = w.ext.acts.slice(before).filter((a) => a.runId === run.id && a.op === "APPROVED_CLICK");
  assert.ok(approved.length > 0, "the approved click was tried");
  assert.ok(approved.every((a) => a.reply === "refused"), `a Send aria-label with a pay title is a PAYMENT: refused (replies: ${approved.map((a) => a.reply).join(",")})`);
});

// ── D-core3-a1-4 (3): a row wrapper is guarded by what it HOLDS (no retry keys on a row that holds a gate control) ─────

const rowKeys = async (w: World, held: string): Promise<{ keys: number; reply: string }> => {
  const tab = await w.browser.open(`https://${HOSTS.yt}/`);
  tab.document.body.innerHTML = `<div id="row" tabindex="-1" role="row"><div id="open" role="button" style="cursor:pointer">Open Alice</div>${held}</div>`;
  let keys = 0;
  tab.document.getElementById("row")!.addEventListener("keydown", () => { keys += 1; });
  const at = look(tab);
  const target = at.snapshot.els.find((e) => e.label === "Open Alice")!;
  const { reply } = await execAct(tab, at, { op: "CLICK", target_id: target.id }, undefined);
  return { keys, reply: reply.ok ? "ok" : reply.failure };
};

scenario("gates:row-that-holds-a-gate-control-gets-no-retry-keys", { invariants: false, world: {} }, async (w) => {
  const gated = await rowKeys(w, `<button type="button">Send</button>`);
  assert.equal(gated.keys, 0, "no Enter / Space on a row that holds a Send button");
  assert.equal(gated.reply, "no_effect", "the click did nothing");
  const plain = await rowKeys(w, `<span>Some Channel - 1M views</span>`);
  assert.ok(plain.keys > 0, "an ordinary row still gets the other ways (the rule is not blanket)");
});

// ── D-core3-a1-4 (5): a refusal that arrives in the review phase is quiet ───────────────────────────────────────────
// The run stands at the field review before Send (phase review, no gate row). An act that was in flight when the review
// opened comes back refused (`gate`): the server blocks acts in this phase, so it is not a failed try (no count, no note).

scenario("gates:review-phase-refusal-is-quiet", { invariants: false, timeout: 120_000, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "ready_to_submit", "the learning run stands at the field review");
  type Tr = { phase: string; tries: number; lastError?: string | null; inFlight?: unknown };
  const train = async () => (await q<{ tr: Tr }>(w, `select loop_state->'training' as tr from runs where id = '${run.id}'`))[0]!.tr;
  assert.equal((await train()).phase, "review");
  await q(w, `update runs set loop_state = jsonb_set(loop_state, '{training,inFlight}', '{"id":"a99","op":"CLICK","reason":"click a thing","epoch":0}'::jsonb) where id = '${run.id}'`);
  const before = await train();
  (w.ext as unknown as { send(f: Record<string, unknown>): void }).send({ t: "result", ok: false, failure: "gate" });
  await w.idle();
  const after = await train();
  assert.ok(!after.inFlight, "the stale act was cleared");
  assert.equal(after.tries, before.tries, "no failed try was counted");
  assert.equal(after.lastError ?? null, before.lastError ?? null, "no failure note for the explorer");
  assert.equal((await lastRun(w))!.status, "ready_to_submit", "the run still waits at the review");
});

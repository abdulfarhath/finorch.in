/**
 * CORE3 lane A1 (plan rows 1 and 13): a gate is decided by what a control IS (its role and its own short label), never
 * by a word in the content around it. Trace of run 01a24e17: the YouTube result "Harry Styles - Sign of the Times
 * (Official Video)" matched the DSC word rule, so the click was refused and the run became a human step.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { lastRun, runSkill, savedSubagent, ytOrder } from "../harness/flows";
import { q } from "../harness/checks";
import { scenario } from "../harness/scenario";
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

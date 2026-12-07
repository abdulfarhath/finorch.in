/**
 * CORE3 lane A1 (plan rows 1 and 13): a gate is decided by what a control IS (its role and its own short label), never
 * by a word in the content around it. Trace of run 01a24e17: the YouTube result "Harry Styles - Sign of the Times
 * (Official Video)" matched the DSC word rule, so the click was refused and the run became a human step.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { lastRun, ytOrder } from "../harness/flows";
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

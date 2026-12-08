/**
 * Feature #8 fix6 (M-2): a download button usually does NOT change the page. The file the site downloads while an act is in
 * flight is that act's effect. Rows (each fails without its fix, proof in the lane report):
 *   - download-click-is-a-step: training; a click that only starts a download is saved as its own step with `saves_file`;
 *     the next act gets a new step id; the recipe has `saves_file` on the click step only.
 *   - failed-act-detaches-file: an act that fails for another reason with a download tagged to it leaves that file with no
 *     step and no slot; no later step gets `saves_file`.
 *   - replay-download-step-waits-for-file: replay of a step with `saves_file` passes when its file arrives and does NOT
 *     pass silently when it never does.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { extensionSessions, listStoredFiles, loadVerifiedSkill, rules, sql, uuidv7, withUser, workSessions, putTaskState } from "@orchesh/db";
import { POST as downloadRoute } from "@/app/api/extension/runs/[runId]/evidence/download/route";
import { appDb } from "@/lib/db";
import { sha256Hex } from "@/lib/device";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { eq } from "@orchesh/db";
import { runById, runSkill, savedSubagent } from "../harness/flows";
import { did, viewOf } from "../harness/explorer-policy";
import { sleepReal } from "../harness/clock";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const HOST = "dl.test";
const PDF = Buffer.from("%PDF-1.4\n% fix6 bench file\n%%EOF\n");
const PAGE = `<!doctype html><html><head><title>Statements</title></head><body><main><h1>Statements</h1>
<button id="dl" data-download="gstr2b.pdf">Download statement</button>
<button id="bad" disabled data-download="bad.pdf">Download broken</button>
<button id="nt" onclick="document.getElementById('n').textContent='Notes shown'">Open notes</button>
<p id="n">No notes</p>
<button id="flt">Apply filter</button>
<button id="rp" data-download="report.pdf">Download report</button></main></body></html>`;

/** The extension's POST for one downloaded file with a device token of the bench user. */
async function postDownload(w: World, runId: string, stepId: string): Promise<number> {
  const token = `bench-click-token-${uuidv7()}`;
  await w.db.owner.insert(extensionSessions).values({ id: uuidv7(), userId: w.user.id, deviceLabel: "bench", extVersion: "99.0.0", tokenHash: sha256Hex(token) });
  const res = await downloadRoute(new Request(`http://bench.test/api/extension/runs/${runId}/evidence/download`, {
    method: "POST",
    headers: {
      origin: process.env.EXTENSION_ORIGIN!, authorization: `Bearer ${token}`, "content-type": "application/pdf", "content-length": String(PDF.length),
      "x-download-type": "pdf", "x-file-name": encodeURIComponent("Statement.pdf"), "x-step-id": stepId,
    },
    body: new Uint8Array(PDF),
  }), { params: Promise.resolve({ runId }) });
  return res.status;
}

/** The step id the act in flight was sent with (what the extension tags a download with: `lastStep`). */
const sentStepId = (w: World): string | undefined => {
  const f = [...w.ext.framesIn].reverse().find((x) => x.frame.t === "do");
  return (f?.raw as { step_id?: string } | undefined)?.step_id;
};

/** The site's download: a click on a `data-download` button starts it; the file reaches the server a moment later (`late`). */
function downloadOnClick(w: World, o: { late?: boolean } = {}): void {
  w.ext.afterClick = async (runId, el) => {
    if (!el.getAttribute("data-download")) return;
    const id = sentStepId(w);
    if (!id) return;
    const post = async () => { await postDownload(w, runId, id); };
    if (o.late) void sleepReal(120).then(post);
    else await post();
  };
}

/** The chat start of a training run on dl.test, driven by a scripted explorer: `acts` = the buttons to click, in order, then DONE. */
async function train(w: World, acts: RegExp[], beforeAct?: { at: number; run: () => Promise<void> }): Promise<string> {
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: HOST, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  w.browser.serve(HOST, () => ({ html: PAGE }));
  let n = 0;
  let hooked = false;
  w.model.use({
    explore_act: async (req) => {
      if (beforeAct && n === beforeAct.at && !hooked) { hooked = true; await beforeAct.run(); }
      const v = viewOf(req);
      if (v.noPage) return { op: "OPEN", url: `https://${HOST}/`, reason: "open the page" };
      const re = acts[n];
      const b = re && v.rows.find((r) => r.role === "button" && re.test(r.label ?? ""));
      if (re && b && !did(v, new RegExp(`press ${(b.label ?? "").replace(/[^a-z ]/gi, ".")}`, "i"))) { n += 1; return { op: "CLICK", target_id: b.id, reason: `press ${b.label}`.slice(0, 80) }; }
      if (re && !b) { n += 1; return { op: "DONE", reason: "done" }; }
      return { op: "DONE", reason: "done" };
    },
  });
  await w.human.newChat();
  const chatId = w.human.chatId!;
  const runId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
    const goal = "get the statement on dl.test";
    const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal, startUrl: `https://${HOST}/` });
    await putTaskState(tx, { userId: w.user.id, chatId, runId, goal, site: HOST, status: "open" });
    return runId;
  }));
  await w.ext.start({ run_id: runId, mode: "training", title: "get the statement", start_url: `https://${HOST}/` } as never);
  await w.idle();
  return runId;
}

const filesOf = (w: World, runId: string) => w.as(() => withUser(appDb(), w.user.id, (tx) => listStoredFiles(tx, { runId })));

/** [Save] on the result card, then the saved skill's recipe. */
async function savedRecipe(w: World) {
  await w.human.save("get the statement");
  const sub = await savedSubagent(w);
  const [k] = (await w.db.owner.execute(sql`select id from skills where subagent_id = ${sub.id} order by version desc limit 1`)).rows as { id: string }[];
  return { sub, recipe: (await w.as(() => withUser(appDb(), w.user.id, (tx) => loadVerifiedSkill(tx, k!.id)))).recipe };
}

scenario("downloads:download-click-is-a-step", { invariants: false }, async (w) => {
  downloadOnClick(w, { late: true });
  const runId = await train(w, [/^Download statement$/, /^Open notes$/]);
  const run = (await runById(w, runId))!;
  const steps = run.loopState.training!.steps;
  assert.deepEqual(steps.map((s) => [s.id, s.target?.label[0]]), [["s01", "Download statement"], ["s02", "Open notes"]], `the download click is its own saved step; the next act has a new id (${run.status})`);
  const files = await filesOf(w, runId);
  assert.deepEqual(files.map((f) => [f.stepId, f.slot]), [["s01", "file.download_statement"]], "the file is tagged with the download click's step");
  const { recipe } = await savedRecipe(w);
  assert.deepEqual(recipe.steps.filter((s) => s.saves_file).map((s) => [s.id, s.saves_file]), [["s01", "file.download_statement"]], "saves_file is on the click step only");
  assert.deepEqual(recipe.steps.filter((s) => !s.saves_file).map((s) => s.id), ["s02"], "the next step has none");
});

scenario("downloads:failed-act-detaches-file", { invariants: false }, async (w) => {
  downloadOnClick(w); // the disabled button's click fails (no_match) but the site's download was started and tagged with its step
  const runId = await train(w, [/^Download broken$/, /^Open notes$/]);
  const files = await filesOf(w, runId);
  assert.ok(files.length > 0, "a file arrived with the failed act");
  assert.deepEqual(files.map((f) => [f.stepId, f.slot]), files.map(() => [null, null]), "the failed act's file has no step and no slot");
  const run = (await runById(w, runId))!;
  assert.ok(run.loopState.training!.steps.some((s) => s.target?.label[0] === "Open notes"), "the next act was saved");
  const { recipe } = await savedRecipe(w);
  assert.deepEqual(recipe.steps.filter((s) => s.saves_file), [], "no step gets saves_file");
});

scenario("downloads:replay-download-step-waits-for-file", { invariants: false }, async (w) => {
  downloadOnClick(w, { late: true });
  const runId = await train(w, [/^Download statement$/, /^Open notes$/]);
  assert.equal((await filesOf(w, runId)).length, 1);
  const { sub, recipe } = await savedRecipe(w);
  assert.equal(recipe.steps.find((s) => s.id === "s01")?.saves_file, "file.download_statement");
  // The file arrives for the step: the replay passes it and finishes.
  downloadOnClick(w);
  const ok = (await runSkill(w, sub.id, "get the statement"))!;
  await w.idle();
  assert.equal((await runById(w, ok.id))?.status, "done", "the file arrived: the step passed and the run finished");
  assert.equal((await filesOf(w, ok.id)).filter((f) => f.stepId === "s01").length, 1, "the file is stored for the step of the replay");
  // The file never arrives: the step does not pass on a page that did not change.
  w.ext.afterClick = async () => undefined;
  const bad = (await runSkill(w, sub.id, "get the statement"))!;
  await w.idle();
  const after = (await runById(w, bad.id))!;
  assert.notEqual(after.status, "done", `no file: the run is not done (${after.status})`);
  const rows = (await w.db.owner.execute(sql`select step_id, ok from run_steps where run_id = ${bad.id} order by step_id`)).rows as { step_id: string; ok: boolean }[];
  assert.ok(!rows.some((r) => r.step_id === "s01" && r.ok), "the download step was not recorded as passed");
});

// fix7 (MED-1): a file that arrives AFTER its act was failed stays tagged with the same step id. A later, unrelated click that
// shows no effect must not pass on it (no false "done"), and must not get saves_file.
scenario("downloads:stale-file-does-not-pass-a-later-click", { invariants: false }, async (w) => {
  // The broken button's click fails after the grace (its step id s01 is reused by the next act). Its file reaches the server
  // after that, tagged s01 and filed in a slot (as an upload of a still-open act would have been); only then the explorer picks
  // the next act (a click that changes nothing).
  w.ext.afterClick = async (runId, el) => {
    if (el.getAttribute("data-download") !== "bad.pdf") return;
    void sleepReal(900).then(async () => {
      await postDownload(w, runId, "s01");
      await w.db.owner.execute(sql`update stored_files set slot = 'file.stale_report' where run_id = ${runId} and step_id = 's01'`);
    });
  };
  const runId = await train(w, [/^Download broken$/, /^Apply filter$/], { at: 1, run: () => sleepReal(2200) });
  const run = (await runById(w, runId))!;
  assert.ok(!run.loopState.training!.steps.some((s) => s.target?.label[0] === "Apply filter"), "the no-effect click was not saved as done on a stale file");
  assert.ok(!(await filesOf(w, runId)).some((f) => f.stepId && f.slot), "the stale file is not tagged to a step");
});

// fix7 (MED-1 c): the file arrives but the page shows a NEW error: the click did not work; the file does not override it.
scenario("downloads:download-click-with-field-error-fails", { invariants: false }, async (w) => {
  downloadOnClick(w);
  // the site shows an error the snapshot cannot (a toast outside it): the extension's own check reports it for this click
  w.ext.patchCheck = (c, el) => { if (el?.getAttribute("data-download") === "report.pdf") c.new_error = true; };
  const runId = await train(w, [/^Download report$/, /^Open notes$/]);
  const run = (await runById(w, runId))!;
  assert.ok(!run.loopState.training!.steps.some((s) => s.target?.label[0] === "Download report"), "a download click that shows a new page error is not saved as done");
  assert.ok(!(await filesOf(w, runId)).some((f) => f.stepId && f.slot), "no file stays tagged to a step");
});

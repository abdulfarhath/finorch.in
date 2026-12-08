/**
 * Feature #8 (a), server side of DOWNLOADS (8 Dec 2026): the file a run's step downloaded is stored per user, linked to its
 * run and step, with a slot; the AI is told names only (R2). The extension is not in this bench: its part is one POST to
 * /api/extension/runs/:runId/evidence/download with the device's token, made here with a Request (as controller.bench).
 * Rows: download-captured-and-linked-to-run, ai-never-sees-file-bytes. Each fails without its fix (proof in the report).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { extensionSessions, listStoredFiles, updateTraining, loadVerifiedSkill, sql, storedFileForRead, uuidv7, withUser } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { POST as downloadRoute } from "@/app/api/extension/runs/[runId]/evidence/download/route";
import { appDb } from "@/lib/db";
import { sha256Hex } from "@/lib/device";
import { SIM } from "../../../../simulator/src/pages";
import { savedSubagent, lastRun, runSkill } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const VALUES = {
  "session.username": { value: SIM.username, label: "Username" },
  "session.legal_name": { value: "Fakecorp Testing", label: "Legal name of the business" },
  "session.pan": { value: "ABCPE1234F", label: "PAN" },
  "session.state": { value: "Karnataka", label: "State" },
  "session.address_line": { value: "1 Test Street", label: "Building and street" },
  "session.city": { value: "Testcity", label: "City" },
  "session.pin": { value: "560001", label: "PIN code" },
  "session.email": { value: "owner@bench.test", label: "Email address" },
  "session.mobile": { value: "9876543210", label: "Mobile number" },
};
const CANARY = "CANARY-FILE-BYTES-7f3a9c";
const FILE_NAME = "Challan 2026.pdf";
const BYTES = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.from(`1 0 obj << /Note (${CANARY}) >> endobj\n`), Buffer.from([0, 1, 2, 250, 251, 252])]);

/** The extension's POST for one downloaded file, with a device token of `userId`. */
async function postDownload(w: World, runId: string, userId: string, stepId: string | null, o: { bytes?: Buffer } = {}) {
  const bytes = o.bytes ?? BYTES;
  const token = `bench-dl-token-${uuidv7()}`;
  await w.db.owner.insert(extensionSessions).values({ id: uuidv7(), userId, deviceLabel: "bench", extVersion: "99.0.0", tokenHash: sha256Hex(token) });
  const req = new Request(`http://bench.test/api/extension/runs/${runId}/evidence/download`, {
    method: "POST",
    headers: {
      origin: process.env.EXTENSION_ORIGIN!, authorization: `Bearer ${token}`, "content-type": "application/pdf", "content-length": String(bytes.length),
      "x-download-type": "pdf", "x-file-name": encodeURIComponent(FILE_NAME), ...(stepId ? { "x-step-id": stepId } : {}),
    },
    body: new Uint8Array(bytes),
  });
  return downloadRoute(req, { params: Promise.resolve({ runId }) });
}

/** Login as the lite bench does (code fills the password, the user types the captcha), then the steps go on to the field review. */
async function loginLite(w: World) {
  const pw = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data" && JSON.stringify(c.data).includes("password"));
  if (pw) await w.human.answer({ [((pw.data.items as { key: string }[])[0]!).key]: SIM.password }, { keep: true });
  await w.human.typeInPage("#f_captcha", SIM.captcha);
  await w.human.pressInPage('button[type="submit"]');
  await w.human.pressContinue();
}

const forUser = <T>(w: World, userId: string, fn: Parameters<typeof withUser<T>>[2]) => w.as(() => withUser(appDb(), userId, fn));

scenario("downloads:download-captured-and-linked-to-run", { world: { values: VALUES }, invariants: { secrets: [SIM.password, SIM.captcha, "ABCPE1234F", CANARY] } }, async (w) => {
  await w.human.say("register my business on the portal");
  const run = (await lastRun(w))!;
  const step = run.loopState.training!.steps[0]!; // s01: the step the file came with
  const res = await postDownload(w, run.id, w.user.id, step.id);
  assert.equal(res.status, 201, "the download is kept");

  const files = await forUser(w, w.user.id, (tx) => listStoredFiles(tx, { runId: run.id }));
  assert.equal(files.length, 1, "one stored file of the run");
  const f = files[0]!;
  const sha = createHash("sha256").update(BYTES).digest("hex");
  assert.deepEqual(
    [f.userId, f.runId, f.stepId, f.source, f.name, f.size, f.mime, f.type, f.sha256],
    [w.user.id, run.id, step.id, "download", FILE_NAME, BYTES.length, "application/pdf", "pdf", sha],
  );
  assert.equal(f.slot, "file.username", "slot = the step's target label as a file name (code, nameFrom)");
  assert.ok(f.evidenceId, "linked to its evidence row");
  const row = await forUser(w, w.user.id, (tx) => storedFileForRead(tx, f.id));
  assert.deepEqual(await blobStoreFromEnv().get(row!.s3Key), BYTES, "the blob is readable and byte for byte the file");
  assert.ok(row!.s3Key.startsWith(`u/${w.user.id}/`), "under the user's prefix");

  // Another user sees nothing, and their device cannot add a file to this run.
  const otherId = uuidv7();
  await w.db.owner.execute(sql`insert into users (id, email, name, email_verified, settings) values (${otherId}, ${`other-${otherId}@bench.test`}, 'Other', true, '{}'::jsonb)`);
  assert.deepEqual(await forUser(w, otherId, (tx) => listStoredFiles(tx)), [], "another user lists nothing");
  assert.equal(await forUser(w, otherId, (tx) => storedFileForRead(tx, f.id)), null, "another user cannot read the row");
  assert.equal((await postDownload(w, run.id, otherId, step.id)).status, 404, "another user's device cannot attach a file to this run");
  assert.equal((await forUser(w, w.user.id, (tx) => listStoredFiles(tx))).length, 1);

  // The saved skill carries the slot on that step, so a replay stores the file in the same slot (feature #8 d).
  await loginLite(w);
  await w.human.tick('input[name="confirm"]');
  await w.human.pressInPage('button[type="submit"]');
  await w.human.action({ type: "field_review_confirm", runId: run.id });
  await w.human.save("register on the portal");
  const sub = await savedSubagent(w);
  const [k] = (await w.db.owner.execute(sql`select id from skills where subagent_id = ${sub.id} order by version desc limit 1`)).rows as { id: string }[];
  const recipe = (await forUser(w, w.user.id, (tx) => loadVerifiedSkill(tx, k!.id))).recipe;
  assert.deepEqual(recipe.steps.filter((x) => x.saves_file).map((x) => [x.id, x.saves_file]), [[step.id, "file.username"]], "the saved step names its file slot");

  // A replay of the saved skill: the file of that step is stored under the recipe's slot (not derived again).
  const replay = (await runSkill(w, sub.id, "register my business on the portal"))!;
  assert.equal(replay.mode, "replay");
  assert.equal((await postDownload(w, replay.id, w.user.id, step.id)).status, 201);
  const again = await forUser(w, w.user.id, (tx) => listStoredFiles(tx, { runId: replay.id }));
  assert.deepEqual(again.map((x) => [x.stepId, x.slot, x.source]), [[step.id, "file.username", "download"]], "replay: slot = the recipe step's saves_file");
});

scenario("downloads:ai-never-sees-file-bytes", { world: { values: VALUES }, invariants: { secrets: [SIM.password, SIM.captcha, "ABCPE1234F", CANARY] } }, async (w) => {
  await w.human.say("register my business on the portal");
  const run = (await lastRun(w))!;
  const stepId = run.loopState.training!.steps[0]!.id;
  assert.equal((await postDownload(w, run.id, w.user.id, stepId)).status, 201);
  await loginLite(w); // the explorer is asked again after the login: it reads the file line
  const text = w.model.log.map((r) => r.text).join("\n");
  const sha = createHash("sha256").update(BYTES).digest("hex");
  assert.ok(w.model.byTool("explore_act").length > 1, "the explorer was asked after the download");
  for (const secret of [CANARY, BYTES.toString("base64"), BYTES.toString("hex"), sha, BYTES.toString("latin1").slice(0, 12) + "1 0 obj"]) {
    assert.ok(!text.includes(secret), `no model request holds the file's content or hash (${secret.slice(0, 16)}…)`);
  }
  assert.match(text, /Challan #\.pdf \(PDF\) saved as file\.username for step 1\./, "the explorer is told the file's slot, type and step: names only");
  assert.ok(!text.includes("Challan 2026"), "the digit part of the site's file name is masked");
});

// H1 (R2): the slot is built from the control's label; a label that holds a run value must not reach the slot, the AI or the recipe.
scenario("downloads:slot-name-holds-no-value", { world: { values: VALUES }, invariants: { secrets: [SIM.password, SIM.captcha, CANARY] } }, async (w) => {
  await w.human.say("register my business on the portal");
  const run = (await lastRun(w))!;
  const step = run.loopState.training!.steps[0]!;
  // The saved step's control reads "Download <legal name> ABCPE1234F GSTR-2B": two run values and a digit word.
  const label = "Download Fakecorp Testing ABCPE1234F GSTR-2B return";
  await forUser(w, w.user.id, (tx) => updateTraining(tx, run.id, (tr) => { tr.steps[0]!.target!.label = [label]; }));
  assert.equal((await postDownload(w, run.id, w.user.id, step.id)).status, 201);
  const f = (await forUser(w, w.user.id, (tx) => listStoredFiles(tx, { runId: run.id })))[0]!;
  assert.equal(f.slot, "file.download_gstr_2b_return", "the slot keeps only the words that hold no value and no identifier (3+ digits); the form name GSTR-2B stays");
  for (const part of ["fakecorp", "testing", "abcpe", "1234"]) assert.ok(!f.slot!.includes(part), `slot has no part of the value: ${part}`);
  // Nothing safe left: the code's own number.
  await forUser(w, w.user.id, (tx) => updateTraining(tx, run.id, (tr) => { tr.steps[0]!.target!.label = ["ABCPE1234F Fakecorp Testing"]; }));
  assert.equal((await postDownload(w, run.id, w.user.id, step.id)).status, 201);
  const slots = (await forUser(w, w.user.id, (tx) => listStoredFiles(tx, { runId: run.id }))).map((x) => x.slot);
  assert.ok(slots.includes("file.download_1"), `fallback file.download_<n>: ${slots.join(",")}`);
  // The explorer is asked again and reads the file lines; the saved recipe carries the slot.
  await forUser(w, w.user.id, (tx) => updateTraining(tx, run.id, (tr) => { tr.steps[0]!.target!.label = [label]; }));
  await loginLite(w);
  const own = w.model.log.map((r) => r.text).filter((t) => t.includes("saved as file.")).join("\n");
  assert.ok(own.length > 0, "the explorer read the file line");
  assert.ok(!/Fakecorp|ABCPE|1234/.test(own.replace(/GSTR/g, "")), "the file lines hold no value");
  await w.human.tick('input[name="confirm"]');
  await w.human.pressInPage('button[type="submit"]');
  await w.human.action({ type: "field_review_confirm", runId: run.id });
  await w.human.save("register on the portal");
  const sub = await savedSubagent(w);
  const [k] = (await w.db.owner.execute(sql`select id from skills where subagent_id = ${sub.id} order by version desc limit 1`)).rows as { id: string }[];
  const recipe = (await forUser(w, w.user.id, (tx) => loadVerifiedSkill(tx, k!.id))).recipe;
  const saved = recipe.steps.filter((x) => x.saves_file).map((x) => x.saves_file!);
  assert.ok(saved.length > 0, "the recipe saves a file slot");
  for (const slot of saved) assert.ok(!/fakecorp|testing|abcpe|1234/.test(slot), `saves_file holds no value: ${slot}`);
});

/**
 * Feature #8 (c)+(d) bench: UPLOAD from stored files, and file slots in saved skills.
 *   - upload-sets-file-by-code: a replay's UPLOAD `do` frame carries only the slot name; the fake extension fetches the
 *     bytes from the real files route and sets them on the input; no model request holds the bytes (R2).
 *   - replay-uses-file-slot: a skill whose step A saves_file `file.gstr2b` and step B uploads it. THIS run's download
 *     wins over an older file in the slot; with only the older file it is used; with none the run asks the owner.
 *   - upload-picked-file: the owner picks a stored file for the slot (copied under the run); a later delete of the
 *     original does not break the run.
 *   - upload-other-users-file-refused: another user's file in the slot is never found (RLS), the route answers 404.
 *   - explorer-lists-slot-names: the explorer's file list names slots, never bytes.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  approveAndSign, extensionSessions, insertStoredFile, putRunValue, putTaskState, rules, runs, softDeleteStoredFile, storedFiles, subagents, transition, users, uuidv7, withUser, workSessions, writeSkillVersion,
} from "@orchesh/db";
import type { Recipe, RecipeStep } from "@orchesh/shared";
import { blobStoreFromEnv } from "@orchesh/vault";
import { and, eq } from "drizzle-orm";
import { GET as fileRoute } from "@/app/api/extension/runs/[runId]/files/[docKey]/route";
import { POST as pickRoute } from "@/app/api/runs/[id]/pick-file/route";
import { appDb } from "@/lib/db";
import { sha256Hex } from "@/lib/device";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { did, viewOf } from "../harness/explorer-policy";
import { lastRun, runSkill } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const HOST = "files.test";
const SLOT = "file.gstr2b";
const PDF = (marker: string) => Buffer.from(`%PDF-1.4\n% ${marker}\n%%EOF\n`);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const OLD = PDF("OLD-FILE-CONTENT-QQ1");
const NEW = PDF("NEW-FILE-CONTENT-ZZ9");
const LATER = PDF("LATER-FILE-CONTENT-KK3");
const PAGE = `<!doctype html><html><head><title>Statements</title></head><body><h1 id="title">Statements</h1>
<button id="dl" data-download="gstr2b.pdf" onclick="document.getElementById('st').textContent='Statement ready'">Download statement</button>
<p id="st">Not ready</p>
<label for="r">Reference</label><input type="text" id="r" name="ref">
<label for="f">Statement file</label><input type="file" id="f" name="statement">
<script>document.getElementById('f').addEventListener('change',function(e){__fixture.log('uploaded',{n:e.target.files.length});document.getElementById('st').textContent='File received';});</script>
</body></html>`;

const step = (id: string, op: "CLICK" | "UPLOAD", label: string, role: string, more: Partial<RecipeStep> = {}): RecipeStep => ({
  id, intent: `${op.toLowerCase()} ${label}`.slice(0, 80), page: "p1", op, target: { role, label: [label] }, expect: {}, ...more,
});

/** A signed, live skill on files.test and the start page, a training run that wrote it. */
async function setup(w: World, steps: RecipeStep[], fieldmap: Record<string, unknown> = {}): Promise<string> {
  w.browser.serve(HOST, () => ({ html: PAGE }));
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: HOST, action: "*", verdict: "allow", excerpts: ["Bench: test site."], approvedBy: w.user.id, approvedAt: new Date() });
  const recipe: Recipe = { name: "Statement", domains: [HOST], steps, questions: [] };
  return withUser(appDb(), w.user.id, async (tx) => {
    const [sub] = await tx.insert(subagents).values({ userId: w.user.id, agentId: w.agents.gst, name: "statement", slug: "statement", keywords: ["statement"], examples: ["upload the statement"] }).returning({ id: subagents.id });
    const v = await writeSkillVersion(tx, { userId: w.user.id, subagentId: sub!.id, files: { "recipe.json": recipe, "fieldmap.json": fieldmap, "gates.json": [] } });
    await approveAndSign(tx, { skillId: v.id, userId: w.user.id });
    const session = await userSession(tx, w.user.id);
    const [tr] = await tx.insert(runs).values({ userId: w.user.id, sessionId: session.id, skillId: v.id, goal: "upload the statement", mode: "training", loopState: { training: { startUrl: `https://${HOST}/` } } as never }).returning({ id: runs.id });
    await transition(tx, tr!.id, "running");
    await transition(tx, tr!.id, "done");
    return sub!.id;
  });
}

/** One stored file in the slot (blob put + row), as a download of the run `runId` (or of an earlier run: null) would leave it. */
async function store(w: World, o: { runId: string | null; bytes: Buffer; name?: string; slot?: string; source?: "download" | "picked"; userId?: string }): Promise<string> {
  const userId = o.userId ?? w.user.id;
  const key = `u/${userId}/r/${o.runId ?? "old"}/d/${randomUUID()}/f.pdf`;
  await blobStoreFromEnv().put(key, o.bytes, "application/pdf");
  return withUser(appDb(), userId, (tx) => insertStoredFile(tx, {
    userId, runId: o.runId, stepId: null, slot: o.slot ?? SLOT, source: o.source ?? "download", name: o.name ?? "gstr2b.pdf", size: o.bytes.length,
    mime: "application/pdf", type: "pdf", sha256: sha(o.bytes), s3Key: key,
  }));
}

/** The fake extension fetches an UPLOAD file from the REAL route with its device token. */
async function wireExtension(w: World): Promise<void> {
  const token = `bench-up-token-${randomUUID()}`;
  await w.db.owner.insert(extensionSessions).values({ id: uuidv7(), userId: w.user.id, deviceLabel: "bench", extVersion: "99.0.0", tokenHash: sha256Hex(token) });
  w.ext.fetchFile = async (runId, key) => {
    const res = await fileRoute(new Request(`http://bench.test/api/extension/runs/${runId}/files/${key}`, { headers: { origin: process.env.EXTENSION_ORIGIN!, authorization: `Bearer ${token}` } }), { params: Promise.resolve({ runId, docKey: key }) });
    if (res.status !== 200) return undefined;
    return { name: `${key.slice(5)}.pdf`, mime: res.headers.get("content-type")!, bytes: Buffer.from(await res.arrayBuffer()) };
  };
}

/** Simulates the site's download: a click on a `data-download` button stores the file for the running run (as the extension's catch does). */
function downloadOnClick(w: World, bytes: Buffer, newerElsewhere?: Buffer): void {
  w.ext.afterClick = async (runId, el) => {
    if (!el.getAttribute("data-download")) return;
    await store(w, { runId, bytes, name: el.getAttribute("data-download")! });
    // another run (or a manual upload) leaves a NEWER file in the same slot meanwhile: the slot's newest is not this run's
    if (newerElsewhere) await store(w, { runId: null, bytes: newerElsewhere });
  };
}

const frames = (w: World, op: string) => w.ext.framesIn.filter((f) => f.frame.t === "do" && f.frame.act.op === op);
const everyRequest = (w: World) => w.model.log.map((r) => r.text).join("\n");
const status = async (w: World) => (await lastRun(w))!.status;

const UPLOAD_STEP = step("s02", "UPLOAD", "Statement file", "file", { file: SLOT });
const DL_STEP = step("s01", "CLICK", "Download statement", "button", { saves_file: SLOT });

scenario("downloads-up:upload-sets-file-by-code", { invariants: false }, async (w) => {
  const sub = await setup(w, [step("s01", "UPLOAD", "Statement file", "file", { file: SLOT })]);
  // H2: no "newest in the slot" fallback, so the file is the owner's own upload for this work (a session file).
  const { putSessionBytes } = await import("@/lib/sessions-api");
  await withUser(appDb(), w.user.id, async (tx) => putSessionBytes(tx, { id: w.user.id }, { sessionId: (await userSession(tx, w.user.id)).id, name: SLOT, fileName: "mine.pdf", mime: "application/pdf", bytes: NEW }));
  await wireExtension(w);
  const run = await runSkill(w, sub, "upload the statement");
  await w.idle();
  assert.equal(await status(w), "done", `the replay finished (run ${run?.id})`);
  const sent = frames(w, "UPLOAD");
  assert.equal(sent.length, 1, "one UPLOAD frame");
  const wire = JSON.stringify(sent[0]!.raw);
  assert.equal((sent[0]!.frame as { act: { file?: unknown } }).act.file, SLOT, "the frame names the slot only");
  assert.ok(!wire.includes(NEW.toString("base64")) && !wire.includes("NEW-FILE-CONTENT") && !/b64/.test(wire), "no bytes in the do frame");
  assert.equal(w.ext.uploads.length, 1, "the page received one file");
  assert.equal(w.ext.uploads[0]!.sha256, sha(NEW), "the page got exactly the stored bytes (fetched by code from the route)");
  assert.ok(w.browser.events.some((e) => e.kind === "uploaded"), "the input's change event fired");
  const all = everyRequest(w);
  assert.ok(!all.includes("NEW-FILE-CONTENT") && !all.includes(NEW.toString("base64")) && !all.includes(sha(NEW)), "no model request holds the file bytes or hash");
});

scenario("downloads-up:replay-uses-file-slot", { invariants: false }, async (w) => {
  // THIS run's download (step s01) beats the older file in the slot; nothing is asked at the start (s01 makes the file).
  const sub = await setup(w, [DL_STEP, UPLOAD_STEP]);
  await store(w, { runId: null, bytes: OLD });
  await wireExtension(w);
  downloadOnClick(w, NEW, LATER);
  await runSkill(w, sub, "upload the statement");
  await w.idle();
  assert.equal(await status(w), "done", "the replay finished");
  assert.deepEqual(w.ext.uploads.map((u) => u.sha256), [sha(NEW)], "the upload used THIS run's file, not the older one nor the newest one in the slot");
});

// H2: was `replay-uses-older-file-without-download` (an older file of ANOTHER run was uploaded with no prompt). Changed
// on purpose: another run's file (maybe another client's) is never used without the owner.
scenario("downloads-up:replay-never-uses-another-runs-file", { invariants: false }, async (w) => {
  const sub = await setup(w, [DL_STEP, UPLOAD_STEP]);
  await store(w, { runId: null, bytes: OLD });
  await wireExtension(w); // no download happens in this run
  await runSkill(w, sub, "upload the statement");
  await w.idle();
  assert.equal(w.ext.uploads.length, 0, "the older file of another run was not uploaded");
  assert.equal(frames(w, "UPLOAD").length, 0, "no UPLOAD act was sent");
  assert.equal(await status(w), "waiting_human", "the run asks the owner");
  const card = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data");
  assert.ok(card && JSON.stringify(card.data).includes(SLOT), "a missing_data card names the file slot");
});

scenario("downloads-up:download-failed-then-upload-asks", { invariants: false }, async (w) => {
  // The skill saves the file at s01 and uploads it at s02. s01's click happens but the file never arrives; another
  // file sits in the slot (older run). The UPLOAD step must ask, not fail as unavailable and not use the other file.
  const sub = await setup(w, [DL_STEP, UPLOAD_STEP]);
  await store(w, { runId: null, bytes: OLD });
  await wireExtension(w);
  w.ext.afterClick = async () => undefined; // the click works, the download is never captured
  await runSkill(w, sub, "upload the statement");
  await w.idle();
  assert.equal(w.ext.uploads.length, 0, "no file was uploaded");
  assert.equal(frames(w, "UPLOAD").length, 0, "the UPLOAD act was never sent");
  assert.equal(await status(w), "waiting_human", "the run asks instead of failing");
  const card = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data");
  assert.ok(card && JSON.stringify(card.data).includes(SLOT), "the card asks for the file slot");
});

scenario("downloads-up:replay-no-file-asks-the-owner", { invariants: false }, async (w) => {
  const sub = await setup(w, [DL_STEP, UPLOAD_STEP]);
  await wireExtension(w);
  await runSkill(w, sub, "upload the statement");
  await w.idle();
  assert.equal(w.ext.uploads.length, 0, "nothing was uploaded");
  assert.equal(frames(w, "UPLOAD").length, 0, "the UPLOAD act was never sent");
  assert.equal(await status(w), "waiting_human", "the run waits for the owner");
  const card = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data");
  assert.ok(card, "a missing_data card asks for the file");
  assert.ok(JSON.stringify(card!.data).includes(SLOT), "the card names the file slot");
});

scenario("downloads-up:replay-asks-only-what-is-missing", { invariants: false }, async (w) => {
  // The first step lacks a value: the card lists it. The file slot step s03 uploads is made by s02, so it is not asked.
  const ref = step("s01", "CLICK", "Reference", "textbox", { op: "TYPE", value: "session.ref" });
  const sub = await setup(w, [ref, { ...DL_STEP, id: "s02" }, { ...UPLOAD_STEP, id: "s03" }], { "session.ref": { label: "Reference", role: "textbox", required: true } });
  await wireExtension(w);
  await runSkill(w, sub, "upload the statement");
  await w.idle();
  assert.equal(await status(w), "waiting_human");
  const card = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data");
  assert.ok(card, "a missing_data card asks");
  const text = JSON.stringify(card!.data);
  assert.ok(text.includes("session.ref"), "the missing value is asked");
  assert.ok(!text.includes(SLOT), `the file a later step downloads is not asked: ${text.slice(0, 300)}`);
});

scenario("downloads-up:upload-picked-file", { invariants: false }, async (w) => {
  // The run asks (no file); the owner picks a stored file of ANOTHER slot; it is copied under the run; deleting the
  // original afterwards does not break the run.
  const sub = await setup(w, [DL_STEP, UPLOAD_STEP]);
  await wireExtension(w);
  await runSkill(w, sub, "upload the statement");
  await w.idle();
  assert.equal(await status(w), "waiting_human");
  const run = (await lastRun(w))!;
  const original = await store(w, { runId: null, bytes: NEW, slot: "file.other", name: "picked.pdf" });
  const pick = (id: string, fileId: string, slot = SLOT) => w.as(() => pickRoute(new Request(`http://bench.test/api/runs/${id}/pick-file`, {
    method: "POST", headers: { "content-type": "application/json", origin: "http://bench.test" }, body: JSON.stringify({ slot, file_id: fileId }),
  }), { params: Promise.resolve({ id }) }));
  const bad = await pick(run.id, randomUUID());
  assert.equal(bad.status, 404, "an unknown file is refused");
  // Round 6 M1: a slot this run does not use is refused (a pick never adds arbitrary slot names to the listing).
  const unused = await pick(run.id, original, "file.not_in_this_skill");
  assert.equal(unused.status, 404, "a slot the run does not use is refused");
  const ok = await pick(run.id, original);
  assert.equal(ok.status, 200, await ok.clone().text());
  await withUser(appDb(), w.user.id, (tx) => softDeleteStoredFile(tx, original)); // the original is deleted at once
  await w.idle();
  assert.equal(await status(w), "done", "the run went on after the pick");
  assert.deepEqual(w.ext.uploads.map((u) => u.sha256), [sha(NEW)], "the picked copy was uploaded");
  const rows = await w.db.owner.select().from(storedFiles).where(and(eq(storedFiles.runId, run.id), eq(storedFiles.source, "picked")));
  assert.equal(rows.length, 1, "one picked row of this run");
  assert.notEqual(rows[0]!.s3Key, (await w.db.owner.select().from(storedFiles).where(eq(storedFiles.id, original)))[0]!.s3Key, "its own blob copy");
});

scenario("downloads-up:upload-other-users-file-refused", { invariants: false }, async (w) => {
  const sub = await setup(w, [UPLOAD_STEP]);
  const other = uuidv7();
  await w.db.owner.insert(users).values({ id: other, email: `other-${other}@bench.test`, name: "Other", emailVerified: true } as never);
  const theirs = await store(w, { runId: null, bytes: OLD, userId: other });
  await wireExtension(w);
  await runSkill(w, sub, "upload the statement");
  await w.idle();
  assert.equal(w.ext.uploads.length, 0, "another user's file in the slot was not uploaded");
  assert.equal(await status(w), "waiting_human", "the run asks instead");
  const run = (await lastRun(w))!;
  const res = await w.as(() => pickRoute(new Request("http://bench.test/x", { method: "POST", headers: { "content-type": "application/json", origin: "http://bench.test" }, body: JSON.stringify({ slot: SLOT, file_id: theirs }) }), { params: Promise.resolve({ id: run.id }) }));
  assert.equal(res.status, 404, "picking another user's file is refused");
});

scenario("downloads-up:explorer-lists-slot-names", { invariants: false }, async (w) => {
  // A learning run is told the slot names (session files + stored slots), never bytes or an unmasked file name.
  const { fileSlotNames } = await import("@/lib/file-slots");
  await store(w, { runId: null, bytes: NEW, name: "GSTR2B_29ABCDE1234F1Z5_042026.pdf" });
  const names = await withUser(appDb(), w.user.id, async (tx) => fileSlotNames(tx, (await userSession(tx, w.user.id)).id));
  assert.deepEqual(names.map((n) => n.name), [SLOT]);
  assert.ok(!names[0]!.label.includes("29ABCDE1234F1Z5"), `the label masks the site's file name: ${names[0]!.label}`);
  assert.ok(!JSON.stringify(names).includes("NEW-FILE-CONTENT"));
});

scenario("downloads-up:slot-resolution-order", { invariants: false }, async (w) => {
  // session file > this run's file > the file picked for this run > none (never another run's file).
  await setup(w, [UPLOAD_STEP]);
  const run = (await w.allRuns())[0]!;
  const { resolveFileSlot } = await import("@/lib/file-slots");
  const { putSessionBytes } = await import("@/lib/sessions-api");
  const pick = (sessionId: string | null = run.sessionId) => withUser(appDb(), w.user.id, (tx) => resolveFileSlot(tx, { runId: run.id, sessionId, slot: SLOT, clientRef: null }));
  assert.equal(await pick(), null, "nothing stored: none");
  await store(w, { runId: null, bytes: OLD });
  assert.equal(await pick(), null, "H2: another run's file in the slot is NOT a resolution (no latest fallback)");
  await store(w, { runId: run.id, bytes: PDF("PICKED-CONTENT"), source: "picked" });
  await store(w, { runId: null, bytes: LATER }); // newer than the picked file, another run's
  assert.deepEqual([(await pick())?.via, (await pick())?.sha256], ["picked", sha(PDF("PICKED-CONTENT"))], "the picked file, not the newest file in the slot");
  await store(w, { runId: run.id, bytes: NEW });
  await store(w, { runId: null, bytes: LATER });
  assert.deepEqual([(await pick())?.via, (await pick())?.sha256], ["run", sha(NEW)], "this run's file beats the picked file");
  const mine = PDF("SESSION-CONTENT");
  await withUser(appDb(), w.user.id, (tx) => putSessionBytes(tx, { id: w.user.id }, { sessionId: run.sessionId, name: SLOT, fileName: "mine.pdf", mime: "application/pdf", bytes: mine }));
  assert.deepEqual([(await pick())?.via, (await pick())?.sha256], ["session", sha(mine)], "the owner's own upload for this work beats every stored file");
  assert.equal((await pick(null))?.via, "run", "without a session the stored files still resolve");
  assert.equal(await withUser(appDb(), w.user.id, (tx) => resolveFileSlot(tx, { runId: run.id, sessionId: null, slot: "file.nothing_here", clientRef: null })), null, "another slot: none");
});

// ── fix1: L1 (same-origin + JSON), L2 (no orphan blob), L3 (sha256 checked), L5 (training run served its in-flight slot only) ──

/** A running training run of the user (no skill) whose act in flight is `inFlight`. */
async function trainingRun(w: World, inFlight?: { op: string; file?: string }): Promise<string> {
  return withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    const [r] = await tx.insert(runs).values({
      userId: w.user.id, sessionId: session.id, goal: "upload", mode: "training",
      loopState: { training: { startUrl: `https://${HOST}/`, steps: [], ...(inFlight ? { inFlight: { id: "a1", reason: "upload", ...inFlight } } : {}) } } as never,
    }).returning({ id: runs.id });
    await transition(tx, r!.id, "running");
    return r!.id;
  });
}
const getFile = async (w: World, runId: string, key: string) => {
  const token = `bench-up-token-${randomUUID()}`;
  await w.db.owner.insert(extensionSessions).values({ id: uuidv7(), userId: w.user.id, deviceLabel: "bench", extVersion: "99.0.0", tokenHash: sha256Hex(token) });
  return fileRoute(new Request(`http://bench.test/api/extension/runs/${runId}/files/${key}`, { headers: { origin: process.env.EXTENSION_ORIGIN!, authorization: `Bearer ${token}` } }), { params: Promise.resolve({ runId, docKey: key }) });
};

scenario("downloads-up:pick-file-same-origin-and-json-only", { invariants: false }, async (w) => {
  // round 6 M1: a pick is only for a slot the run uses: the learning run has an UPLOAD of SLOT in hand.
  const run = await trainingRun(w, { op: "UPLOAD", file: SLOT });
  const fileId = await store(w, { runId: null, bytes: NEW, slot: "file.other" });
  const post = (headers: Record<string, string>) => w.as(() => pickRoute(new Request("http://bench.test/api/runs/x/pick-file", {
    method: "POST", headers, body: JSON.stringify({ slot: SLOT, file_id: fileId }),
  }), { params: Promise.resolve({ id: run }) }));
  assert.equal((await post({ "content-type": "application/json" })).status, 404, "no Origin: refused");
  assert.equal((await post({ "content-type": "application/json", origin: "https://evil.test" })).status, 404, "another origin: refused");
  assert.equal((await post({ "content-type": "application/json", origin: "http://bench.test", "sec-fetch-site": "cross-site" })).status, 404, "cross-site: refused");
  assert.equal((await post({ "content-type": "text/plain", origin: "http://bench.test" })).status, 415, "not JSON: refused");
  assert.equal((await post({ "content-type": "application/json", origin: "http://bench.test" })).status, 200, "same origin + JSON works");
});

scenario("downloads-up:pick-rollback-leaves-no-blob", { invariants: false }, async (w) => {
  // round 6 M1: a pick is only for a slot the run uses: the learning run has an UPLOAD of SLOT in hand.
  const run = await trainingRun(w, { op: "UPLOAD", file: SLOT });
  const fileId = await store(w, { runId: null, bytes: NEW, slot: "file.other" });
  const { pickStoredFile, runUndo } = await import("@/lib/file-slots");
  const keysBefore = (await w.db.owner.select({ k: storedFiles.s3Key }).from(storedFiles)).map((r) => r.k);
  const undo: (() => Promise<void>)[] = [];
  let key = "";
  await assert.rejects(withUser(appDb(), w.user.id, async (tx) => {
    const r = await pickStoredFile(tx, { id: w.user.id }, { runId: run, slot: SLOT, fileId }, undo);
    key = (await tx.select({ k: storedFiles.s3Key }).from(storedFiles).where(eq(storedFiles.id, r.id)))[0]!.k;
    throw new Error("later statement failed: the transaction rolls back");
  }), /rolls back/);
  assert.ok(key.startsWith(`u/${w.user.id}/r/${run}/p/`), "a copy was written");
  assert.deepEqual(await blobStoreFromEnv().get(key).catch(() => null), NEW, "the blob exists until the caller undoes it");
  await runUndo(undo);
  assert.equal(await blobStoreFromEnv().get(key).catch(() => null), null, "no orphan blob after the rollback");
  const rows = await w.db.owner.select({ k: storedFiles.s3Key }).from(storedFiles);
  assert.deepEqual(rows.map((r) => r.k).sort(), keysBefore.sort(), "no row of the rolled-back pick");
});

scenario("downloads-up:file-route-checks-sha256", { invariants: false }, async (w) => {
  const run = await trainingRun(w, { op: "UPLOAD", file: SLOT });
  const id = await store(w, { runId: run, bytes: NEW });
  assert.equal((await getFile(w, run, SLOT)).status, 200, "the right bytes are served");
  const [row] = await w.db.owner.select({ k: storedFiles.s3Key }).from(storedFiles).where(eq(storedFiles.id, id));
  await blobStoreFromEnv().put(row!.k, PDF("SWAPPED-BYTES"), "application/pdf"); // the blob changed behind the row
  assert.equal((await getFile(w, run, SLOT)).status, 404, "bytes that do not match the row's sha256 are never served");
});

scenario("downloads-up:training-run-served-only-its-inflight-slot", { invariants: false }, async (w) => {
  const run = await trainingRun(w, { op: "UPLOAD", file: SLOT });
  await store(w, { runId: run, bytes: NEW });
  await store(w, { runId: run, bytes: LATER, slot: "file.other" });
  assert.equal((await getFile(w, run, SLOT)).status, 200, "the slot of the act in flight is served to a training run");
  assert.equal((await getFile(w, run, "file.other")).status, 404, "another slot of the same run is not");
  const idle = await trainingRun(w);
  await store(w, { runId: idle, bytes: NEW });
  assert.equal((await getFile(w, idle, SLOT)).status, 404, "no UPLOAD in flight: nothing is served");
  const click = await trainingRun(w, { op: "CLICK" });
  await store(w, { runId: click, bytes: NEW });
  assert.equal((await getFile(w, click, SLOT)).status, 404, "a CLICK in flight: nothing is served");
  // another run's file in the slot is never served to this one (H2)
  const lone = await trainingRun(w, { op: "UPLOAD", file: SLOT });
  assert.equal((await getFile(w, lone, SLOT)).status, 404, "a file of another run is not served");
});

// fix5 L-1: a demo step that already carries a valid slot holding a value of the user is re-slotted (not kept as it is).
scenario("downloads-up:demo-reslots-a-slot-that-holds-a-value", { invariants: false }, async (w) => {
  await setup(w, [UPLOAD_STEP]);
  const run = (await w.allRuns())[0]!;
  const { bindLeniently } = await import("@/lib/engine/demo");
  const out = await withUser(appDb(), w.user.id, async (tx) => {
    await putRunValue(tx, { userId: w.user.id, runId: run.id, name: "session.client_name", value: "R. K. Sharma", source: "you", label: "Client" });
    const bad = step("s05", "UPLOAD", "Statement file", "file", { file: "file.download_r_k_sharma_statement" });
    const ok = step("s06", "UPLOAD", "Statement file", "file", { file: "file.gstr2b" });
    return bindLeniently(tx, w.user.id, run.id, [bad, ok]);
  });
  assert.equal(out.steps[0]!.file, "file.statement_file", `re-slotted: ${out.steps[0]!.file}`);
  assert.equal(out.steps[1]!.file, "file.gstr2b", "a safe slot is kept");
});

// fix5 L-3: the explorer is told a session file's label masked like a stored slot's, and without the owner's value.
scenario("downloads-up:session-file-label-is-masked", { invariants: false }, async (w) => {
  const { fileSlotNames } = await import("@/lib/file-slots");
  const { putSessionBytes } = await import("@/lib/sessions-api");
  await setup(w, [UPLOAD_STEP]);
  const run = (await w.allRuns())[0]!;
  const names = await withUser(appDb(), w.user.id, async (tx) => {
    await putRunValue(tx, { userId: w.user.id, runId: run.id, name: "session.client_name", value: "Fakecorp Testing", source: "you", label: "Client" });
    const sessionId = (await userSession(tx, w.user.id)).id;
    await putSessionBytes(tx, { id: w.user.id }, { sessionId, name: "file.gstr2b", fileName: "Fakecorp_Testing_GSTR2B_27ABCDE1234F1Z5.pdf", mime: "application/pdf", bytes: NEW });
    return fileSlotNames(tx, sessionId);
  });
  assert.deepEqual(names.map((n) => n.name), ["file.gstr2b"], "the slot name passes and stays");
  assert.ok(!/fakecorp|testing|27abcde/i.test(names[0]!.label), `no value in the label: ${names[0]!.label}`);
});

// fix5 M-1: the user-wide value check (every hash of the user) is built only when a name needs it, once per call.
scenario("downloads-up:explorer-check-built-lazily", { invariants: false }, async (w) => {
  const { fileSlotNames } = await import("@/lib/file-slots");
  const { anyValueCheck } = await import("@orchesh/db");
  let built = 0;
  const build = (tx: Parameters<typeof anyValueCheck>[0]) => () => { built++; return anyValueCheck(tx, w.user.id); };
  const sid = (tx: Parameters<typeof anyValueCheck>[0]) => userSession(tx, w.user.id).then((s) => s.id);
  await withUser(appDb(), w.user.id, async (tx) => { await fileSlotNames(tx, await sid(tx), undefined, build(tx)); });
  assert.equal(built, 0, "no file, no slot: the check is not built");
  await store(w, { runId: null, bytes: NEW });
  await store(w, { runId: null, bytes: NEW, slot: "file.other_statement" });
  const names = await withUser(appDb(), w.user.id, async (tx) => fileSlotNames(tx, await sid(tx), undefined, build(tx)));
  assert.equal(built, 1, "two slots: built once");
  assert.equal(names.length, 2);
});

// Round 5 MED-A (D-dl-fix8-1): a picked row's slot came from a recipe / the owner's file name, not the guarded builder, so
// the explorer listing runs the FULL check on it (punctuated values: "ramesh@corp.in", "R. K. Sharma"); a slot only
// downloads made keeps the cheap check and stays listed.
scenario("downloads-up:picked-slot-with-value-not-listed", { invariants: false }, async (w) => {
  const { fileSlotNames } = await import("@/lib/file-slots");
  await setup(w, [UPLOAD_STEP]);
  const run = (await w.allRuns())[0]!;
  const row = (slot: string, source: "picked" | "download") => ({
    userId: w.user.id, runId: run.id, stepId: null, clientRef: null, slot, source, name: "statement.pdf", size: NEW.length,
    mime: "application/pdf", type: "pdf", sha256: createHash("sha256").update(NEW).digest("hex"), s3Key: `u/${w.user.id}/r/${run.id}/p/${uuidv7()}`,
  });
  const names = await withUser(appDb(), w.user.id, async (tx) => {
    await putRunValue(tx, { userId: w.user.id, runId: run.id, name: "session.email", value: "ramesh@corp.in", source: "you", label: "Email" });
    await putRunValue(tx, { userId: w.user.id, runId: run.id, name: "session.client_name", value: "R. K. Sharma", source: "you", label: "Client" });
    await insertStoredFile(tx, row("file.ramesh_corp_in_statement", "picked"));
    await insertStoredFile(tx, row("file.r_k_sharma_invoice", "picked"));
    await insertStoredFile(tx, row("file.download_gstr_2b", "download"));
    return fileSlotNames(tx, (await userSession(tx, w.user.id)).id);
  });
  const listed = names.map((n) => n.name);
  assert.ok(!listed.some((n) => /ramesh|corp|sharma/.test(n)), `no picked slot holding a value is listed: ${listed.join(",")}`);
  assert.ok(listed.includes("file.download_gstr_2b"), `a download slot stays listed: ${listed.join(",")}`);
});

// Round 6 M1 (D-dl-fix8-3): the full check on picked slots has a budget per listing (UNGUARDED_LIST_MAX slots of at most
// UNGUARDED_PARTS_MAX parts); the rest are not listed (fail closed), and download slots keep their cheap check.
scenario("downloads-up:picked-slot-listing-is-bounded", { invariants: false }, async (w) => {
  const { fileSlotNames, UNGUARDED_LIST_MAX } = await import("@/lib/file-slots");
  await setup(w, [UPLOAD_STEP]);
  const run = (await w.allRuns())[0]!;
  const row = (slot: string, source: "picked" | "download") => ({
    userId: w.user.id, runId: run.id, stepId: null, clientRef: null, slot, source, name: "statement.pdf", size: NEW.length,
    mime: "application/pdf", type: "pdf", sha256: createHash("sha256").update(NEW).digest("hex"), s3Key: `u/${w.user.id}/r/${run.id}/p/${uuidv7()}`,
  });
  let calls = 0;
  const names = await withUser(appDb(), w.user.id, async (tx) => {
    for (let i = 0; i < 30; i++) await insertStoredFile(tx, row(`file.picked_${"abcdefghijklmnopqrstuvwxyzab".slice(i % 26, i % 26 + 1)}_${"x".repeat(1 + (i % 5))}_statement`, "picked"));
    await insertStoredFile(tx, row("file.a_b_c_d_e_f_g_h_i_j", "picked")); // 10 parts: never fully checked
    await insertStoredFile(tx, row("file.download_gstr_2b", "download"));
    return fileSlotNames(tx, (await userSession(tx, w.user.id)).id, (t: string) => { calls++; return t.length < 0; });
  });
  const listed = names.map((n) => n.name);
  const picked = listed.filter((n) => n.startsWith("file.picked_"));
  assert.ok(picked.length <= UNGUARDED_LIST_MAX, `at most ${UNGUARDED_LIST_MAX} picked slots are fully checked and listed: ${picked.length}`);
  assert.ok(!listed.includes("file.a_b_c_d_e_f_g_h_i_j"), "a long picked slot is not listed");
  assert.ok(listed.includes("file.download_gstr_2b"), "the download slot is still listed (cheap check)");
  assert.ok(calls < 20000, `the listing stays bounded: ${calls} checks`);
});

// ── Live run 5 (demoqa-upload-l4 "ye file upload karo demoqa", ti-upload-l4): the owner attached a file in the chat, the explorer
// ASKed for a new file slot ("File to upload") and the run waited for a file it already had. Code sends that ASK back once with
// the attached file's name (the explorer's own list); the model then UPLOADs it. A second ASK, or no attached file, asks the owner.
const ATTACHED = "file.finorch_test_upload";
const UP_HOST = "upload.test";
const UP_PAGE = `<!doctype html><html><head><title>Upload</title></head><body><h1>Upload a file</h1>
<label for="f">Select a file</label><input type="file" id="f" name="up">
<script>document.getElementById('f').addEventListener('change',function(e){__fixture.log('uploaded',{n:e.target.files.length});});</script>
</body></html>`;

async function uploadRun(w: World, o: { attach: boolean; askAlways?: boolean }): Promise<{ runId: string; asks: number }> {
  w.browser.serve(UP_HOST, () => ({ html: UP_PAGE }));
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: UP_HOST, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  await wireExtension(w);
  let asks = 0;
  w.model.use({
    explore_act: (req) => {
      const v = viewOf(req);
      if (v.noPage) return { op: "OPEN", url: `https://${UP_HOST}/`, reason: "open the upload page" };
      if (did(v, /upload/i)) return { op: "DONE", reason: "the file is uploaded" };
      const box = v.rows.find((r) => r.role === "file");
      if (box && !o.askAlways && v.lastError.includes(`attached ${ATTACHED}`)) return { op: "UPLOAD", target_id: box.id, file: ATTACHED, reason: "upload the attached file" };
      asks += 1; // the run-5 model: "you choose the file in the file window"
      return { op: "ASK", ask: { name: "file.file_to_upload", label: "File to upload" }, reason: "the user chooses the file" };
    },
  });
  await w.human.newChat();
  const chatId = w.human.chatId!;
  const runId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
    if (o.attach) {
      const { putSessionBytes } = await import("@/lib/sessions-api");
      await putSessionBytes(tx, { id: w.user.id }, { sessionId: session.id, name: ATTACHED, fileName: "finorch-test-upload.pdf", mime: "application/pdf", bytes: NEW });
    }
    const goal = "Upload the attached file on upload.test";
    const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal, startUrl: `https://${UP_HOST}/` });
    await putTaskState(tx, { userId: w.user.id, chatId, runId, goal, site: UP_HOST, status: "open" });
    return runId;
  }));
  await w.ext.start({ run_id: runId, mode: "training", title: "upload", start_url: `https://${UP_HOST}/` } as never);
  await w.idle();
  return { runId, asks };
}

const fileAsks = async (w: World) => (await w.human.cards()).filter((c) => c.t === "missing_data")
  .flatMap((c) => ((c.data as { items?: { key: string }[] }).items ?? []).map((i) => i.key)).filter((k) => k.startsWith("file."));

scenario("downloads-up:attached-file-is-uploaded-not-asked-again", { invariants: false }, async (w) => {
  const { asks } = await uploadRun(w, { attach: true });
  assert.equal(asks, 1, "the explorer asked once and was sent back with the attached file's name");
  assert.deepEqual(await fileAsks(w), [], "no file question to the owner: the file was attached");
  assert.equal(w.ext.uploads.length, 1, "the page received the attached file");
  assert.equal(w.ext.uploads[0]!.sha256, sha(NEW));
  assert.ok(w.browser.events.some((e) => e.kind === "uploaded"));
  assert.ok(!everyRequest(w).includes("NEW-FILE-CONTENT"), "no model request holds the bytes");
});

scenario("downloads-up:a-second-file-ask-or-no-attached-file-asks-the-owner", { invariants: false }, async (w) => {
  // The model asks again after the reminder: the owner is asked (code never picks the file for the model).
  const again = await uploadRun(w, { attach: true, askAlways: true });
  assert.equal(again.asks, 2, "sent back once, then the ask goes through");
  assert.deepEqual(await fileAsks(w), ["file.file_to_upload"]);
  assert.equal(w.ext.uploads.length, 0);
});

scenario("downloads-up:no-attached-file-asks-the-owner-at-once", { invariants: false }, async (w) => {
  const none = await uploadRun(w, { attach: false });
  assert.equal(none.asks, 1);
  assert.deepEqual(await fileAsks(w), ["file.file_to_upload"], "nothing attached: the owner is asked straight away");
  assert.equal(w.ext.uploads.length, 0);
});

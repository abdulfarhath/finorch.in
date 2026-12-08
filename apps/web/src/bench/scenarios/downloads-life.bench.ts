/**
 * Feature #8 life of a kept file (review fixes M1, M2; D-dl-fix2-1, D-dl-fix2-2).
 *  - `downloads-ui:delete-hides-evidence-twin`: a download is an evidence row AND a stored file (same blob). The Files page
 *    lists it once; after the owner's delete the evidence route (bare 404) and the run's evidence list hide it too, and
 *    the retention purge removes the evidence twin and the blob.
 *  - `downloads-ui:deleted-file-not-on-result-card` (D-dl-fix4-1): the chat result card's evidence list and GET /api/evidence/:id
 *    leave out the twin of a deleted kept file; a live twin still opens.
 *  - `downloads-ui:session-delete-takes-its-files`: deleting a work session soft-deletes its kept files (purged after the window).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { deleteSessionCascade, eq, evidence, insertStoredFile, runs, storedFiles, withUser, workSessions } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { GET as EVIDENCE_ROUTE } from "@/app/api/evidence/[id]/route";
import { GET as EVIDENCE_GET } from "@/app/api/files/[source]/[id]/route";
import { DELETE } from "@/app/api/stored-files/[id]/route";
import { appDb } from "@/lib/db";
import { listEvidence } from "@/lib/evidence";
import { resultFacts } from "@/lib/engine/replay-cards";
import { loadFiles } from "@/lib/files-list";
import { retentionJob } from "@/lib/jobs/retention";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const ORIGIN = "http://app.bench.test";
const BYTES = Buffer.from("%PDF-1.4 canary-twin-bytes");
const SHA = createHash("sha256").update(BYTES).digest("hex");

/** A finished download as the server stores it: blob, evidence row (kind download) and the stored file linked to it. */
async function download(w: World, runId: string) {
  const key = `u/${w.user.id}/r/${runId}/d/${randomUUID()}/GSTR2B.pdf`;
  await blobStoreFromEnv().put(key, BYTES, "application/pdf");
  const [ev] = await w.db.owner.insert(evidence).values({ userId: w.user.id, runId, kind: "download", s3Key: key, sha256: SHA, masked: false }).returning({ id: evidence.id });
  const id = await withUser(appDb(), w.user.id, (tx) => insertStoredFile(tx, {
    userId: w.user.id, runId, stepId: "2", slot: "file.gstr2b", source: "download", name: "GSTR2B.pdf", size: BYTES.length,
    mime: "application/pdf", type: "pdf", sha256: SHA, s3Key: key, evidenceId: ev!.id,
  }));
  return { key, evidenceId: ev!.id, id };
}
async function newRun(w: World, status: "running" | "stopped" = "stopped") {
  const [ws] = await w.db.owner.insert(workSessions).values({ userId: w.user.id, title: "t" }).returning({ id: workSessions.id });
  const [run] = await w.db.owner.insert(runs).values({ userId: w.user.id, sessionId: ws!.id, mode: "training" }).returning({ id: runs.id });
  if (status === "stopped") await w.db.owner.update(runs).set({ status }).where(eq(runs.id, run!.id));
  return { sessionId: ws!.id, runId: run!.id };
}
const evGet = (w: World, id: string) => w.as(() => EVIDENCE_GET(new Request(`${ORIGIN}/api/files/evidence/${id}`), { params: Promise.resolve({ source: "evidence", id }) }));

scenario("downloads-ui:delete-hides-evidence-twin", { invariants: false }, async (w) => {
  const { runId } = await newRun(w);
  const d = await download(w, runId);
  const lists = () => w.as(() => withUser(appDb(), w.user.id, async (tx) => ({ all: await loadFiles(tx, "all"), ev: await listEvidence(tx, runId) })));

  // Live: ONE entry on the Files page (the kept file), the evidence copy still opens on the run's evidence page.
  const live = await lists();
  assert.deepEqual(live.all.map((r) => [r.source, r.kind]), [["stored", "kept"]], "the Files page lists the kept download once");
  assert.equal(live.ev.length, 1);
  assert.equal((await evGet(w, d.evidenceId)).status, 200);

  // The owner deletes the kept file: the evidence twin must not keep the same bytes reachable.
  const del = await w.as(() => DELETE(new Request(`${ORIGIN}/api/stored-files/${d.id}`, { method: "DELETE", headers: { origin: ORIGIN } }), { params: Promise.resolve({ id: d.id }) }));
  assert.equal(del.status, 204);
  const gone = await lists();
  assert.deepEqual(gone.all, [], "nothing of it on the Files page after the delete");
  assert.deepEqual(gone.ev, [], "hidden on the run's evidence page too");
  const res = await evGet(w, d.evidenceId);
  assert.equal(res.status, 404, "the evidence route refuses the deleted file");
  assert.deepEqual(await res.json(), { error: "File not found." }, "the same 404 as a file that never existed");

  // Retention, 31 days after the delete: stored row, evidence twin and blob all go.
  await w.db.owner.update(storedFiles).set({ deletedAt: new Date(Date.now() - 31 * 86_400_000) }).where(eq(storedFiles.id, d.id));
  await retentionJob(w.db.jobs);
  assert.equal((await w.db.owner.select().from(storedFiles).where(eq(storedFiles.id, d.id))).length, 0);
  assert.equal((await w.db.owner.select().from(evidence).where(eq(evidence.id, d.evidenceId))).length, 0, "the evidence twin is purged with its file");
  assert.equal(await blobStoreFromEnv().get(d.key).then(() => true, () => false), false, "the blob is gone");
});

scenario("downloads-ui:session-delete-takes-its-files", { invariants: false }, async (w) => {
  const { sessionId, runId } = await newRun(w);
  const d = await download(w, runId);
  await w.db.jobs.transaction((tx) => deleteSessionCascade(tx, { id: w.user.id }, sessionId));
  const [f] = await w.db.owner.select().from(storedFiles).where(eq(storedFiles.id, d.id));
  assert.ok(f?.deletedAt, "the session's kept file is soft deleted with it");
  assert.equal(f?.runId, null);
  assert.deepEqual(await w.as(() => withUser(appDb(), w.user.id, (tx) => loadFiles(tx, "all"))), [], "gone from the Files page at once");
  // Undo window: the blob stays 30 days, then retention removes it.
  assert.equal(await blobStoreFromEnv().get(d.key).then(() => true, () => false), true);
  await w.db.owner.update(storedFiles).set({ deletedAt: new Date(Date.now() - 31 * 86_400_000) }).where(eq(storedFiles.id, d.id));
  await retentionJob(w.db.jobs);
  assert.equal(await blobStoreFromEnv().get(d.key).then(() => true, () => false), false, "purged after the window");
});

scenario("downloads-ui:deleted-file-not-on-result-card", { invariants: false }, async (w) => {
  const { runId } = await newRun(w);
  const a = await download(w, runId);
  const b = await download(w, runId);
  const cardIds = () => w.as(() => withUser(appDb(), w.user.id, async (tx) => (await resultFacts(tx, runId))!.evidence.map((e) => e.id)));
  const open = (id: string) => w.as(() => EVIDENCE_ROUTE(new Request(`${ORIGIN}/api/evidence/${id}`), { params: Promise.resolve({ id }) }));
  assert.deepEqual((await cardIds()).sort(), [a.evidenceId, b.evidenceId].sort(), "both downloads are on the card while kept");
  await w.db.owner.update(storedFiles).set({ deletedAt: new Date() }).where(eq(storedFiles.id, a.id));
  assert.deepEqual(await cardIds(), [b.evidenceId], "the deleted file's twin is not on the result card");
  const gone = await open(a.evidenceId);
  assert.equal(gone.status, 404, "GET /api/evidence/<deleted twin> is not found");
  assert.deepEqual(await gone.json(), { error: "Evidence not found." });
  assert.equal((await open(b.evidenceId)).status, 200, "a live twin still opens");
});

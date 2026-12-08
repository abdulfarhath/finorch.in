/**
 * Feature #8 (D-dl-a-1): the retention job purges stored files that are expired, or soft-deleted more than 30 days ago.
 * A blob goes only when no other stored_files row and no evidence row uses its key. Real migrations (PGlite), jobs role.
 */
import "../../bench/harness/env";
import assert from "node:assert/strict";
import { test } from "node:test";
import { blobDeletes, deleteSessionCascade, evidence, runs, sql, storedFiles, uuidv7, workSessions, eq } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { benchDb } from "../../bench/harness/db";
import { retentionJob } from "./retention";

const DAY = 86_400_000;

test("retention: expired and long-deleted files go, a shared or evidence-held blob stays", async () => {
  const { owner, jobs } = await benchDb();
  const uid = uuidv7();
  await owner.execute(sql`insert into users (id, email, name, email_verified, settings) values (${uid}, ${`r-${uid}@bench.test`}, 'R', true, '{}'::jsonb)`);
  const [ws] = await owner.insert(workSessions).values({ userId: uid, title: "t" }).returning({ id: workSessions.id });
  const [run] = await owner.insert(runs).values({ userId: uid, sessionId: ws!.id, mode: "training" }).returning({ id: runs.id });
  const store = blobStoreFromEnv();
  const key = (n: string) => `u/${uid}/r/${run!.id}/d/${uuidv7()}/${n}.pdf`;
  const put = async (k: string) => store.put(k, Buffer.from("%PDF-1.7 x"), "application/pdf");
  const row = (k: string, extra: Partial<typeof storedFiles.$inferInsert> = {}) => owner.insert(storedFiles).values({
    userId: uid, runId: run!.id, source: "download", name: "a.pdf", size: 10, mime: "application/pdf", type: "pdf", sha256: "0".repeat(64), s3Key: k, ...extra,
  }).returning({ id: storedFiles.id }).then((r) => r[0]!.id);
  const [kExpired, kOld, kRecent, kLive, kShared, kEvidence] = [key("e"), key("o"), key("r"), key("l"), key("s"), key("v")];
  for (const k of [kExpired, kOld, kRecent, kLive, kShared, kEvidence]) await put(k);
  const now = Date.now();
  const expired = await row(kExpired, { expiresAt: new Date(now - DAY) });
  const old = await row(kOld, { deletedAt: new Date(now - 31 * DAY) });
  const recent = await row(kRecent, { deletedAt: new Date(now - 5 * DAY) });
  const live = await row(kLive);
  const sharedGone = await row(kShared, { deletedAt: new Date(now - 40 * DAY) });
  const sharedLive = await row(kShared);
  const evGone = await row(kEvidence, { expiresAt: new Date(now - DAY) });
  await owner.insert(evidence).values({ userId: uid, runId: run!.id, kind: "download", s3Key: kEvidence, sha256: "0".repeat(64), masked: false });

  const out = await retentionJob(jobs);
  assert.match(out, /stored_files 4/);
  const left = new Set((await owner.select({ id: storedFiles.id }).from(storedFiles).where(eq(storedFiles.userId, uid))).map((r) => r.id));
  assert.deepEqual([...left].sort(), [recent, live, sharedLive].sort());
  for (const id of [expired, old, sharedGone, evGone]) assert.ok(!left.has(id));
  const has = async (k: string) => store.get(k).then(() => true, () => false);
  assert.equal(await has(kExpired), false, "expired file: blob deleted");
  assert.equal(await has(kOld), false, "long-deleted file: blob deleted");
  assert.equal(await has(kRecent), true, "inside the undo window: kept");
  assert.equal(await has(kLive), true);
  assert.equal(await has(kShared), true, "another row uses the same blob");
  assert.equal(await has(kEvidence), true, "evidence still holds the blob (proof of filing)");
  // The evidence row of a live stored file expires first: its blob is queued for deletion, but the outbox skips a key a stored file holds.
  await owner.insert(blobDeletes).values({ key: kLive });
  await retentionJob(jobs);
  assert.equal(await has(kLive), true, "a key a live stored file points to is never deleted from the outbox");
  assert.equal((await owner.select().from(blobDeletes).where(eq(blobDeletes.key, kLive))).length, 0, "the outbox row is cleared");
});

test("deleting a work session keeps the owner's stored files (run link cleared) and their blobs; evidence-only blobs go", async () => {
  const { owner, jobs } = await benchDb();
  const uid = uuidv7();
  await owner.execute(sql`insert into users (id, email, name, email_verified, settings) values (${uid}, ${`s-${uid}@bench.test`}, 'S', true, '{}'::jsonb)`);
  const [ws] = await owner.insert(workSessions).values({ userId: uid, title: "t" }).returning({ id: workSessions.id });
  const [run] = await owner.insert(runs).values({ userId: uid, sessionId: ws!.id, mode: "training" }).returning({ id: runs.id });
  await owner.update(runs).set({ status: "stopped" }).where(eq(runs.id, run!.id));
  const kFile = `u/${uid}/r/${run!.id}/d/${uuidv7()}/f.pdf`;
  const kShot = `u/${uid}/r/${run!.id}/d/${uuidv7()}/s.pdf`;
  const ev = (k: string) => owner.insert(evidence).values({ userId: uid, runId: run!.id, kind: "download", s3Key: k, sha256: "0".repeat(64), masked: false }).returning({ id: evidence.id });
  const [e1] = await ev(kFile);
  await ev(kShot);
  await owner.insert(storedFiles).values({
    userId: uid, runId: run!.id, evidenceId: e1!.id, source: "download", name: "a.pdf", size: 10, mime: "application/pdf", type: "pdf", sha256: "0".repeat(64), s3Key: kFile,
  });
  const { keys } = await jobs.transaction((tx) => deleteSessionCascade(tx, { id: uid }, ws!.id));
  assert.deepEqual(keys, [kShot], "only the blob no stored file holds is queued for deletion");
  const [f] = await owner.select().from(storedFiles).where(eq(storedFiles.userId, uid));
  assert.equal(f?.runId, null, "the file lives on, its run link cleared");
  assert.equal(f?.evidenceId, null);
});

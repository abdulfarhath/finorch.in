/**
 * Feature #8 part (b), the files the app lists and serves: GET / DELETE / PATCH /api/stored-files/:id and the
 * lists. Row `other-users-file-refused`: user B can never read, delete or relabel user A's stored file (bare 404),
 * A's own GET returns the exact bytes, A's DELETE is soft (deleted_at set, then 404, gone from the lists).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { eq, insertStoredFile, listStoredFiles, sql, storedFiles, uuidv7, withUser } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { DELETE, GET, PATCH } from "@/app/api/stored-files/[id]/route";
import { GET as LIST } from "@/app/api/stored-files/route";
import { appDb } from "@/lib/db";
import { loadClientRefs, loadFiles } from "@/lib/files-list";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

type U = World["user"];
const store = () => (globalThis as { orcheshBenchUser?: AsyncLocalStorage<U> }).orcheshBenchUser!;
const ORIGIN = "http://app.bench.test";
const call = (id: string, method: string, headers: Record<string, string> = { origin: ORIGIN }, body?: unknown) =>
  new Request(`${ORIGIN}/api/stored-files/${id}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function otherUser(w: World): Promise<U> {
  const id = uuidv7();
  const now = new Date();
  await w.db.owner.execute(sql`insert into users (id, email, name, email_verified, settings) values (${id}, ${`other-${id}@bench.test`}, 'Other', true, '{}'::jsonb)`);
  return { id, email: `other-${id}@bench.test`, name: "Other", emailVerified: true, createdAt: now, updatedAt: now, image: null };
}

/** A stored file of `user`: blob in the BlobStore, row under RLS. Canary bytes only (never real data). */
async function keep(user: U, name: string, bytes: Buffer, o: { clientRef?: string } = {}) {
  const key = `stored/${user.id}/${randomUUID()}`;
  await blobStoreFromEnv().put(key, bytes, "application/pdf");
  const id = await withUser(appDb(), user.id, (tx) => insertStoredFile(tx, {
    userId: user.id, runId: null, stepId: "3", clientRef: o.clientRef ?? null, slot: "file.gstr2b", source: "download",
    name, size: bytes.length, mime: "application/pdf", type: "pdf", sha256: createHash("sha256").update(bytes).digest("hex"), s3Key: key,
  }));
  return { id, key };
}

const rowOf = async (w: World, id: string) => (await w.db.owner.select().from(storedFiles).where(eq(storedFiles.id, id)))[0]!;

scenario("downloads-ui:other-users-file-refused", { invariants: false }, async (w) => {
  const a = w.user;
  const b = await otherUser(w);
  const bytes = Buffer.from("%PDF-1.4 canary-gstr2b-bytes");
  const f = await keep(a, "GSTR-2B Nov.pdf", bytes);

  // B: GET, DELETE and PATCH of A's id are a bare 404; A's row stays live and the blob stays intact.
  for (const [m, fn, body] of [
    ["GET", GET, undefined], ["DELETE", DELETE, undefined], ["PATCH", PATCH, { clientRef: "stolen" }],
  ] as const) {
    const res = await store().run(b, () => fn(call(f.id, m, { origin: ORIGIN }, body), params(f.id)));
    assert.equal(res.status, 404, `B ${m} of A's file is 404`);
    assert.equal(await res.text(), "", `B ${m}: a bare 404, no body`);
  }
  const still = await rowOf(w, f.id);
  assert.equal(still.deletedAt, null, "A's row stays live");
  assert.equal(still.clientRef, null, "A's client label is untouched");
  assert.deepEqual(await blobStoreFromEnv().get(f.key), bytes, "A's blob is intact");
  // B's lists do not show it either.
  assert.deepEqual(await store().run(b, () => withUser(appDb(), b.id, (tx) => listStoredFiles(tx))), []);
  const bl = await store().run(b, () => LIST(new Request(`${ORIGIN}/api/stored-files`)));
  assert.deepEqual((await bl.json()).files, []);

  // A: GET returns the exact bytes, as a safe attachment.
  const ok = await w.as(() => GET(call(f.id, "GET"), params(f.id)));
  assert.equal(ok.status, 200);
  assert.deepEqual(Buffer.from(await ok.arrayBuffer()), bytes, "A gets the exact bytes");
  assert.equal(ok.headers.get("content-type"), "application/pdf");
  assert.match(ok.headers.get("content-disposition") ?? "", /^attachment; filename="GSTR-2B Nov\.pdf"; filename\*=UTF-8''GSTR-2B%20Nov\.pdf$/);
  assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
  assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.match(ok.headers.get("content-security-policy") ?? "", /^sandbox/);
  const audits = await w.db.owner.execute(sql`select action, target from audit_log where action like 'stored_file.%' order by seq`);
  assert.ok((audits.rows as { action: string; target: string }[]).some((r) => r.action === "stored_file.download" && r.target === f.id), "an audit row with the file id");

  // A: a cross-site DELETE is refused (403) and changes nothing.
  const cross = await w.as(() => DELETE(call(f.id, "DELETE", { origin: "http://evil.test" }), params(f.id)));
  assert.equal(cross.status, 403);
  assert.equal((await rowOf(w, f.id)).deletedAt, null);

  // A: label it, see it in the client filter, then soft delete.
  const lab = await w.as(() => PATCH(call(f.id, "PATCH", { origin: ORIGIN }, { clientRef: "Sharma Traders" }), params(f.id)));
  assert.equal(lab.status, 204);
  const bad = await w.as(() => PATCH(call(f.id, "PATCH", { origin: ORIGIN }, { clientRef: "x".repeat(81) }), params(f.id)));
  assert.equal(bad.status, 400);
  const files = await w.as(() => withUser(appDb(), a.id, async (tx) => ({ kept: await loadFiles(tx, "kept", { clientRef: "Sharma Traders" }), none: await loadFiles(tx, "kept", { clientRef: "Other Co" }), refs: await loadClientRefs(tx) })));
  assert.deepEqual(files.kept.map((r) => [r.id, r.source, r.fileName, r.clientRef]), [[f.id, "stored", "GSTR-2B Nov.pdf", "Sharma Traders"]]);
  assert.deepEqual(files.none, []);
  assert.deepEqual(files.refs, ["Sharma Traders"]);

  const del = await w.as(() => DELETE(call(f.id, "DELETE"), params(f.id)));
  assert.equal(del.status, 204);
  assert.ok((await rowOf(w, f.id)).deletedAt, "soft delete: the row has deleted_at");
  assert.deepEqual(await blobStoreFromEnv().get(f.key), bytes, "soft delete keeps the blob (undo window)");
  assert.equal((await w.as(() => GET(call(f.id, "GET"), params(f.id)))).status, 404, "a deleted file is 404");
  assert.equal((await w.as(() => DELETE(call(f.id, "DELETE"), params(f.id)))).status, 404, "deleting twice is 404");
  assert.deepEqual(await w.as(() => withUser(appDb(), a.id, (tx) => listStoredFiles(tx))), [], "gone from the list");
  assert.deepEqual(await w.as(() => withUser(appDb(), a.id, (tx) => loadFiles(tx, "all"))), [], "gone from the Files page");
});

scenario("downloads-ui:bad-id-and-missing-blob-are-404", { invariants: false }, async (w) => {
  const f = await keep(w.user, "x.pdf", Buffer.from("%PDF-canary"));
  assert.equal((await w.as(() => GET(call("not-a-uuid", "GET"), params("not-a-uuid")))).status, 404);
  assert.equal((await w.as(() => GET(call(randomUUID(), "GET"), params(randomUUID())))).status, 404);
  await blobStoreFromEnv().delete(f.key);
  assert.equal((await w.as(() => GET(call(f.id, "GET"), params(f.id)))).status, 404, "a missing blob is 404");
  const q = await w.as(() => LIST(new Request(`${ORIGIN}/api/stored-files?run=bad`)));
  assert.equal(q.status, 400);
});

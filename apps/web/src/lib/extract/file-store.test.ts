import "../../bench/harness/env";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { keyProviderFromEnv } from "@orchesh/vault";
import { runs, sql, uuidv7, workSessions, type Db } from "@orchesh/db";
import { benchDb } from "../../bench/harness/db";
import { dbFileStore, memoryFileStore, type ExtractFileStore } from "./file-store.ts";

const BYTES = Buffer.from("﻿inv,amount\r\nINV-1,10\r\n");

function contract(name: string, make: () => Promise<{ store: ExtractFileStore; a: string; b: string; runA: string; runB: string }>) {
  test(`${name}: put, get, listForRun; another user sees nothing`, async () => {
    const { store, a, b, runA, runB } = await make();
    const m = await store.put(a, { runId: runA, name: "inv-20261208.csv", mime: "text/csv; charset=utf-8", bytes: BYTES, rows: 1, problems: 0 });
    assert.equal(m.size, BYTES.length);
    assert.equal(m.runId, runA);
    const got = await store.get(a, m.id);
    assert.ok(got);
    assert.deepEqual(got.bytes, BYTES);
    assert.equal(got.name, "inv-20261208.csv");
    assert.equal((await store.listForRun(a, runA)).length, 1);
    assert.equal((await store.listForRun(a, runB)).length, 0);
    // user B: the same id is not found, the run list is empty
    assert.equal(await store.get(b, m.id), undefined);
    assert.deepEqual(await store.listForRun(b, runA), []);
    assert.equal(await store.get(a, uuidv7()), undefined);
    await store.put(a, { runId: runA, name: "two.csv", mime: "text/csv", bytes: Buffer.from("x"), rows: 0, problems: 2 });
    assert.deepEqual((await store.listForRun(a, runA)).map((f) => f.name).sort(), ["inv-20261208.csv", "two.csv"]);
    await assert.rejects(store.put(a, { runId: runA, name: "", mime: "text/csv", bytes: BYTES, rows: 0, problems: 0 }));
  });
}

contract("memory store", async () => ({ store: memoryFileStore(), a: uuidv7(), b: uuidv7(), runA: uuidv7(), runB: uuidv7() }));

let dbRef: Awaited<ReturnType<typeof benchDb>> | undefined;
after(async () => { await dbRef?.close(); });

async function seedUser(owner: Db): Promise<{ id: string; run: string }> {
  const id = uuidv7();
  await owner.execute(sql`insert into users (id, email, name, email_verified) values (${id}, ${`u-${id}@bench.test`}, 'T', true)`);
  const [s] = await owner.insert(workSessions).values({ userId: id, title: "t" }).returning({ id: workSessions.id });
  const [r] = await owner.insert(runs).values({ userId: id, sessionId: s!.id }).returning({ id: runs.id });
  return { id, run: r!.id };
}

contract("db store (PGlite, RLS)", async () => {
  dbRef = await benchDb();
  const ua = await seedUser(dbRef.owner);
  const ub = await seedUser(dbRef.owner);
  return { store: dbFileStore({ db: dbRef.app, kp: keyProviderFromEnv() }), a: ua.id, b: ub.id, runA: ua.run, runB: ub.run };
});

test("db store: the stored bytes are ciphertext, RLS blocks a direct read, a copied ciphertext does not open", async () => {
  dbRef = await benchDb();
  const { owner, app } = dbRef;
  const ua = await seedUser(owner);
  const ub = await seedUser(owner);
  const store = dbFileStore({ db: app, kp: keyProviderFromEnv() });
  const marker = "PLAINTEXT-MARKER-12345";
  const m = await store.put(ua.id, { runId: ua.run, name: "a.csv", mime: "text/csv", bytes: Buffer.from(marker), rows: 1, problems: 0 });
  const raw = await owner.execute(sql`select bytes, data_key_id, delete_after > now() as future from extract_files where id = ${m.id}`);
  const row = raw.rows[0] as { bytes: Buffer | Uint8Array; data_key_id: string; future: boolean };
  const stored = Buffer.from(row.bytes);
  assert.ok(stored.toString("utf8").startsWith("v1."), "envelope ciphertext");
  assert.ok(!stored.includes(marker) && !stored.includes(Buffer.from(marker).toString("base64")));
  assert.equal(row.data_key_id, "local");
  assert.equal(row.future, true, "retention default");
  // The app role sees nothing without app.user_id (RLS forced), and B cannot insert a row for A.
  const none = await app.execute(sql`select id from extract_files`);
  assert.equal(none.rows.length, 0);
  // A row B writes (naming A's run) belongs to B; A cannot read it.
  const x = await store.put(ub.id, { runId: ua.run, name: "x.csv", mime: "text/csv", bytes: BYTES, rows: 0, problems: 0 });
  assert.equal(await store.get(ua.id, x.id), undefined);
  assert.deepEqual(await store.listForRun(ua.id, ua.run), [m]);
  // AAD: swapping the ciphertext of two rows fails to open.
  const m2 = await store.put(ua.id, { runId: ua.run, name: "b.csv", mime: "text/csv", bytes: Buffer.from("other"), rows: 1, problems: 0 });
  await owner.execute(sql`update extract_files set bytes = (select bytes from extract_files where id = ${m.id}) where id = ${m2.id}`);
  await assert.rejects(store.get(ua.id, m2.id));
  assert.equal((await store.get(ua.id, m.id))!.bytes.toString(), marker);
});

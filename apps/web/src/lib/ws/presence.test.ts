// D-startcard6: "Your Chrome is connected" from the extension's live socket. The rules (pure), then a real database (PGlite with
// every migration): the gateway's own attachSocket writes the device's socket state, a second process reads it from the row,
// and the start card's extensionConnected gives the verdict.
import "../../bench/harness/env";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { before, test } from "node:test";
import type { WebSocket } from "ws";
import { sql, uuidv7, withUser } from "@orchesh/db";
import { PROTOCOL_VERSION } from "@orchesh/shared";
import { benchDb, type BenchDb } from "../../bench/harness/db";
import { extensionConnected } from "../browser/start-place";
import {
  chromeConnected, endState, EXTENSION_SEEN_MS, openDevicesOf, presenceBeat, resetPresence, SOCKET_FRESH_MS, socketClosed, socketOpened, type DevicePresence,
} from "./presence";

const NOW = new Date("2026-12-16T10:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const row = (o: Partial<DevicePresence> = {}): DevicePresence => ({ id: "d1", lastSeen: null, socketState: null, socketAt: null, ...o });
const none = new Set<string>();

// presence-rules
test("presence: close codes: 1000 and the app's own 4xxx are clean; going away, no status, abnormal are drops", () => {
  assert.equal(endState(1000), "closed");
  assert.equal(endState(4001), "closed");
  assert.equal(endState(4400), "closed");
  for (const c of [1001, 1005, 1006, 1011, undefined]) assert.equal(endState(c), "dropped", String(c));
});

test("presence: the verdict: a socket up here or fresh on its row; a drop not seen since is not connected; else the 30 min rule", () => {
  assert.equal(chromeConnected([], none, NOW), false, "no device");
  assert.equal(chromeConnected([row()], new Set(["d1"]), NOW), true, "a socket up in this process");
  assert.equal(chromeConnected([row()], new Set(["other-users-device"]), NOW), false);
  assert.equal(chromeConnected([row({ socketState: "open", lastSeen: ago(SOCKET_FRESH_MS) })], none, NOW), true, "open on another process");
  assert.equal(chromeConnected([row({ socketState: "open", lastSeen: ago(SOCKET_FRESH_MS + 1), socketAt: ago(SOCKET_FRESH_MS + 1) })], none, NOW), true,
    "a stale open (its process went away) falls back to the 30 min rule");
  assert.equal(chromeConnected([row({ socketState: "open", lastSeen: ago(EXTENSION_SEEN_MS) })], none, NOW), false);
  // The Chrome closed a minute ago: its socket dropped and nothing was heard since.
  assert.equal(chromeConnected([row({ socketState: "dropped", socketAt: ago(60_000), lastSeen: ago(90_000) })], none, NOW), false);
  assert.equal(chromeConnected([row({ socketState: "dropped", socketAt: ago(60_000), lastSeen: ago(60_000) })], none, NOW), false, "seen at the drop is not since");
  assert.equal(chromeConnected([row({ socketState: "dropped", socketAt: ago(60_000), lastSeen: ago(30_000) })], none, NOW), true, "it called the app after the drop");
  assert.equal(chromeConnected([row({ socketState: "closed", socketAt: ago(60_000), lastSeen: ago(60_000) })], none, NOW), true, "a clean close: the Chrome was there");
  assert.equal(chromeConnected([row({ socketState: "closed", socketAt: ago(EXTENSION_SEEN_MS), lastSeen: ago(EXTENSION_SEEN_MS) })], none, NOW), false);
  // No socket seen yet (an older app, a device paired and idle): seen in the last 30 min, as before.
  assert.equal(chromeConnected([row({ lastSeen: ago(EXTENSION_SEEN_MS - 1) })], none, NOW), true);
  assert.equal(chromeConnected([row({ lastSeen: ago(EXTENSION_SEEN_MS) })], none, NOW), false);
  // Two devices: one dropped, one fine.
  assert.equal(chromeConnected([row({ socketState: "dropped", socketAt: ago(1_000), lastSeen: ago(2_000) }), row({ id: "d2", lastSeen: ago(5_000) })], none, NOW), true);
});

let db: BenchDb;
let userId: string;
before(async () => {
  db = await benchDb();
  userId = uuidv7();
  await db.owner.execute(sql`insert into users (id, email, name, email_verified) values (${userId}, ${`p-${userId}@bench.test`}, 'P', true)`);
});

async function device(o: { lastSeen?: Date | null; runId?: string } = {}): Promise<string> {
  const id = uuidv7();
  await db.owner.execute(sql`insert into extension_sessions (id, user_id, device_label, ext_version, last_seen, token_hash, run_id)
    values (${id}, ${userId}, 'Chrome', '1.0.0', ${o.lastSeen === undefined ? new Date() : o.lastSeen}, ${`h-${id}`}, ${o.runId ?? null})`);
  return id;
}
const stateOf = async (id: string) => (await db.owner.execute(sql`select socket_state, socket_at is not null as at from extension_sessions where id = ${id}`)).rows[0] as { socket_state: string | null; at: boolean };
const connected = (openHere?: ReadonlySet<string>, now = new Date()) => withUser(db.app, userId, (tx) => extensionConnected(tx, userId, now, openHere));
const scrub = () => db.owner.execute(sql`update extension_sessions set status = 'revoked' where user_id = ${userId}`);

test("presence (database): open, a replaced socket, a drop; another process reads the row; a run-bound device never counts", async () => {
  resetPresence();
  await scrub();
  const d = await device({ lastSeen: null });
  assert.equal(await connected(), false, "paired, never seen, no socket");

  await socketOpened(db.jobs, d, userId);
  assert.deepEqual(await stateOf(d), { socket_state: "open", at: true });
  assert.deepEqual(openDevicesOf(userId), new Set([d]));
  assert.equal(await connected(), true, "this process holds the socket");
  assert.equal(await connected(new Set()), true, "another process: the row is open and fresh");
  assert.equal(await connected(new Set(), new Date(Date.now() + SOCKET_FRESH_MS + 60_000)), true, "a stale open falls back to the 30 min rule");

  // A new run's socket replaces the old one (the old closes with 1000 after the new one is up): still open.
  await socketOpened(db.jobs, d, userId);
  await socketClosed(db.jobs, d, 1000);
  assert.equal((await stateOf(d)).socket_state, "open");
  // The Chrome is closed: the socket drops.
  await socketClosed(db.jobs, d, 1006);
  assert.deepEqual(await stateOf(d), { socket_state: "dropped", at: true });
  assert.deepEqual(openDevicesOf(userId), new Set());
  assert.equal(await connected(), false, "seen a moment ago, but its socket dropped and nothing since");
  // It calls the app again (requireDevice moves last_seen): connected by the 30 min rule.
  await db.owner.execute(sql`update extension_sessions set last_seen = now() + interval '1 second' where id = ${d}`);
  assert.equal(await connected(), true);

  // The live browser's run-bound device is not the user's Chrome, socket or not.
  await scrub();
  const sess = (await db.owner.execute(sql`insert into work_sessions (id, user_id, title, bind_salt) values (gen_random_uuid(), ${userId}, 't', 's') returning id`)).rows[0] as { id: string };
  const run = (await db.owner.execute(sql`insert into runs (id, user_id, session_id, mode, "where") values (gen_random_uuid(), ${userId}, ${sess.id}, 'prepare', 'server') returning id`)).rows[0] as { id: string };
  const bound = await device({ runId: run.id });
  await socketOpened(db.jobs, bound, userId);
  assert.equal(await connected(), false);
  await socketClosed(db.jobs, bound, 1000);
});

test("presence (database): the beat keeps an open row fresh for other processes and puts a crossed close right", async () => {
  resetPresence();
  await scrub();
  const d = await device({ lastSeen: new Date(Date.now() - 10 * 60_000) });
  await socketOpened(db.jobs, d, userId);
  await db.owner.execute(sql`update extension_sessions set last_seen = now() - interval '5 minutes', socket_state = 'closed' where id = ${d}`);
  await presenceBeat(db.jobs);
  assert.equal((await stateOf(d)).socket_state, "open");
  assert.equal(await connected(new Set()), true);
  await socketClosed(db.jobs, d, 1001);
  await presenceBeat(db.jobs); // nothing up here any more: no write
  assert.equal((await stateOf(d)).socket_state, "dropped");
});

class FakeSocket extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  send(): void {}
  close(code = 1000): void {
    if (this.readyState !== this.OPEN) return;
    this.readyState = 3;
    this.emit("close", code);
  }
  terminate(): void {
    this.close(1006);
  }
}

test("presence (gateway): the real attachSocket writes open on attach and dropped when the socket goes away", async (t) => {
  const keepAlive = setInterval(() => {}, 1000); // the gateway's own waits (hello) are unref'd timers
  t.after(() => clearInterval(keepAlive));
  resetPresence();
  await scrub();
  const { attachSocket, gatewayIdle } = await import("./gateway");
  const d = await device();
  const sess = (await db.owner.execute(sql`insert into work_sessions (id, user_id, title, bind_salt) values (gen_random_uuid(), ${userId}, 't', 's') returning id`)).rows[0] as { id: string };
  const run = (await db.owner.execute(sql`insert into runs (id, user_id, session_id, mode, "where") values (gen_random_uuid(), ${userId}, ${sess.id}, 'prepare', 'local') returning id`)).rows[0] as { id: string };
  const ws = new FakeSocket();
  attachSocket(ws as unknown as WebSocket, { run_id: run.id, user_id: userId, ext_session_id: d, jti: uuidv7(), exp: 0 }, "prepare" as never);
  ws.emit("message", Buffer.from(JSON.stringify({ t: "hello", run_id: run.id, seq: 1, protocol: PROTOCOL_VERSION, build: "test" })), false);
  await gatewayIdle();
  assert.equal((await stateOf(d)).socket_state, "open");
  assert.equal(await connected(), true);
  ws.terminate();
  await gatewayIdle();
  assert.equal((await stateOf(d)).socket_state, "dropped");
  assert.equal(await connected(), false, "a Chrome closed a moment ago no longer counts");
});

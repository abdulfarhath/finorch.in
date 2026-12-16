// D-cloudrun11: two web processes (two Supervisors in this process) on ONE database (PGlite with every migration) and ONE
// LISTEN/NOTIFY bus (PGlite's own). The host launched by A dials B: B adopts the task (owner B), A forgets it without ending
// it; a takeover, a viewer and a stop asked on A reach B's link; a redial that lands on A takes the task back from B without a
// pause; at boot a process ends only its own old tasks; a task whose owner went silent is ended once by another process.
import "../../bench/harness/env";
import assert from "node:assert/strict";
import { before, test } from "node:test";
import {
  claimRedialToken, claimStartTicket, createBrowserTask, dropOtherRedialTokens, endBrowserTask, endOwnedTasks, heartbeatTasks, issueRedialToken, openTaskOfRun, reapStaleTasks, setTaskRef, sql,
  taskOwnerOf, uuidv7, withUser,
} from "@orchesh/db";
import { benchDb, type BenchDb } from "../../bench/harness/db";
import type { Launcher } from "./launcher";
import { HostLink, type LinkSocket } from "./link";
import type { Bus } from "./relay";
import { NOT_STARTED_MS, OWNER_STALE_MS, Supervisor, type SupervisorDeps } from "./supervisor";

let db: BenchDb;
let userId: string;
let bus: Bus;
before(async () => {
  db = await benchDb();
  userId = uuidv7();
  await db.owner.execute(sql`insert into users (id, email, name, email_verified) values (${userId}, ${`u-${userId}@bench.test`}, 'T', true)`);
  // PGlite is one session: a NOTIFY reaches every listener of this process, as it reaches every web process on Postgres.
  bus = {
    publish: async (ch, p) => void (await db.jobs.execute(sql`select pg_notify(${ch}, ${p})`)),
    listen: async (ch, fn) => db.pg.pg.listen(ch, fn),
  };
});

async function newRun(): Promise<string> {
  const sess = (await db.owner.execute(sql`insert into work_sessions (id, user_id, title, bind_salt) values (gen_random_uuid(), ${userId}, 't', 's') returning id`)).rows[0] as { id: string };
  return ((await db.owner.execute(sql`insert into runs (id, user_id, session_id, mode, "where") values (gen_random_uuid(), ${userId}, ${sess.id}, 'prepare', 'server') returning id`)).rows[0] as { id: string }).id;
}

/** One web process: a Supervisor with the real task-table moves, the shared bus, a fake launcher, fake run moves, fake timers. */
function proc(pid: string, log: string[]) {
  const tickets = new Map<string, string>();
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const launcher: Launcher = {
    kind: "ecs",
    start: async (i) => (tickets.set(i.runId, i.ticket), log.push(`${pid}:launch`), { ref: `arn-${i.taskId.slice(-4)}` }),
    stop: async (ref, why) => void log.push(`${pid}:stop:${ref.slice(0, 4)}:${why}`),
  };
  const d: SupervisorDeps = {
    processId: pid,
    bus,
    launcher: async () => launcher,
    dialUrl: () => "wss://app.example.in/api/browser/host",
    createTask: (u, runId, kind, start) => withUser(db.app, u, (tx) => createBrowserTask(tx, { userId: u, runId, launcher: kind, start, owner: pid })),
    setRef: (u, taskId, ref) => withUser(db.app, u, (tx) => setTaskRef(tx, taskId, ref)),
    markServer: async () => true,
    pairCode: async () => "ABCD2345",
    endTask: (u, taskId, reason) => withUser(db.app, u, (tx) => endBrowserTask(tx, { taskId, reason })),
    failRun: async (_u, _r, code) => void log.push(`${pid}:fail:${code}`),
    pauseRun: async (_u, _r, why) => void log.push(`${pid}:pause:${why}`),
    runStatus: async () => "running",
    resumable: async () => null,
    meter: async () => null,
    onBrowserMinutes: async () => undefined,
    keepSites: async () => [],
    loadState: async () => [],
    saveState: async () => undefined,
    issueRedial: (u, taskId, ttlMs) => withUser(db.app, u, (tx) => issueRedialToken(tx, { userId: u, taskId, ttlMs })),
    dropOtherRedials: (u, taskId, keepId) => withUser(db.app, u, (tx) => dropOtherRedialTokens(tx, { taskId, keepId })),
    taskOwner: (taskId) => taskOwnerOf(db.jobs, taskId),
    openTask: (runId) => openTaskOfRun(db.jobs, runId),
    heartbeat: (taskIds) => heartbeatTasks(db.jobs, { owner: pid, taskIds }),
    reapStale: () => reapStaleTasks(db.jobs, { staleMs: OWNER_STALE_MS }),
    endOwnedAtBoot: () => endOwnedTasks(db.jobs, { owner: pid }),
    setTimer: (fn, ms) => {
      const t = { fn, ms, live: true };
      timers.push(t);
      return { cancel: () => void (t.live = false) };
    },
  };
  const fire = async (ms: number) => {
    for (const t of timers.filter((x) => x.live && x.ms === ms)) {
      t.live = false;
      t.fn();
    }
    await settle();
  };
  return { sup: new Supervisor(d), tickets, fire };
}

/** A host's socket at the app (what the host sends up, what the app sent down). */
function hostSocket(task: NonNullable<Awaited<ReturnType<typeof claimStartTicket>>>) {
  const sent: Record<string, unknown>[] = [];
  const fns: { message: ((d: unknown) => void)[]; close: (() => void)[] } = { message: [], close: [] };
  const ws: LinkSocket = {
    readyState: 1, OPEN: 1,
    send: (d) => void sent.push(JSON.parse(d) as Record<string, unknown>),
    close: () => fns.close.forEach((f) => f()),
    on: ((ev: "message" | "close", fn: never) => void fns[ev].push(fn)) as LinkSocket["on"],
  };
  const l = new HostLink(task, ws);
  const up = (m: unknown) => fns.message.forEach((f) => f(JSON.stringify(m)));
  const reply = (t: string, ok = true) => {
    const m = [...sent].reverse().find((x) => x.t === t);
    assert.ok(m, `no ${t} sent`);
    up({ t: "reply", id: m.id, ok });
  };
  return { l, sent, up, reply, drop: () => fns.close.forEach((f) => f()) };
}

const settle = () => new Promise((r) => setTimeout(r, 20));
const until = async (pred: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 300 && !(await pred()); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(await pred(), "timed out");
};
const task = async (runId: string) => (await db.owner.execute(sql`select status, owner, end_reason from browser_tasks where run_id = ${runId} order by created_at desc limit 1`)).rows[0] as { status: string; owner: string | null; end_reason: string | null };

// two-web-processes
test("two web processes: B adopts the host A launched; takeover, viewer and stop asked on A reach B's link", async (t) => {
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  const log: string[] = [];
  const A = proc("proc-a", log);
  const B = proc("proc-b", log);
  const runId = await newRun();
  assert.deepEqual(await A.sup.launch(userId, { run_id: runId, mode: "training" }, { t: "start", run_id: runId }), { ok: true });
  assert.equal((await task(runId)).owner, "proc-a", "the launching process owns the task until the host dials");
  assert.deepEqual(await B.sup.launch(userId, { run_id: runId, mode: "training" }, {}), { ok: false, error: "This task is already starting in the FINORCH browser." }, "never two tasks for one run, across processes");

  // The host dials B (a load balancer picks it): the claim makes B the owner; B adopts the task and starts the run.
  const claimed = await claimStartTicket(db.jobs, { ticket: A.tickets.get(runId)!, owner: "proc-b" });
  assert.ok(claimed);
  const h = hostSocket(claimed);
  const p = B.sup.onLink(h.l);
  await until(() => h.sent.some((m) => m.t === "start"));
  h.reply("start");
  await p;
  assert.equal(B.sup.linkOf(runId), h.l);
  await until(() => h.sent.some((m) => m.t === "redial"));
  h.reply("redial");

  // A's start timer: the task is B's now: A forgets it, ends nothing, fails nothing.
  await A.fire(NOT_STARTED_MS);
  assert.equal(A.sup.runs.size, 0);
  assert.ok(!log.some((l) => /fail|stop|pause/.test(l)), log.join(" "));
  assert.deepEqual(await task(runId), { status: "live", owner: "proc-b", end_reason: null });
  assert.equal(await A.sup.liveState(runId), "live", "the page's token route on A sees the browser up on B");

  // [Take over] pressed on a page served by A.
  await settle();
  const port = await A.sup.port(runId);
  assert.ok(port);
  const r = port.request({ t: "takeover", on: true });
  await until(() => h.sent.some((m) => m.t === "takeover"));
  h.reply("takeover");
  assert.deepEqual(await r, { ok: true });

  // A viewer whose page socket is on A: frames from B's link, the page's messages back to it.
  const v = port.openViewer();
  const got: Record<string, unknown>[] = [];
  v.onMessage((m) => void got.push(m));
  await until(() => h.sent.some((m) => m.t === "view_open"));
  const vid = h.sent.find((m) => m.t === "view_open")!.vid as string;
  h.up({ t: "view_out", vid, m: { t: "frame", data: "f".repeat(20_000) } });
  await until(() => got.length === 1);
  assert.equal((got[0]!.data as string).length, 20_000, "a frame longer than one notification arrives whole");
  v.send(JSON.stringify({ k: "vis", on: true }));
  await until(() => h.sent.some((m) => m.t === "view_in"));

  // The run ends; its end hook ran on A: the stop reaches B, which tells the host and closes the task.
  await A.sup.stopAnywhere(runId, "ended");
  await until(() => h.sent.some((m) => m.t === "end"));
  h.up({ t: "bye", why: "ended" });
  h.drop();
  await until(async () => (await task(runId)).status === "ended");
  assert.deepEqual(await task(runId), { status: "ended", owner: "proc-b", end_reason: "ended" });
  assert.ok(log.includes("proc-b:stop:arn-:ended"), "B stops the container (ecs) once the host is gone");
});

test("two web processes: a redial that lands on A takes the task from B with no pause; B's grace ends nothing", async (t) => {
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(keepAlive));
  const log: string[] = [];
  const A = proc("proc-a2", log);
  const B = proc("proc-b2", log);
  const runId = await newRun();
  await B.sup.launch(userId, { run_id: runId, mode: "run" }, { t: "start", run_id: runId });
  const claimed = await claimStartTicket(db.jobs, { ticket: B.tickets.get(runId)!, owner: "proc-b2" });
  const h = hostSocket(claimed!);
  const p = B.sup.onLink(h.l);
  await until(() => h.sent.some((m) => m.t === "start"));
  h.reply("start");
  await p;
  await until(() => h.sent.some((m) => m.t === "redial"));
  const token = h.sent.find((m) => m.t === "redial")!.token as string;
  h.reply("redial");
  await settle();

  h.drop(); // B's link drops (B is restarting, say); the run goes on
  await settle();
  assert.equal(B.sup.stateOf(runId), "starting");
  const again = await claimRedialToken(db.jobs, { token, owner: "proc-a2" });
  assert.ok(again, "the redial is claimed by the process the host reached");
  const h2 = hostSocket(again);
  await A.sup.onRelink(h2.l);
  assert.equal(A.sup.linkOf(runId), h2.l, "A adopted the task: its link is up there");
  assert.equal((await task(runId)).owner, "proc-a2");
  await B.fire(60_000); // B's grace ran out: the task is A's now
  assert.equal(B.sup.runs.size, 0, "B forgot the task");
  assert.ok(!log.some((l) => /pause|fail|stop/.test(l)), log.join(" "));
  assert.equal((await task(runId)).status, "live");
  await A.sup.stop(runId, "ended");
  assert.deepEqual(h2.sent.at(-1), { t: "end", why: "ended" });
});

test("two web processes: at boot a process ends only its own old tasks; a silent owner's task is ended once by another, its run paused", async () => {
  const log: string[] = [];
  const A = proc("proc-a3", log);
  const runStarting = await newRun();
  await A.sup.launch(userId, { run_id: runStarting, mode: "run" }, {});
  const runLive = await newRun();
  await A.sup.launch(userId, { run_id: runLive, mode: "run" }, {});
  await claimStartTicket(db.jobs, { ticket: A.tickets.get(runLive)!, owner: "proc-a3" });

  // A new process (another id) boots: it owned nothing, so nothing ends.
  const C = proc("proc-c3", log);
  await C.sup.boot();
  assert.equal((await task(runStarting)).status, "starting");
  assert.equal((await task(runLive)).status, "live");

  // A restarts with the same stable id: its own task that cannot come back (no redial token) ends now, its run paused.
  const A2 = proc("proc-a3", log);
  await A2.sup.boot();
  assert.deepEqual(await task(runLive), { status: "ended", owner: "proc-a3", end_reason: "host_lost" });
  assert.deepEqual(await task(runStarting), { status: "ended", owner: "proc-a3", end_reason: "not_started" });
  assert.ok(log.includes("proc-a3:pause:host_lost") && log.includes("proc-a3:fail:browser_not_started"), log.join(" "));

  // A task whose owner stopped beating 90 s ago is ended by another process, once.
  const runStale = await newRun();
  const D = proc("proc-d3", log);
  await D.sup.launch(userId, { run_id: runStale, mode: "run" }, {});
  await claimStartTicket(db.jobs, { ticket: D.tickets.get(runStale)!, owner: "proc-d3" });
  await D.sup.beat();
  await C.sup.reap();
  assert.equal((await task(runStale)).status, "live", "a beating owner keeps its task");
  await db.owner.execute(sql`update browser_tasks set owner_seen_at = now() - interval '100 seconds' where run_id = ${runStale}`);
  const before = log.length;
  await Promise.all([C.sup.reap(), A2.sup.reap()]);
  assert.deepEqual(await task(runStale), { status: "ended", owner: "proc-d3", end_reason: "host_lost" });
  assert.equal(log.slice(before).filter((l) => l.endsWith(":pause:host_lost")).length, 1, "one process pauses the run");
  assert.equal(log.slice(before).filter((l) => /:stop:arn-/.test(l)).length, 1, "and stops its container");
  // D (alive after all) learns at its next heartbeat that the task is not its own any more.
  await D.sup.beat();
  assert.equal(D.sup.runs.size, 0);
});

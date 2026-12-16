// D-cloudrun3: the per-run supervisor with fakes for the database, the launcher, the link and the clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BrowserEnd } from "@orchesh/db";
import type { Launcher } from "./launcher";
import { HostLink, type LinkSocket } from "./link";
import { END_GRACE_MS, IDLE_NO_VIEWER_MS, NOT_STARTED_MS, Supervisor, type SupervisorDeps, WALL_CLOCK_MS, decide } from "./supervisor";

const RUN = "44444444-4444-4444-8444-444444444444";
/** The redial grace in these tests (not the 60 s rotation, so a fired timer is one or the other). */
const GRACE = 61_000;
const s = { run_id: RUN, mode: "training" };

function rig(o: { kind?: "local" | "ecs"; startFails?: boolean; noLauncher?: boolean; redial?: boolean } = {}) {
  const log: string[] = [];
  const metered = new Map<string, { ms: number; bytes: number }>();
  const clock = { now: 1_000_000, status: "running" as string | null, resumable: null as { userId: string; start: Record<string, unknown> } | null, keep: [] as string[] };
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const launcher: Launcher = {
    kind: o.kind ?? "ecs",
    start: async (i) => {
      log.push(`launch:${i.runId}:${i.ticket}`);
      if (o.startFails) throw new Error("no capacity");
      return { ref: "ref-1" };
    },
    stop: async (ref, why) => void log.push(`stop:${ref}:${why}`),
  };
  const d: SupervisorDeps = {
    launcher: async () => (o.noLauncher ? null : launcher),
    dialUrl: () => "wss://app.example.in/api/browser/host",
    createTask: async (u, r, k) => (log.push(`task:${u}:${r}:${k}`), { taskId: "task-1", ticket: "T".repeat(43) }),
    setRef: async (_u, t, ref) => void log.push(`ref:${t}:${ref}`),
    markServer: async (r) => (log.push(`server:${r}`), true),
    pairCode: async () => "ABCD2345",
    endTask: async (_u, t, why: BrowserEnd) => (log.push(`end:${t}:${why}`), true),
    failRun: async (_u, r, code) => void log.push(`fail:${r}:${code}`),
    pauseRun: async (_u, r, why) => void log.push(`pause:${r}:${why}`),
    runStatus: async () => clock.status,
    meter: async (_u, t, ms, bytes) => {
      const was = metered.get(t) ?? { ms: 0, bytes: 0 };
      const d = { runId: RUN, dMs: Math.max(0, ms - was.ms), dBytes: Math.max(0, bytes - was.bytes) };
      metered.set(t, { ms: was.ms + d.dMs, bytes: was.bytes + d.dBytes });
      return d;
    },
    onBrowserMinutes: async (r, ms, bytes) => void log.push(`credits:${r}:${ms}:${bytes}`),
    keepSites: async () => clock.keep,
    loadState: async (_u, sites) => (log.push(`load:${sites.join(",")}`), sites.map((x) => ({ name: "sid", value: "kept", domain: x, path: "/" }))),
    saveState: async (_u, site, cookies) => void log.push(`save:${site}:${cookies.map((c) => c.name).join(",")}`),
    resumable: async () => clock.resumable,
    ...(o.redial ? {
      issueRedial: async (_u: string, t: string, ttl: number) => {
        const n = log.filter((l) => l.startsWith("redial:")).length + 1;
        log.push(`redial:${t}:${n}:${ttl}`);
        return { id: `rt-${n}`, token: `R${n}`.padEnd(43, "x") };
      },
      dropOtherRedials: async (_u: string, t: string, keep: string) => void log.push(`keep:${t}:${keep}`),
      redialGraceMs: GRACE,
    } : {}),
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
    await new Promise((r) => setImmediate(r));
  };
  return { sup: new Supervisor(d, () => clock.now), log, timers, fire, clock };
}

function link(taskId = "task-1") {
  const sent: Record<string, unknown>[] = [];
  const fns: { message: ((d: unknown) => void)[]; close: (() => void)[] } = { message: [], close: [] };
  const ws: LinkSocket = {
    readyState: 1, OPEN: 1,
    send: (d) => void sent.push(JSON.parse(d) as Record<string, unknown>),
    close: () => fns.close.forEach((f) => f()),
    on: ((ev: "message" | "close", fn: never) => void fns[ev].push(fn)) as LinkSocket["on"],
  };
  const l = new HostLink({ taskId, userId: "user-a", runId: RUN, start: { t: "start", run_id: RUN } }, ws);
  const reply = (id: number, ok = true) => fns.message.forEach((f) => f(JSON.stringify({ t: "reply", id, ok })));
  const replyData = (id: number, data: unknown) => fns.message.forEach((f) => f(JSON.stringify({ t: "reply", id, ok: true, data })));
  const meter = (ms: number, bytes: number) => fns.message.forEach((f) => f(JSON.stringify({ t: "meter", browser_ms: ms, stream_bytes: bytes })));
  const bye = () => {
    fns.message.forEach((f) => f(JSON.stringify({ t: "bye", why: "ended" })));
    fns.close.forEach((f) => f());
  };
  return { l, sent, reply, bye, meter, replyData };
}

const tick = () => new Promise((r) => setImmediate(r));

// supervisor-launch-start-stop
test("supervisor: launch makes a task and starts a host; the link pairs for this run and starts it; run end stops it within the grace", async () => {
  const { sup, log, fire } = rig();
  assert.deepEqual(await sup.launch("user-a", s, { t: "start", run_id: RUN }), { ok: true });
  assert.deepEqual(log, [`server:${RUN}`, `task:user-a:${RUN}:ecs`, `launch:${RUN}:${"T".repeat(43)}`, "ref:task-1:ref-1"]);
  assert.deepEqual(await sup.launch("user-a", s, {}), { ok: false, error: "This task is already starting in the FINORCH browser." });
  const h = link();
  const started = sup.onLink(h.l);
  await tick();
  assert.deepEqual(h.sent[0], { t: "start", start: { t: "start", run_id: RUN }, pairCode: "ABCD2345", id: 1 });
  assert.equal(sup.linkOf(RUN), undefined, "no viewer before the run started");
  h.reply(1);
  await started;
  assert.equal(sup.linkOf(RUN), h.l);
  await fire(NOT_STARTED_MS);
  assert.ok(!log.some((l) => l.startsWith("fail:")), "a started run is not failed by the start timer");
  await sup.stop(RUN, "ended");
  assert.deepEqual(h.sent.at(-1), { t: "end", why: "ended" });
  assert.equal(sup.linkOf(RUN), undefined);
  h.bye();
  await tick();
  assert.deepEqual(log.slice(-2), ["stop:ref-1:ended", "end:task-1:ended"], "ecs: the task is stopped as soon as the host is gone");
  assert.equal(sup.runs.size, 0);
});

test("supervisor: a host that does not say bye is stopped from outside after the grace", async () => {
  const { sup, log, fire } = rig({ kind: "local" });
  await sup.launch("user-a", s, {});
  const h = link();
  const p = sup.onLink(h.l);
  await tick();
  h.reply(1);
  await p;
  await sup.stop(RUN, "wall_clock");
  assert.equal(END_GRACE_MS <= 30_000, true, "the 30 s stop rule");
  await fire(END_GRACE_MS);
  assert.deepEqual(log.slice(-2), ["stop:ref-1:wall_clock", "end:task-1:wall_clock"]);
});

// supervisor-not-started
test("supervisor: no browser within 90 s fails the run with its own code; a failed launch offers the extension", async () => {
  const a = rig();
  await a.sup.launch("user-a", s, {});
  await a.fire(NOT_STARTED_MS);
  assert.deepEqual(a.log.slice(-3), ["stop:ref-1:not_started", "end:task-1:not_started", `fail:${RUN}:browser_not_started`]);
  const late = link();
  await a.sup.onLink(late.l);
  assert.equal(late.l.closed, true, "a host that dials after its run was given up is turned away");

  const b = rig({ startFails: true });
  assert.deepEqual(await b.sup.launch("user-a", s, {}), { ok: false, error: "The FINORCH browser could not start this task.", offerExtension: true });
  assert.equal(b.log.at(-1), "end:task-1:not_started");
  assert.equal(b.sup.runs.size, 0);

  const c = rig({ noLauncher: true });
  assert.equal((await c.sup.launch("user-a", s, {})).offerExtension, true);
  assert.deepEqual(c.log, [], "nothing is made when there is no launcher");
});

test("supervisor: the browser lost mid-run pauses the run at its last saved step; a link for another task is refused", async () => {
  const { sup, log } = rig();
  await sup.launch("user-a", s, {});
  const other = link("task-9");
  await sup.onLink(other.l);
  assert.equal(other.l.closed, true);
  const h = link();
  const p = sup.onLink(h.l);
  await tick();
  h.reply(1);
  await p;
  h.l.close(1006, "gone");
  await tick();
  await tick();
  assert.deepEqual(log.slice(-3), ["stop:ref-1:host_lost", "end:task-1:host_lost", `pause:${RUN}:host_lost`]);
});

// live-stop-rules
test("stop rules (pure): run over, then the 45 min wall clock, then 5 min unwatched while it waits for the user", () => {
  const base = { now: 0, startedAt: 0, status: "running" as string | null, watched: false, waitingSince: undefined as number | undefined, maxMs: WALL_CLOCK_MS, idleMs: IDLE_NO_VIEWER_MS };
  assert.equal(WALL_CLOCK_MS, 45 * 60_000);
  assert.equal(IDLE_NO_VIEWER_MS, 5 * 60_000);
  assert.deepEqual(decide({ ...base, status: "done" }), { stop: "ended", pause: false });
  assert.deepEqual(decide({ ...base, status: null }), { stop: "ended", pause: false }, "a run that is gone");
  assert.deepEqual(decide({ ...base, now: WALL_CLOCK_MS }), { stop: "wall_clock", pause: true });
  assert.deepEqual(decide({ ...base, now: WALL_CLOCK_MS, watched: true }), { stop: "wall_clock", pause: true }, "the wall clock holds even while watched");
  assert.deepEqual(decide({ ...base, now: 10 }), { waitingSince: undefined }, "an agent at work is never idle");
  assert.deepEqual(decide({ ...base, now: 10, status: "waiting_human" }), { waitingSince: 10 }, "waiting starts the idle clock");
  assert.deepEqual(decide({ ...base, now: 10 + IDLE_NO_VIEWER_MS - 1, status: "waiting_human", waitingSince: 10 }), { waitingSince: 10 });
  assert.deepEqual(decide({ ...base, now: 10 + IDLE_NO_VIEWER_MS, status: "waiting_human", waitingSince: 10 }), { stop: "idle_no_viewer", pause: true });
  assert.deepEqual(decide({ ...base, now: 10 + IDLE_NO_VIEWER_MS, status: "waiting_human", waitingSince: 10, watched: true }), { waitingSince: undefined }, "a viewer resets it");
  assert.deepEqual(decide({ ...base, now: IDLE_NO_VIEWER_MS, status: "paused", waitingSince: 0 }), { stop: "idle_no_viewer", pause: false }, "already paused: not paused again");
});

test("supervisor tick: unwatched while waiting for 5 min pauses the run, then stops its browser; a resume starts a new task", async () => {
  const { sup, log, clock } = rig();
  await sup.launch("user-a", s, { t: "start", run_id: RUN, mode: "training" });
  const h = link();
  const p = sup.onLink(h.l);
  await tick();
  h.reply(1);
  await p;
  clock.status = "waiting_human";
  await sup.tick();
  clock.now += IDLE_NO_VIEWER_MS - 1;
  await sup.tick();
  assert.ok(!log.some((l) => l.startsWith("pause:")));
  const v = h.l.openViewer();
  clock.now += 10;
  await sup.tick();
  v.close();
  await sup.tick();
  clock.now += IDLE_NO_VIEWER_MS;
  await sup.tick();
  assert.deepEqual(log.slice(-1), [`pause:${RUN}:idle_no_viewer`]);
  assert.deepEqual(h.sent.at(-1), { t: "end", why: "idle_no_viewer" });
  h.bye();
  await tick();
  assert.equal(sup.runs.size, 0);
  assert.deepEqual(log.slice(-2), ["stop:ref-1:idle_no_viewer", "end:task-1:idle_no_viewer"]);
  // Resume: only a run whose last browser a rule stopped gets a new one, with the same start message.
  assert.equal(await sup.resumed(RUN), null);
  clock.resumable = { userId: "user-a", start: { t: "start", run_id: RUN, mode: "training" } };
  assert.deepEqual(await sup.resumed(RUN), { ok: true });
  assert.equal(log.filter((l) => l.startsWith("launch:")).length, 2);
  assert.equal(await sup.resumed(RUN), null, "never two browsers for one run");
});

test("supervisor tick: the wall clock pauses and stops even while watched; a run that ended stops its browser", async () => {
  const { sup, log, clock } = rig();
  await sup.launch("user-a", s, {});
  const h = link();
  const p = sup.onLink(h.l);
  await tick();
  h.reply(1);
  await p;
  h.l.openViewer();
  clock.now += WALL_CLOCK_MS;
  await sup.tick();
  assert.deepEqual(log.slice(-1), [`pause:${RUN}:wall_clock`]);
  assert.deepEqual(h.sent.at(-1), { t: "end", why: "wall_clock" });

  const b = rig();
  await b.sup.launch("user-a", s, {});
  const h2 = link();
  const p2 = b.sup.onLink(h2.l);
  await tick();
  h2.reply(1);
  await p2;
  b.clock.status = "done";
  await b.sup.tick();
  assert.deepEqual(h2.sent.at(-1), { t: "end", why: "ended" });
  assert.ok(!b.log.some((l) => l.startsWith("pause:")));
});

// live-meter
test("supervisor meter: each report adds only its growth to the run, the credits hook gets the growth; the last one is kept before the task closes", async () => {
  const { sup, log } = rig();
  await sup.launch("user-a", s, {});
  const h = link();
  const p = sup.onLink(h.l);
  await tick();
  h.reply(1);
  await p;
  h.meter(15_000, 1000);
  h.meter(15_000, 1000); // a repeat adds nothing
  h.meter(30_000, 1500);
  await sup.stop(RUN, "ended");
  h.meter(31_000, 1500); // the last meter, sent before bye
  h.bye();
  await tick();
  await tick();
  assert.deepEqual(log.filter((l) => l.startsWith("credits:")), [`credits:${RUN}:15000:1000`, `credits:${RUN}:15000:500`, `credits:${RUN}:1000:0`]);
  assert.ok(log.indexOf(`credits:${RUN}:1000:0`) < log.indexOf("end:task-1:ended"), "the last meter is kept before the task is closed");
});

test("supervisor: a viewer on a hidden page is not someone watching", async () => {
  const { sup, log, clock } = rig();
  await sup.launch("user-a", s, {});
  const h = link();
  const p = sup.onLink(h.l);
  await tick();
  h.reply(1);
  await p;
  const v = h.l.openViewer();
  v.send(JSON.stringify({ k: "vis", on: false }));
  assert.equal(h.l.viewerCount, 1);
  assert.equal(h.l.watchers, 0);
  clock.status = "waiting_human";
  await sup.tick();
  clock.now += IDLE_NO_VIEWER_MS;
  await sup.tick();
  assert.deepEqual(log.slice(-1), [`pause:${RUN}:idle_no_viewer`]);
});

// stay-signed-in
test("supervisor stay signed in: only opted-in sites; their cookies go in before start and are kept (each site its own) before the browser stops", async () => {
  const off = rig();
  await off.sup.launch("user-a", s, {});
  const h0 = link();
  const p0 = off.sup.onLink(h0.l);
  await tick();
  h0.reply(1);
  await p0;
  await off.sup.stop(RUN, "ended");
  assert.ok(!off.log.some((l) => /^(load|save):/.test(l)), "default off: nothing is read or kept");
  assert.ok(!h0.sent.some((m) => m.t === "state_in" || m.t === "state_out"));

  const { sup, log, clock } = rig();
  clock.keep = ["portal.example", "bank.example"];
  await sup.launch("user-a", s, {});
  const h = link();
  const p = sup.onLink(h.l);
  await tick();
  await tick();
  assert.deepEqual(h.sent.map((m) => m.t), ["state_in", "start"], "the kept sign-ins go in before the run starts");
  assert.equal((h.sent[0]!.cookies as unknown[]).length, 2);
  h.reply(1);
  await p;
  const stopping = sup.stop(RUN, "ended");
  await tick();
  const out = h.sent.at(-1)!;
  assert.deepEqual([out.t, out.sites], ["state_out", ["portal.example", "bank.example"]]);
  h.replyData(out.id as number, { cookies: [
    { name: "a", value: "1", domain: ".portal.example", path: "/" },
    { name: "b", value: "2", domain: "login.bank.example", path: "/" },
    { name: "c", value: "3", domain: "tracker.example", path: "/" },
  ] });
  await stopping;
  assert.deepEqual(log.filter((l) => l.startsWith("save:")), ["save:portal.example:a", "save:bank.example:b"], "each site keeps only its own; another site's cookie is never kept");
  assert.deepEqual(h.sent.at(-1), { t: "end", why: "ended" }, "end goes after the sign-ins are kept");
});

// live-redial (D-cloudrun10)
test("supervisor redial: after the start the host gets a redial token; a drop then does not pause the run; the host dials again and the task goes on", async () => {
  const { sup, log, fire } = rig({ redial: true });
  await sup.launch("user-a", s, {});
  const h = link();
  const p = sup.onLink(h.l);
  await tick();
  h.reply(1);
  await p.then(() => undefined, () => undefined);
  await tick();
  const rd = h.sent.find((m) => m.t === "redial")!;
  assert.deepEqual([rd.t, rd.token, rd.ttl_ms], ["redial", "R1".padEnd(43, "x"), 150_000], "a redial token goes over the link once the run started");
  h.reply(rd.id as number);
  await tick();
  assert.ok(log.includes("keep:task-1:rt-1"), "acknowledged: the task's older tokens go");
  // Rotation: a new token every REDIAL_ROTATE_MS while the link is up.
  await fire(60_000);
  await tick();
  const rd2 = h.sent.filter((m) => m.t === "redial")[1]!;
  assert.equal(rd2.token, "R2".padEnd(43, "x"));
  h.reply(rd2.id as number);
  await tick();

  h.l.close(1006, "gone");
  await tick();
  assert.ok(!log.some((l) => /^(pause|stop|end):/.test(l)), "the run goes on while the host dials again");
  assert.equal(sup.stateOf(RUN), "starting", "the page waits (no viewer token) while the link is down");
  assert.equal(sup.linkOf(RUN), undefined, "no takeover over a dead link");

  const back = link();
  await sup.onRelink(back.l);
  await tick();
  assert.equal(back.l.closed, false);
  assert.equal(sup.linkOf(RUN), back.l);
  assert.equal(sup.stateOf(RUN), "live");
  assert.ok(back.sent.some((m) => m.t === "redial"), "a fresh token over the new link");
  assert.ok(!back.sent.some((m) => m.t === "start"), "the run is not started again");
  await fire(GRACE);
  assert.ok(!log.some((l) => /^(pause|stop|end):/.test(l)), "the grace timer was cancelled by the redial");
  back.meter(5_000, 10);
  await tick();
  assert.ok(log.includes(`credits:${RUN}:5000:10`), "the meter goes on over the new link");
  await sup.stop(RUN, "ended");
  assert.deepEqual(back.sent.at(-1), { t: "end", why: "ended" });
});

test("supervisor redial: the grace past with no redial pauses the run as before; a redial for a task that is not waiting is turned away", async () => {
  const { sup, log, fire } = rig({ redial: true });
  await sup.launch("user-a", s, {});
  const h = link();
  const p = sup.onLink(h.l);
  await tick();
  h.reply(1);
  await p;
  await tick();
  const stray = link();
  await sup.onRelink(stray.l);
  assert.equal(stray.l.closed, true, "the link is up: a redial is not expected");
  h.reply(h.sent.find((m) => m.t === "redial")!.id as number);
  await tick();
  h.l.close(1006, "gone");
  await tick();
  await fire(GRACE);
  await tick();
  assert.deepEqual(log.slice(-3), ["stop:ref-1:host_lost", "end:task-1:host_lost", `pause:${RUN}:host_lost`]);
  const late = link();
  await sup.onRelink(late.l);
  assert.equal(late.l.closed, true, "too late: the task is over");
});

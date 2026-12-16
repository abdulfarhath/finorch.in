// D-cloudrun3: the per-run supervisor with fakes for the database, the launcher, the link and the clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BrowserEnd } from "@orchesh/db";
import type { Launcher } from "./launcher";
import { HostLink, type LinkSocket } from "./link";
import { END_GRACE_MS, NOT_STARTED_MS, Supervisor, type SupervisorDeps } from "./supervisor";

const RUN = "44444444-4444-4444-8444-444444444444";
const s = { run_id: RUN, mode: "training" };

function rig(o: { kind?: "local" | "ecs"; startFails?: boolean; noLauncher?: boolean } = {}) {
  const log: string[] = [];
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
  return { sup: new Supervisor(d), log, timers, fire };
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
  const bye = () => {
    fns.message.forEach((f) => f(JSON.stringify({ t: "bye", why: "ended" })));
    fns.close.forEach((f) => f());
  };
  return { l, sent, reply, bye };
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

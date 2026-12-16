/**
 * D-cloudrun3: the supervisor of per-run live browsers (BROWSER_LAUNCHER=local|ecs). For each run in the live browser:
 * make a task with a 60 s single-use start ticket, start one host for it (launcher.ts), take its dial-home link
 * (link.ts), pair it with a code bound to the run (G6) and start the run; stop it when the run ends.
 * State is in this process (the link lives where the host dialled); the database keeps the task row, the ticket's hash, the
 * end reason and the meters.
 */
import type { BrowserEnd } from "@orchesh/db";
import type { HostLink } from "./link";
import type { Launcher } from "./launcher";
import type { LiveResult, LiveStart } from "./live";

/** The host must dial home and take the start within this, or the run fails with browser_end `not_started` (G8). */
export const NOT_STARTED_MS = 90_000;
/** After `end`, the host has this long to say bye before its task is stopped from outside (the 30 s stop rule). */
export const END_GRACE_MS = 20_000;

export const notSetUp = (): LiveResult => ({ ok: false, error: "The FINORCH browser is not set up on this server.", offerExtension: true });

export interface SupervisorDeps {
  launcher: () => Promise<Launcher | null>;
  dialUrl: () => string | null;
  createTask: (userId: string, runId: string, launcher: "local" | "ecs", start: Record<string, unknown>) => Promise<{ taskId: string; ticket: string }>;
  setRef: (userId: string, taskId: string, ref: string) => Promise<void>;
  markServer: (runId: string, userId: string) => Promise<boolean>;
  pairCode: (userId: string, runId: string) => Promise<string>;
  endTask: (userId: string, taskId: string, reason: BrowserEnd) => Promise<boolean>;
  /** The browser never came up: the run fails with its own code (the credits module refunds it, other branch). */
  failRun: (userId: string, runId: string, code: "browser_not_started") => Promise<void>;
  /** The browser went away mid-run: the run is paused at its last saved step (resume starts a new browser). */
  pauseRun: (userId: string, runId: string, why: BrowserEnd) => Promise<void>;
  setTimer?: (fn: () => void, ms: number) => { cancel(): void };
  log?: (msg: string) => void;
}

interface Entry {
  userId: string;
  runId: string;
  taskId: string;
  launcher: Launcher;
  ref?: string;
  link?: HostLink;
  startedAt: number;
  started: boolean;
  /** Set once the task is being stopped (why). */
  ending?: BrowserEnd;
  timers: { cancel(): void }[];
}

const defaultTimer = (fn: () => void, ms: number) => {
  const t = setTimeout(fn, ms);
  t.unref();
  return { cancel: () => clearTimeout(t) };
};

export class Supervisor {
  readonly runs = new Map<string, Entry>();
  private readonly timer: NonNullable<SupervisorDeps["setTimer"]>;

  constructor(readonly d: SupervisorDeps, private readonly now: () => number = Date.now) {
    this.timer = d.setTimer ?? defaultTimer;
  }

  /** Start a run in a new live browser. The answer comes as soon as the task is launched; the browser comes up in the background. */
  async launch(userId: string, s: LiveStart, startMsg: Record<string, unknown>): Promise<LiveResult> {
    if (this.runs.has(s.run_id)) return { ok: false, error: "This task is already starting in the FINORCH browser." };
    const [launcher, dialUrl] = [await this.d.launcher(), this.d.dialUrl()];
    if (!launcher || !dialUrl) return notSetUp();
    if (!(await this.d.markServer(s.run_id, userId))) return { ok: false, error: "Task not found." };
    const { taskId, ticket } = await this.d.createTask(userId, s.run_id, launcher.kind, startMsg);
    const e: Entry = { userId, runId: s.run_id, taskId, launcher, startedAt: this.now(), started: false, timers: [] };
    this.runs.set(s.run_id, e);
    try {
      e.ref = (await launcher.start({ runId: s.run_id, taskId, ticket, dialUrl })).ref;
    } catch (err) {
      this.d.log?.(`live browser launch failed: ${err instanceof Error ? err.message : "unknown"}`);
      this.runs.delete(s.run_id);
      await this.d.endTask(userId, taskId, "not_started").catch(() => undefined);
      return { ok: false, error: "The FINORCH browser could not start this task.", offerExtension: true };
    }
    await this.d.setRef(userId, taskId, e.ref).catch(() => undefined);
    e.timers.push(this.timer(() => void this.notStarted(e), NOT_STARTED_MS));
    return { ok: true };
  }

  /** A host dialled home (ticket claimed, hello matched): pair it for this run and start the run. */
  async onLink(link: HostLink): Promise<void> {
    const e = this.runs.get(link.runId);
    if (!e || e.taskId !== link.task.taskId || e.ending || e.link) return link.close(4409, "not expected");
    e.link = link;
    link.onClose(() => void this.linkClosed(e));
    const r = await link.request({ t: "start", start: link.task.start, pairCode: await this.d.pairCode(e.userId, e.runId) });
    if (!r.ok) return void this.stop(e.runId, "not_started");
    e.started = true;
    for (const t of e.timers.splice(0)) t.cancel();
  }

  /** The link of a run (for the viewer relay and takeover), when its browser is up. */
  linkOf(runId: string): HostLink | undefined {
    const e = this.runs.get(runId);
    return e?.started && !e.ending ? e.link : undefined;
  }

  /** Stop the run's browser: `end` over the link, and the task is stopped from outside if it has not said bye in time. */
  async stop(runId: string, why: BrowserEnd): Promise<void> {
    const e = this.runs.get(runId);
    if (!e || e.ending) return;
    e.ending = why;
    for (const t of e.timers.splice(0)) t.cancel();
    if (e.link && !e.link.closed) {
      e.link.send({ t: "end", why });
      e.timers.push(this.timer(() => void this.finish(e, true), END_GRACE_MS));
    } else await this.finish(e, true);
  }

  private async notStarted(e: Entry): Promise<void> {
    if (e.started || e.ending) return;
    await this.stop(e.runId, "not_started");
    await this.d.failRun(e.userId, e.runId, "browser_not_started").catch(() => undefined);
  }

  private async linkClosed(e: Entry): Promise<void> {
    if (e.ending) return this.finish(e, e.launcher.kind === "ecs");
    // The browser went away while the run was on: pause the run at its last saved step (resume starts a new browser).
    e.ending = "host_lost";
    await this.finish(e, true);
    await this.d.pauseRun(e.userId, e.runId, "host_lost").catch(() => undefined);
  }

  /** Once per task: stop it from outside when asked, record why it ended, forget it. */
  private async finish(e: Entry, stopTask: boolean): Promise<void> {
    if (this.runs.get(e.runId) !== e) return;
    this.runs.delete(e.runId);
    for (const t of e.timers.splice(0)) t.cancel();
    if (e.link && !e.link.closed) e.link.close(1000, "end");
    if (stopTask && e.ref) await e.launcher.stop(e.ref, e.ending ?? "ended").catch(() => undefined);
    await this.d.endTask(e.userId, e.taskId, e.ending ?? "ended").catch(() => undefined);
  }
}

/**
 * D-cloudrun3: the supervisor of per-run live browsers (BROWSER_LAUNCHER=local|ecs). For each run in the live browser:
 * make a task with a 60 s single-use start ticket, start one host for it (launcher.ts), take its dial-home link
 * (link.ts), pair it with a code bound to the run (G6) and start the run; stop it when the run ends.
 * State is in this process (the link lives where the host dialled); the database keeps the task row, the ticket's hash, the
 * end reason and the meters.
 * D-cloudrun10: once the run has started, the host holds a redial token (rotated over the link). A link that drops then is not
 * the end: the run goes on and the host dials again within REDIAL_GRACE_MS; only past the grace is the run paused (host_lost).
 */
import type { BrowserEnd } from "@orchesh/db";
import { type LinkCookie, REDIAL_GRACE_MS, REDIAL_ROTATE_MS, REDIAL_TOKEN_TTL_MS, zLinkCookie } from "@orchesh/shared";
import { cookieOfSite } from "./storage-state";
import type { HostLink } from "./link";
import type { Launcher } from "./launcher";
import type { LiveResult, LiveStart } from "./live";

/** The host must dial home and take the start within this, or the run fails with browser_end `not_started` (G8). */
export const NOT_STARTED_MS = 90_000;
/** After `end`, the host has this long to say bye before its task is stopped from outside (the 30 s stop rule). */
export const END_GRACE_MS = 20_000;

/** No one watching while the run waits for the user this long: pause at the last saved step and stop the browser. */
export const IDLE_NO_VIEWER_MS = 5 * 60_000;
/** The hard wall clock of one live-browser task (BROWSER_RUN_MAX_MIN, default 45): pause and stop. */
export const WALL_CLOCK_MS = 45 * 60_000;
/** How often the rules are checked. */
export const TICK_MS = 10_000;

/** The statuses in which the run waits for the user (nothing moves until they act). */
const WAITING = new Set(["waiting_human", "paused", "ready_to_submit", "needs_repair"]);
const FINAL = new Set(["done", "failed", "stopped"]);

export type Verdict = { stop: BrowserEnd; pause: boolean } | { waitingSince: number | undefined };

/**
 * The stop rules of a live browser that is up (pure). In order: the run is over or gone (stop within 30 s); the hard wall
 * clock (pause, stop); no viewer for 5 minutes while the run waits for the user (pause, stop). A run that is already paused is
 * not paused again.
 */
export function decide(o: { now: number; startedAt: number; status: string | null; watched: boolean; waitingSince: number | undefined; maxMs: number; idleMs: number }): Verdict {
  if (o.status === null || FINAL.has(o.status)) return { stop: "ended", pause: false };
  const pause = o.status !== "paused";
  if (o.now - o.startedAt >= o.maxMs) return { stop: "wall_clock", pause };
  if (!WAITING.has(o.status) || o.watched) return { waitingSince: undefined };
  const since = o.waitingSince ?? o.now;
  return o.now - since >= o.idleMs ? { stop: "idle_no_viewer", pause } : { waitingSince: since };
}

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
  /** The run's status now (null: gone). */
  runStatus: (userId: string, runId: string) => Promise<string | null>;
  /**
   * A run moved back to running / waiting: was its last live browser stopped by a rule (idle, wall clock, lost)? Then the
   * owner and the start message to give a new task (it replays from the last saved step). Null otherwise.
   */
  resumable: (runId: string) => Promise<{ userId: string; start: Record<string, unknown> } | null>;
  /** G9: add the host's cumulative meter to the task and the run; the growth added comes back. */
  meter: (userId: string, taskId: string, browserMs: number, streamBytes: number) => Promise<{ runId: string; dMs: number; dBytes: number } | null>;
  /** The credits module's hook (metering.ts onBrowserMinutes), with the growth only. */
  onBrowserMinutes: (runId: string, ms: number, bytes: number) => Promise<void>;
  /** D-cloudrun6: the sites the user keeps signed in on the live browser (empty: nothing is read or kept). */
  keepSites: (userId: string) => Promise<string[]>;
  loadState: (userId: string, sites: string[]) => Promise<LinkCookie[]>;
  saveState: (userId: string, site: string, cookies: LinkCookie[]) => Promise<void>;
  /** D-cloudrun10: a new redial token for the task (its hash is kept); absent = no redial (a lost link pauses at once). */
  issueRedial?: (userId: string, taskId: string, ttlMs: number) => Promise<{ id: string; token: string }>;
  /** The host acknowledged token `keepId`: the task's other tokens go. */
  dropOtherRedials?: (userId: string, taskId: string, keepId: string) => Promise<void>;
  /** The grace after a drop (default REDIAL_GRACE_MS). */
  redialGraceMs?: number;
  maxMs?: number;
  idleMs?: number;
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
  /** Since when the run has waited for the user with no one watching. */
  waitingSince?: number;
  /** Meter reports are kept in order (each adds only the growth since the one before). */
  metering?: Promise<void>;
  /** The "stay signed in" sites read at the start (the same list is kept at the end). */
  keep?: string[];
  timers: { cancel(): void }[];
  /** D-cloudrun10: the host acknowledged a redial token (it can dial again after a drop). */
  redialReady?: boolean;
  /** The link dropped at (ms) and the host may still dial again (no link meanwhile). */
  lostAt?: number;
  /** The next redial token rotation, and the end of the grace after a drop. */
  rotate?: { cancel(): void };
  relink?: { cancel(): void };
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
    link.onUp((m) => {
      if (m.t === "meter") void this.metered(e, m.browser_ms, m.stream_bytes);
    });
    link.onClose(() => void this.linkClosed(e));
    // Stay signed in (opted-in sites only): their kept cookies go in before the run starts.
    e.keep = await this.d.keepSites(e.userId).catch(() => []);
    if (e.keep.length) {
      const cookies = await this.d.loadState(e.userId, e.keep).catch(() => []);
      if (cookies.length) link.send({ t: "state_in", cookies });
    }
    const r = await link.request({ t: "start", start: link.task.start, pairCode: await this.d.pairCode(e.userId, e.runId) });
    if (!r.ok) return void this.stop(e.runId, "not_started");
    e.started = true;
    for (const t of e.timers.splice(0)) t.cancel();
    void this.rotateRedial(e, link);
  }

  /**
   * D-cloudrun10: the host of a live task dialled again with its redial token (claimed already) after its link dropped: the
   * task is re-attached and the run goes on. Turned away when this task is not waiting for its host here.
   */
  async onRelink(link: HostLink): Promise<void> {
    const e = this.runs.get(link.runId);
    if (!e || e.taskId !== link.task.taskId || e.ending || !e.started || e.lostAt === undefined) return link.close(4409, "not expected");
    e.relink?.cancel();
    e.relink = undefined;
    e.lostAt = undefined;
    e.link = link;
    link.onUp((m) => {
      if (m.t === "meter") void this.metered(e, m.browser_ms, m.stream_bytes);
    });
    link.onClose(() => void this.linkClosed(e));
    this.d.log?.("live browser link back (redial)");
    void this.rotateRedial(e, link);
  }

  /** Hand the host a new redial token over its link (and again every REDIAL_ROTATE_MS while the link is up). */
  private async rotateRedial(e: Entry, link: HostLink): Promise<void> {
    e.rotate?.cancel();
    e.rotate = undefined;
    if (!this.d.issueRedial || e.ending || e.link !== link || link.closed) return;
    const t = await this.d.issueRedial(e.userId, e.taskId, REDIAL_TOKEN_TTL_MS).catch(() => null);
    if (t && e.link === link && !link.closed && !e.ending) {
      const r = await link.request({ t: "redial", token: t.token, ttl_ms: REDIAL_TOKEN_TTL_MS }, 10_000);
      if (r.ok) {
        e.redialReady = true;
        await this.d.dropOtherRedials?.(e.userId, e.taskId, t.id).catch(() => undefined);
      }
    }
    if (e.link === link && !link.closed && !e.ending) e.rotate = this.timer(() => void this.rotateRedial(e, link), REDIAL_ROTATE_MS);
  }

  /** Where the run's browser is: coming up (or dialling again after a drop), up, or none here. */
  stateOf(runId: string): "starting" | "live" | null {
    const e = this.runs.get(runId);
    if (!e || e.ending) return null;
    return e.started && e.link ? "live" : "starting";
  }

  /** The link of a run (for the viewer relay and takeover), when its browser is up (not while it dials again). */
  linkOf(runId: string): HostLink | undefined {
    const e = this.runs.get(runId);
    return e?.started && !e.ending && e.link && !e.link.closed ? e.link : undefined;
  }

  /** Stop the run's browser: `end` over the link, and the task is stopped from outside if it has not said bye in time. */
  async stop(runId: string, why: BrowserEnd): Promise<void> {
    const e = this.runs.get(runId);
    if (!e || e.ending) return;
    e.ending = why;
    for (const t of e.timers.splice(0)) t.cancel();
    e.rotate?.cancel();
    e.relink?.cancel();
    if (e.link && !e.link.closed && e.started && e.keep?.length) await this.keepState(e, e.link);
    if (e.link && !e.link.closed) {
      e.link.send({ t: "end", why });
      e.timers.push(this.timer(() => void this.finish(e, true), END_GRACE_MS));
    } else await this.finish(e, true);
  }

  /** One meter report: kept on the task and the run, and the growth goes to the credits hook (in order, one at a time). */
  private metered(e: Entry, ms: number, bytes: number): Promise<void> {
    e.metering = (e.metering ?? Promise.resolve()).then(async () => {
      const d = await this.d.meter(e.userId, e.taskId, ms, bytes).catch(() => null);
      if (d && (d.dMs > 0 || d.dBytes > 0)) await this.d.onBrowserMinutes(d.runId, d.dMs, d.dBytes).catch(() => undefined);
    });
    return e.metering;
  }

  /** The stop rules, for every browser that is up (called every TICK_MS). */
  async tick(): Promise<void> {
    for (const e of [...this.runs.values()]) {
      if (!e.started || e.ending) continue;
      const status = await this.d.runStatus(e.userId, e.runId).catch(() => undefined);
      if (status === undefined || e.ending) continue;
      const v = decide({
        now: this.now(), startedAt: e.startedAt, status, watched: (e.link?.watchers ?? 0) > 0, waitingSince: e.waitingSince,
        maxMs: this.d.maxMs ?? WALL_CLOCK_MS, idleMs: this.d.idleMs ?? IDLE_NO_VIEWER_MS,
      });
      if ("waitingSince" in v) {
        e.waitingSince = v.waitingSince;
        continue;
      }
      // Pause first (the run keeps its last saved step; resume starts a new browser), then stop the browser.
      if (v.pause) await this.d.pauseRun(e.userId, e.runId, v.stop).catch(() => undefined);
      await this.stop(e.runId, v.stop);
    }
  }

  /** A paused live run was resumed: a new task replays it from its last saved step (never while one is up). */
  async resumed(runId: string): Promise<LiveResult | null> {
    if (this.runs.has(runId)) return null;
    const r = await this.d.resumable(runId).catch(() => null);
    if (!r) return null;
    return this.launch(r.userId, { run_id: runId, mode: String(r.start.mode ?? "run") }, r.start);
  }

  /** Stay signed in: read the opted-in sites' cookies from the browser before it stops, and keep each site's own (sealed). */
  private async keepState(e: Entry, link: HostLink): Promise<void> {
    const r = await link.request({ t: "state_out", sites: e.keep! }, 5_000).catch(() => null); // short: the 30 s stop rule
    const raw = (r?.ok ? (r.data as { cookies?: unknown[] } | undefined)?.cookies : undefined) ?? [];
    const cookies = raw.map((c) => zLinkCookie.safeParse(c)).filter((p) => p.success).map((p) => p.data);
    for (const site of e.keep!) await this.d.saveState(e.userId, site, cookies.filter((c) => cookieOfSite(c.domain, site))).catch(() => undefined);
  }

  private async notStarted(e: Entry): Promise<void> {
    if (e.started || e.ending) return;
    await this.stop(e.runId, "not_started");
    await this.d.failRun(e.userId, e.runId, "browser_not_started").catch(() => undefined);
  }

  private async linkClosed(e: Entry): Promise<void> {
    if (e.ending) return this.finish(e, e.launcher.kind === "ecs");
    e.rotate?.cancel();
    e.rotate = undefined;
    // D-cloudrun10: a started run whose host holds a redial token goes on; the host dials again within the grace.
    const grace = this.d.redialGraceMs ?? REDIAL_GRACE_MS;
    if (e.started && e.redialReady && grace > 0) {
      e.link = undefined;
      e.lostAt = this.now();
      e.relink = this.timer(() => void this.relinkLapsed(e), grace);
      return;
    }
    return this.hostLost(e);
  }

  /** The grace after a drop passed with no redial: as a lost link always did. */
  private async relinkLapsed(e: Entry): Promise<void> {
    if (e.link || e.ending || e.lostAt === undefined || this.runs.get(e.runId) !== e) return;
    return this.hostLost(e);
  }

  private async hostLost(e: Entry): Promise<void> {
    // The browser went away while the run was on: pause the run at its last saved step (resume starts a new browser).
    e.ending = "host_lost";
    await this.finish(e, true);
    await this.d.pauseRun(e.userId, e.runId, "host_lost").catch(() => undefined);
  }

  /** Once per task: stop it from outside when asked, record why it ended, forget it. */
  private async finish(e: Entry, stopTask: boolean): Promise<void> {
    if (this.runs.get(e.runId) !== e) return;
    this.runs.delete(e.runId);
    await e.metering?.catch(() => undefined); // the last meter (sent before bye) is kept before the task is closed
    for (const t of e.timers.splice(0)) t.cancel();
    e.rotate?.cancel();
    e.relink?.cancel();
    if (e.link && !e.link.closed) e.link.close(1000, "end");
    if (stopTask && e.ref) await e.launcher.stop(e.ref, e.ending ?? "ended").catch(() => undefined);
    await this.d.endTask(e.userId, e.taskId, e.ending ?? "ended").catch(() => undefined);
  }
}

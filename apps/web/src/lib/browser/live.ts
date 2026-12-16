/**
 * D-srv / D-cloudrun1: the ONE way a run starts in the FINORCH live browser and ends there, for every caller (the chat's
 * /api/browser/start, an API-started run, a workflow's skill run).
 *  - mode `per_run` (BROWSER_LAUNCHER=local|ecs): one short-lived container per run that dials home (supervisor.ts).
 *  - mode `shared` (BROWSER_HOST_SECRET set, no launcher): the older one-Chrome-per-user host, kept for dev until the new
 *    path is proven (D-cloudrun2).
 * Both: the run is marked `runs.where = 'server'` (G4); a pairing code made FOR THIS RUN pairs a device bound to it (G6);
 * the run's end revokes that device and stops its browser.
 */
import type { IncomingMessage } from "node:http";
import { blobStoreFromEnv, keyProviderFromEnv } from "@orchesh/vault";
import type { Duplex } from "node:stream";
import type { WebSocketServer } from "ws";
import {
  afterCommit, and, claimRedialToken, claimStartTicket, createBrowserTask, dropOtherRedialTokens, endBrowserTask, endOwnedTasks, eq, extensionPairCodes,
  heartbeatTasks, isNull, isTerminal, issueRedialToken, lastBrowserTask, onRunEnd, meterBrowserTask, openTaskOfRun, reapStaleTasks, revokeRunDevices, runs,
  setTaskRef, taskOwnerOf, transition, withUser,
} from "@orchesh/db";
import { startRefusal } from "./guards";
import { hostConfig, httpHostClient } from "./host-client";
import { dialUrlOf, launcherFromEnv } from "./launcher";
import { handleHostUpgrade } from "./link";
import { onBrowserMinutes } from "./metering";
import { sealedStateStore, type StateStore } from "./storage-state";
import { taskSettingsOf } from "./task-settings";
import { serverRuns } from "./registry";
import { pgBus } from "./relay";
import { HEARTBEAT_MS, OWNER_STALE_MS, Supervisor, type SupervisorDeps, TICK_MS, WALL_CLOCK_MS } from "./supervisor";
import { randomUUID } from "node:crypto";

/** A stop rule ended the last browser of the run (not the run's own end): resume starts a new one. */
const RESUMABLE_ENDS = new Set(["idle_no_viewer", "wall_clock", "host_lost"]);

/** What the app hands the worker (ids, mode, page, title, palette: never a value, R2). */
export interface LiveStart { run_id: string; mode: string; start_url?: string; title?: string; who?: string }
export interface LiveResult { ok: boolean; error?: string; /** The live browser did not start: offer the user's own Chrome (the extension). */ offerExtension?: true }

export type LiveMode = "per_run" | "shared" | "off";
type Env = Record<string, string | undefined>;

export function liveMode(env: Env = process.env): LiveMode {
  if (env.BROWSER_LAUNCHER === "local" || env.BROWSER_LAUNCHER === "ecs") return "per_run";
  return hostConfig(env) ? "shared" : "off";
}

export const startMessage = (s: LiveStart): Record<string, unknown> => ({
  t: "start", run_id: s.run_id, mode: s.mode,
  ...(s.start_url ? { start_url: s.start_url } : {}), ...(s.title ? { title: s.title } : {}), ...(s.who ? { who: s.who } : {}),
});

/** G6: a one-time pairing code for ONE run of this user (the device it pairs may drive that run only). Older unused codes of the run go. */
export async function createRunPairCode(userId: string, runId: string): Promise<string> {
  const [{ appDb }, { newPairCode, PAIR_CODE_TTL_MS, sha256Hex }] = await Promise.all([import("../db"), import("../device")]);
  const code = newPairCode();
  await withUser(appDb(), userId, async (tx) => {
    await tx.delete(extensionPairCodes).where(and(eq(extensionPairCodes.runId, runId), isNull(extensionPairCodes.usedAt)));
    await tx.insert(extensionPairCodes).values({ userId, runId, codeHash: sha256Hex(code), expiresAt: new Date(Date.now() + PAIR_CODE_TTL_MS) });
  });
  return code;
}

export interface LiveDeps {
  mode: () => LiveMode;
  hasSocket: (runId: string) => boolean | Promise<boolean>;
  isServer: (runId: string, userId: string) => Promise<boolean>;
  mark: (runId: string, userId: string, server: boolean) => Promise<boolean>;
  pairCode: (userId: string, runId: string) => Promise<string>;
  /** The shared host (mode `shared`): pair + start in the user's Chrome. */
  shared: () => { start(o: { userId: string; start: Record<string, unknown>; pairCode?: string }): Promise<{ ok: boolean; error?: string }> } | null;
  /** The per-run launcher path (mode `per_run`, supervisor.ts). */
  perRun: (userId: string, s: LiveStart) => Promise<LiveResult>;
}

/** Start a run in the live browser. Refused when the run already has a device (one device per run). */
export async function startLiveWith(d: LiveDeps, userId: string, s: LiveStart): Promise<LiveResult> {
  const mode = d.mode();
  if (mode === "off") return { ok: false, error: "The FINORCH browser is not set up on this server.", offerExtension: true };
  const refused = startRefusal({ hasSocket: await d.hasSocket(s.run_id), isServerRun: await d.isServer(s.run_id, userId) });
  if (refused) return { ok: false, error: refused };
  if (mode === "per_run") return d.perRun(userId, s);
  const host = d.shared();
  if (!host) return { ok: false, error: "The FINORCH browser is not set up on this server.", offerExtension: true };
  try {
    // Every run pairs anew with a code bound to it (G6): the host unpairs the user's Chrome first (host.ts startRun).
    // shortcut: the shared (dev) host sends no meter, so its runs keep browser_ms / stream_bytes at 0 and the credits hook is not called — upgrade: retire the shared host once per-run tasks are proven.
    const r = await host.start({ userId, start: startMessage(s), pairCode: await d.pairCode(userId, s.run_id) });
    if (r.ok) await d.mark(s.run_id, userId, true);
    return r.ok ? { ok: true } : { ok: false, error: r.error ?? "The FINORCH browser could not start this task.", offerExtension: true };
  } catch {
    return { ok: false, error: "The FINORCH browser is not available right now.", offerExtension: true };
  }
}

const appDeps = (): LiveDeps => ({
  mode: () => liveMode(),
  hasSocket: async (runId) => (await import("../ws/gateway")).hasSocket(runId),
  // D-startcard1: a run placed in the live browser at creation is not refused; one whose live browser is up already is.
  isServer: serverRuns.isLive,
  mark: serverRuns.mark,
  pairCode: createRunPairCode,
  shared: () => {
    const cfg = hostConfig();
    return cfg ? httpHostClient(cfg) : null;
  },
  perRun: (userId, s) => supervisor().launch(userId, s, startMessage(s)),
});

// ── per run (D-cloudrun3) ────────────────────────────────────────────────────

const appDbOf = async () => (await import("../db")).appDb();
const jobsDbOf = async () => (await import("../db")).dbFor("JOBS_DATABASE_URL");

/**
 * D-cloudrun11: this web process's id on browser_tasks.owner. FINORCH_PROCESS_ID when set (a stable name per container: at
 * boot it ends its own old tasks that cannot come back), else a random id for this boot (it owns nothing at boot).
 */
export function processIdFrom(env: Record<string, string | undefined> = process.env): string {
  const v = env.FINORCH_PROCESS_ID;
  return v && /^[A-Za-z0-9._-]{1,64}$/.test(v) ? v : randomUUID();
}

/** "Stay signed in" storage: the vault key seals, the blob store keeps (S3 in production). Null when the vault is not set up. */
export function stateStore(): StateStore | null {
  try {
    return sealedStateStore({ kp: keyProviderFromEnv(), blobs: blobStoreFromEnv() });
  } catch {
    return null;
  }
}

/** The supervisor's database and run moves, as this app does them (RLS: each under the run's own user). */
export const appSupervisorDeps = (pid = processIdFrom()): SupervisorDeps => ({
  processId: pid,
  launcher: () => launcherFromEnv(),
  dialUrl: () => dialUrlOf(),
  createTask: async (userId, runId, launcher, start) => withUser(await appDbOf(), userId, (tx) => createBrowserTask(tx, { userId, runId, launcher, start, owner: pid })),
  setRef: async (userId, taskId, ref) => withUser(await appDbOf(), userId, (tx) => setTaskRef(tx, taskId, ref)),
  markServer: (runId, userId) => serverRuns.mark(runId, userId, true),
  pairCode: createRunPairCode,
  endTask: async (userId, taskId, reason) => withUser(await appDbOf(), userId, (tx) => endBrowserTask(tx, { taskId, reason })),
  failRun: async (userId, runId, code) => {
    const [{ auditAs }, { runStatusChanged }] = await Promise.all([import("../audit"), import("../runs")]);
    const run = await withUser(await appDbOf(), userId, async (tx) => {
      const r = await transition(tx, runId, "failed");
      await auditAs(tx, { userId, actor: "system" }, "run.fail", runId, code);
      return r;
    });
    runStatusChanged(run.id, run.status);
  },
  pauseRun: async (userId, runId, why) => {
    const [{ controlRun, runStatusChanged }] = await Promise.all([import("../runs")]);
    const run = await withUser(await appDbOf(), userId, (tx) => controlRun(tx, { userId, actor: `system:${why}` }, runId, "pause"));
    runStatusChanged(run.id, run.status);
  },
  runStatus: async (userId, runId) => withUser(await appDbOf(), userId, async (tx) => (await tx.select({ s: runs.status }).from(runs).where(eq(runs.id, runId)))[0]?.s ?? null),
  resumable: async (runId) => {
    const jobs = (await import("../db")).dbFor("JOBS_DATABASE_URL");
    const [r] = await jobs.select({ userId: runs.userId, where: runs.where, status: runs.status }).from(runs).where(eq(runs.id, runId)).limit(1);
    if (!r || r.where !== "server" || isTerminal(r.status)) return null;
    const t = await withUser(await appDbOf(), r.userId, (tx) => lastBrowserTask(tx, runId));
    return t && t.status === "ended" && RESUMABLE_ENDS.has(t.endReason ?? "") ? { userId: r.userId, start: t.start as Record<string, unknown> } : null;
  },
  meter: async (userId, taskId, browserMs, streamBytes) => withUser(await appDbOf(), userId, (tx) => meterBrowserTask(tx, { taskId, browserMs, streamBytes })),
  onBrowserMinutes,
  keepSites: async (userId) => (await withUser(await appDbOf(), userId, (tx) => taskSettingsOf(tx, userId))).keepSignedIn,
  loadState: async (userId, sites) => (await stateStore()?.load(userId, sites)) ?? [],
  saveState: async (userId, site, cookies) => void (await stateStore()?.save(userId, site, cookies)),
  issueRedial: async (userId, taskId, ttlMs) => withUser(await appDbOf(), userId, (tx) => issueRedialToken(tx, { userId, taskId, ttlMs })),
  dropOtherRedials: async (userId, taskId, keepId) => withUser(await appDbOf(), userId, (tx) => dropOtherRedialTokens(tx, { taskId, keepId })),
  // D-cloudrun11: the other web processes (LISTEN/NOTIFY on the jobs pool; one held connection, only once something is relayed).
  bus: pgBus(async () => (await jobsDbOf()).$client, (m) => console.warn(m)),
  taskOwner: async (taskId) => taskOwnerOf(await jobsDbOf(), taskId),
  openTask: async (runId) => openTaskOfRun(await jobsDbOf(), runId),
  heartbeat: async (taskIds) => heartbeatTasks(await jobsDbOf(), { owner: pid, taskIds }),
  reapStale: async () => reapStaleTasks(await jobsDbOf(), { staleMs: OWNER_STALE_MS }),
  endOwnedAtBoot: async () => endOwnedTasks(await jobsDbOf(), { owner: pid }),
  maxMs: (Number(process.env.BROWSER_RUN_MAX_MIN) > 0 ? Number(process.env.BROWSER_RUN_MAX_MIN) * 60_000 : WALL_CLOCK_MS),
  log: (m) => console.warn(m),
});

const gs = globalThis as unknown as { finorchSupervisor?: Supervisor };
/** One supervisor per process (dev reloads share it). */
export function supervisor(): Supervisor {
  if (gs.finorchSupervisor) return gs.finorchSupervisor;
  const sup = (gs.finorchSupervisor = new Supervisor(appSupervisorDeps()));
  // D-cloudrun11: at boot this process ends only its own old tasks that cannot come back (a stable FINORCH_PROCESS_ID; a random
  // id owns none). Another process's tasks are left alone: their owner beats for them, or the stale reap ends them (once) and
  // pauses their runs. A host whose process went away dials again and the process it reaches adopts the task.
  void sup.boot().catch(() => undefined);
  setInterval(() => void sup.beat().catch(() => undefined), HEARTBEAT_MS).unref();
  setInterval(() => void sup.reap().catch(() => undefined), TICK_MS).unref();
  // The stop rules (idle with no viewer, wall clock, run over) every TICK_MS.
  setInterval(() => void sup.tick().catch(() => undefined), TICK_MS).unref();
  // A paused live run resumed by the user: a new browser replays it from the last saved step.
  void import("../runs").then(({ onRunStatus }) => onRunStatus((runId, status) => {
    if (status === "running" || status === "waiting_human") void sup.resumed(runId).catch(() => undefined);
  }));
  return sup;
}

/** server.ts: the host's dial-home upgrade (only when this server starts per-run browsers). */
export function hostLinkUpgrade(wss: WebSocketServer, req: IncomingMessage, socket: Duplex, head: Buffer): void {
  if (liveMode() !== "per_run") {
    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  void handleHostUpgrade(wss, req, socket, head, {
    // The ticket is claimed with the jobs role: the host is no user. The claimed row names the user and the run.
    // D-cloudrun11: the process that takes the link owns the task (it may not be the one that launched it).
    claim: async (ticket) => claimStartTicket(await jobsDbOf(), { ticket, owner: supervisor().pid }),
    // D-cloudrun10: a host whose link dropped dials again with its redial token (single use, the task must still be live).
    redial: async (token) => claimRedialToken(await jobsDbOf(), { token, owner: supervisor().pid }),
    onLink: (link, again) => void (again ? supervisor().onRelink(link) : supervisor().onLink(link)).catch(() => link.close(1011, "start failed")),
  });
}

export const startLive = (userId: string, s: LiveStart): Promise<LiveResult> => startLiveWith(appDeps(), userId, s);

/**
 * A run ended (any final status): if it ran in the live browser, its run-bound devices are revoked (G6) and its browser is
 * told to stop (shared: the host's end; per run: the supervisor stops the container within 30 s).
 */
export async function endLive(runId: string): Promise<void> {
  if (liveMode() === "off") return; // no live browser on this server: nothing to stop (and no jobs pool needed)
  const [{ deviceRevoked }] = await Promise.all([import("../device")]);
  const jobs = (await import("../db")).dbFor("JOBS_DATABASE_URL");
  const [r] = await jobs.select({ userId: runs.userId, where: runs.where }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!r || r.where !== "server") return;
  const ids = await withUser((await import("../db")).appDb(), r.userId, (tx) => revokeRunDevices(tx, runId));
  for (const id of ids) deviceRevoked(id);
  const mode = liveMode();
  if (mode === "per_run") await supervisor().stopAnywhere(runId, "ended"); // D-cloudrun11: the owner may be another process
  if (mode === "shared") {
    const cfg = hostConfig();
    if (cfg) await httpHostClient(cfg).end({ userId: r.userId, runId }).catch(() => undefined);
  }
}

/**
 * D-cloudrun7: a DSC step met in the live browser goes on in the user's own Chrome (their token is there). The run is already
 * paused by the caller; here its live browser stops (browser_end dsc_handback), its run-bound device is revoked, and the run is
 * marked local, so the user's extension can resume it from the last saved step.
 */
export async function handToMyChrome(userId: string, runId: string): Promise<void> {
  const mode = liveMode();
  if (mode === "per_run") await supervisor().stopAnywhere(runId, "dsc_handback");
  else if (mode === "shared") {
    const cfg = hostConfig();
    if (cfg) await httpHostClient(cfg).end({ userId, runId }).catch(() => undefined);
  }
  const { deviceRevoked } = await import("../device");
  const ids = await withUser(await appDbOf(), userId, async (tx) => {
    const revoked = await revokeRunDevices(tx, runId);
    await tx.update(runs).set({ browserEnd: "dsc_handback" }).where(eq(runs.id, runId));
    return revoked;
  });
  for (const id of ids) deviceRevoked(id);
  await serverRuns.mark(runId, userId, false);
}

// Every final move of a run goes through packages/db transition(), which calls onRunEnd INSIDE its transaction: the work
// runs after the commit (a rolled-back end ends nothing). Outside a withUser transaction: on the next tick.
const g = globalThis as unknown as { finorchLiveEndHook?: true };
if (!g.finorchLiveEndHook) {
  g.finorchLiveEndHook = true;
  onRunEnd((runId) => {
    const go = () => void endLive(runId).catch((e: unknown) => console.error("live browser end failed:", e instanceof Error ? e.message : typeof e));
    if (!afterCommit(go)) setTimeout(go, 0).unref();
  });
}

// Per-run browsers: the supervisor (its stop rules and its resume listener) runs from boot.
if (liveMode() === "per_run") supervisor();

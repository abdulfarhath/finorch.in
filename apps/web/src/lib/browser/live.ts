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
import type { Duplex } from "node:stream";
import type { WebSocketServer } from "ws";
import {
  afterCommit, and, claimStartTicket, createBrowserTask, endBrowserTask, eq, extensionPairCodes, isNull, onRunEnd, revokeRunDevices, runs,
  setTaskRef, transition, withUser,
} from "@orchesh/db";
import { startRefusal } from "./guards";
import { hostConfig, httpHostClient } from "./host-client";
import { dialUrlOf, launcherFromEnv } from "./launcher";
import { handleHostUpgrade } from "./link";
import { serverRuns } from "./registry";
import { Supervisor, type SupervisorDeps } from "./supervisor";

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
  isServer: serverRuns.isServer,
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

/** The supervisor's database and run moves, as this app does them (RLS: each under the run's own user). */
export const appSupervisorDeps = (): SupervisorDeps => ({
  launcher: () => launcherFromEnv(),
  dialUrl: () => dialUrlOf(),
  createTask: async (userId, runId, launcher, start) => withUser(await appDbOf(), userId, (tx) => createBrowserTask(tx, { userId, runId, launcher, start })),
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
  log: (m) => console.warn(m),
});

const gs = globalThis as unknown as { finorchSupervisor?: Supervisor };
/** One supervisor per process (dev reloads share it). */
export const supervisor = (): Supervisor => (gs.finorchSupervisor ??= new Supervisor(appSupervisorDeps()));

/** server.ts: the host's dial-home upgrade (only when this server starts per-run browsers). */
export function hostLinkUpgrade(wss: WebSocketServer, req: IncomingMessage, socket: Duplex, head: Buffer): void {
  if (liveMode() !== "per_run") {
    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  void handleHostUpgrade(wss, req, socket, head, {
    // The ticket is claimed with the jobs role: the host is no user. The claimed row names the user and the run.
    claim: async (ticket) => claimStartTicket((await import("../db")).dbFor("JOBS_DATABASE_URL"), { ticket }),
    onLink: (link) => void supervisor().onLink(link).catch(() => link.close(1011, "start failed")),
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
  if (mode === "per_run") await supervisor().stop(runId, "ended");
  if (mode === "shared") {
    const cfg = hostConfig();
    if (cfg) await httpHostClient(cfg).end({ userId: r.userId, runId }).catch(() => undefined);
  }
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

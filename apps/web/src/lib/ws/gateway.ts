/**
 * Extension WebSocket gateway (B4.2, docs/11 T3, apps/extension/CONTRACT.md §4, v3 frames).
 *
 * Upgrade on `/ws?token=<jwt>`: Origin must equal EXTENSION_ORIGIN (else HTTP 403, no socket). Then the socket
 * opens and is closed at once with 4001 (JWT bad, expired or used), 4003 (device not active) or 4004 (run
 * missing, finished, or a `demo` run, which records without a socket). Every inbound frame passes JSON.parse +
 * zClientFrame, must carry this run's `run_id`, and a `seq` strictly above the last one on this connection (else
 * close 4400); every outbound frame passes zServerFrame. The first frame after every (re)connect is
 * `start {mode, title?, who?, start_url?}` (X2), then the run's handler takes over (progress, stuck, WAIT ...).
 * One live socket per run: a new one closes the old with 1000, so a second device forgets the run.
 * D-rev20: frames of one run are handled in arrival order (frame-queue.ts). A run whose socket closes and stays closed
 * for BROWSER_GRACE_MS (another chat's run took the browser) waits for the user (gate SETUP, "waiting for the
 * browser"); its reconnect ends that wait (socket-gone.ts, browser-hold.ts). A pinned run whose tab is gone
 * (`tab_gone` result, a snapshot from another tab) waits the same way ("the tab closed").
 *
 * Two handlers: `training` runs go to engine/training.ts, every other mode to the replay loop (engine/loop.ts).
 * `control` frames (pause / resume / take_over / skip / stop; idempotent, may arrive late from the outbox) go to the
 * handler's onControl when it has one, else they are applied here as run status moves (take_over = pause).
 *
 * One process only: the run loop runs in the process that holds the run's socket, and run status changes reach it
 * through in-process listeners (lib/runs.ts). A second app process is NOT supported. It fails safe: a process takes a
 * Postgres session advisory lock per run before it accepts that run's socket, so a socket for a run that another live
 * process holds is closed with 4001 (the extension retries with a new JWT). The lock goes with the process (its DB
 * session ends), so a restarted app takes the run back at once.
 *
 * Frames are never logged: `do` carries the real value (B4.4).
 * State lives on globalThis: server.ts loads this file through tsx, while route code bundled by Next may
 * import it again for sendToRun / setRunHandler; both copies must share one connection map.
 */
import { randomUUID } from "node:crypto";
import { panelAct, panelEventId, type PanelAct } from "./panel-act";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { RawData, WebSocket, WebSocketServer } from "ws";
import {
  agents, eq, isTerminal, runs, setRunTab, skills, subagents, withUser, type Db,
} from "@orchesh/db";
import {
  ENUMS, helloVerdict, PROTOCOL_VERSION, zClientFrame, zServerFrame, type ClientFrame, type ExtHello, type HelloVerdict, type ControlAction, type RunMode, type ServerFrame,
} from "@orchesh/shared";
import { appDb, dbFor } from "../db";
import { catchUpExtendCards, extendEndHook } from "../extend-end";
import { later } from "../later";
import { getBuild } from "../build-info";
import { isDeviceActive, onDeviceRevoked } from "../device";
import { controlRun, onRunStatus, runStatusChanged } from "../runs";
import { subagentStartUrl, trainingStartUrl } from "../start-url";
import { type RunClaims, verifyRunJwt } from "./jwt";
import { tabCheck } from "./tab-check";
import { frameQueue, type FrameQueue } from "./frame-queue";
import { BROWSER_GRACE_MS, heldResult } from "./socket-gone";
import { holdRun, resumeFromHold, tellNextInQueue } from "./browser-hold";
import { dropExtractWaits, extractReplied, setExtractSender } from "./extract-port";
import { afterFrame, beforeAct, noteAiCall, noteStatus } from "./act-guard"; // its own status listener is registered on import, before the loops'
import { PRESENCE_BEAT_MS, presenceBeat, socketClosed, socketOpened } from "./presence";

import { onModelCall } from "@orchesh/ai-proxy";

export const CLOSE = { done: 1000, badJwt: 4001, revoked: 4003, notActive: 4004, protocol: 4400 } as const;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** Extension -> server frames the replay loop handles. */
export type InFrame = Extract<ClientFrame, { t: "snapshot" | "result" | "gate" | "continue" | "approved" | "secret_filled" }>;
/** Extension -> server frames the training loop handles (control goes to onControl). */
export type TrainingInFrame = Exclude<ClientFrame, { t: "control" | "approve" | "hello" | "extract_reply" }>;
/** Server -> extension frames; the gateway adds `run_id` and `seq`. */
export type OutFrame = DistributiveOmit<ServerFrame, "run_id" | "seq">;

/** Registered by a run loop. `raw` = the parsed frame before zod stripped extra keys. */
interface RunHandler<F = InFrame> {
  /** A socket for the run opened (start or reconnect), after the gateway sent `start`. */
  onOpen(runId: string): void | Promise<void>;
  onFrame(runId: string, msg: F, raw: Record<string, unknown>): void | Promise<void>;
  /** Side panel controls. Without it the gateway applies them as run status moves. */
  onControl?(runId: string, action: ControlAction): void | Promise<void>;
}

/**
 * Registered by lib/controller/panel.ts: the act as a controller event of the run's chat, as the device's user.
 * "pass": the run's loop handles the frame as before (the controller allowed it and the loop's handler is its bound
 * effect, or the run is not its chat's current run); "done": the controller handled or refused it.
 */
export type { PanelAct };
export type PanelHandler = (userId: string, runId: string, eventId: string, act: PanelAct) => Promise<"pass" | "done">;

type Conn = {
  ws: WebSocket; runId: string; userId: string; deviceId: string; training: boolean; inSeq: number; outSeq: number;
  /** D-rev24 (1): this connection's own id (an older extension's press has no press id: connId + seq is its event id). */
  connId: string;
  /** CORE2-5 A4: the run's pinned tab once read or written (runs.tab_id; null = none yet); undefined = not read yet. */
  pin?: number | null;
  /** D-rev20 (review 6): this connection's frames, handled one after another in arrival order. */
  queue: FrameQueue;
  /** A4: the extension's `hello` (protocol + build), or null when none came in time (a build from before A4). */
  hello: Promise<ExtHello | null>;
  gotHello: (h: ExtHello | null) => void;
  /** A4: the protocols differ: no act-bearing frame goes out on this socket (sendToRun), the run is held. */
  outdated?: boolean;
};

/** A4: how long a new socket waits for the extension's `hello` before it counts as a build without one. */
export const HELLO_WAIT_MS = 3000;
/** Frames that make the extension touch the page (R1/R2: never to an extension the server cannot vouch for). */
const ACT_FRAMES: readonly string[] = ["do", "approve_click", "secret_fill", "extract"];

// shortcut: connections live in this process only (one app process in v1; a second one is refused per run by the advisory lock below) — upgrade: sticky routing by run_id, or Postgres LISTEN/NOTIFY to reach the process that holds the socket.
type GatewayState = {
  conns: Map<string, Conn>;
  handler?: RunHandler;
  training?: RunHandler<TrainingInFrame>;
  panel?: PanelHandler;
  /** Runs whose advisory lock this process holds, on `lockConn`. */
  held: Set<string>;
  lockConn?: Promise<PoolClient>;
};
const g = globalThis as unknown as { orcheshWs?: GatewayState };
const state: GatewayState = (g.orcheshWs ??= { conns: new Map(), held: new Set() });

/** pg PoolClient (the last `connect` overload is the callback form, so it is read from its callback). */
type PoolClient = NonNullable<Parameters<Parameters<Db["$client"]["connect"]>[0]>[1]>;
const lockKey = (runId: string) => `orchesh:run-socket:${runId}`;

/** The one jobs-pool session that holds this process's run locks. If it drops, every lock is gone: close all sockets. */
function lockConn(): Promise<PoolClient> {
  return (state.lockConn ??= dbFor("JOBS_DATABASE_URL").$client.connect().then((c) => {
    c.on("error", () => {
      state.lockConn = undefined;
      state.held.clear();
      c.release(true);
      for (const conn of state.conns.values()) conn.ws.close(CLOSE.badJwt, "lock lost"); // reconnect = lock again
    });
    return c;
  }, (e: unknown) => {
    state.lockConn = undefined;
    throw e;
  }));
}

/** True when this process holds (or now took) the run's socket lock. False: another process holds the run. */
async function lockRun(runId: string): Promise<boolean> {
  if (state.held.has(runId)) return true;
  const c = await lockConn();
  const { rows } = await c.query<{ ok: boolean }>("select pg_try_advisory_lock(hashtextextended($1, 0)) as ok", [lockKey(runId)]);
  if (!rows[0]?.ok) return false;
  state.held.add(runId);
  return true;
}

function unlockRun(runId: string): void {
  if (!state.held.delete(runId)) return;
  void lockConn()
    .then((c) => c.query("select pg_advisory_unlock(hashtextextended($1, 0))", [lockKey(runId)]))
    .catch(() => undefined); // session gone: the lock went with it
}

/** The replay loop's handler (every mode but training). */
export function setRunHandler(handler: RunHandler): void {
  state.handler = handler;
}

/** The training loop's handler (FX5.2). */
/** D-core2-2d: the side panel's acts go through the controller (lib/controller/panel.ts registers it at boot). */
export function setPanelHandler(handler: PanelHandler): void {
  state.panel = handler;
}

export function setTrainingHandler(handler: RunHandler<TrainingInFrame>): void {
  state.training = handler;
}

/** True when the run has an open socket in this process. */
/** CORE2-5 phase 2 [use this tab]: the run's pin was cleared (unpinRun): its next snapshot pins the new tab. */
export function forgetPin(runId: string): void {
  const c = state.conns.get(runId);
  if (c) c.pin = undefined;
}

/** D-rev21: true when a run of this user has a socket now (the browser is in use). */
export const browserBusy = (userId: string) => [...state.conns.values()].some((c) => c.userId === userId);

/** D-rev21: a run ended (stopped, done, failed): when the browser is free, the next run in the queue is told. */
async function tellAfterEnd(runId: string): Promise<void> {
  const [owner] = await dbFor("JOBS_DATABASE_URL").select({ userId: runs.userId }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (owner && !browserBusy(owner.userId)) await tellNextInQueue(owner.userId);
}

export const hasSocket = (runId: string) => {
  const c = state.conns.get(runId);
  return !!c && c.ws.readyState === c.ws.OPEN;
};

/** Sends one frame on the run's socket with the next outgoing seq. False when no socket is open or the frame is invalid. */
export function sendToRun(runId: string, frame: OutFrame, extra: Record<string, unknown> = {}): boolean {
  const c = state.conns.get(runId);
  if (!c || c.ws.readyState !== c.ws.OPEN) return false;
  if (c.outdated && ACT_FRAMES.includes(frame.t)) return false; // A4: an out-of-date extension acts on nothing
  // Never-stuck: the one bound on every act, whatever path sent it (act-guard.ts). A stopped run sends nothing, as with no socket.
  if (ACT_FRAMES.includes(frame.t) && beforeAct(runId, { ...(frame as { t: string; act?: unknown }), ...(typeof extra.wait_ms === "number" ? { wait_ms: extra.wait_ms } : {}) }, c.training)) return false;
  const seq = c.outSeq + 1;
  const msg = zServerFrame.safeParse({ ...frame, run_id: runId, seq });
  if (!msg.success) return false;
  c.outSeq = seq;
  // Extras (epoch, value, wait_ms, step_id, ...) go first so they cannot override schema keys or seq.
  c.ws.send(JSON.stringify({ ...extra, ...msg.data, seq }));
  return true;
}
setExtractSender(sendToRun); // feature #7: the extract port sends through this gateway

/** Closes the run's socket (1000 run finished, 4004 run not active). */
export function closeRun(runId: string, code: number): void {
  state.conns.get(runId)?.ws.close(code);
}

/** Handler calls still running (S4 `gatewayIdle`). */
const pending = new Set<Promise<void>>();

/** Runs a handler call without letting a throw or rejection reach the socket. Logs the run id only. */
function call(runId: string, fn: () => void | Promise<void>): void {
  const p: Promise<void> = Promise.resolve()
    .then(fn)
    .catch((e: unknown) => console.error(`ws: run handler failed for run ${runId}:`, e instanceof Error ? e.name : "error"))
    .finally(() => pending.delete(p));
  pending.add(p);
}

/**
 * S4 (SPEC-5 §7, CORE2-0 bench): resolves when no handler call of this gateway is running (new calls that start
 * meanwhile are waited for too). The bench uses it to know the server side is idle; the app does not call it.
 */
export async function gatewayIdle(): Promise<void> {
  while (pending.size) await Promise.allSettled([...pending]);
}

/** A control the run's handler does not take: applied as a run status move (idempotent: same status = no-op). */
async function defaultControl(c: Conn, action: ControlAction): Promise<void> {
  if (action === "skip") return; // only a training run has a stuck step to skip
  const to = action === "take_over" ? "pause" : action;
  try {
    const run = await withUser(appDb(), c.userId, (tx) => controlRun(tx, { userId: c.userId, actor: "extension" }, c.runId, to));
    runStatusChanged(run.id, run.status);
  } catch {
    // An illegal move (already stopped, ...) is a late outbox frame: nothing to do.
  }
}

// Trust boundary: invalid JSON, schema failures and other runs are dropped.
function receive(c: Conn, data: RawData, isBinary: boolean): void {
  if (isBinary) return;
  let raw: unknown;
  try {
    raw = JSON.parse(data.toString());
  } catch {
    return;
  }
  const msg = zClientFrame.safeParse(raw);
  if (!msg.success || msg.data.run_id !== c.runId) return;
  const m = msg.data;
  if (m.seq <= c.inSeq) return c.ws.close(CLOSE.protocol, "seq");
  c.inSeq = m.seq;
  afterFrame(c.runId, m as Parameters<typeof afterFrame>[1], c.training); // never-stuck: activity, progress (a new page), refusals counted as tries
  if (m.t === "hello") return c.gotHello({ protocol: m.protocol, build: m.build }); // A4: read at once, not queued
  // Feature #7: an `extract_reply` is read at once, like `hello`: a caller (a loop step) is waiting for it, so it never queues behind a frame.
  if (m.t === "extract_reply") { extractReplied(c.runId, m); return; }
  const r = raw as Record<string, unknown>;
  // D-rev20 (review 6): queued, so a frame handled at once (a gate) never overtakes the first snapshot's pin write.
  void c.queue(() => handle(c, m, r));
}

/** One checked frame, in arrival order: the tab pin (A4), the held tab (D-rev20), then the run's loop. */
async function handle(c: Conn, m: ClientFrame, r: Record<string, unknown>): Promise<void> {
  if (m.t === "hello") return; // A4: read in `receive`, never a loop frame
  // CORE2-5 A4: the first snapshot pins the run to its tab (runs.tab_id + its host, runs.tab_origin, written once); a
  // snapshot from another tab is dropped, so the loop never acts on a page the run does not own.
  if (m.t === "snapshot" && m.tab_id !== undefined) {
    const tab = m.tab_id;
    if (c.pin === undefined || c.pin === null) {
      // A DB error leaves the run unpinned for now (the next snapshot tries again); the frame still goes on.
      const p = await withUser(appDb(), c.userId, (tx) => setRunTab(tx, c.runId, tab, m.host?.split(":")[0] ?? null)).catch(() => null);
      c.pin = p?.tabId ?? null;
      // D-rev21: the run kept its site and this tab is on another one: not pinned, not used; the run keeps waiting.
      if (p && !p.pinnedNow && p.tabId === null && p.origin) return void (await holdRun(c.userId, c.runId, "tab"));
      // CORE2-5 phase 2 [use this tab]: a held run re-pinned to the tab in front goes on (its hold gate closes).
      if (p?.pinnedNow) await resumeFromHold(c.userId, c.runId).catch(() => undefined);
    }
    if (tabCheck(c.pin, tab) === "wrong_tab") {
      // D-rev20 (review 2): not dropped in silence: the run waits for the user ("the tab closed").
      console.warn(`ws: run ${c.runId}: snapshot from another tab dropped (wrong_tab)`);
      return void (await holdRun(c.userId, c.runId, "tab"));
    }
  }
  // D-rev20 (review 2): the pinned tab is gone. The run waits ("the tab closed"); its loop reads the act as held (it
  // did not run), so it never retries in another tab.
  const held = m.t === "result" ? heldResult(m) : null;
  if (m.t === "result" && held) {
    await holdRun(c.userId, c.runId, "tab");
    return dispatch(c, { ...m, ...held }, { ...r, ...held });
  }
  // D-core2-2d: a side panel press is a controller event of the run's chat (event id = the frame's run id + seq, so
  // a resent frame runs once). Awaited here, so the frames behind it keep their order (the fresh snapshot after it).
  const act = panelAct(m);
  if (act && state.panel) {
    const panel = state.panel;
    const p = panel(c.userId, c.runId, panelEventId(c.runId, c.connId, m), act).catch((e: unknown) => {
      console.error(`ws: panel event failed for run ${c.runId}:`, e instanceof Error ? e.name : "error");
      return "done" as const;
    });
    const tracked = p.then(() => undefined);
    pending.add(tracked);
    const out = await p.finally(() => pending.delete(tracked));
    if (out === "pass" && m.t !== "approve") dispatch(c, m, r);
    return;
  }
  if (m.t === "approve") return; // no controller (a tool without the app): a panel [Yes] clicks nothing
  dispatch(c, m, r);
}

/** Hands a checked frame to the run's loop (training or replay) or applies a side panel control. */
function dispatch(c: Conn, m: ClientFrame, r: Record<string, unknown>): void {
  if (m.t === "result" && m.ms !== undefined) console.log(`ws: run ${c.runId} act ${m.ok ? "ok" : (m.failure ?? "failed")} in ${m.ms} ms`); // B3 speed metric: numbers and a code only
  // Feature #7: an `extract_reply` answers the driver's own request (see `receive`); never a loop frame.
  if (m.t === "extract_reply") return; // resolved in `receive`
  if (m.t === "approve" || m.t === "hello") return; // D-core2-2d: the controller's (approve_click); A4: read in `receive`; never a loop frame
  if (c.training) {
    const h = state.training;
    if (!h) return;
    if (m.t === "control") return call(c.runId, () => (h.onControl ? h.onControl(c.runId, m.action) : defaultControl(c, m.action)));
    return call(c.runId, () => h.onFrame(c.runId, m, r));
  }
  const h = state.handler;
  if (m.t === "control") return call(c.runId, () => (h?.onControl ? h.onControl(c.runId, m.action) : defaultControl(c, m.action)));
  if (m.t === "manual_step") return; // replay sends no `stuck`, so there is no human step to save
  if (h) call(c.runId, () => h.onFrame(c.runId, m, r));
}

const PALETTES: readonly string[] = ENUMS.agentPalette;
type Palette = (typeof ENUMS.agentPalette)[number];

/**
 * The `start` frame for this run (X2): mode, a title without values, the officer palette, and a start page (the
 * training run's own; for a replay, the page its soldier's training run started on), so a restarted worker learns the
 * mode and a run without a tab opens its page.
 */
async function startFrame(c: Conn, mode: RunMode): Promise<OutFrame> {
  return withUser(appDb(), c.userId, async (tx): Promise<OutFrame> => {
    const [run] = await tx.select({ skillId: runs.skillId, loopState: runs.loopState, status: runs.status, tabId: runs.tabId, tabOrigin: runs.tabOrigin }).from(runs).where(eq(runs.id, c.runId));
    // CORE2-5 A4: the pinned tab goes with every (re)connect's `start`, so the worker acts only there.
    const pin = run?.tabId ?? null;
    c.pin = pin;
    // D-rev20 (review 3): with the pin's host: after a browser restart a tab id may belong to another tab.
    const pinned = pin !== null ? { tab_id: pin, ...(run?.tabOrigin ? { tab_origin: run.tabOrigin } : {}) } : {};
    // A4: a start page only for a run that is queued or running. A paused / waiting run that reconnects (worker
    // restart, browser start) never opens its site again; the extension also opens it once per run only.
    const live = run?.status === "queued" || run?.status === "running";
    if (run) noteStatus(c.runId, run.status, isTerminal(run.status), { register: true, training: mode === "training" }); // never-stuck: watched from its first socket
    const own = live ? trainingStartUrl(run?.loopState) : undefined;
    if (mode === "training" || !run?.skillId) return { t: "start", mode, title: "Training", ...(own ? { start_url: own } : {}), ...pinned };
    const [sk] = await tx.select({ name: subagents.name, colour: agents.colour, subagentId: subagents.id }).from(skills)
      .innerJoin(subagents, eq(subagents.id, skills.subagentId)).innerJoin(agents, eq(agents.id, subagents.agentId))
      .where(eq(skills.id, run.skillId)).limit(1);
    const startUrl = !live ? undefined : own ?? (sk ? await subagentStartUrl(tx, sk.subagentId) : undefined);
    return {
      t: "start", mode, title: (sk?.name ?? "Run").slice(0, 80),
      ...(sk && PALETTES.includes(sk.colour) ? { who: sk.colour as Palette } : {}),
      ...(startUrl ? { start_url: startUrl } : {}),
      ...pinned,
    };
  }).catch((): OutFrame => ({ t: "start", mode }));
}

/** A4: the verdict on the socket's `hello`. A same-protocol other build is a soft line in the server log only. */
async function judgeHello(c: Conn): Promise<HelloVerdict> {
  const hello = await c.hello;
  let sha: string | null = null;
  try {
    sha = getBuild().sha;
  } catch {
    sha = null;
  }
  const v = helloVerdict(hello, { protocol: PROTOCOL_VERSION, sha });
  if (v === "outdated") console.warn(`ws: run ${c.runId}: extension protocol ${hello?.protocol ?? "none"} is not ${PROTOCOL_VERSION}: refused`);
  else if (v === "soft") console.warn(`ws: run ${c.runId}: extension build ${hello?.build ?? "?"} is not this app's commit (same protocol): soft warning`);
  return v;
}

/**
 * S4 (SPEC-5 §7, CORE2-0 bench): attaches an already admitted socket. The upgrade path below calls it after the
 * Origin, JWT, device and advisory-lock checks; the bench calls it with a fake socket (`ws`-like: on, send, close,
 * readyState, OPEN, terminate) and the run's claims, so every frame still goes through `receive` (zod + seq) and
 * `startFrame`.
 */
export function attachSocket(ws: WebSocket, claims: RunClaims, mode: RunMode): void {
  let gotHello: (h: ExtHello | null) => void = () => undefined;
  const hello = new Promise<ExtHello | null>((res) => {
    gotHello = res;
    setTimeout(() => res(null), HELLO_WAIT_MS).unref?.();
  });
  const c: Conn = {
    hello, gotHello,
    ws, runId: claims.run_id, userId: claims.user_id, deviceId: claims.ext_session_id, training: mode === "training", inSeq: 0, outSeq: 0,
    connId: randomUUID(),
    queue: frameQueue((e: unknown) => console.error(`ws: frame failed for run ${claims.run_id}:`, e instanceof Error ? e.name : "error")),
  };
  const prev = state.conns.get(c.runId);
  if (prev) {
    dropExtractWaits(c.runId); // feature #7: a call waiting on the replaced socket gets no reply any more: it ends now (lost)
    prev.ws.close(CLOSE.done, "replaced");
  }
  state.conns.set(c.runId, c);
  // D-startcard6: the device's socket is up (the start card's "Your Chrome is connected", any process).
  call(c.runId, () => socketOpened(dbFor("JOBS_DATABASE_URL"), c.deviceId, c.userId));
  ws.on("message", (data, isBinary) => receive(c, data, isBinary));
  ws.on("error", () => ws.terminate());
  ws.on("close", (code?: number) => {
    call(c.runId, () => socketClosed(dbFor("JOBS_DATABASE_URL"), c.deviceId, code)); // clean (1000, 4xxx) or dropped
    if (state.conns.get(c.runId) !== c) return; // replaced: the new socket keeps the lock
    dropExtractWaits(c.runId); // feature #7: an extraction waiting on this socket ends now
    state.conns.delete(c.runId);
    unlockRun(c.runId);
    // D-rev20 (review 1): another chat's run took the browser (or the socket dropped). After a grace time without a
    // new socket, the run waits for the user ("waiting for the browser") instead of being lost.
    setTimeout(() => {
      if (!hasSocket(c.runId)) call(c.runId, async () => {
        // CORE2-5 phase 2 (the browser queue): an ended run frees the browser: the next waiting run is told. D-rev21:
        // only when, after the grace time, no run of this user holds the browser.
        if ((await holdRun(c.userId, c.runId, "browser")) === "ended" && !browserBusy(c.userId)) await tellNextInQueue(c.userId);
      });
    }, BROWSER_GRACE_MS).unref?.();
  });
  // shortcut: no server ping; a dead TCP socket stays in the map until the extension reconnects and replaces it — upgrade: ws.ping() every 30 s and terminate on a missed pong.
  call(c.runId, async () => {
    // A4: who is on the other end? The extension's first frame says its protocol and build.
    const verdict = await judgeHello(c);
    // CONTRACT X2: `start` is the first frame after every (re)connect, then the handler's frames.
    sendToRun(c.runId, await startFrame(c, mode));
    if (verdict === "outdated") {
      // A4: refused: the run waits ("rebuild and reload the extension"); the loop is never opened, nothing acts.
      c.outdated = true;
      await holdRun(c.userId, c.runId, "outdated").catch(() => undefined);
      // Close it: the owner's "continue" must not leave a run "running" on a socket whose loop never opened. With no
      // socket the run falls back to the normal hold and reconnect path (the next hello is judged again, once-card).
      if (state.conns.get(c.runId) === c) c.ws.close(CLOSE.protocol, "outdated");
      return;
    }
    // D-rev20 (review 1): the browser is back: a "waiting for the browser" hold ends and the run goes on.
    await resumeFromHold(c.userId, c.runId).catch(() => undefined);
    const handler = c.training ? state.training : state.handler;
    if (handler && state.conns.get(c.runId) === c) await handler.onOpen(c.runId);
  });
}

/** Claims + run mode, or the close code to send. Each token is consumed here even when a later check fails. */
async function admit(token: string): Promise<{ claims: RunClaims; mode: RunMode } | number> {
  const claims = token && token.length <= 4096 ? await verifyRunJwt(token) : null;
  if (!claims) return CLOSE.badJwt;
  if (!(await isDeviceActive(claims.ext_session_id))) return CLOSE.revoked;
  const [run] = await withUser(appDb(), claims.user_id, (tx) =>
    tx.select({ status: runs.status, mode: runs.mode }).from(runs).where(eq(runs.id, claims.run_id)).limit(1),
  );
  if (!run || isTerminal(run.status) || run.mode === "demo") return CLOSE.notActive; // demo records without a socket (§9)
  return (await lockRun(claims.run_id)) ? { claims, mode: run.mode } : CLOSE.badJwt; // another process holds this run (see header)
}

async function upgrade(wss: WebSocketServer, req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
  socket.on("error", () => socket.destroy());
  const want = process.env.EXTENSION_ORIGIN; // unset fails closed
  if (!want || req.headers.origin !== want) {
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    return;
  }
  const token = new URL(req.url ?? "/", "http://localhost").searchParams.get("token") ?? "";
  const result = await admit(token);
  wss.handleUpgrade(req, socket, head, (ws) => {
    if (typeof result === "number") ws.close(result);
    else attachSocket(ws, result.claims, result.mode);
  });
}

/**
 * Wires the gateway once (server.ts). Returns the `upgrade` handler for `/ws`.
 * Revoked device -> its sockets close with 4003. Run done / failed / stopped -> its socket closes with 1000.
 */
export function startGateway(wss: WebSocketServer): (req: IncomingMessage, socket: Duplex, head: Buffer) => void {
  onDeviceRevoked((deviceId) => {
    for (const c of state.conns.values()) if (c.deviceId === deviceId) c.ws.close(CLOSE.revoked);
  });
  onRunStatus(extendEndHook); // EXT: an extend run that is done gets its end card (lib/extend-end.ts)
  later("extend end cards catch-up", catchUpExtendCards); // EXT: cards a restart lost
  onModelCall(noteAiCall); // never-stuck: a model call of a run is work (the watchdog's silence clock)
  // D-startcard6: the devices with a socket up here are still there (their rows stay `open` and fresh for other processes).
  setInterval(() => void presenceBeat(dbFor("JOBS_DATABASE_URL")).catch(() => undefined), PRESENCE_BEAT_MS).unref();
  onRunStatus((runId, status) => {
    if (isTerminal(status)) {
      closeRun(runId, CLOSE.done);
      // D-rev21: stopping or ending a run (a told one too) passes the browser on.
      // A plain timer like the close grace below (not `later`: the bench does not wait 8 s after every run).
      setTimeout(() => void tellAfterEnd(runId).catch(() => undefined), BROWSER_GRACE_MS).unref?.();
    }
    // Running = no gate open on the server (closeGate, resume). A gate closed in the app must close in the side panel
    // too, else the extension refuses every act with "gate" and the run stalls (e2e B18).
    else if (status === "running") {
      sendToRun(runId, { t: "gate_closed" });
      // Never-stuck: the run runs: a paused / taken over / human-step copy in the extension is old now (a resume or a
      // continue in the chat, not in the panel). Without this the extension refuses every act with "paused".
      sendToRun(runId, { t: "state_changed", facts: ["phase"], phase: "running" });
    }
  });
  // A DB error or a dropped socket during the checks ends the attempt; the extension retries with a new JWT.
  return (req, socket, head) => void upgrade(wss, req, socket, head).catch(() => socket.destroy());
}

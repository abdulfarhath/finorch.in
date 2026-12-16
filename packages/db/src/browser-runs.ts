/**
 * D-cloudrun1 (0044): the database side of the live browser, one container task per run.
 * - runs."where" (G4): where a run's browser is; read under RLS, so another user's run is "not a server run" to you.
 * - browser_viewer_tokens (G5): the 60 s single-use viewer token, sha256 only; claimed by ONE update (works across processes).
 * - browser_tasks: one row per container task; the 60 s single-use start ticket the host dials home with (sha256 only).
 * - extension_sessions.run_id (G6): the live browser's device is bound to its run and revoked when the task stops.
 * - runs.browser_ms / stream_bytes (G9): the host's meter, added as deltas (a repeated or late report adds nothing).
 * Tokens and tickets are random 32 bytes (base64url); only their sha256 is stored, never the token itself.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import type { Db, Tx } from "./client.ts";
import { type BrowserEnd, type RunWhere, browserTasks, browserViewerTokens, extensionSessions, runs } from "./schema.ts";

export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");
export const newBrowserSecret = (): string => randomBytes(32).toString("base64url");

/** The 60 s start ticket and viewer token lifetimes (plan: "60 s single-use"). */
export const START_TICKET_TTL_MS = 60_000;
export const VIEWER_TOKEN_TTL_MS = 60_000;

/** The run's where; null when the run is not visible to this user (RLS) or does not exist. */
export async function runWhereOf(tx: Tx, runId: string): Promise<RunWhere | null> {
  const [r] = await tx.select({ w: runs.where }).from(runs).where(eq(runs.id, runId)).limit(1);
  return r?.w ?? null;
}

export async function setRunWhere(tx: Tx, runId: string, where: RunWhere): Promise<boolean> {
  const r = await tx.update(runs).set({ where, ...(where === "server" ? { browserEnd: null } : {}) }).where(eq(runs.id, runId)).returning({ id: runs.id });
  return r.length === 1;
}

/**
 * D-startcard1: the run already HAS a live browser (an open container task, or an active device bound to it). A run placed
 * in the live browser at creation (runs.where = server) has neither until its start: that start is not "a second device".
 */
export async function runHasLiveBrowser(tx: Tx, runId: string): Promise<boolean> {
  const [t] = await tx.select({ id: browserTasks.id }).from(browserTasks).where(and(eq(browserTasks.runId, runId), ne(browserTasks.status, "ended"))).limit(1);
  if (t) return true;
  const [d] = await tx.select({ id: extensionSessions.id }).from(extensionSessions).where(and(eq(extensionSessions.runId, runId), eq(extensionSessions.status, "active"))).limit(1);
  return !!d;
}

/** A new viewer token for the user's own run (the caller checked the run is a server run). Returns the token itself once. */
export async function createViewerToken(tx: Tx, o: { userId: string; runId: string; now?: Date; ttlMs?: number }): Promise<{ token: string; expiresAt: Date }> {
  const token = newBrowserSecret();
  const expiresAt = new Date((o.now ?? new Date()).getTime() + (o.ttlMs ?? VIEWER_TOKEN_TTL_MS));
  // Spent and expired tokens of this user go when a new one is made (the table stays small without a job).
  await tx.delete(browserViewerTokens).where(and(eq(browserViewerTokens.userId, o.userId), sql`${browserViewerTokens.expiresAt} < ${o.now ?? new Date()}`));
  await tx.insert(browserViewerTokens).values({ userId: o.userId, runId: o.runId, tokenHash: sha256(token), expiresAt });
  return { token, expiresAt };
}

/**
 * Spend a viewer token: ONE update that matches only an unused, unexpired token of THIS user (the signed-in user of the
 * request, never read from the token). A refused try (another user, expired) spends nothing. Returns the run, or null.
 */
export async function claimViewerToken(tx: Tx, o: { token: string; userId: string; now?: Date }): Promise<{ runId: string } | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(o.token)) return null;
  const now = o.now ?? new Date();
  const [r] = await tx.update(browserViewerTokens).set({ usedAt: now })
    .where(and(eq(browserViewerTokens.tokenHash, sha256(o.token)), eq(browserViewerTokens.userId, o.userId), isNull(browserViewerTokens.usedAt), gt(browserViewerTokens.expiresAt, now)))
    .returning({ runId: browserViewerTokens.runId });
  return r ?? null;
}

/** A new container task of a run with its start ticket (returned once; the host gets it in the RunTask overrides). */
export async function createBrowserTask(tx: Tx, o: { userId: string; runId: string; launcher: "local" | "ecs"; start: Record<string, unknown>; now?: Date; ttlMs?: number }): Promise<{ taskId: string; ticket: string }> {
  const ticket = newBrowserSecret();
  const [row] = await tx.insert(browserTasks).values({
    userId: o.userId, runId: o.runId, launcher: o.launcher, start: o.start,
    ticketHash: sha256(ticket), ticketExpiresAt: new Date((o.now ?? new Date()).getTime() + (o.ttlMs ?? START_TICKET_TTL_MS)),
  }).returning({ id: browserTasks.id });
  return { taskId: row!.id, ticket };
}

export interface ClaimedTask { taskId: string; userId: string; runId: string; start: Record<string, unknown> }

/**
 * The host dialled home: spend its start ticket. ONE update matches only a `starting` task whose ticket is unused and not
 * expired, and moves it to `live`. Runs on the jobs pool: the owner is not known before the ticket is read (like pairing).
 */
export async function claimStartTicket(db: Db | Tx, o: { ticket: string; now?: Date }): Promise<ClaimedTask | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(o.ticket)) return null;
  const now = o.now ?? new Date();
  const [r] = await db.update(browserTasks).set({ ticketUsedAt: now, helloAt: now, status: "live" })
    .where(and(eq(browserTasks.ticketHash, sha256(o.ticket)), isNull(browserTasks.ticketUsedAt), gt(browserTasks.ticketExpiresAt, now), eq(browserTasks.status, "starting")))
    .returning({ taskId: browserTasks.id, userId: browserTasks.userId, runId: browserTasks.runId, start: browserTasks.start });
  return r ?? null;
}

export async function setTaskRef(tx: Tx, taskId: string, ref: string): Promise<void> {
  await tx.update(browserTasks).set({ taskRef: ref.slice(0, 300) }).where(eq(browserTasks.id, taskId));
}

/** The run's task that is not ended (at most one: unique partial index), or null. */
export async function openBrowserTask(tx: Tx, runId: string) {
  const [r] = await tx.select().from(browserTasks).where(and(eq(browserTasks.runId, runId), ne(browserTasks.status, "ended"))).limit(1);
  return r ?? null;
}

/** The last task of a run (any status): its `start` is what a resume replays. */
export async function lastBrowserTask(tx: Tx, runId: string) {
  const [r] = await tx.select().from(browserTasks).where(eq(browserTasks.runId, runId)).orderBy(sql`${browserTasks.createdAt} desc`).limit(1);
  return r ?? null;
}

/** The task stopped (once): its status, why, and the run's browser_end. False when it was already ended. */
export async function endBrowserTask(tx: Tx, o: { taskId: string; reason: BrowserEnd; now?: Date }): Promise<boolean> {
  const [t] = await tx.update(browserTasks).set({ status: "ended", endedAt: o.now ?? new Date(), endReason: o.reason })
    .where(and(eq(browserTasks.id, o.taskId), ne(browserTasks.status, "ended"))).returning({ runId: browserTasks.runId });
  if (!t) return false;
  await tx.update(runs).set({ browserEnd: o.reason }).where(eq(runs.id, t.runId));
  return true;
}

/**
 * The host's meter (cumulative for its task): only the growth since the last report is added to the run, so a repeated or a
 * late, smaller report adds nothing. Returns the delta added (the credits hook prices it).
 */
export async function meterBrowserTask(tx: Tx, o: { taskId: string; browserMs: number; streamBytes: number }): Promise<{ runId: string; dMs: number; dBytes: number } | null> {
  const [t] = await tx.select({ runId: browserTasks.runId, ms: browserTasks.browserMs, bytes: browserTasks.streamBytes }).from(browserTasks).where(eq(browserTasks.id, o.taskId)).for("update");
  if (!t) return null;
  const dMs = Math.max(0, Math.floor(o.browserMs) - t.ms);
  const dBytes = Math.max(0, Math.floor(o.streamBytes) - t.bytes);
  if (dMs === 0 && dBytes === 0) return { runId: t.runId, dMs, dBytes };
  await tx.update(browserTasks).set({ browserMs: t.ms + dMs, streamBytes: t.bytes + dBytes }).where(eq(browserTasks.id, o.taskId));
  await tx.update(runs).set({ browserMs: sql`${runs.browserMs} + ${dMs}`, streamBytes: sql`${runs.streamBytes} + ${dBytes}` }).where(eq(runs.id, t.runId));
  return { runId: t.runId, dMs, dBytes };
}

/** G6: revoke every device bound to this run (the live browser's). Returns their ids (the gateway closes their sockets). */
export async function revokeRunDevices(tx: Tx, runId: string): Promise<string[]> {
  const r = await tx.update(extensionSessions).set({ status: "revoked" })
    .where(and(eq(extensionSessions.runId, runId), eq(extensionSessions.status, "active"))).returning({ id: extensionSessions.id });
  return r.map((x) => x.id);
}

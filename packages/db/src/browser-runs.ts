/**
 * D-cloudrun1 (0044): the database side of the live browser, one container task per run.
 * - runs."where" (G4): where a run's browser is; read under RLS, so another user's run is "not a server run" to you.
 * - browser_viewer_tokens (G5): the 60 s single-use viewer token, sha256 only; claimed by ONE update (works across processes).
 * - browser_tasks: one row per container task; the 60 s single-use start ticket the host dials home with (sha256 only).
 * - extension_sessions.run_id (G6): the live browser's device is bound to its run and revoked when the task stops.
 * - runs.browser_ms / stream_bytes (G9): the host's meter, added as deltas (a repeated or late report adds nothing).
 * - browser_redial_tokens (0048, D-cloudrun10): the redial token a host dials again with after a drop (single use, rotated).
 * Tokens and tickets are random 32 bytes (base64url); only their sha256 is stored, never the token itself.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Db, Tx } from "./client.ts";
import { type BrowserEnd, type RunWhere, browserRedialTokens, browserTasks, browserViewerTokens, extensionSessions, runs } from "./schema.ts";

export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");
export const newBrowserSecret = (): string => randomBytes(32).toString("base64url");

/** The 60 s start ticket and viewer token lifetimes (plan: "60 s single-use"). */
export const START_TICKET_TTL_MS = 60_000;
export const VIEWER_TOKEN_TTL_MS = 60_000;
/** D-cloudrun10: a redial token is good this long (the app hands a new one every 60 s; the grace after a drop is 60 s). */
export const REDIAL_TOKEN_TTL_MS = 150_000;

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

/**
 * D-cloudrun10: a new redial token for a live task (the caller holds the task). Spent and expired tokens of the task go; the
 * other unexpired ones stay until the host acknowledges this one (`dropOtherRedialTokens`), so a token in flight is never the
 * only one lost. Returns the token itself once, and its row id.
 */
export async function issueRedialToken(tx: Tx, o: { userId: string; taskId: string; now?: Date; ttlMs?: number }): Promise<{ id: string; token: string; expiresAt: Date }> {
  const token = newBrowserSecret();
  const now = o.now ?? new Date();
  const expiresAt = new Date(now.getTime() + (o.ttlMs ?? REDIAL_TOKEN_TTL_MS));
  await tx.delete(browserRedialTokens).where(and(eq(browserRedialTokens.taskId, o.taskId), sql`(${browserRedialTokens.usedAt} is not null or ${browserRedialTokens.expiresAt} <= ${now})`));
  const [row] = await tx.insert(browserRedialTokens).values({ userId: o.userId, taskId: o.taskId, tokenHash: sha256(token), expiresAt }).returning({ id: browserRedialTokens.id });
  return { id: row!.id, token, expiresAt };
}

/** The host acknowledged the token `keepId`: every other token of the task goes (an older one can no longer redial). */
export async function dropOtherRedialTokens(tx: Tx, o: { taskId: string; keepId: string }): Promise<void> {
  await tx.delete(browserRedialTokens).where(and(eq(browserRedialTokens.taskId, o.taskId), ne(browserRedialTokens.id, o.keepId)));
}

/**
 * The host dialled again after a drop: spend its redial token. ONE update matches only an unused, unexpired token of a task
 * that is still `live`; then every other token of the task goes (after a redial no older token works). Runs on the jobs pool
 * (the host is no user), as the start ticket's claim. Returns the task, or null.
 */
export async function claimRedialToken(db: Db | Tx, o: { token: string; now?: Date }): Promise<ClaimedTask | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(o.token)) return null;
  const now = o.now ?? new Date();
  const hash = sha256(o.token);
  const live = db.select({ id: browserTasks.id }).from(browserTasks).where(eq(browserTasks.status, "live"));
  const [r] = await db.update(browserRedialTokens).set({ usedAt: now })
    .where(and(eq(browserRedialTokens.tokenHash, hash), isNull(browserRedialTokens.usedAt), gt(browserRedialTokens.expiresAt, now), inArray(browserRedialTokens.taskId, live)))
    .returning({ taskId: browserRedialTokens.taskId });
  if (!r) return null;
  await db.delete(browserRedialTokens).where(and(eq(browserRedialTokens.taskId, r.taskId), ne(browserRedialTokens.tokenHash, hash)));
  const [t] = await db.select({ taskId: browserTasks.id, userId: browserTasks.userId, runId: browserTasks.runId, start: browserTasks.start })
    .from(browserTasks).where(eq(browserTasks.id, r.taskId)).limit(1);
  return t ?? null;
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

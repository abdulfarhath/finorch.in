/**
 * #15 (c): signed webhooks for run events, the database side. An endpoint is a user's https URL that passed the SSRF
 * guard (lib/net/ssrf.ts: checked when it is added AND on every send, where the connection is pinned to the checked
 * address). The signing secret is shown once and kept as a vault envelope (aad = the row id).
 *
 * Events are written by the runs trigger of migration 0040 in the status change's own transaction (an outbox); the
 * worker below sends the due ones: signed (webhook-sign.ts), retried with backoff and marked dead after 8 failures
 * (webhook-deliver.ts). The body is fixed at the first try, so every retry sends the same bytes and the same event id.
 * No value is in a body (R2): run id, status, gate kind.
 */
import { and, asc, eq, gateEvents, inArray, isNull, sql, uuidv7, webhookEndpoints, webhookEvents, type Db, type Tx } from "@orchesh/db";
import { decryptField, encrypt, keyProviderFromEnv } from "@orchesh/vault";
import { auditAs } from "../audit";
import { checkOutboundUrl, type Resolve } from "../net/ssrf";
import type { ApiRunStatus, WebhookEvent } from "./contract";
import { deliverOnce, nextState } from "./webhook-deliver";
import { newWebhookSecret } from "./webhook-sign";
import { ownerTask } from "./status";
import type { RunStatus } from "@orchesh/shared";

export const MAX_WEBHOOKS = 5;
/** How long a claimed event is held by one worker before another may take it (> PER_ENDPOINT × the send timeout). */
const LEASE_MS = 300_000;
export class WebhookError extends Error {}

const seal = async (rowId: string, secret: string) => JSON.stringify(await encrypt(keyProviderFromEnv(), secret, rowId));
async function open(row: { id: string; secretCiphertext: string }): Promise<string> {
  const j = JSON.parse(row.secretCiphertext) as { ciphertext: string; dataKeyId: string };
  return decryptField(keyProviderFromEnv(), j, row.id);
}

/** Adds an endpoint for the tx user. Refused when the URL fails the SSRF guard. Returns the secret ONCE. */
export async function createWebhook(tx: Tx, userId: string, rawUrl: string, o: { resolve?: Resolve } = {}): Promise<{ id: string; url: string; secret: string }> {
  const checked = await checkOutboundUrl(String(rawUrl ?? "").trim(), { ...(o.resolve ? { resolve: o.resolve } : {}) });
  if (!checked.ok) throw new WebhookError(`This URL cannot get webhooks: ${checked.reason}.`);
  const live = await tx.select({ id: webhookEndpoints.id }).from(webhookEndpoints).where(eq(webhookEndpoints.active, true));
  if (live.length >= MAX_WEBHOOKS) throw new WebhookError(`At most ${MAX_WEBHOOKS} webhooks. Remove one first.`);
  const id = uuidv7();
  const secret = newWebhookSecret();
  const url = checked.url.toString();
  await tx.insert(webhookEndpoints).values({ id, userId, url, secretCiphertext: await seal(id, secret) });
  await auditAs(tx, { userId, actor: "user" }, "webhook.create", id, checked.url.host);
  return { id, url, secret };
}

export async function listWebhooks(tx: Tx) {
  return tx.select({ id: webhookEndpoints.id, url: webhookEndpoints.url, createdAt: webhookEndpoints.createdAt }).from(webhookEndpoints)
    .where(eq(webhookEndpoints.active, true)).orderBy(asc(webhookEndpoints.createdAt));
}

/** Stops an endpoint (RLS: the tx user's). Its pending events are not sent. */
export async function removeWebhook(tx: Tx, userId: string, id: string): Promise<boolean> {
  const [row] = await tx.update(webhookEndpoints).set({ active: false }).where(and(eq(webhookEndpoints.id, id), eq(webhookEndpoints.active, true))).returning({ id: webhookEndpoints.id });
  if (!row) return false;
  await tx.update(webhookEvents).set({ status: "dead", lastError: "endpoint removed" }).where(and(eq(webhookEvents.endpointId, id), eq(webhookEvents.status, "pending")));
  await auditAs(tx, { userId, actor: "user" }, "webhook.remove", id);
  return true;
}

export type DeliverDeps = {
  now?: () => Date;
  rand?: () => number;
  post?: Parameters<typeof deliverOnce>[0]["post"];
  /** Events claimed per call (all endpoints). */
  limit?: number;
};

/** Endpoints sent to at the same time; each endpoint gets one event at a time (review M2: no head-of-line blocking). */
const PARALLEL_ENDPOINTS = 8;
/** Events of one endpoint per call: a slow endpoint holds its own claim only (≤ 5 × the 10 s send timeout < the lease). */
const PER_ENDPOINT = 5;

type Due = {
  id: string; runId: string; type: string; runStatus: string; gateKind: string | null; body: string | null; attempts: number; createdAt: Date;
  endpointId: string; url: string; secretCiphertext: string; active: boolean;
};

/**
 * Sends the due events (jobs pool: the worker serves every user; each row names its user and endpoint). Claims them with
 * a lease (FOR UPDATE SKIP LOCKED), so two workers never send the same event at the same time; every write after a
 * send is conditional on that lease, so a worker that outlived its lease cannot overwrite a newer try (review M2).
 * Endpoints run in parallel, one event at a time each. Returns how many were tried.
 */
export async function deliverDue(jobs: Db, d: DeliverDeps = {}): Promise<number> {
  const now = (d.now ?? (() => new Date()))();
  const lease = new Date(now.getTime() + LEASE_MS);
  const claimed = await jobs.execute(sql`update webhook_events set next_attempt_at = ${lease.toISOString()}
    where id in (
      select id from (
        select id, next_attempt_at, row_number() over (partition by endpoint_id order by next_attempt_at) as n
        from webhook_events where status = 'pending' and next_attempt_at <= ${now.toISOString()}
      ) due where n <= ${PER_ENDPOINT} order by next_attempt_at limit ${d.limit ?? 100}
    ) and id in (select id from webhook_events where status = 'pending' and next_attempt_at <= ${now.toISOString()} for update skip locked)
    and status = 'pending' and next_attempt_at <= ${now.toISOString()}
    returning id`);
  const ids = ((claimed as unknown as { rows?: { id: string }[] }).rows ?? (claimed as unknown as { id: string }[])).map((r) => r.id);
  if (!ids.length) return 0;
  const due: Due[] = await jobs.select({
    id: webhookEvents.id, runId: webhookEvents.runId, type: webhookEvents.type, runStatus: webhookEvents.runStatus, gateKind: webhookEvents.gateKind,
    body: webhookEvents.body, attempts: webhookEvents.attempts, createdAt: webhookEvents.createdAt, endpointId: webhookEndpoints.id,
    url: webhookEndpoints.url, secretCiphertext: webhookEndpoints.secretCiphertext, active: webhookEndpoints.active,
  }).from(webhookEvents).innerJoin(webhookEndpoints, eq(webhookEndpoints.id, webhookEvents.endpointId))
    .where(inArray(webhookEvents.id, ids)).orderBy(asc(webhookEvents.createdAt));
  const byEndpoint = new Map<string, Due[]>();
  for (const e of due) byEndpoint.set(e.endpointId, [...(byEndpoint.get(e.endpointId) ?? []), e]);
  const queues = [...byEndpoint.values()];
  const lane = async () => {
    for (let q = queues.shift(); q; q = queues.shift()) for (const e of q) await sendOne(jobs, e, lease, d);
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL_ENDPOINTS, queues.length) }, lane));
  return due.length;
}

/** A write to a claimed event: only while this worker's lease is still on it. */
const mine = (id: string, lease: Date) => and(eq(webhookEvents.id, id), eq(webhookEvents.nextAttemptAt, lease), eq(webhookEvents.status, "pending"));

async function sendOne(jobs: Db, e: Due, lease: Date, d: DeliverDeps): Promise<void> {
  const now = (d.now ?? (() => new Date()))();
  try {
    if (!e.active) {
      await jobs.update(webhookEvents).set({ status: "dead", lastError: "endpoint removed" }).where(mine(e.id, lease));
      return;
    }
    let body = e.body;
    if (!body) {
      const status = e.type.slice(4) as ApiRunStatus;
      let gate = e.gateKind ? { kind: e.gateKind, openedAt: e.createdAt } : null;
      if (!gate && e.runStatus === "waiting_human") {
        // The gate can open just after the status change in the same transaction: read the run's open gate now.
        const [g] = await jobs.select({ kind: gateEvents.kind, openedAt: gateEvents.openedAt }).from(gateEvents)
          .where(and(eq(gateEvents.runId, e.runId), isNull(gateEvents.closedAt))).limit(1);
        gate = g ?? null;
      }
      const ev: WebhookEvent = {
        id: e.id, type: e.type as WebhookEvent["type"], created_at: e.createdAt.toISOString(),
        data: { run: { id: e.runId, status, needs_owner: ownerTask(status, e.runStatus as RunStatus, gate, e.createdAt) } },
      };
      body = JSON.stringify(ev);
      // Review r2 LOW-3: a worker whose lease ran out sends nothing (another worker owns the event now).
      const kept = await jobs.update(webhookEvents).set({ body }).where(mine(e.id, lease)).returning({ id: webhookEvents.id });
      if (!kept.length) return;
    }
    const secret = await open({ id: e.endpointId, secretCiphertext: e.secretCiphertext });
    const result = await deliverOnce({ url: e.url, secret, eventId: e.id, body, nowMs: now.getTime(), ...(d.post ? { post: d.post } : {}) });
    await finish(jobs, e, lease, result, now, d.rand);
  } catch (err) {
    // Review LOW1: an error of our own (a vault failure) follows the same tries and dead end as a failed send.
    console.error(`webhook event ${e.id} failed: ${(err as Error).name}`);
    await finish(jobs, e, lease, { ok: false, error: "internal error" }, now, d.rand).catch(() => undefined);
  }
}

async function finish(jobs: Db, e: Due, lease: Date, result: Parameters<typeof nextState>[1], now: Date, rand?: () => number) {
  const s = nextState({ attempts: e.attempts }, result, now.getTime(), rand);
  await jobs.update(webhookEvents).set({
    status: s.status, attempts: s.attempts, lastError: s.lastError, ...(s.nextAttemptAt ? { nextAttemptAt: s.nextAttemptAt } : {}),
    ...(s.status === "delivered" ? { deliveredAt: now } : {}),
  }).where(mine(e.id, lease));
}

/** Rows kept this long after they are done: delivered / dead webhook events, expired idempotency answers. */
export const API_ROWS_KEEP_MS = 30 * 24 * 3600_000;

/** Review LOW6: the API's own tables do not grow without end (jobs pool). */
export async function sweepApiRows(jobs: Db, now = new Date()): Promise<void> {
  const before = new Date(now.getTime() - API_ROWS_KEEP_MS).toISOString();
  await jobs.execute(sql`delete from webhook_events where status in ('delivered', 'dead') and updated_at < ${before}`);
  await jobs.execute(sql`delete from api_idempotency where expires_at < ${now.toISOString()}`);
}

/** The worker loop: every `everyMs`, send what is due (server.ts starts it once per process; claims keep processes apart). */
export function startWebhookWorker(jobs: () => Db, everyMs = 5_000): () => void {
  let busy = false;
  let ticks = 0;
  const t = setInterval(() => {
    if (busy) return;
    busy = true;
    void (async () => {
      try {
        const db = jobs(); // review LOW1: a missing JOBS_DATABASE_URL is caught here, not thrown out of the timer
        await deliverDue(db);
        if (++ticks % 720 === 1) await sweepApiRows(db); // about once an hour
      } catch (e) {
        console.error(`webhook worker: ${(e as Error).name}`);
      } finally {
        busy = false;
      }
    })();
  }, everyMs);
  t.unref?.();
  return () => clearInterval(t);
}

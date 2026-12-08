/**
 * #15 (c): signed webhooks for run events, the database side. An endpoint is a user's https URL that passed the SSRF
 * guard (lib/net/ssrf.ts: checked when it is added AND on every send, where the connection is pinned to the checked
 * address). The signing secret is shown once and kept as a vault envelope (aad = the row id).
 *
 * Events are written by the runs trigger of migration 0036 in the status change's own transaction (an outbox); the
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

export const MAX_WEBHOOKS = 5;
/** How long a claimed event is held by one worker before another may take it. */
const LEASE_MS = 120_000;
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
  limit?: number;
};

/**
 * Sends the due events (jobs pool: the worker serves every user; each row names its user and endpoint). One event at a
 * time per call; returns how many were tried. A failure of one event never stops the others.
 */
export async function deliverDue(jobs: Db, d: DeliverDeps = {}): Promise<number> {
  const now = (d.now ?? (() => new Date()))();
  // Claim the due events with a lease (SKIP LOCKED): two workers never send the same event at the same time; a worker
  // that dies leaves its claim to run out, and the event is sent again (the receiver dedupes on the event id).
  const claimed = await jobs.execute(sql`update webhook_events set next_attempt_at = ${new Date(now.getTime() + LEASE_MS).toISOString()}
    where id in (select id from webhook_events where status = 'pending' and next_attempt_at <= ${now.toISOString()}
      order by next_attempt_at limit ${d.limit ?? 50} for update skip locked) returning id`);
  const ids = ((claimed as unknown as { rows?: { id: string }[] }).rows ?? (claimed as unknown as { id: string }[])).map((r) => r.id);
  if (!ids.length) return 0;
  const due = await jobs.select({
    id: webhookEvents.id, userId: webhookEvents.userId, runId: webhookEvents.runId, type: webhookEvents.type, body: webhookEvents.body,
    attempts: webhookEvents.attempts, createdAt: webhookEvents.createdAt, endpointId: webhookEndpoints.id, url: webhookEndpoints.url,
    secretCiphertext: webhookEndpoints.secretCiphertext, active: webhookEndpoints.active,
  }).from(webhookEvents).innerJoin(webhookEndpoints, eq(webhookEndpoints.id, webhookEvents.endpointId))
    .where(inArray(webhookEvents.id, ids)).orderBy(asc(webhookEvents.createdAt));
  for (const e of due) {
    try {
      if (!e.active) {
        await jobs.update(webhookEvents).set({ status: "dead", lastError: "endpoint removed" }).where(eq(webhookEvents.id, e.id));
        continue;
      }
      let body = e.body;
      if (!body) {
        const status = e.type.slice(4) as ApiRunStatus;
        const [gate] = await jobs.select({ kind: gateEvents.kind, openedAt: gateEvents.openedAt }).from(gateEvents)
          .where(and(eq(gateEvents.runId, e.runId), isNull(gateEvents.closedAt))).limit(1);
        const ev: WebhookEvent = {
          id: e.id, type: e.type as WebhookEvent["type"], created_at: e.createdAt.toISOString(),
          data: { run: { id: e.runId, status, needs_owner: status === "needs_owner" ? ownerTask("waiting_human", gate ?? null, e.createdAt) : null } },
        };
        body = JSON.stringify(ev);
        await jobs.update(webhookEvents).set({ body }).where(eq(webhookEvents.id, e.id));
      }
      const secret = await open({ id: e.endpointId, secretCiphertext: e.secretCiphertext });
      const result = await deliverOnce({ url: e.url, secret, eventId: e.id, body, nowMs: now.getTime(), ...(d.post ? { post: d.post } : {}) });
      const s = nextState({ attempts: e.attempts }, result, now.getTime(), d.rand);
      await jobs.update(webhookEvents).set({
        status: s.status, attempts: s.attempts, lastError: s.lastError, ...(s.nextAttemptAt ? { nextAttemptAt: s.nextAttemptAt } : {}),
        ...(s.status === "delivered" ? { deliveredAt: now } : {}),
      }).where(eq(webhookEvents.id, e.id));
    } catch (err) {
      console.error(`webhook event ${e.id} failed: ${(err as Error).name}`);
      await jobs.update(webhookEvents).set({ attempts: sql`${webhookEvents.attempts} + 1`, nextAttemptAt: new Date(now.getTime() + 60_000), lastError: "internal error" })
        .where(eq(webhookEvents.id, e.id)).catch(() => undefined);
    }
  }
  return due.length;
}

/** The worker loop: every `everyMs`, send what is due (server.ts starts it once per process; claims keep processes apart). */
export function startWebhookWorker(jobs: () => Db, everyMs = 5_000): () => void {
  let busy = false;
  const t = setInterval(() => {
    if (busy) return;
    busy = true;
    deliverDue(jobs()).catch((e) => console.error(`webhook worker: ${(e as Error).name}`)).finally(() => { busy = false; });
  }, everyMs);
  t.unref?.();
  return () => clearInterval(t);
}

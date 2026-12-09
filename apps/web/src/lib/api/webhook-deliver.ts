/**
 * Webhook delivery policy: one attempt, the retry schedule, and what to store after each try. Pure: the sender
 * (`post`) and the clock are injected, so the worker wires the database and tests need no network.
 * Retries (Standard Webhooks example schedule): 8 tries in all; after failure n wait 5s, 5min, 30min, 2h, 5h, 10h, 10h (about 27.6h), +-20% jitter. 410 Gone = the receiver said stop: dead at once.
 * Stored errors are short (status or reason) and never carry the secret or the body.
 */
import { signWebhookHeaders } from "./webhook-sign";
import { safePost } from "../net/ssrf";

export const WEBHOOK_MAX_ATTEMPTS = 8;
const MIN = 60_000;
const H = 3600_000;
/** Wait after failure n (index n-1); the last entry repeats. */
const SCHEDULE_MS = [5_000, 5 * MIN, 30 * MIN, 2 * H, 5 * H, 10 * H, 10 * H];

/** Wait before try number `attempt + 1`, after `attempt` failures (attempt >= 1). */
export function backoffMs(attempt: number, rand: () => number = Math.random): number {
  const base = SCHEDULE_MS[Math.min(SCHEDULE_MS.length, Math.max(1, attempt)) - 1]!;
  return Math.round(base * (0.8 + 0.4 * rand()));
}

export type DeliverResult = { ok: boolean; status?: number; error?: string };
type Post = (url: string, o: { body: string; headers: Record<string, string> }) => Promise<{ status: number } | { error: string }>;

export async function deliverOnce(a: {
  url: string;
  secret: string;
  eventId: string;
  body: string;
  nowMs: number;
  post?: Post;
}): Promise<DeliverResult> {
  let headers: Record<string, string>;
  try {
    headers = {
      "content-type": "application/json",
      "user-agent": "FINORCH-Webhooks/1",
      ...signWebhookHeaders(a.secret, { id: a.eventId, timestamp: Math.floor(a.nowMs / 1000), body: a.body }),
    };
  } catch {
    return { ok: false, error: "bad webhook secret" }; // never echo the secret
  }
  const r = await (a.post ?? safePost)(a.url, { body: a.body, headers });
  if ("error" in r) return { ok: false, error: r.error };
  return { ok: r.status >= 200 && r.status < 300, status: r.status };
}

export type WebhookState = {
  status: "delivered" | "pending" | "dead";
  attempts: number;
  nextAttemptAt: Date | null;
  lastError: string | null;
};

export function nextState(
  prev: { attempts: number },
  result: DeliverResult,
  nowMs: number,
  rand: () => number = Math.random,
): WebhookState {
  const attempts = prev.attempts + 1;
  if (result.ok) return { status: "delivered", attempts, nextAttemptAt: null, lastError: null };
  const lastError = (result.status !== undefined ? `http ${result.status}` : (result.error ?? "failed")).slice(0, 200);
  if (result.status === 410 || attempts >= WEBHOOK_MAX_ATTEMPTS) return { status: "dead", attempts, nextAttemptAt: null, lastError };
  return { status: "pending", attempts, nextAttemptAt: new Date(nowMs + backoffMs(attempts, rand)), lastError };
}

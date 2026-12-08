/**
 * Webhook delivery policy: one attempt, the retry schedule, and what to store after each try. Pure: the sender
 * (`post`) and the clock are injected, so the worker wires the database and tests need no network.
 * Retries: 8 tries, 30s doubling up to 6h, with +-20% jitter. 410 Gone = the receiver said stop: dead at once.
 * Stored errors are short (status or reason) and never carry the secret or the body.
 */
import { WEBHOOK_HEADERS } from "./contract";
import { signatureHeader } from "./webhook-sign";
import { safePost } from "../net/ssrf";

export const WEBHOOK_MAX_ATTEMPTS = 8;
const BASE_MS = 30_000;
const CAP_MS = 6 * 3600_000;

/** Wait before try number `attempt + 1`, after `attempt` failures (attempt >= 1). */
export function backoffMs(attempt: number, rand: () => number = Math.random): number {
  const base = Math.min(CAP_MS, BASE_MS * 2 ** Math.max(0, attempt - 1));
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
  const headers = {
    "content-type": "application/json",
    "user-agent": "FINORCH-Webhooks/1",
    [WEBHOOK_HEADERS.signature]: signatureHeader(a.secret, a.body, Math.floor(a.nowMs / 1000)),
    [WEBHOOK_HEADERS.id]: a.eventId,
  };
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

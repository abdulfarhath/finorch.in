/**
 * Webhook signing, Standard Webhooks v1 (https://github.com/standard-webhooks/standard-webhooks, spec/standard-webhooks.md).
 * Headers: `webhook-id` (the event id), `webhook-timestamp` (unix seconds), `webhook-signature` = space-separated
 * `v1,<base64 HMAC-SHA256>`. Signed content = `${id}.${timestamp}.${rawBody}`. The secret is `whsec_` + base64 of 32 random
 * bytes; the HMAC key is the DECODED bytes. The receiver refuses a timestamp more than 5 minutes off (replay window);
 * several signatures are allowed (secret rotation), any one match passes. Our own code written from the public spec.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { WEBHOOK_HEADERS, WEBHOOK_TOLERANCE_S } from "./contract";

const PREFIX = "whsec_";
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function newWebhookSecret(): string {
  return PREFIX + randomBytes(32).toString("base64");
}

/** The HMAC key bytes, or null if the secret is not `whsec_` + base64. */
function keyOf(secret: string): Buffer | null {
  if (typeof secret !== "string" || !secret.startsWith(PREFIX)) return null;
  const b = secret.slice(PREFIX.length);
  if (!b || b.length % 4 !== 0 || !B64.test(b)) return null;
  return Buffer.from(b, "base64");
}

function mac(key: Buffer, id: string, timestamp: number | string, body: string): Buffer {
  return createHmac("sha256", key).update(`${id}.${timestamp}.${body}`, "utf8").digest();
}

export type WebhookHeaders = { [WEBHOOK_HEADERS.id]: string; [WEBHOOK_HEADERS.timestamp]: string; [WEBHOOK_HEADERS.signature]: string };

/** The three headers for one delivery. Throws on a malformed secret (a programming error, not user input at send time). */
export function signWebhookHeaders(secret: string, a: { id: string; timestamp: number; body: string }): WebhookHeaders {
  const key = keyOf(secret);
  if (!key) throw new Error("webhook secret must be whsec_ + base64");
  return {
    [WEBHOOK_HEADERS.id]: a.id,
    [WEBHOOK_HEADERS.timestamp]: String(a.timestamp),
    [WEBHOOK_HEADERS.signature]: `v1,${mac(key, a.id, a.timestamp, a.body).toString("base64")}`,
  };
}

export function verifyWebhookHeaders(a: {
  payload: string;
  headers: { id?: string | null; timestamp?: string | null; signature?: string | null };
  secret: string;
  toleranceS?: number;
  nowMs: number;
}): boolean {
  const { id, timestamp, signature } = a.headers;
  if (!id || !timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false;
  const key = keyOf(a.secret);
  if (!key) return false;
  if (Math.abs(Math.floor(a.nowMs / 1000) - Number(timestamp)) > (a.toleranceS ?? WEBHOOK_TOLERANCE_S)) return false;
  const want = mac(key, id, timestamp, a.payload);
  let ok = false;
  for (const part of signature.split(" ")) {
    const c = part.indexOf(",");
    if (c < 0 || part.slice(0, c) !== "v1") continue;
    const got = Buffer.from(part.slice(c + 1), "base64");
    if (got.length === want.length && timingSafeEqual(got, want)) ok = true; // no early exit: constant work per candidate
  }
  return ok;
}

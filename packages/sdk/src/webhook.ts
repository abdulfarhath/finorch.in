/**
 * @finorch/sdk: webhook helpers. Scheme: Standard Webhooks v1 (https://www.standardwebhooks.com), so their libraries work too.
 * Headers `webhook-id`, `webhook-timestamp` (unix s), `webhook-signature` = space-separated `v1,<base64 HMAC-SHA256>`.
 * Signed content = `${id}.${timestamp}.${rawBody}`. Secret = `whsec_` + base64; the HMAC key is the base64-DECODED bytes.
 * Check against the RAW body.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { WebhookEvent } from "./types.ts";

export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookVerificationError";
  }
}

const toText = (p: string | Uint8Array): string => (typeof p === "string" ? p : new TextDecoder().decode(p));
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

function keyOf(secret: string): Buffer {
  const b = typeof secret === "string" && secret.startsWith("whsec_") ? secret.slice(6) : "";
  if (!b || b.length % 4 !== 0 || !B64.test(b)) throw new WebhookVerificationError("Secret must be whsec_ followed by base64.");
  return Buffer.from(b, "base64");
}

/** HMAC over `<id>.<timestamp>.` and then the RAW payload bytes (a Uint8Array is never decoded first: a BOM or a bad
 * UTF-8 byte must not change what is signed). */
function mac(secret: string, id: string, timestamp: number | string, payload: string | Uint8Array): Buffer {
  const h = createHmac("sha256", keyOf(secret)).update(`${id}.${timestamp}.`, "utf8");
  return (typeof payload === "string" ? h.update(payload, "utf8") : h.update(payload)).digest();
}

export type WebhookHeaderBag = Headers | Record<string, string | undefined | null>;

function header(h: WebhookHeaderBag, name: string): string | null {
  if (typeof (h as Headers).get === "function") return (h as Headers).get(name);
  const rec = h as Record<string, string | undefined | null>;
  for (const k of Object.keys(rec)) if (k.toLowerCase() === name) return rec[k] ?? null;
  return null;
}

/** Build the three headers for a payload (for tests and for sending test events). */
export function signWebhook(args: { payload: string | Uint8Array; secret: string; timestamp: number; id: string }): Record<"webhook-id" | "webhook-timestamp" | "webhook-signature", string> {
  return {
    "webhook-id": args.id,
    "webhook-timestamp": String(args.timestamp),
    "webhook-signature": `v1,${mac(args.secret, args.id, args.timestamp, args.payload).toString("base64")}`,
  };
}

export interface VerifyWebhookArgs {
  payload: string | Uint8Array;
  /** A `Headers` object or a plain record (names are matched case-insensitively). */
  headers: WebhookHeaderBag;
  secret: string;
  /** Default 300. */
  toleranceSeconds?: number;
  /** Clock in ms. Default Date.now. */
  now?: () => number;
}

/** Check a delivery. Throws WebhookVerificationError, or returns the parsed event. */
export function verifyWebhook(args: VerifyWebhookArgs): WebhookEvent {
  const tolerance = args.toleranceSeconds ?? 300;
  const now = args.now ?? Date.now;
  const id = header(args.headers, "webhook-id");
  const ts = header(args.headers, "webhook-timestamp");
  const sig = header(args.headers, "webhook-signature");
  if (!id || !ts || !sig) throw new WebhookVerificationError("Missing webhook-id, webhook-timestamp or webhook-signature header.");
  if (!/^\d{1,12}$/.test(ts)) throw new WebhookVerificationError("Bad webhook-timestamp header.");
  if (Math.abs(now() / 1000 - Number(ts)) > tolerance) throw new WebhookVerificationError("Timestamp outside the allowed window.");

  const text = toText(args.payload); // only for JSON.parse below
  const expected = mac(args.secret, id, ts, args.payload);
  let ok = false;
  for (const part of sig.split(" ")) {
    const c = part.indexOf(",");
    if (c < 0 || part.slice(0, c) !== "v1") continue;
    const got = Buffer.from(part.slice(c + 1), "base64");
    if (got.length === expected.length && timingSafeEqual(got, expected)) ok = true;
  }
  if (!ok) throw new WebhookVerificationError("No matching signature.");

  try {
    return JSON.parse(text) as WebhookEvent;
  } catch {
    throw new WebhookVerificationError("Payload is not JSON.");
  }
}

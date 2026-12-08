/**
 * @finorch/sdk: webhook helpers. Scheme: header `finorch-signature: t=<unix s>,v1=<hex>[,v1=<hex>]`,
 * v1 = lowercase hex HMAC-SHA256(key = secret utf8, data = `${t}.${rawBody}`). Check against the RAW body.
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

function mac(secret: string, timestamp: number | string, payload: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${payload}`, "utf8").digest("hex");
}

/** Build the header value for a payload (for tests and for sending test events). */
export function signWebhook(args: { payload: string | Uint8Array; secret: string; timestamp: number }): string {
  return `t=${args.timestamp},v1=${mac(args.secret, args.timestamp, toText(args.payload))}`;
}

export interface VerifyWebhookArgs {
  payload: string | Uint8Array;
  header: string | null;
  secret: string;
  toleranceSeconds?: number;
  /** Clock in ms. Default Date.now. */
  now?: () => number;
}

/** Check a delivery. Throws WebhookVerificationError, or returns the parsed event. */
export function verifyWebhook(args: VerifyWebhookArgs): WebhookEvent {
  const { header, secret } = args;
  const tolerance = args.toleranceSeconds ?? 300;
  const now = args.now ?? Date.now;
  if (!header) throw new WebhookVerificationError("Missing finorch-signature header.");

  let t: string | null = null;
  const sigs: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) throw new WebhookVerificationError("Bad signature header format.");
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t") t = v;
    else if (k === "v1") sigs.push(v);
  }
  if (t === null || !/^\d{1,15}$/.test(t) || sigs.length === 0) throw new WebhookVerificationError("Bad signature header format.");

  const ts = Number(t);
  if (Math.abs(now() / 1000 - ts) > tolerance) throw new WebhookVerificationError("Timestamp outside the allowed window.");

  const text = toText(args.payload);
  const expected = Buffer.from(mac(secret, t, text), "hex");
  const ok = sigs.some((s) => {
    if (!/^[0-9a-f]+$/i.test(s)) return false;
    const got = Buffer.from(s, "hex");
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
  if (!ok) throw new WebhookVerificationError("No matching signature.");

  try {
    return JSON.parse(text) as WebhookEvent;
  } catch {
    throw new WebhookVerificationError("Payload is not JSON.");
  }
}

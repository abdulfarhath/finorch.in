/**
 * Webhook signing. Why: the receiver must know a delivery came from FINORCH and was not changed or replayed.
 * Header: `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`. The receiver recomputes it over the exact raw
 * body and refuses a timestamp more than 5 minutes off (replay window). Several v1 entries are allowed (secret rotation).
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { WEBHOOK_TOLERANCE_S } from "./contract";

export function newWebhookSecret(): string {
  return "whsec_" + randomBytes(32).toString("base64url");
}

function mac(secret: string, t: number | string, rawBody: string): string {
  return createHmac("sha256", Buffer.from(secret, "utf8")).update(`${t}.${rawBody}`).digest("hex");
}

export function signatureHeader(secret: string, rawBody: string, unixSeconds: number): string {
  return `t=${unixSeconds},v1=${mac(secret, unixSeconds, rawBody)}`;
}

export function verifySignature(a: {
  payload: string;
  header: string;
  secret: string;
  toleranceS?: number;
  nowMs: number;
}): boolean {
  const tol = a.toleranceS ?? WEBHOOK_TOLERANCE_S;
  let t: string | null = null;
  const sigs: string[] = [];
  for (const part of String(a.header ?? "").split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t") t = v;
    else if (k === "v1") sigs.push(v);
  }
  if (t === null || !/^\d{1,12}$/.test(t) || sigs.length === 0) return false;
  if (Math.abs(Math.floor(a.nowMs / 1000) - Number(t)) > tol) return false;
  const want = Buffer.from(mac(a.secret, t, a.payload), "utf8");
  let ok = false;
  for (const s of sigs) {
    const got = Buffer.from(s.toLowerCase(), "utf8");
    if (got.length === want.length && timingSafeEqual(got, want)) ok = true;
  }
  return ok;
}

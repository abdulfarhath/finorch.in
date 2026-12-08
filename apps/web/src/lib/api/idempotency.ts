/**
 * #15: Idempotency-Key for API writes (the Stripe model). The first request with a key stores its request hash and,
 * when it ends, its status and body; the same key with the same request replays that response (header
 * `idempotent-replayed: true`) and does nothing again; the same key with another request is refused
 * (idempotency_key_reused). The row is written in the SAME transaction as the write it guards: a concurrent second
 * request waits on the unique index until the first commits, then replays it; if the first rolls back, it runs.
 * Stored bodies hold ids and statuses only, never a value (R2). Kept 24 hours.
 */
import { createHmac, hkdfSync } from "node:crypto";
import { and, apiIdempotency, eq, uuidv7, type Tx } from "@orchesh/db";

export const IDEMPOTENCY_TTL_MS = 24 * 3600_000;

/**
 * Hash of what makes two requests "the same": the route and the canonical body. Review LOW6: the body holds the run's
 * values, so the hash is an HMAC with a server key (derived from BETTER_AUTH_SECRET by HKDF): a database copy alone
 * cannot test guesses of a short value against it (R2, R9). No key = refuse (fail closed).
 */
export function requestHash(route: string, body: unknown): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 16) throw new Error("BETTER_AUTH_SECRET is not set (see .env.example)");
  const key = Buffer.from(hkdfSync("sha256", secret, "finorch-api", "idempotency-request-hash", 32));
  return createHmac("sha256", key).update(`${route}\n${canonical(body)}`).digest("hex");
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}

export type IdemBegin =
  | { kind: "new"; id: string }
  | { kind: "replay"; status: number; body: unknown }
  | { kind: "reused" }
  | { kind: "in_flight" };

export async function beginIdempotent(tx: Tx, a: { userId: string; keyId: string; idemKey: string; route: string; hash: string; now: Date }): Promise<IdemBegin> {
  const id = uuidv7();
  const inserted = await tx.insert(apiIdempotency).values({
    id, userId: a.userId, keyId: a.keyId, idemKey: a.idemKey, route: a.route, requestHash: a.hash, expiresAt: new Date(a.now.getTime() + IDEMPOTENCY_TTL_MS),
  }).onConflictDoNothing().returning({ id: apiIdempotency.id });
  if (inserted.length) return { kind: "new", id };
  const [row] = await tx.select().from(apiIdempotency).where(and(eq(apiIdempotency.keyId, a.keyId), eq(apiIdempotency.idemKey, a.idemKey))).for("update").limit(1);
  if (!row) return { kind: "in_flight" };
  if (row.expiresAt.getTime() <= a.now.getTime()) {
    // An expired key starts over as new.
    await tx.update(apiIdempotency).set({ route: a.route, requestHash: a.hash, statusCode: null, response: null, expiresAt: new Date(a.now.getTime() + IDEMPOTENCY_TTL_MS) })
      .where(eq(apiIdempotency.id, row.id));
    return { kind: "new", id: row.id };
  }
  if (row.route !== a.route || row.requestHash !== a.hash) return { kind: "reused" };
  if (row.statusCode === null) return { kind: "in_flight" };
  return { kind: "replay", status: row.statusCode, body: row.response };
}

export async function finishIdempotent(tx: Tx, id: string, status: number, body: unknown): Promise<void> {
  await tx.update(apiIdempotency).set({ statusCode: status, response: body as object }).where(eq(apiIdempotency.id, id));
}

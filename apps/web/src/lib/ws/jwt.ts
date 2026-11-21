/**
 * Per-run JWT for the extension WebSocket (docs/11 T3, apps/extension/CONTRACT.md).
 * HS256 with RUN_JWT_SECRET, 60 s expiry, one use: the token route signs it, the gateway checks it once on upgrade.
 */
import { randomUUID } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";

const AUDIENCE = "orchesh-ws";
const TTL_S = 60;

function key(): Uint8Array {
  const s = process.env.RUN_JWT_SECRET;
  if (!s) throw new Error("RUN_JWT_SECRET is not set (see .env.example)");
  if (process.env.NODE_ENV === "production" && s.length < 32) throw new Error("RUN_JWT_SECRET must be at least 32 characters");
  return new TextEncoder().encode(s);
}

const zClaims = z.object({
  run_id: z.uuid(),
  ext_session_id: z.uuid(), // extension_sessions.id
  user_id: z.uuid(),
  jti: z.uuid(),
  exp: z.int(),
});
export type RunClaims = z.infer<typeof zClaims>;

export const issueRunJwt = (c: Pick<RunClaims, "run_id" | "ext_session_id" | "user_id">) =>
  new SignJWT(c)
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(AUDIENCE)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${TTL_S}s`)
    .sign(key());

// Used jti -> exp (seconds). Kept on globalThis so dev reloads share it.
// shortcut: single-use jti kept in process memory; a second app process would accept the same token once more — upgrade: insert the jti into a Postgres table with a unique key (or Redis SET NX) and expire rows after exp.
const g = globalThis as unknown as { orcheshUsedJti?: Map<string, number> };
const used = (g.orcheshUsedJti ??= new Map());

/** Claims of a valid, unexpired, never-used token, else null. Marks the token used. */
export async function verifyRunJwt(token: string): Promise<RunClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], audience: AUDIENCE });
    const c = zClaims.safeParse(payload);
    if (!c.success) return null;
    const now = Date.now() / 1000;
    for (const [jti, exp] of used) if (exp < now) used.delete(jti);
    if (used.has(c.data.jti)) return null;
    used.set(c.data.jti, c.data.exp);
    return c.data;
  } catch {
    return null;
  }
}

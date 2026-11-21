/**
 * Per-run JWT for the extension WebSocket (docs/11 T3, apps/extension/CONTRACT.md).
 * HS256 with RUN_JWT_SECRET, 60 s expiry, one use: the token route signs it, the gateway checks it once on upgrade.
 */
import { randomUUID } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { lt, runJwtUses, sql } from "@orchesh/db";
import { dbFor } from "../db";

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

/**
 * Claims of a valid, unexpired, never-used token, else null. Marks the token used in `run_jwt_uses` (unique jti, jobs
 * pool), so a restart or a second process cannot accept it again. A DB error fails closed (null).
 */
export async function verifyRunJwt(token: string): Promise<RunClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"], audience: AUDIENCE });
    const c = zClaims.safeParse(payload);
    if (!c.success) return null;
    const jobs = dbFor("JOBS_DATABASE_URL");
    await jobs.delete(runJwtUses).where(lt(runJwtUses.deleteAfter, sql`now()`)); // expired tokens fail jwtVerify anyway; rows live 60 s past exp for clock skew between app and DB
    const [row] = await jobs.insert(runJwtUses).values({ jti: c.data.jti, deleteAfter: new Date((c.data.exp + 60) * 1000) })
      .onConflictDoNothing({ target: runJwtUses.jti }).returning({ id: runJwtUses.id });
    return row ? c.data : null;
  } catch {
    return null;
  }
}

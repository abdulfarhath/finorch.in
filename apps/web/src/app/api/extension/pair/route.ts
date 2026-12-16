/** POST /api/extension/pair — one-time code → device token (apps/extension/CONTRACT.md). No session: the extension sends no cookies. */
import { z } from "zod";
import { and, audit, eq, extensionPairCodes, extensionSessions, gt, isNull, withUser } from "@orchesh/db";
import { appDb, dbFor } from "@/lib/db";
import { EXT_VERSION_RE, extensionOriginOk, extensionTooOld, extensionTooOldResponse, jsonNoStore, newDeviceToken, sha256Hex } from "@/lib/device";

const zPair = z.strictObject({
  code: z.string().regex(/^[A-Z0-9]{8}$/),
  deviceLabel: z.string().trim().min(1).max(60),
  extVersion: z.string().trim().min(1).max(40).regex(EXT_VERSION_RE),
});

// shortcut: in-memory per-IP attempt counter (per server process; trusts the first X-Forwarded-For hop) — upgrade: shared counter in Postgres keyed by the load balancer's client IP.
const WINDOW_MS = 10 * 60_000;
const MAX_ATTEMPTS = 10;
const attempts = new Map<string, { n: number; resetAt: number }>();
function rateLimited(req: Request): boolean {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const now = Date.now();
  if (attempts.size > 10_000) for (const [k, v] of attempts) if (v.resetAt < now) attempts.delete(k);
  const a = attempts.get(ip);
  if (!a || a.resetAt < now) {
    attempts.set(ip, { n: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  return ++a.n > MAX_ATTEMPTS;
}

export async function POST(req: Request) {
  if (!extensionOriginOk(req)) return jsonNoStore({ error: "forbidden" }, 403);
  if (rateLimited(req)) return jsonNoStore({ error: "rate_limited" }, 429);
  const body = zPair.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonNoStore({ error: "bad_request" }, 400);
  const { code, deviceLabel, extVersion } = body.data;
  // Before the code lookup: a too-old extension does not use up the one-time code (docs/11 §2).
  if (extensionTooOld(extVersion)) return extensionTooOldResponse();

  // The code's owner is not known yet: this one lookup runs on the jobs pool (cross-user). The rest runs under RLS.
  const [pc] = await dbFor("JOBS_DATABASE_URL")
    .select({ id: extensionPairCodes.id, userId: extensionPairCodes.userId, runId: extensionPairCodes.runId })
    .from(extensionPairCodes)
    .where(and(eq(extensionPairCodes.codeHash, sha256Hex(code)), isNull(extensionPairCodes.usedAt), gt(extensionPairCodes.expiresAt, new Date())))
    .limit(1);
  if (!pc) return jsonNoStore({ error: "bad_code" }, 400);

  const token = newDeviceToken();
  const paired = await withUser(appDb(), pc.userId, async (tx) => {
    // Mark used only if still unused: two requests with the same code cannot both pair.
    const used = await tx
      .update(extensionPairCodes)
      .set({ usedAt: new Date() })
      .where(and(eq(extensionPairCodes.id, pc.id), isNull(extensionPairCodes.usedAt)))
      .returning({ id: extensionPairCodes.id });
    if (!used.length) return false;
    const [s] = await tx
      .insert(extensionSessions)
      // D-cloudrun1 (G6): a code made for one live-browser run pairs a device bound to that run only.
      .values({ userId: pc.userId, deviceLabel, extVersion, lastSeen: new Date(), tokenHash: sha256Hex(token), ...(pc.runId ? { runId: pc.runId } : {}) })
      .returning({ id: extensionSessions.id });
    await audit(tx, { userId: pc.userId, actor: "extension", action: "device.pair", target: s?.id });
    return true;
  });
  if (!paired) return jsonNoStore({ error: "bad_code" }, 400);
  return jsonNoStore({ deviceToken: token });
}

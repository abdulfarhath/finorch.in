/**
 * GET /api/build — CORE2-6 (D-live1): the build id of this server process (git short sha + dirty flag + start time),
 * the minimum extension version, and in dev whether HEAD moved since the start. Polled by BuildBadge (every 60 s and
 * on focus) and read by the extension side panel footer (apps/extension/CONTRACT.md §2). No sign-in: it holds no user
 * data. It returns the commit id, the dirty flag, the start time and ONE env value, MIN_EXTENSION_VERSION (public by
 * design: the 426 answer of the pair route sends it too); never a path, a branch name or any other env value.
 */
import { buildBody, currentHead, getBuild } from "@/lib/build-info";

export const dynamic = "force-dynamic";

export function GET() {
  const dev = process.env.NODE_ENV !== "production";
  const body = buildBody(getBuild(), { dev, head: dev ? currentHead() : null, minExt: process.env.MIN_EXTENSION_VERSION });
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}

/**
 * GET /api/connect/:provider/start — C1 (D-conn1): sends the signed-in user to the app's consent page. The state is
 * signed with the app secret (BETTER_AUTH_SECRET) and names this user and provider; the nonce and the PKCE verifier
 * go in a short httpOnly, SameSite=Lax cookie (lib/connections/oauth.ts). Unknown or not set up: back to /connectors.
 */
import { NextResponse } from "next/server";
import { zProviderId } from "@orchesh/shared";
import { providerById, providerReady } from "@/lib/connections";
import { startAuth } from "@/lib/connections/oauth";
import { sessionUser } from "@/lib/session";

const appUrl = () => process.env.APP_URL ?? process.env.BETTER_AUTH_URL ?? "";
const back = (q: string) => NextResponse.redirect(new URL(`/connectors?${q}`, appUrl() || "http://localhost"), { headers: { "cache-control": "no-store" } });

export async function GET(_req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const user = await sessionUser();
  if (!user) return NextResponse.redirect(new URL("/login", appUrl() || "http://localhost"));
  const id = zProviderId.safeParse((await params).provider);
  const p = id.success ? providerById(id.data) : undefined;
  if (!p || !providerReady(p.id)) return back("error=not_set_up");
  const r = startAuth(p, { userId: user.id, appUrl: appUrl(), secret: process.env.BETTER_AUTH_SECRET ?? "", env: process.env });
  if (!r.ok) return back("error=not_set_up");
  const res = NextResponse.redirect(r.location, { headers: { "cache-control": "no-store" } });
  res.cookies.set(r.cookie.name, r.cookie.value, { httpOnly: true, sameSite: "lax", secure: r.cookie.secure, path: r.cookie.path, maxAge: r.cookie.maxAge });
  return res;
}

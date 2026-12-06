/**
 * GET /api/connect/:provider/callback — C1 (D-conn1): the app sends the user back here with a code. Code checks the
 * signed state against this user, provider and the cookie (nonce + PKCE verifier), trades the code for tokens and saves
 * them sealed in `connections` (vault, aad = row id; RLS). Then back to /connectors?connected=<id>. No token, code or
 * secret is logged, audited or put in a redirect.
 */
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { zProviderId } from "@orchesh/shared";
import { auditAs } from "@/lib/audit";
import { providerById } from "@/lib/connections";
import { cookieName, cookiePath, finishAuth } from "@/lib/connections/oauth";
import { dbStore } from "@/lib/connections/tokens";
import { sessionUser, withRequestUser } from "@/lib/session";

const appUrl = () => process.env.APP_URL ?? process.env.BETTER_AUTH_URL ?? "";
const to = (q: string) => new URL(`/connectors?${q}`, appUrl() || "http://localhost");

export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const user = await sessionUser();
  if (!user) return NextResponse.redirect(new URL("/login", appUrl() || "http://localhost"));
  const id = zProviderId.safeParse((await params).provider);
  const p = id.success ? providerById(id.data) : undefined;
  if (!p) return NextResponse.redirect(to("error=unknown"));
  const jar = await cookies();
  const cookie = jar.get(cookieName(p.id))?.value;
  const r = await finishAuth(p, {
    userId: user.id, appUrl: appUrl(), secret: process.env.BETTER_AUTH_SECRET ?? "", env: process.env,
    query: new URL(req.url).searchParams, cookie,
  });
  let res: NextResponse;
  if (r.ok) {
    await withRequestUser(async (tx, u) => {
      await dbStore(tx).saveTokens(p.id, r.tokens, { scopes: r.scopes, accountLabel: r.accountLabel });
      await auditAs(tx, { userId: u.id, actor: "user" }, "connector.connect", p.id, r.scopes.join(" ").slice(0, 500));
    });
    res = NextResponse.redirect(to(`connected=${encodeURIComponent(p.id)}`), { headers: { "cache-control": "no-store" } });
  } else {
    res = NextResponse.redirect(to(`error=${r.why}`), { headers: { "cache-control": "no-store" } });
  }
  res.cookies.set(cookieName(p.id), "", { httpOnly: true, sameSite: "lax", path: cookiePath(p.id), maxAge: 0 });
  return res;
}

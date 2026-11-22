import { NextResponse, type NextRequest } from "next/server";
import { getAuth } from "@/lib/auth";
import { devAuthBypass } from "@/lib/dev-auth";

const PUBLIC_PATHS = new Set(["/login", "/sign-up", "/forgot-password", "/reset-password"]);

/**
 * Every page request: check the session (and slide its idle expiry), send signed-out users to /login
 * and signed-in users away from the login pages. API routes check the session themselves.
 */
export async function proxy(request: NextRequest) {
  // Dev-only login bypass (src/lib/dev-auth.ts): everyone counts as signed in; login pages go to Home.
  if (devAuthBypass())
    return PUBLIC_PATHS.has(request.nextUrl.pathname) ? NextResponse.redirect(new URL("/", request.url)) : NextResponse.next();
  // Through the auth router (not auth.api) so the refresh is not skipped for RSC requests,
  // and the refreshed session cookie can be copied onto our response.
  const res = await getAuth().handler(
    new Request(new URL("/api/auth/get-session", request.url), {
      headers: { cookie: request.headers.get("cookie") ?? "" },
    }),
  );
  const session: unknown = res.ok ? await res.json() : null;
  const { pathname, search } = request.nextUrl;
  const isPublic = PUBLIC_PATHS.has(pathname);

  let out: NextResponse;
  if (!session && !isPublic) {
    const login = new URL("/login", request.url);
    if (pathname !== "/") login.searchParams.set("next", pathname + search);
    out = NextResponse.redirect(login);
  } else if (session && isPublic) {
    out = NextResponse.redirect(new URL("/", request.url));
  } else {
    out = NextResponse.next();
  }
  for (const cookie of res.headers.getSetCookie()) out.headers.append("set-cookie", cookie);
  return out;
}

export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico|.*\\.[a-z0-9]+$).*)"],
};

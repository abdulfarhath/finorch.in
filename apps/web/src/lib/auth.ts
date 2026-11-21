/**
 * better-auth server config: email + password + TOTP MFA, one role (CLAUDE.md §6).
 * better-auth runs on the jobs role (BYPASSRLS): it must read sessions and look users up by email
 * before app.user_id is known (A-17). Nothing else in a request uses that pool.
 */
import { z } from "zod";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins/two-factor";
import { accounts, sessions, twoFactors, users, uuidv7, verifications } from "@orchesh/db";
import { dbFor } from "./db";

const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (see .env.example)`);
  return v;
};

/** Dev: links are printed to the server log (A-09). */
// shortcut: no mail sender; verify and reset-password links only reach the server log in dev — upgrade: add an SES sender behind this function.
function sendLink(kind: string, to: string, url: string) {
  if (process.env.NODE_ENV === "production") console.error(`auth: no mail sender, ${kind} link for a user was not sent`);
  else console.log(`auth: ${kind} link for ${to}: ${url}`);
}

function build() {
  // Idle timeout (docs/11 T6): the session lives SESSION_IDLE_MINUTES and slides on each use.
  // updateAge 60 s = the expiry moves forward at most once a minute. The proxy does the refresh.
  const idleSeconds = z.coerce.number().int().positive().default(30).parse(process.env.SESSION_IDLE_MINUTES) * 60;
  return betterAuth({
    appName: "Orchesh",
    baseURL: need("BETTER_AUTH_URL"),
    secret: need("BETTER_AUTH_SECRET"),
    database: drizzleAdapter(dbFor("JOBS_DATABASE_URL"), {
      provider: "pg",
      schema: { user: users, session: sessions, account: accounts, verification: verifications, twoFactor: twoFactors },
    }),
    advanced: { database: { generateId: () => uuidv7() } },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 12,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => sendLink("reset-password", user.email, url),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => sendLink("verify", user.email, url),
    },
    session: { expiresIn: idleSeconds, updateAge: 60 },
    plugins: [
      twoFactor({ issuer: "Orchesh", schema: { user: { fields: { twoFactorEnabled: "mfaEnabled" } } } }),
      nextCookies(), // must stay last
    ],
  });
}

let instance: ReturnType<typeof build> | undefined;

/** Built on first use, so `next build` does not need the auth env. */
export const getAuth = () => (instance ??= build());
export type SessionUser = NonNullable<Awaited<ReturnType<ReturnType<typeof getAuth>["api"]["getSession"]>>>["user"];

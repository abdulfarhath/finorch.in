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
import { sendMail } from "./mail";

const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (see .env.example)`);
  return v;
};

const MAILS = {
  verify: { subject: "Orchesh: confirm your email address", line: "Open this link to confirm your email address for Orchesh:" },
  "reset-password": { subject: "Orchesh: reset your password", line: "Open this link to set a new Orchesh password:" },
} as const;

/**
 * Verify and reset-password links (A-09). Production with MAIL_FROM set: one plain-text mail over SES (lib/mail.ts).
 * Dev: the link is printed to the server log. Never awaited by the caller's response: a slow or failed send
 * must not show whether the address has an account. The link is never logged in production.
 */
function sendLink(kind: keyof typeof MAILS, to: string, url: string) {
  if (process.env.NODE_ENV !== "production") return console.log(`auth: ${kind} link for ${to}: ${url}`);
  const from = process.env.MAIL_FROM;
  if (!from) return console.error(`auth: MAIL_FROM is not set, ${kind} link for a user was not sent`);
  const m = MAILS[kind];
  const text = `${m.line}\n\n${url}\n\nIf you did not ask for this, ignore this mail.\n`;
  // shortcut: auth mail is fire-and-forget; a failed SES send is only logged, no retry or outbox — upgrade: outbox table drained by a job, or an SES event destination for bounces
  void sendMail(from, to, m.subject, text).catch((e: unknown) =>
    console.error(`auth: ${kind} mail was not sent: ${e instanceof Error ? e.name : "error"}`),
  );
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
      sendResetPassword: async ({ user, url }) => void sendLink("reset-password", user.email, url),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => void sendLink("verify", user.email, url),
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

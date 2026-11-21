// Request building (dry and live) and the live AI path for the eval runner.
// Dry: build the exact parts call() sends (system, tool, user content) and run the proxy's PII + canary
// scan on them. Live (EVALS_LIVE=1): call() under withUser for the user EVAL_USER_EMAIL, so every request
// uses that user's own key and writes its ai_usage row (R14). Nothing here prints a value.
import { aiUsage, AiError, and, createDb, eq, loadPrompt, render, scanPii, sql, strings, users, withUser, type CallCtx, type PromptName } from "./deps.ts";

export interface Outcome {
  id: string;
  pass: boolean;
  /** Why it failed. Ids, ops, bind names and scan kinds only, never values. */
  reasons: string[];
  /** Facts worth seeing that do not fail the case. */
  notes: string[];
  tokens: number;
  /** Wall time of the live AI call; undefined in dry mode. */
  ms?: number;
  /** Legality: the domain is a government portal (gate = 100 % on these). */
  gov?: boolean;
}

export interface Ctx { live?: Live }

export interface Built {
  /** The rendered user content, joined (for structure checks such as P6 tags). */
  user: string;
  /** Every string in the request. */
  texts: string[];
  /** scanPii kinds; non-empty = call() would block this request. */
  hits: string[];
}

export function build(prompt: PromptName, vars: Record<string, string>): Built {
  const p = loadPrompt(prompt);
  const { system, user } = render(p, vars);
  // The same parts call() builds and scans (model name and max_tokens aside).
  const texts = [...strings({ system, tools: [p.tool], messages: [{ role: "user", content: user }] })];
  return { user: user.map((b) => b.text).join("\n"), texts, hits: scanPii(texts) };
}

export interface Answer<T> { value?: T; error?: string; tokens: number; ms: number }

export interface Live {
  /** Runs `fn` (one call()) in its own withUser tx. AiError is caught so the tx commits its ai_usage rows. */
  run<T>(fn: (ctx: CallCtx) => Promise<T>): Promise<Answer<T>>;
  close(): Promise<void>;
}

const need = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`live evals need ${name} (see apps/simulator/src/evals.ts)`);
  return v;
};

/**
 * Live mode. The user is looked up by EVAL_USER_EMAIL on the jobs role (RLS hides `users` before a user
 * is set, as in auth); every call then runs on the app role under withUser (RLS + the user's key).
 */
export async function openLive(): Promise<Live> {
  const email = need("EVAL_USER_EMAIL");
  const jobs = createDb(need("JOBS_DATABASE_URL"));
  const [u] = await jobs.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1)
    .finally(() => jobs.$client.end());
  if (!u) throw new Error("no user with EVAL_USER_EMAIL: sign up in the app and add an Anthropic key in Settings");
  const userId = u.id;
  const app = createDb(need("APP_DATABASE_URL"));
  return {
    run: (fn) => {
      const t0 = Date.now();
      return withUser(app, userId, async (tx) => {
        const a: Answer<Awaited<ReturnType<typeof fn>>> = { tokens: 0, ms: 0 };
        try {
          a.value = await fn({ tx, userId });
        } catch (e) {
          if (!(e instanceof AiError)) throw e;
          a.error = e.code;
        }
        a.ms = Date.now() - t0;
        // now() is the tx start time, so `created_at = now()` picks exactly the rows this tx wrote.
        const [row] = await tx.select({
          n: sql<number>`coalesce(sum(${aiUsage.inputT} + ${aiUsage.outputT} + ${aiUsage.cacheReadT} + ${aiUsage.cacheWriteT}), 0)::int`,
        }).from(aiUsage).where(and(eq(aiUsage.userId, userId), sql`${aiUsage.createdAt} = now()`));
        a.tokens = row?.n ?? 0;
        return a;
      });
    },
    close: () => app.$client.end(),
  };
}

/**
 * Compares only the keys the case names; a missing output key counts as null. Keys hold ops, ids,
 * bind names and verdicts (structure), so got/want are printed.
 */
export const diffKeys = (out: Record<string, unknown>, exp: Record<string, unknown>) =>
  Object.keys(exp).filter((k) => (out[k] ?? null) !== (exp[k] ?? null))
    .map((k) => `${k}: got ${String(out[k] ?? null)}, want ${String(exp[k] ?? null)}`);

export const outcome = (id: string, more: Partial<Outcome> = {}): Outcome =>
  ({ id, pass: false, reasons: [], notes: [], tokens: 0, ...more });

/** Fills pass from reasons. */
export const done = (o: Outcome): Outcome => ({ ...o, pass: o.reasons.length === 0 });

/**
 * D-research1 (owner, voice call 16 Dec 2026): "a real web-research step". Before a learning run (a task with no saved
 * skill), Opus searches the web (the site's own help pages first, then guides) for that exact task and distils a short step
 * plan. The plan goes to the planner and the explorer as INFORMATION (prompt slot {{web_notes}}), never as a script: the
 * explorer still reads the live page at every step and the page wins; the user's own guide and hints outrank it.
 *
 * PRIVACY (R2, R3): only the target host and the order as a TEMPLATE go out ("send {message} to {contact}"): every value the
 * run holds is replaced by its name (researchTemplate), then queryLeaks refuses the query if any run of its words is a value
 * the user holds anywhere (bind hash), a word of their name or email, or a value shape. call() runs its PII scan on top. The
 * answer is cleaned (guard.ts cleanResearch): a line aimed at the agent, a link, a value or a personal-data shape is dropped.
 *
 * FAIL OPEN: off, no host, a refused query, no key, no credit, the tool not enabled on the account, a refusal, a bad answer or
 * no answer within RESEARCH_TIMEOUT_MS: the run goes on without notes. One plain log line (a code word, never the template).
 */
import { AiError, call } from "@orchesh/ai-proxy";
import { anyValueCheck, readRunValueForTyping, runValueRows, users, eq, type ResearchNote, type Tx } from "@orchesh/db";
import { isSecretName, zAiPurpose } from "@orchesh/shared";
import { z } from "zod";
import { MODEL_IDS } from "../ai/models";
import { researchOn } from "../policy";
import { cleanResearch, personalWords, queryLeaks, researchTemplate } from "./guard";

/** The research call gives up after this long (the run then goes on without notes). */
export const RESEARCH_TIMEOUT_MS = 40_000;
let timeoutOverride: number | null = null;
const researchTimeoutMs = () => timeoutOverride ?? RESEARCH_TIMEOUT_MS;
/** Tests: a shorter timeout (null = RESEARCH_TIMEOUT_MS). */
export const setResearchTimeout = (ms: number | null): void => { timeoutOverride = ms; };
/** Web searches the model may make in the one request. */
export const RESEARCH_MAX_SEARCHES = 4;
/** A cached answer (same host, same template) is used for this long within one app process. */
export const RESEARCH_CACHE_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 200;

const zResearch = z.object({
  found: z.enum(["yes", "no"]),
  steps: z.array(z.string().max(400)).max(12),
  sources: z.array(z.string().max(600)).max(12),
});

type Cached = { at: number; note: ResearchNote };
// shortcut: one in-memory cache per server process (lost on restart, not shared between instances) — upgrade: a value-free table keyed by host + template if research cost matters (SHORTCUTS 400)
const cg = globalThis as unknown as { finorchResearchCache?: Map<string, Cached> };
const cache = (cg.finorchResearchCache ??= new Map<string, Cached>());
/** Tests: forget every cached answer. */
export const clearResearchCache = (): void => cache.clear();
const cacheKey = (host: string, template: string) => `${host}\n${template}`;

/** The host researched: a plain lower-case host name from a site key or address, or null. */
export function researchHost(site: string | null | undefined): string | null {
  if (!site) return null;
  const h = (/^[a-z]+:\/\//i.test(site) ? (URL.canParse(site) ? new URL(site).hostname : "") : site).toLowerCase().replace(/^www\./, "");
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(h) ? h : null;
}

export interface ResearchCtx { userId: string; runId: string; sessionId?: string | null; runTokenCap?: number }

/** One line in the server log: the run, the status and a code word. Never the template, a step or a value. */
const logNote = (runId: string, n: ResearchNote) =>
  console.log(`research: run ${runId} ${n.status}${n.reason ? ` (${n.reason})` : ""}${n.status === "ok" ? `: ${n.steps?.length ?? 0} steps, ${n.sources?.length ?? 0} sources${n.cached ? ", cached" : ""}` : ""}`);

/**
 * The research for a learning run: never throws an AiError (fail open); a database error is the caller's (it runs this in
 * its own transaction and goes on without notes). `order` = the run's goal (the user's order); `site` = the target host.
 */
export async function researchTask(tx: Tx, ctx: ResearchCtx, o: { site: string | null | undefined; order: string }): Promise<ResearchNote> {
  const note = await researchInner(tx, ctx, o);
  logNote(ctx.runId, note);
  return note;
}

async function researchInner(tx: Tx, ctx: ResearchCtx, o: { site: string | null | undefined; order: string }): Promise<ResearchNote> {
  if (!researchOn()) return { status: "skipped", reason: "off" };
  const host = researchHost(o.site);
  if (!host) return { status: "skipped", reason: "no_host" };

  // Every value the run can use, decrypted for this check only (never logged, never kept): replaced by its name.
  const rows = await runValueRows(tx, ctx.runId, { userId: ctx.userId, builtIns: false });
  const values: { name: string; quote: string }[] = [];
  for (const r of rows) {
    if (!r.filled || isSecretName(r.name)) continue; // a secret is never decrypted here; the hash check below still covers it
    const v = await readRunValueForTyping(tx, ctx.runId, r.name);
    if (v?.value) values.push({ name: r.name, quote: v.value });
  }
  const template = researchTemplate(o.order, values, values.map((v) => v.quote));
  if (!template) return { status: "skipped", reason: "template" };

  // The refusal: a value the user holds anywhere, their name or email, or a value shape -> nothing goes out.
  const isValue = await anyValueCheck(tx, ctx.userId);
  const [me] = await tx.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, ctx.userId)).limit(1);
  const personal = personalWords(me?.name, me?.email);
  if (queryLeaks(template, isValue, personal)) return { status: "skipped", reason: "value_in_query" };

  return askWeb(tx, ctx, { host, template, isValue, personal });
}

/**
 * The web part (exported for tests): the cache, the one Opus call with web search, the cleaning. `isValue` / `personal`
 * are the refusal check's inputs: a cached answer is checked again for THIS user (the cache is per process, not per user).
 */
export async function askWeb(tx: Tx, ctx: ResearchCtx, q: { host: string; template: string; isValue: (w: string) => boolean; personal: readonly string[] }): Promise<ResearchNote> {
  const key = cacheKey(q.host, q.template);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < RESEARCH_CACHE_MS) {
    const steps = (hit.note.steps ?? []).filter((s) => !queryLeaks(s, q.isValue, q.personal));
    return steps.length || hit.note.status !== "ok"
      ? { ...hit.note, ...(hit.note.steps ? { steps } : {}), cached: true, searches: 0, ms: 0 }
      : { status: "none", reason: "all_dropped", cached: true, searches: 0, ms: 0 };
  }

  const t0 = Date.now();
  let out: z.output<typeof zResearch>;
  let seen: string[] = [];
  let searches = 0;
  try {
    // shortcut: the row is an explore ai_usage row with its tokens; the per-search fee is not priced — upgrade: a research purpose and searches priced in ai_usage (SHORTCUTS 401)
    const r = await call(
      { purpose: zAiPurpose.enum.explore, prompt: "research", vars: { host: q.host, task: q.template }, schema: zResearch, model: MODEL_IDS.opus,
        webSearch: { maxUses: RESEARCH_MAX_SEARCHES, timeoutMs: researchTimeoutMs() } },
      { tx, userId: ctx.userId, runId: ctx.runId, ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}), ...(ctx.runTokenCap ? { runTokenCap: ctx.runTokenCap } : {}) },
    );
    out = r.output;
    seen = r.searched?.urls ?? [];
    searches = r.searched?.requests ?? 0;
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
    const timeout = e.code === "api" && /no answer within/.test(e.message);
    return { status: "failed", reason: timeout ? "timeout" : e.code, ms: Date.now() - t0 };
  }
  const clean = cleanResearch(out, seen, q.isValue, q.personal);
  if (clean.dropped) console.warn(`research: run ${ctx.runId} dropped ${clean.dropped} line(s) of the answer (instructions, links or values)`);
  const done: ResearchNote = clean.steps.length
    ? { status: "ok", steps: clean.steps, sources: clean.sources, searches, ms: Date.now() - t0 }
    : { status: "none", reason: out.found === "no" ? "not_found" : "all_dropped", sources: clean.sources, searches, ms: Date.now() - t0 };
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: Date.now(), note: done });
  return done;
}

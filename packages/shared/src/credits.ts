/**
 * Credits (credits plan; decisions D-credits1..6 in docs/log/DECISIONS_LOG.md). Pure: no database, no env, no clock of its
 * own (every "now" is passed in). The app (apps/web lib/credits) reads the rows and writes the ledger with these numbers.
 *
 * 1 credit = US$0.001 of FINORCH's own direct cost: AI tokens at list price (price_book), live-browser compute and stream
 * data. A run: RESERVE 1.5 x its estimate (capped by the user's "stop a task above" setting) -> METER -> at 90% of the
 * hold, ASK ("needs ~N more credits. Go on?") -> at its final status CHARGE what it used (never more than the hold),
 * RELEASE the hold, REFUND by D5.
 */

/** US$ per credit. */
export const USD_PER_CREDIT = 0.001;
/** A run holds this many times its estimate at start. */
export const RESERVE_FACTOR = 1.5;
/** At this share of the hold the run pauses and asks. */
export const ASK_AT = 0.9;
/** Default of Settings > Credits "Stop a task above [N] credits" (users.settings.creditStopAbove). */
export const DEFAULT_STOP_ABOVE = 300;
/** Bounds of that setting (Settings form and the server check). */
export const STOP_ABOVE_MIN = 10;
export const STOP_ABOVE_MAX = 100_000;
/** When the user says go on at 90%, the hold grows by half of itself, at least this many credits. */
export const MIN_EXTEND = 20;
/** D3: unused plan credits carry over, at most this many months' worth. */
export const ROLLOVER_MONTHS = 2;
/** List prices hold for a prompt up to this many tokens; a longer prompt costs LONG_PROMPT_FACTOR times (whole request). */
export const LONG_PROMPT_TOKENS = 100_000;
export const LONG_PROMPT_FACTOR = 5;
/** D5: share of a failed NEW task's AI credits that is refunded. */
export const NEW_TASK_AI_REFUND = 0.5;

export type PriceUnit = "mtok_input" | "mtok_cache_write" | "mtok_cache_read" | "mtok_output" | "start" | "minute" | "gb";
/** One price_book row (usdPerUnit as node-postgres returns a numeric: a string). */
export type PriceRow = { resource: string; unit: PriceUnit; usdPerUnit: number | string; validFrom: Date };
/** The token columns of one ai_usage row (one API request). */
export type UsageRow = { model: string; inputT: number; outputT: number; cacheReadT: number; cacheWriteT: number; createdAt?: Date };

/** D1: byok = the user's own AI key (0 AI credits); platform = FINORCH's key (AI credits too). */
export type CreditsMode = "byok" | "platform";

/** US$ -> credits, rounded UP (never under-charge a fraction). Tiny float noise below a credit is not a credit. */
export const creditsOfUsd = (usd: number): number => (usd <= 0 ? 0 : Math.ceil(usd / USD_PER_CREDIT - 1e-9));

const num = (v: number | string): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

/** The price of `resource` / `unit` in force at `at` (the row with the latest valid_from not after `at`); undefined = none. */
export function priceAt(book: readonly PriceRow[], resource: string, unit: PriceUnit, at: Date): number | undefined {
  let best: PriceRow | undefined;
  for (const r of book) {
    if (r.resource !== resource || r.unit !== unit || r.validFrom.getTime() > at.getTime()) continue;
    if (!best || r.validFrom.getTime() > best.validFrom.getTime()) best = r;
  }
  return best ? num(best.usdPerUnit) : undefined;
}

type TokenRates = { input: number; cacheWrite: number; cacheRead: number; output: number };
const TOKEN_UNITS = [["input", "mtok_input"], ["cacheWrite", "mtok_cache_write"], ["cacheRead", "mtok_cache_read"], ["output", "mtok_output"]] as const;

/** A model's four token rates at `at` (US$ per 1M), or undefined when the price book does not know it. */
export function tokenRates(book: readonly PriceRow[], model: string, at: Date): TokenRates | undefined {
  const out: Partial<TokenRates> = {};
  for (const [k, unit] of TOKEN_UNITS) {
    const p = priceAt(book, model, unit, at);
    if (p === undefined) return undefined;
    out[k] = p;
  }
  return out as TokenRates;
}

/**
 * An unknown model (not in the price book) is priced as the DEAREST known model at that time: never under-charge.
 * undefined only when the book has no model at all.
 */
export function fallbackRates(book: readonly PriceRow[], at: Date): TokenRates | undefined {
  const models = [...new Set(book.filter((r) => r.unit.startsWith("mtok_")).map((r) => r.resource))];
  let best: TokenRates | undefined;
  for (const m of models) {
    const r = tokenRates(book, m, at);
    if (r && (!best || r.output + r.input > best.output + best.input)) best = r;
  }
  return best;
}

/** US$ of one API request at list price. A prompt over LONG_PROMPT_TOKENS costs LONG_PROMPT_FACTOR times. */
export function requestUsd(row: UsageRow, book: readonly PriceRow[], at: Date = row.createdAt ?? new Date(0)): number {
  const when = row.createdAt ?? at;
  const rates = tokenRates(book, row.model, when) ?? fallbackRates(book, when);
  if (!rates) return 0;
  const n = (x: number) => (Number.isFinite(x) && x > 0 ? x : 0);
  const prompt = n(row.inputT) + n(row.cacheReadT) + n(row.cacheWriteT);
  const factor = prompt > LONG_PROMPT_TOKENS ? LONG_PROMPT_FACTOR : 1;
  const usd = (n(row.inputT) * rates.input + n(row.cacheWriteT) * rates.cacheWrite + n(row.cacheReadT) * rates.cacheRead + n(row.outputT) * rates.output) / 1_000_000;
  return usd * factor;
}

/** AI credits of a set of ai_usage rows: ceil(sum of US$ at list price / 0.001). Rounded once, over the whole set. */
export function aiCredits(rows: readonly UsageRow[], book: readonly PriceRow[], at?: Date): number {
  return creditsOfUsd(rows.reduce((s, r) => s + requestUsd(r, book, at), 0));
}

/** Live-browser use of a run (the cloud-browser branch fills these; extension runs are not live). */
export type BrowserUse = { live: boolean; ms: number; streamBytes?: number };

/** Fallback browser prices when the book has none (the plan's numbers): 5 credits to start, 1 per minute, stream 0. */
const BROWSER_DEFAULT = { start: 0.005, minute: 0.001, gb: 0 };

/** Live-browser credits: start + 1 per started minute + stream data. 0 for a run in the user's own Chrome. */
export function browserCredits(use: BrowserUse, book: readonly PriceRow[], at: Date): number {
  if (!use.live) return 0;
  const start = priceAt(book, "browser", "start", at) ?? BROWSER_DEFAULT.start;
  const minute = priceAt(book, "browser", "minute", at) ?? BROWSER_DEFAULT.minute;
  const gb = priceAt(book, "stream", "gb", at) ?? BROWSER_DEFAULT.gb;
  const minutes = Math.ceil(Math.max(0, use.ms) / 60_000);
  const gbs = Math.max(0, use.streamBytes ?? 0) / 1e9;
  return creditsOfUsd(start + minutes * minute + gbs * gb);
}

/**
 * D1: who pays the AI. A user on their own key (BYOK, today's only way) pays 0 AI credits. FINORCH's platform key is
 * off while its env is absent: then EVERY user is BYOK. With it on, a user with no own key runs on it and pays AI credits.
 */
export function creditsMode(o: { platformKeyOn: boolean; ownKey: boolean }): CreditsMode {
  return o.platformKeyOn && !o.ownKey ? "platform" : "byok";
}

/** What a run used so far, split (D5 refunds treat the two parts apart). BYOK: the AI part is 0. */
export function runUse(o: { mode: CreditsMode; usage: readonly UsageRow[]; browser: BrowserUse; book: readonly PriceRow[]; at: Date }): { ai: number; browser: number; total: number } {
  const ai = o.mode === "platform" ? aiCredits(o.usage, o.book, o.at) : 0;
  const browser = browserCredits(o.browser, o.book, o.at);
  return { ai, browser, total: ai + browser };
}

/** The user's "stop a task above" setting, checked (absent or odd = the default). */
export function stopAboveOf(v: unknown): number {
  return typeof v === "number" && Number.isInteger(v) && v >= STOP_ABOVE_MIN && v <= STOP_ABOVE_MAX ? v : DEFAULT_STOP_ABOVE;
}

/** The hold at start: 1.5 x the estimate, rounded up, never above the user's "stop a task above" setting. */
export function reserveFor(estimate: number, stopAbove: number = DEFAULT_STOP_ABOVE): number {
  if (!(estimate > 0)) return 0;
  return Math.min(Math.ceil(estimate * RESERVE_FACTOR), Math.max(0, Math.floor(stopAbove)));
}

/** A run starts only when the balance covers its whole hold ("never start a run that cannot finish its reservation"). */
export const canStart = (available: number, reserve: number): boolean => reserve <= 0 || available >= reserve;

/** True when the run must pause and ask: it used 90% of its hold (or anything with no hold). */
export const needsAsk = (used: number, reserved: number): boolean => used > 0 && used >= Math.ceil(reserved * ASK_AT);

/** How much more a "go on" sets aside: half the hold so far, at least MIN_EXTEND. */
export const extendBy = (reserved: number): number => Math.max(MIN_EXTEND, Math.ceil(Math.max(0, reserved) / 2));

/** D5: why a run ended, for the refund. */
export type EndCause = "done" | "user_stopped" | "our_fault" | "agent_failed_new" | "replay_failed";

/**
 * D5 cause of a final status. `started`: the run ever ran a step (else it never started: our fault). `ourFault`: the app
 * knows it was ours (an AI outage, a crash, a live browser's spot stop). A stop is the user's; a failed learning run is a
 * failed NEW task; any other failure is a replay that failed at step N (charged up to N = what it used).
 */
export function endCause(o: { status: "done" | "failed" | "stopped"; runMode: string; started: boolean; ourFault?: boolean }): EndCause {
  if (!o.started || o.ourFault) return "our_fault";
  if (o.status === "done") return "done";
  if (o.status === "stopped") return "user_stopped";
  return o.runMode === "training" ? "agent_failed_new" : "replay_failed";
}

/** The ledger lines of a run's end. charge <= hold; net = charge - refund (written to runs.credits_charged). */
export type Settlement = { release: number; charge: number; refund: number; net: number; cause: EndCause };

/**
 * D5 at the final status. The charge is what the run used, never more than its hold (the hold is the cap the user agreed
 * to; an overshoot past the 90% ask is FINORCH's). Refunds: our fault 100%; user stop 0 (charge used); failed NEW task:
 * browser part 100% + AI part 50% (the user pays the AI part rounded up by half); replay failed at step N: 0 (it used up
 * to N); done: 0.
 */
export function settle(o: { reserved: number; ai: number; browser: number; cause: EndCause }): Settlement {
  const hold = Math.max(0, o.reserved);
  const browser = Math.min(Math.max(0, o.browser), hold);
  const ai = Math.min(Math.max(0, o.ai), hold - browser);
  const charge = browser + ai;
  const refund = o.cause === "our_fault" ? charge
    : o.cause === "agent_failed_new" ? browser + Math.floor(ai * NEW_TASK_AI_REFUND)
    : 0;
  return { release: hold, charge, refund, net: charge - refund, cause: o.cause };
}

// ── Ledger ─────────────────────────────────────────────────────────────────

export type CreditKind = "grant" | "topup" | "reserve" | "release" | "charge" | "refund" | "expire";
export type LedgerRow = { kind: CreditKind; amount: number; createdAt: Date; runId?: string | null; idempotencyKey?: string; note?: string | null; expiresAt?: Date | null };

/** The ledger's idempotency keys (unique across all users, so each names the user or the run). */
export const LEDGER_KEY = {
  reserve: (runId: string, n: number) => `run:${runId}:reserve:${n}`,
  release: (runId: string) => `run:${runId}:release`,
  charge: (runId: string) => `run:${runId}:charge`,
  refund: (runId: string) => `run:${runId}:refund`,
  grant: (userId: string, month: string) => `grant:${userId}:${month}`,
  expirePlan: (userId: string, month: string) => `expire:plan:${userId}:${month}`,
  expireTopup: (lotKey: string) => `expire:topup:${lotKey}`,
};

/**
 * Balance from the ledger: `total` = sum of all rows (what can be spent now: holds are already taken off), `held` = what
 * open runs hold (reserves not yet released).
 */
export function balanceOf(rows: readonly Pick<LedgerRow, "kind" | "amount" | "runId">[]): { total: number; held: number } {
  let total = 0;
  const hold = new Map<string, number>();
  for (const r of rows) {
    total += r.amount;
    if ((r.kind === "reserve" || r.kind === "release") && r.runId) hold.set(r.runId, (hold.get(r.runId) ?? 0) - r.amount);
  }
  let held = 0;
  for (const v of hold.values()) if (v > 0) held += v;
  return { total, held };
}

/** A top-up lot: what is left of one bought pack and when it ends. */
export type TopupLot = { key: string; remaining: number; expiresAt: Date | null };

/**
 * The two pots of the balance (holds left out): plan credits (monthly grants, which roll over) and top-up lots (valid 12
 * months each). A charge takes plan credits first (they end sooner), then the lot that ends first; a refund goes back to
 * the plan pot. An `expire` row names its pot in its note (`topup:<key>`; anything else = the plan pot).
 */
export function pots(rows: readonly LedgerRow[]): { plan: number; lots: TopupLot[] } {
  let plan = 0;
  const lots: TopupLot[] = [];
  const sorted = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (const r of sorted) {
    if (r.kind === "grant" || r.kind === "refund") plan += r.amount;
    else if (r.kind === "topup") lots.push({ key: r.idempotencyKey ?? `lot${lots.length}`, remaining: r.amount, expiresAt: r.expiresAt ?? null });
    else if (r.kind === "expire") {
      const lot = r.note?.startsWith("topup:") ? lots.find((l) => l.key === r.note!.slice(6)) : undefined;
      if (lot) lot.remaining += r.amount;
      else plan += r.amount;
    } else if (r.kind === "charge") {
      let need = -r.amount;
      const fromPlan = Math.min(need, Math.max(0, plan));
      plan -= fromPlan;
      need -= fromPlan;
      for (const lot of [...lots].sort((a, b) => (a.expiresAt?.getTime() ?? Infinity) - (b.expiresAt?.getTime() ?? Infinity))) {
        if (need <= 0) break;
        const take = Math.min(need, Math.max(0, lot.remaining));
        lot.remaining -= take;
        need -= take;
      }
      plan -= need; // more than both pots: the plan pot goes below 0
    }
  }
  return { plan, lots };
}

/** The UTC month of `d` as "YYYY-MM" (the grant period; same window as the monthly token cap). */
export const monthKey = (d: Date): string => d.toISOString().slice(0, 7);

/** A ledger row to write (the app adds the id, user and time). */
export type NewLedgerRow = { kind: CreditKind; amount: number; idempotencyKey: string; note?: string; expiresAt?: Date; runId?: string };

/**
 * D3 monthly grant with rollover, for the month of `now`. Idempotent by key: nothing when that month's grant is in the
 * ledger. Before the grant: unused plan credits above ROLLOVER_MONTHS x the monthly credits expire, and every top-up lot
 * past its end expires (what is left of it). Then the month's credits are granted.
 */
export function monthlyRows(o: { userId: string; monthly: number; rows: readonly LedgerRow[]; now: Date }): NewLedgerRow[] {
  const month = monthKey(o.now);
  const grantKey = LEDGER_KEY.grant(o.userId, month);
  if (o.rows.some((r) => r.idempotencyKey === grantKey)) return [];
  const out: NewLedgerRow[] = [];
  const { plan, lots } = pots(o.rows);
  const cap = ROLLOVER_MONTHS * Math.max(0, o.monthly);
  if (plan > cap) out.push({ kind: "expire", amount: -(plan - cap), idempotencyKey: LEDGER_KEY.expirePlan(o.userId, month), note: `plan: over ${ROLLOVER_MONTHS} months of rollover` });
  for (const lot of lots) {
    if (lot.remaining > 0 && lot.expiresAt && lot.expiresAt.getTime() <= o.now.getTime())
      out.push({ kind: "expire", amount: -lot.remaining, idempotencyKey: LEDGER_KEY.expireTopup(lot.key), note: `topup:${lot.key}` });
  }
  if (o.monthly > 0) out.push({ kind: "grant", amount: o.monthly, idempotencyKey: grantKey, note: `plan credits ${month}` });
  return out;
}

/** "1,234" (en-IN grouping is not used: credits are plain counts). */
export const fmtCredits = (n: number): string => Math.round(n).toLocaleString("en-US");

// ── Estimate (the chat-start card and the hold at start) ─────────────────

/** Where a task runs: the user's own Chrome (extension) or FINORCH's live browser. */
export type RunWhere = "local" | "server";
export type TaskClass = "short" | "form" | "portal";

/**
 * Credits per task class: Opus, extension mode, AI only (ESTIMATES from the plan: run 14 measured ~101 on average; replace
 * with measured averages when rows exist) and the live-browser minutes of that class.
 */
export const TASK_CLASS: Record<TaskClass, { maxSteps: number; ai: number; minutes: number }> = {
  short: { maxSteps: 3, ai: 60, minutes: 4 },
  form: { maxSteps: 10, ai: 100, minutes: 9 },
  portal: { maxSteps: Infinity, ai: 250, minutes: 25 },
};

/** The class of a task by its step count; a government-portal host is at least a portal task. */
export function taskClass(steps: number | undefined, portalHost = false): TaskClass {
  if (portalHost) return "portal";
  if (steps === undefined || !(steps > 0)) return "form";
  return steps <= TASK_CLASS.short.maxSteps ? "short" : steps <= TASK_CLASS.form.maxSteps ? "form" : "portal";
}

export type Estimate = { low: number; high: number; likely: number; basis: "history" | "plan" | "class"; cls: TaskClass };

/**
 * The estimate of one task, in credits (never under-quoted: `likely` is never below the mean of what it cost before).
 * Order: (1) a saved skill with past runs: their own AI credits (`history`) and step count; (2) a new task with a plan:
 * the plan's step count x the site class; (3) no plan: the class default (form) with the full short..portal range.
 * `aiBilled` false (BYOK, D1): the AI part is 0. `where` server adds the live browser (start + the class's minutes).
 * Unsure (fewer than 3 past runs, or no history) = a wider range.
 */
export function estimateFrom(o: { history?: readonly number[]; steps?: number; portalHost?: boolean; where: RunWhere; aiBilled: boolean; book?: readonly PriceRow[]; at?: Date }): Estimate {
  const at = o.at ?? new Date(0);
  const book = o.book ?? [];
  const live = (cls: TaskClass) => browserCredits({ live: o.where === "server", ms: TASK_CLASS[cls].minutes * 60_000 }, book, at);
  const ai = (n: number) => (o.aiBilled ? Math.max(0, Math.ceil(n)) : 0);
  const hist = (o.history ?? []).filter((n) => Number.isFinite(n) && n >= 0);
  if (hist.length) {
    const cls = taskClass(o.steps, o.portalHost);
    const mean = hist.reduce((s, n) => s + n, 0) / hist.length;
    const max = Math.max(...hist);
    const likely = ai(mean);
    const high = Math.max(ai(max), hist.length < 3 ? ai(mean * 1.5) : likely);
    return { low: ai(Math.min(...hist)) + live(cls), likely: likely + live(cls), high: high + live(cls), basis: "history", cls };
  }
  if (o.steps !== undefined && o.steps > 0) {
    const cls = taskClass(o.steps, o.portalHost);
    const base = TASK_CLASS[cls].ai;
    return { low: ai(base * 0.6) + live(cls), likely: ai(base) + live(cls), high: ai(base * 1.5) + live(cls), basis: "plan", cls };
  }
  const cls = taskClass(undefined, o.portalHost);
  return {
    low: ai(TASK_CLASS.short.ai) + live("short"),
    likely: ai(TASK_CLASS[cls].ai) + live(cls),
    high: ai(TASK_CLASS.portal.ai) + live("portal"),
    basis: "class", cls,
  };
}

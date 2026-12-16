/**
 * The one AI entry point (docs/06). Code owns the loop; this makes one bounded, typed call:
 * caps -> PII + canary scan (fail closed) -> forced tool use -> zod check (one bounded retry) -> ai_usage row per API call.
 */
import Anthropic, { APIError } from "@anthropic-ai/sdk";
import type { ContentBlockParam, Message, MessageCreateParamsNonStreaming, MessageParam, ToolUseBlock, Usage } from "@anthropic-ai/sdk/resources/messages";
import { afterTxEnd, aiUsage, sql, uuidv7, withUser, type Db, type Tx } from "@orchesh/db";
import { AI_PROVIDER_LABEL, zAiProvider, type AiProvider, type AiPurpose } from "@orchesh/shared";
import { z } from "zod";
import { openApiKey } from "./keys.ts";
import { ProviderError, sendToProvider, type OtherProvider, type ProviderTarget } from "./providers.ts";
import { loadPrompt, render, type CodeTool, type PromptName } from "./prompts.ts";
import { maskRequest, scanPii, strings } from "./scan.ts";

/** R4 / L2. */
const MAX_TURNS_PER_STEP = 3;
// shortcut: per-run token cap is one constant (docs/06 L2 default), not a per-skill setting — upgrade: add a run token cap column to skills and pass it in CallCtx
const RUN_TOKEN_CAP = 30_000;
/** docs/06 §4. change-summary is not listed there; a short JSON answer. */
const MAX_TOKENS: Record<PromptName, number> = {
  resolver: 300, orchestrator: 800, "recipe-writer": 8_000, legality: 2_000, "change-summary": 800,
  // shortcut: max_tokens for the v3 prompts are guesses from TRAINING_LOOP §6 (200–600 tokens per step) — upgrade: set from measured ai_usage after the first training runs
  // explorer: one small `act` tool call (reason ≤ 120 chars); measured 97–369 output tokens per call (D-102).
  explorer: 600, "recipe-tidy": 2_000, "orchestrator-v21": 800, "order-values": 400, "order-propose": 600, "order-site": 500,
  // D-rev21: one small route_skill call (a skill id, a host and two action words).
  "route-skill": 240, // + one confidence word (FIND)
  // FIND: one line + 5 short orders (the description written at save).
  "skill-describe": 600,
  // LIST: one map_columns call (up to 30 column/value pairs).
  "list-map": 800,
  // M10 I1: one short chat reply (<= 600 chars) + at most 2 small tool calls. M12: a plan (8 x 80 chars) or choices fit too.
  brain: 900,
  // M12 J9: one summary of <= 600 characters.
  "chat-summary": 300,
  // Q2 / Q4 (quality mode): a plan of <= 8 short lines; one verdict + a sentence.
  plan: 700, check: 400, confirm: 300,
  // Feature #7: an extraction map copies the source's headers (up to 60) and maps each: a few thousand tokens at most.
  "extraction-map": 6_000,
  // Part A (send-word): one control id and a short reason.
  "pick-control": 200,
  // D-research1: one research_plan call (8 x 160 chars + 6 addresses) after a few web searches.
  research: 1_500,
};
/**
 * `output_config.effort` (SDK 1.8 OutputConfig) per prompt: the explorer picks one small act per turn, so low effort
 * (D-102). An API that rejects the option (HTTP 400 naming it) gets the request again without it, once per process.
 */
const EFFORT: Partial<Record<PromptName, "low" | "medium" | "high">> = { explorer: "low" };
/**
 * Quality mode (req.model set by code: apps/web lib/ai/models.ts). Authoritative facts (claude-api skill, 8 Dec 2026):
 * claude-opus-5-5 and claude-sonnet-5-5 think ADAPTIVELY whenever `thinking` is omitted (it cannot be disabled on Opus 5.5),
 * thinking tokens count toward max_tokens, and the default effort differs (Opus 5.5 `medium`, Sonnet 5.5 `high`). So a small
 * max_tokens can end in stop_reason max_tokens before the tool call (-> invalid_output), and effort must be set explicitly.
 * We send no `thinking` field (adaptive, the only mode both accept), an explicit effort per prompt and a roomy max_tokens.
 * Cost is not a limit here (owner, 8 Dec); the run / day caps below stay finite.
 */
const QUALITY_EFFORT: Partial<Record<PromptName, "low" | "medium" | "high">> = {
  brain: "high", plan: "high", check: "high", confirm: "medium", explorer: "medium", "route-skill": "medium",
  "recipe-writer": "high", legality: "high", "order-values": "medium", "order-propose": "medium", "order-site": "medium",
  research: "medium", // D-research1: a few searches and a short plan; medium keeps it inside its short timeout
};
const QUALITY_MAX_TOKENS = 8_000;
const QUALITY_MAX_TOKENS_LONG = 16_000;
/** max_tokens and effort for one request. `quality` = code chose the model (req.model); false = today's values exactly. */
export function requestTuning(prompt: PromptName, o: { quality: boolean; effortRejected?: boolean; effortOff?: boolean; /** FAST-LEARN C7: code asks for this effort (a routine step: "low"). */ effort?: "low" | "medium" | "high" }): { max_tokens: number; effort: "low" | "medium" | "high" | undefined } {
  if (!o.quality) return { max_tokens: MAX_TOKENS[prompt], effort: o.effortRejected ? undefined : o.effort ?? EFFORT[prompt] };
  const effort = o.effortRejected ? undefined : o.effort ?? QUALITY_EFFORT[prompt] ?? "medium";
  return { max_tokens: Math.max(MAX_TOKENS[prompt], prompt === "recipe-writer" ? QUALITY_MAX_TOKENS_LONG : QUALITY_MAX_TOKENS), effort };
}
/** Quality-mode caps (weighted tokens): calls carry the full page table + a screenshot, so the 30k / 400k defaults cannot hold. Finite on purpose. */
export const QUALITY_RUN_TOKEN_CAP = 2_000_000;
export const QUALITY_BRAIN_DAY_CAP = 4_000_000;
const effortRejected = new Set<string>(); // by model: one model refusing the option does not take it from the others
/** L10: backoff on 429/5xx, max 2 retries. */
const HTTP_RETRIES = 2;
/** One retry when the tool input fails its schema. */
const VALIDATION_TRIES = 2;

/**
 * `api` = no answer (network, timeout, 429, 5xx); `api_rejected` = the API refused the request (other 4xx);
 * `no_credit` (D-r15) = the AI account has no credit left (HTTP 402, or 400 invalid_request_error "credit balance ..."):
 * never retried, and trying again later does not help until the owner adds credit.
 * `cap_credits` (credits plan) = a metered run used 90% of the FINORCH credits set aside for it: the run waits and asks
 * (the message is the ask in plain words).
 */
export type AiErrorCode = "pii_blocked" | "cap_turns" | "cap_run" | "cap_month" | "cap_brain" | "no_key" | "invalid_output" | "api" | "api_rejected" | "no_credit" | "cap_credits";

export class AiError extends Error {
  constructor(readonly code: AiErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AiError";
  }
}

export interface CallCtx {
  /** From withUser: RLS scopes every read and the ai_usage insert to this user. */
  tx: Tx;
  userId: string;
  runId?: string;
  /** Work session the call belongs to (ai_usage.session_id); a run's session when not given. */
  sessionId?: string | null;
  /** AI turns already used for the current step. Set for step resolves; enforces R4. */
  stepTurns?: number;
  /** Token cap for this run (training: from the user's settings); default RUN_TOKEN_CAP. */
  runTokenCap?: number;
  /** CORE3 A3: the brain's own daily budget (weighted tokens); default BRAIN_DAY_CAP. */
  brainDayCap?: number;
}

interface CallReq<S extends z.ZodType> {
  purpose: AiPurpose;
  prompt: PromptName;
  /** Values for the prompt's `{{slots}}`. Structure only (R3); the scan blocks anything that looks like PII. */
  vars: Record<string, string>;
  /** zod mirror of the prompt's tool schema (@orchesh/shared). */
  schema: S;
  /**
   * Tool built by code (FX4.2 `show_card`), for a prompt whose front matter names no schema file (orchestrator.md,
   * AUDIT X6). `schema` still checks every answer; on failure the error goes back once (T2).
   */
  tool?: CodeTool;
  /**
   * CORE3 B2: the model class CODE chose for this call (the explorer: small by default, large on a retry rung, a STUCK, a
   * new page type, a failed schema). Replaces the prompt's `model_class` and the ai_models row. Never the model's choice.
   */
  tier?: "small" | "large";
  /**
   * Quality mode (Q1, apps/web lib/ai/models.ts): the exact model id CODE chose for this role. Replaces the tier / ai_models
   * pick, sends the tool as `auto` (the big models reject a forced tool) and no `low` effort. Unset = today's pick.
   */
  model?: string;
  /**
   * Quality mode (Q6): masked screenshots (PNG, base64) added to the first user message. The caller has verified every
   * one (apps/web lib/ai/shot.ts); call() only sends them. Their tokens are in the API's usage, so in the ai_usage row (R11).
   */
  images?: { mediaType: "image/png" | "image/jpeg"; data: string }[];
  /** CORE3 B2: with `tier: "small"`, a schema failure sends the one fix retry to the large model. */
  escalateOnInvalid?: boolean;
  /** FAST-LEARN C7: effort for this request (code's choice, e.g. "low" for a routine explorer step); default = the prompt's own. */
  effort?: "low" | "medium" | "high";
  /**
   * CORE3 B2: one growing conversation. `history` = the messages so far (ending with the model's last answer); `follow` =
   * the next user content (a tool_result for that answer, then the page change). Empty history = a fresh start from the
   * rendered prompt. Cache breakpoints: the first message's own, and the end of the last message.
   */
  conv?: { history: MessageParam[]; follow?: ContentBlockParam[] };
  /**
   * D-research1: Anthropic's server-side web search for this ONE request (the research prompt). The search tool goes after
   * the prompt's own tool. The call makes one request only: no schema retry (it would send the search results back through
   * the PII scan), no HTTP retry, and it gives up after `timeoutMs` (AiError "api"). Anthropic only: another provider is
   * api_rejected. The result's `searched` lists the result pages the API returned (addresses only).
   */
  webSearch?: { maxUses: number; timeoutMs: number };
}

/** D-research1: the web search tool version (dynamic filtering; Claude 4.6 and later, so Opus 5.5). */
export const WEB_SEARCH_TOOL_TYPE = "web_search_20260318" as const;
/** What a web-search call saw: the result pages' addresses and the API's count of searches. Never page text. */
export type Searched = { urls: string[]; requests: number };
const searchedOf = (res: Message): Searched => {
  const urls: string[] = [];
  for (const b of res.content) {
    if (b.type !== "web_search_tool_result" || !Array.isArray(b.content)) continue;
    for (const r of b.content) if (typeof r.url === "string" && !urls.includes(r.url)) urls.push(r.url);
  }
  return { urls, requests: res.usage?.server_tool_use?.web_search_requests ?? 0 };
};

export type ConvMessage = MessageParam;
export type ConvBlock = ContentBlockParam;

/** The message list with the cache breakpoint at the END (older history breakpoints moved: at most 3 in all). */
const withTail = (messages: MessageParam[]): MessageParam[] =>
  messages.map((m, i) => {
    if (!Array.isArray(m.content)) return m;
    const last = i === messages.length - 1;
    const blocks = (m.content as (ContentBlockParam & { cache_control?: unknown })[]).map((b, j, all) => {
      const tail = last && j === all.length - 1;
      if (i === 0) return tail ? { ...b, cache_control: EPHEMERAL } as ContentBlockParam : b; // the rendered first message keeps its own breakpoint
      const { cache_control: _c, ...rest } = b;
      return tail ? { ...rest, cache_control: EPHEMERAL } as ContentBlockParam : rest as ContentBlockParam;
    });
    return { ...m, content: blocks } as MessageParam;
  });
const EPHEMERAL = { type: "ephemeral" } as const;

/**
 * CORE3 A3: what a request COSTS for the caps: a cache read about 0.1x, a cache write about 1.25x (the API prices).
 * The ai_usage row keeps the raw counts (R11); only the cap sums are weighted.
 */
export const CACHE_READ_WEIGHT = 0.1;
export const CACHE_WRITE_WEIGHT = 1.25;
export const tokens = (r: { inputT: number; outputT: number; cacheReadT: number; cacheWriteT: number }) =>
  r.inputT + r.outputT + Math.round(r.cacheReadT * CACHE_READ_WEIGHT) + Math.round(r.cacheWriteT * CACHE_WRITE_WEIGHT);

/** CORE3 A3b: the weighted tokens a RUN's cap counts: every purpose except the brain's `chat` (own daily budget). */
export const runCapUsed = (rows: readonly { purpose: string; inputT: number; outputT: number; cacheReadT: number; cacheWriteT: number }[]) =>
  rows.filter((r) => r.purpose !== "chat").reduce((n, r) => n + tokens(r), 0);

/**
 * CORE3 A3: the brain's chat calls (purpose `chat`) never charge a run's token cap. They have their own budget:
 * weighted tokens per user per UTC day. When it is spent the brain says so in plain words (cap_brain).
 */
export const BRAIN_DAY_CAP = 400_000;
/** CORE3 A3c: the setting: env BRAIN_DAY_TOKEN_CAP (a positive whole number), else BRAIN_DAY_CAP. Read at each call. */
export const brainDayCapFromEnv = (raw: string | undefined = process.env.BRAIN_DAY_TOKEN_CAP): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : BRAIN_DAY_CAP;
};

const sumColumns = { inputT: true, outputT: true, cacheReadT: true, cacheWriteT: true } as const;
const sumWithPurpose = { ...sumColumns, purpose: true } as const;

/**
 * Credits plan: the run's credit check, set by the app (apps/web lib/credits/meter.ts) and read at each capped call of a
 * run. `ask` = the run used 90% of its hold: the call is refused with cap_credits and these words. `replacesRunCap` = the
 * hold is this run's cap (a platform-key run, D1): the token run cap is not applied. Unset = no credits (today's caps).
 */
export type CreditVerdict = { ask?: string; replacesRunCap?: boolean };
export type CreditCheck = (tx: Tx, runId: string) => Promise<CreditVerdict>;
const cg = globalThis as unknown as { orcheshCreditCheck?: CreditCheck | null };
/** Set (the app, once) or clear (null) the run credit check. */
export function setCreditCheck(fn: CreditCheck | null): void {
  cg.orcheshCreditCheck = fn;
}

/** Run cap and monthly cap (users.settings.monthlyTokenLimit), counted from ai_usage. Cache tokens count too. */
// shortcut: caps are summed in JS over ai_usage rows (no drizzle-orm import in this package) — upgrade: add drizzle-orm to ai-proxy and use one SQL sum()
const checkCaps = async ({ tx, userId, runId, runTokenCap, brainDayCap }: CallCtx, purpose: AiPurpose, quality = false) => {
  const brain = purpose === "chat";
  const now0 = new Date();
  if (brain) {
    const dayStart = new Date(Date.UTC(now0.getUTCFullYear(), now0.getUTCMonth(), now0.getUTCDate()));
    const rows = await tx.query.aiUsage.findMany({
      columns: sumColumns,
      where: (t, { and, eq, gte }) => and(eq(t.userId, userId), eq(t.purpose, "chat"), gte(t.createdAt, dayStart)),
    });
    const used = rows.reduce((n, r) => n + tokens(r), 0);
    const cap = brainDayCap ?? (quality && !(Number(process.env.BRAIN_DAY_TOKEN_CAP) > 0) ? QUALITY_BRAIN_DAY_CAP : brainDayCapFromEnv());
    if (used >= cap) {
      console.warn(`ai-proxy: brain day budget reached (${used}/${cap})`);
      throw new AiError("cap_brain", `brain daily budget reached (${used}/${cap})`);
    }
  }
  const credit = runId && !brain && cg.orcheshCreditCheck ? await cg.orcheshCreditCheck(tx, runId) : {};
  if (credit.ask) throw new AiError("cap_credits", credit.ask);
  if (runId && !brain && !credit.replacesRunCap) {
    const cap = runTokenCap ?? (quality ? QUALITY_RUN_TOKEN_CAP : RUN_TOKEN_CAP);
    const rows = await tx.query.aiUsage.findMany({ columns: sumWithPurpose, where: (t, { eq }) => eq(t.runId, runId) });
    const used = runCapUsed(rows);
    if (used >= cap) throw new AiError("cap_run", `run token cap reached (${used}/${cap})`);
  }
  const user = await tx.query.users.findFirst({ columns: { settings: true }, where: (t, { eq }) => eq(t.id, userId) });
  if (!user) throw new AiError("no_key", "user not found");
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const rows = await tx.query.aiUsage.findMany({
    columns: sumColumns,
    where: (t, { and, eq, gte }) => and(eq(t.userId, userId), gte(t.createdAt, monthStart)),
  });
  const used = rows.reduce((n, r) => n + tokens(r), 0);
  const limit = user.settings.monthlyTokenLimit;
  if (used >= limit) throw new AiError("cap_month", `monthly token limit reached (${used}/${limit})`);
};

/** ai_models row for the purpose, else env by the prompt's model class (A-08). */
const pickModel = async (tx: Tx, purpose: AiPurpose, modelClass: "small" | "large", forced = false) => {
  const row = await tx.query.aiModels.findFirst({ columns: { modelId: true }, where: (t, { eq }) => eq(t.purpose, purpose) });
  const env = process.env;
  // `forced`: code chose the tier (CORE3 B2b). The owner's purpose row (Settings) is the LARGE choice; the small tier is
  // MODEL_SMALL. Whatever is set is used: an unset small falls back to the row, then to the large one.
  const model = !forced ? row?.modelId ?? env[modelClass === "large" ? "MODEL_LARGE" : "MODEL_SMALL"]
    : modelClass === "large" ? row?.modelId ?? env.MODEL_LARGE ?? env.MODEL_SMALL
    : env.MODEL_SMALL ?? row?.modelId ?? env.MODEL_LARGE;
  if (!model) throw new AiError("api", `no model for ${purpose}: set MODEL_SMALL / MODEL_LARGE`);
  return model;
};

const keyClient = async (ctx: CallCtx, status: "active" | "spare") => {
  const row = await ctx.tx.query.apiKeys.findFirst({
    columns: { id: true, keyCiphertext: true },
    where: (t, { and, eq }) => and(eq(t.userId, ctx.userId), eq(t.provider, "anthropic"), eq(t.status, status)),
    orderBy: (t, { desc }) => [desc(t.createdAt)],
  });
  return row ? new Anthropic({ apiKey: await openApiKey(row), maxRetries: 0, timeout: 120_000 }) : undefined;
};

/**
 * D-provider1: the provider every call of this user goes to (users.settings.aiProvider). Absent or unknown = Anthropic,
 * the default and recommended provider.
 */
const activeProvider = async (ctx: CallCtx): Promise<AiProvider> => {
  const user = await ctx.tx.query.users.findFirst({ columns: { settings: true }, where: (t, { eq }) => eq(t.id, ctx.userId) });
  const p = zAiProvider.safeParse(user?.settings.aiProvider);
  return p.success ? p.data : "anthropic";
};

/** D-provider1: the user's main key for another provider, opened in memory, with its base URL and model ids. */
const providerTarget = async (ctx: CallCtx, provider: OtherProvider): Promise<ProviderTarget> => {
  const row = await ctx.tx.query.apiKeys.findFirst({
    columns: { id: true, keyCiphertext: true, baseUrl: true, modelSmall: true, modelLarge: true },
    where: (t, { and, eq }) => and(eq(t.userId, ctx.userId), eq(t.provider, provider), eq(t.status, "active")),
    orderBy: (t, { desc }) => [desc(t.createdAt)],
  });
  if (!row) throw new AiError("no_key", `no active ${AI_PROVIDER_LABEL[provider]} API key in Settings`);
  if (!row.modelSmall || !row.modelLarge) throw new AiError("no_key", `no model ids for ${AI_PROVIDER_LABEL[provider]} in Settings`);
  return { provider, apiKey: await openApiKey(row), baseUrl: row.baseUrl, models: { small: row.modelSmall, large: row.modelLarge } };
};

/** D-provider1: an adapter in the place of the Anthropic client (send() calls only messages.create). */
const providerClient = (t: ProviderTarget): Anthropic =>
  ({ messages: { create: (params: MessageCreateParamsNonStreaming) => sendToProvider(t, params) } }) as unknown as Anthropic;

/** The main key (status active); when it is not usable (rejected on a test), the spare key (status spare). */
const userClient = async (ctx: CallCtx) => {
  const client = (await keyClient(ctx, "active")) ?? (await keyClient(ctx, "spare"));
  if (!client) throw new AiError("no_key", "no active Anthropic API key in Settings");
  return client;
};

/**
 * S1 (SPEC-5 §7, CORE2-0 bench): a model transport in place of the Anthropic client. Set only by the scenario bench
 * (apps/web/src/bench); unset (null) in the app, so production calls go to the API exactly as before. With a transport
 * the caps, the PII scan, the ai_usage row per request (R11) and the schema check with one retry stay real: only the
 * HTTP request is replaced. The transport gets the purpose and the exact request params `call()` built.
 */
export type ModelTransport = (req: { purpose: AiPurpose; params: MessageCreateParamsNonStreaming }) => Promise<Message>;
const tg = globalThis as unknown as { orcheshModelTransport?: ModelTransport | null };
/** S1: set (bench) or clear (null) the model transport. */
export function setModelTransport(fn: ModelTransport | null): void {
  tg.orcheshModelTransport = fn;
}
const transport = () => tg.orcheshModelTransport ?? null;
/** Stands in for the client while a transport is set (send() never calls it). */
const TRANSPORT_CLIENT = {} as Anthropic;

/** The HTTP status of a failed request (Anthropic SDK or another provider's adapter); undefined = no answer. */
const statusOf = (e: unknown): number | undefined =>
  e instanceof APIError || e instanceof ProviderError ? e.status ?? undefined : undefined;

/** The API's own error type and message of a failed request (structure only; never the request). */
const errorBody = (e: unknown): { type: string | null; message: string } => {
  const body = e instanceof APIError ? (e.error as { error?: { type?: unknown; message?: unknown }; type?: unknown; message?: unknown } | undefined) : undefined;
  const inner = body?.error && typeof body.error === "object" ? body.error : body;
  const type = typeof inner?.type === "string" ? inner.type : null;
  const message = typeof inner?.message === "string" ? inner.message : e instanceof Error ? e.message : "";
  return { type, message };
};

/**
 * D-r15 (live run 14): the AI account has no credit left. Anthropic answers HTTP 400 invalid_request_error "Your credit
 * balance is too low to access the Anthropic API ..."; a 402 (Payment Required, e.g. OpenRouter) means the same. Pure.
 */
export function isNoCredit(status: number | undefined, type: string | null, message: string): boolean {
  if (status === 402) return true;
  return status === 400 && (type === null || type === "invalid_request_error") && /credit balance/i.test(message);
}
const noCreditOf = (e: unknown) => {
  const { type, message } = errorBody(e);
  return isNoCredit(statusOf(e), type, message);
};

/** HTTP 400 that names the effort option (a model without it). */
const rejectsEffort = (e: unknown) => {
  const c = e instanceof AiError && e.code === "api_rejected" ? e.cause : undefined;
  return c instanceof APIError && c.status === 400 && /effort|output_config/i.test(c.message);
};

/** The main key failed for a key reason: bad key, no permission, or no credit (spare key fallback, F-14). */
const isKeyFailure = (e: unknown) => {
  const c = e instanceof AiError && (e.code === "api_rejected" || e.code === "no_credit") ? e.cause : undefined;
  if (!(c instanceof APIError || c instanceof ProviderError)) return false;
  return c.status === 401 || c.status === 402 || c.status === 403 || (c.status === 400 && /credit balance|billing/i.test(c.message));
};

/** R14: one row per API request, failed ones too (0 tokens when the API returned no usage). */
const logUsage = async (ctx: CallCtx, purpose: AiPurpose, model: string, ms: number, u: Usage | null, provider: AiProvider = "anthropic") => {
  const n = (u?.input_tokens ?? 0) + (u?.output_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0);
  // runs.tokens_total feeds the run card, run page, on-mission list and soldier averages; nothing else writes it.
  // shortcut: tokens_total stays in the caller's tx (a rolled-back step's tokens are not on the run card; ai_usage keeps them, P7) — upgrade: derive the run card's number from ai_usage
  if (ctx.runId && n > 0) await ctx.tx.execute(sql`update runs set tokens_total = tokens_total + ${n} where id = ${ctx.runId}`);
  const row: UsageRow = {
    id: uuidv7(),
    createdAt: new Date(), // P7: a row kept after a rollback keeps the time of its request (credits, history)
    userId: ctx.userId,
    runId: ctx.runId ?? null,
    purpose,
    model,
    provider,
    inputT: u?.input_tokens ?? 0,
    outputT: u?.output_tokens ?? 0,
    cacheReadT: u?.cache_read_input_tokens ?? 0,
    cacheWriteT: u?.cache_creation_input_tokens ?? 0,
    ms,
  };
  const sessionId = ctx.sessionId ?? null;
  // P7 (credits plan): the row below lives in the caller's transaction, so the caps of this transaction see it at once. A
  // caller that rolls back (an AiError, a failed step) or a rolled-back savepoint would drop it, and a step that failed would
  // cost nothing: once the transaction ended, the same row (same id) is written again on its own connection; after a commit
  // it is there already and nothing changes. Set before the insert, so a caller whose transaction is already broken keeps it
  // too. Outside withUser there is no end to wait for (the caller's own commit keeps it).
  afterTxEnd((db) => keepUsage(db, row, sessionId));
  await ctx.tx.insert(aiUsage).values({ ...row, sessionId: sessionId ?? (ctx.runId ? sql`(select session_id from runs where id = ${ctx.runId})` : null) });
};

/** The Postgres error code of a failed query (node-postgres error, or drizzle's wrapper around it). */
const pgCode = (e: unknown): string | undefined => {
  const o = e as { code?: unknown; cause?: { code?: unknown } } | null;
  return typeof o?.code === "string" ? o.code : typeof o?.cause?.code === "string" ? o.cause.code : undefined;
};

type UsageRow = Omit<typeof aiUsage.$inferInsert, "sessionId"> & { id: string; userId: string; runId: string | null };

/**
 * P7: writes one ai_usage row on its own connection (a fresh withUser transaction), idempotent on the row id. When the run
 * itself is gone (it was created in the transaction that rolled back), the row is kept without its run: the tokens were
 * still spent by this user. Never throws (one log line by error name).
 */
export async function keepUsage(db: Db, row: UsageRow, sessionId: string | null): Promise<"kept" | "kept_without_run" | "failed"> {
  const put = (r: UsageRow, withRun: boolean) => withUser(db, r.userId, (tx) =>
    tx.insert(aiUsage).values({
      ...r,
      ...(withRun ? {} : { runId: null }),
      sessionId: withRun ? sessionId ?? (r.runId ? sql`(select session_id from runs where id = ${r.runId})` : null) : null,
    }).onConflictDoNothing({ target: aiUsage.id }));
  try {
    await put(row, true);
    return "kept";
  } catch (e) {
    if (pgCode(e) !== "23503") {
      console.error("ai-proxy: ai_usage row not kept:", e instanceof Error ? e.name : typeof e);
      return "failed";
    }
  }
  try {
    await put(row, false); // 23503: the run or its work session was created in the transaction that rolled back
    return "kept_without_run";
  } catch (e) {
    console.error("ai-proxy: ai_usage row not kept:", e instanceof Error ? e.name : typeof e);
    return "failed";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** D-r15: the no-credit line is written at most once per this many ms (every call fails the same way until credit is added). */
export const NO_CREDIT_LOG_MS = 60_000;
const ng = globalThis as unknown as { orcheshNoCreditLog?: { at: number; skipped: number } };
/**
 * D-r15: one scrubbed line for a no-credit answer, at most once a minute per process: purpose, provider, model, status and
 * how many were not logged since the last line. Never the key, headers, request body or the API's message. `now` for tests.
 */
export function logNoCredit(purpose: AiPurpose, model: string, status: number | undefined, provider: AiProvider = "anthropic", now = Date.now()): boolean {
  const s = (ng.orcheshNoCreditLog ??= { at: -Infinity, skipped: 0 });
  if (now - s.at < NO_CREDIT_LOG_MS) { s.skipped++; return false; }
  console.error(`ai-proxy: no_credit: the AI account has no credit left (${JSON.stringify({ purpose, provider, model, status: status ?? null, notLogged: s.skipped })}); add credit to the account that holds the key`);
  s.at = now;
  s.skipped = 0;
  return true;
}

/** One server log line per failed request: structure only, never the key, headers or request body (R2/R3). */
const logFailure = (purpose: AiPurpose, model: string, e: unknown, provider: AiProvider = "anthropic") => {
  if (noCreditOf(e)) return void logNoCredit(purpose, model, statusOf(e), provider);
  const api = e instanceof APIError ? e : undefined;
  const body = api?.error as { error?: { type?: string; message?: string } } | undefined;
  console.error(`ai-proxy: ${purpose} failed`, JSON.stringify({
    ...(provider !== "anthropic" ? { provider } : {}),
    model, status: statusOf(e) ?? null, name: e instanceof Error ? e.name : typeof e,
    type: body?.error?.type ?? null, message: (body?.error?.message ?? (e instanceof Error ? e.message : "")).slice(0, 300),
    requestId: api?.requestID ?? null,
  }));
};

/** D-research1: a request that may take at most `ms` (the transport too); the HTTP request itself is also given the timeout. */
const timed = <T>(p: Promise<T>, ms: number | undefined): Promise<T> => {
  if (!ms) return p;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
};

/** One model request with a small bounded retry on 429 / 5xx (L10). `o`: D-research1's timeout and retry count. */
const send = async (client: Anthropic, params: MessageCreateParamsNonStreaming, ctx: CallCtx, purpose: AiPurpose, provider: AiProvider = "anthropic", o: { timeoutMs?: number; retries?: number } = {}): Promise<Message> => {
  for (let i = 0; ; i++) {
    const t0 = Date.now();
    let res: Message;
    try {
      const t = transport();
      res = await timed(t ? t({ purpose, params }) : client.messages.create(params, ...(o.timeoutMs ? [{ timeout: o.timeoutMs, maxRetries: 0 }] : [])), o.timeoutMs);
    } catch (e) {
      await logUsage(ctx, purpose, params.model, Date.now() - t0, null, provider);
      const status = statusOf(e);
      const noCredit = noCreditOf(e); // D-r15: never retried (no answer comes until the owner adds credit)
      const retry = !noCredit && (status === 429 || (status ?? 0) >= 500);
      if (!retry || i >= (o.retries ?? HTTP_RETRIES)) {
        logFailure(purpose, params.model, e, provider);
        const rejected = status !== undefined && status < 500 && status !== 429;
        throw new AiError(noCredit ? "no_credit" : rejected ? "api_rejected" : "api", e instanceof Error ? e.message : "AI request failed", { cause: e });
      }
      const after = Number((e as { headers?: Headers }).headers?.get("retry-after")) * 1000;
      await sleep(Math.min(after > 0 ? after : 1000 * 2 ** i, 10_000));
      continue;
    }
    await logUsage(ctx, purpose, params.model, Date.now() - t0, res.usage, provider);
    return res;
  }
};

/**
 * Run one prompt and return its tool input, checked by `schema` (R13).
 * `turns` = model requests made (1 or 2); callers add it to the step's AI turn count.
 * Note: ai_usage rows are written in ctx.tx AND kept after the transaction ends (P7, keepUsage): a caller that rolls back on
 * AiError no longer drops them.
 */
/** Tokens of one call(), summed over its requests (for the caller's one-line log; ai_usage has the rows). */
type CallUsage = { input: number; output: number; cacheRead: number; cacheWrite: number };

/**
 * Never-stuck (D-never-stuck): listeners told when a model call of a run starts and ends (the gateway's progress
 * watchdog: a run whose model is thinking is not silent). Run id only; never the prompt or the answer.
 */
type ModelCallListener = (runId: string, phase: "start" | "end") => void;
const mg = globalThis as unknown as { orcheshModelCall?: Set<ModelCallListener> };
const modelCallListeners = (mg.orcheshModelCall ??= new Set());
export function onModelCall(fn: ModelCallListener): () => void {
  modelCallListeners.add(fn);
  return () => modelCallListeners.delete(fn);
}
const tellModelCall = (runId: string | undefined, phase: "start" | "end") => {
  if (!runId) return;
  for (const fn of modelCallListeners) {
    try { fn(runId, phase); } catch { /* a listener never costs the call */ }
  }
};

export async function call<S extends z.ZodType>(req: CallReq<S>, ctx: CallCtx): Promise<{ output: z.output<S>; turns: number; usage: CallUsage; model: string; tier: "small" | "large"; conv?: { messages: MessageParam[]; toolUseId: string }; searched?: Searched }> {
  tellModelCall(ctx.runId, "start");
  try {
    return await callInner(req, ctx);
  } finally {
    tellModelCall(ctx.runId, "end");
  }
}

async function callInner<S extends z.ZodType>(req: CallReq<S>, ctx: CallCtx): Promise<{ output: z.output<S>; turns: number; usage: CallUsage; model: string; tier: "small" | "large"; conv?: { messages: MessageParam[]; toolUseId: string }; searched?: Searched }> {
  const p = loadPrompt(req.prompt, req.tool);
  const { system, user } = render(p, req.vars);
  let tierNow: "small" | "large" = req.tier ?? p.modelClass;
  // shortcut: other providers get two model ids (small / large) and no per-role choice; effort and cache breakpoints are not sent to them — upgrade: a per-role model map and each provider's own reasoning / caching options in Settings
  // D-provider1: another provider takes the user's own model id for the tier. Code's exact pick (quality mode, an
  // Anthropic id) means the large tier there. Anthropic: today's pick exactly. A bench transport is always Anthropic.
  const provider: AiProvider = transport() ? "anthropic" : await activeProvider(ctx);
  const target = provider === "anthropic" ? undefined : await providerTarget(ctx, provider);
  if (req.webSearch && target) throw new AiError("api_rejected", "web search needs the Anthropic provider");
  let model = target ? target.models[req.model ? "large" : tierNow] : req.model ?? await pickModel(ctx.tx, req.purpose, tierNow, req.tier !== undefined);
  const imageBlocks: ContentBlockParam[] = (req.images ?? []).map((i) => ({ type: "image", source: { type: "base64", media_type: i.mediaType, data: i.data } }));
  const messages: MessageParam[] = req.conv?.history.length && req.conv.follow
    ? [...req.conv.history, { role: "user", content: req.conv.follow }]
    : [{ role: "user", content: imageBlocks.length ? [...user, ...imageBlocks] : user }];
  // Large-model prompts (explorer, recipe-writer, legality) and prompts with extended thinking use tool_choice auto:
  // the large models (Sonnet 5.5+) reject a forced tool (HTTP 400), and thinking needs auto. The switch is the
  // model class, not only `extended_thinking`, because explorer.md is large without thinking. An answer without
  // the tool call is retried once below (A-87). Small-model prompts keep the forced tool.
  // Other providers: the tool is always forced (function calling "required" / ANY works with their reasoning models).
  const choiceFor = (cls: "small" | "large") => !target && (p.thinking || cls === "large" || req.model !== undefined)
    ? { type: "auto", disable_parallel_tool_use: true } as const
    : { type: "tool", name: p.tool.name, disable_parallel_tool_use: true } as const;
  let tool_choice = choiceFor(tierNow);
  let client: Anthropic | undefined;
  let spareTried = false; // the spare key was already tried in this call
  let issues = "";
  const usage: CallUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

  const sendOpts = req.webSearch ? { timeoutMs: req.webSearch.timeoutMs, retries: 0 } : {};
  for (let turn = 1; turn <= (req.webSearch ? 1 : VALIDATION_TRIES); turn++) {
    if (ctx.stepTurns !== undefined && ctx.stepTurns + turn > MAX_TURNS_PER_STEP)
      throw new AiError("cap_turns", `step used ${MAX_TURNS_PER_STEP} AI turns`);
    await checkCaps(ctx, req.purpose, req.model !== undefined);
    if (turn > 1 && req.escalateOnInvalid && tierNow === "small" && !req.model) {
      // B2: the small model's answer failed its schema: the fix retry goes to the large model (code decides).
      tierNow = "large";
      model = target ? target.models.large : await pickModel(ctx.tx, req.purpose, tierNow, true);
      tool_choice = choiceFor(tierNow);
    }
    const { max_tokens, effort } = requestTuning(req.prompt, { quality: req.model !== undefined, effortRejected: effortRejected.has(model), ...(req.effort ? { effort: req.effort } : {}) });
    // CORE3-A2 (plan row 9): PII shapes are masked ("[number]"), not refused; a canary (a real value) still blocks below.
    const built: MessageCreateParamsNonStreaming = {
      model, max_tokens, system, tool_choice, messages: req.conv ? withTail(messages) : messages,
      // D-research1: the prompt's own tool stays first (the bench names a request by tools[0]).
      tools: req.webSearch ? [p.tool, { type: WEB_SEARCH_TOOL_TYPE, name: "web_search", max_uses: req.webSearch.maxUses }] : [p.tool],
      ...(effort ? { output_config: { effort } } : {}),
    };
    const { params, masked } = maskRequest(built);
    if (masked) console.log(`ai-proxy: ${req.prompt} masked ${masked} personal-data shape(s) in the request`); // a count only
    const hits = scanPii(strings(params));
    if (hits.length) throw new AiError("pii_blocked", `AI request blocked: looks like ${hits.join(", ")}`);

    client ??= transport() ? TRANSPORT_CLIENT : target ? providerClient(target) : await userClient(ctx);
    let res: Message;
    try {
      res = await send(client, params, ctx, req.purpose, provider, sendOpts);
    } catch (e) {
      if (effort && rejectsEffort(e)) {
        effortRejected.add(model); // this model / API does not take the option: send the same request without it
        delete params.output_config;
        res = await send(client, params, ctx, req.purpose, provider, sendOpts);
      } else {
        // Spare key (Anthropic only): once per call, only on an auth / credit failure. A spare that fails too ends the call as before.
        const spare = !target && !spareTried && isKeyFailure(e) ? await keyClient(ctx, "spare") : undefined;
        if (!spare) throw e;
        spareTried = true;
        client = spare;
        res = await send(client, params, ctx, req.purpose, provider, sendOpts);
      }
    }
    usage.input += res.usage.input_tokens ?? 0;
    usage.output += res.usage.output_tokens ?? 0;
    usage.cacheRead += res.usage.cache_read_input_tokens ?? 0;
    usage.cacheWrite += res.usage.cache_creation_input_tokens ?? 0;
    const text = res.content.filter((b) => b.type === "text").length;
    if (text && !req.webSearch) console.warn(`ai-proxy: ignored ${text} text block(s) outside the tool call (${req.prompt})`); // L9 (a search call narrates)

    const block = res.content.find((b): b is ToolUseBlock => b.type === "tool_use" && b.name === p.tool.name);
    const parsed = block ? req.schema.safeParse(block.input) : undefined;
    if (parsed?.success) {
      return { output: parsed.data, turns: turn, usage, model, tier: tierNow, ...(req.webSearch ? { searched: searchedOf(res) } : {}),
        ...(req.conv && block ? { conv: { messages: maskRequest({ messages: [...messages, { role: "assistant" as const, content: res.content }] }).params.messages as MessageParam[], toolUseId: block.id } } : {}) };
    }
    issues = parsed ? z.prettifyError(parsed.error) : `no ${p.tool.name} call (stop_reason ${res.stop_reason})`;
    // CORE3 A3b: say WHY an answer failed its schema: field paths and issue codes only, never a value (R2/R3).
    console.warn(`ai-proxy: ${req.prompt} try ${turn} failed its schema:`, parsed ? parsed.error.issues.slice(0, 8).map((i) => `${i.path.join(".") || "(root)"}:${i.code}`).join(", ") : `no ${p.tool.name} call (stop_reason ${res.stop_reason})`);
    // The whole answer goes back unchanged (thinking blocks included), then the fix request.
    if (res.content.length) messages.push({ role: "assistant", content: res.content });
    messages.push(block
      ? { role: "user", content: [{ type: "tool_result", tool_use_id: block.id, is_error: true,
          content: `Invalid tool input:\n${issues.slice(0, 1000)}\nCall ${p.tool.name} again with input that matches the schema.` }] }
      : { role: "user", content: `Call the ${p.tool.name} tool now with your answer as its input.` });
  }
  throw new AiError("invalid_output", `${req.prompt}: tool output failed its schema: ${issues.slice(0, 300)}`);
}

/**
 * D-provider1: provider adapters. call() builds ONE request shape (the Anthropic Messages params it always built) and
 * reads ONE answer shape (an Anthropic Message). For another provider an adapter turns the params into that provider's
 * HTTP request (fetch, no SDK) and its answer back into a Message, so the caps, the PII scan, the schema check with its
 * one retry, the conversation history and the ai_usage row stay the same code for every provider.
 *
 * Never logged here: the key, the headers, the request or response body. An error carries a status and the
 * provider's own short error text only.
 */
import type { Message, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages";
import { AI_PROVIDER_LABEL, checkBaseUrl, type AiProvider } from "@orchesh/shared";
import { fromChatResponse, toChatRequest } from "./openai.ts";
import { fromGeminiResponse, toGeminiRequest } from "./gemini.ts";
export { MIN_OUTPUT_TOKENS } from "./limits.ts";

export type OtherProvider = Exclude<AiProvider, "anthropic">;

/** What call() needs to reach a provider other than Anthropic. The key lives only in memory, per call. */
export interface ProviderTarget {
  provider: OtherProvider;
  apiKey: string;
  /** openai_compat only. */
  baseUrl?: string | null;
  models: { small: string; large: string };
}

/** A provider's HTTP error (or no answer: status undefined). call() reads it like the Anthropic SDK's APIError. */
export class ProviderError extends Error {
  constructor(readonly provider: OtherProvider, readonly status: number | undefined, message: string, readonly headers?: Headers, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProviderError";
  }
}

const FIXED_BASE: Record<Exclude<OtherProvider, "openai_compat">, string> = {
  openai: "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
};

/** The base URL for a provider (the user's, checked again here, for openai_compat). */
export function baseUrlOf(provider: OtherProvider, baseUrl?: string | null): string {
  if (provider !== "openai_compat") return FIXED_BASE[provider];
  const ok = baseUrl ? checkBaseUrl(baseUrl) : null;
  if (!ok) throw new ProviderError(provider, 400, "the base URL is not an allowed https address");
  return ok;
}

const TIMEOUT_MS = 120_000;
const TEST_TIMEOUT_MS = 15_000;

const fetchFn = (): typeof fetch => globalThis.fetch;

/** The provider's own short error text from a JSON error body (OpenAI / OpenRouter / Gemini shapes). Never the key. */
const errorText = (body: unknown, fallback: string): string => {
  const e = (body as { error?: { message?: unknown } | string } | null)?.error;
  const m = typeof e === "string" ? e : typeof e?.message === "string" ? e.message : fallback;
  return m.slice(0, 300);
};

/** A Gemini key problem comes back as HTTP 400 (API_KEY_INVALID); treat it as 401 so the key path is the same. */
const geminiKeyError = (status: number, body: unknown) =>
  status === 400 && /API_KEY_INVALID|API key not valid|API key expired/i.test(JSON.stringify(body ?? "").slice(0, 4000));

async function request(provider: OtherProvider, url: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchFn()(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new ProviderError(provider, undefined, `${AI_PROVIDER_LABEL[provider]} could not be reached`, undefined, { cause: e });
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const status = provider === "gemini" && geminiKeyError(res.status, body) ? 401 : res.status;
    throw new ProviderError(provider, status, errorText(body, `HTTP ${res.status}`), res.headers);
  }
  // OpenRouter can answer 200 with an error object (an upstream failure).
  const inner = (body as { error?: { code?: unknown } } | null)?.error;
  if (inner && !(body as { choices?: unknown }).choices) {
    const code = typeof inner.code === "number" && inner.code >= 400 ? inner.code : 502;
    throw new ProviderError(provider, code, errorText(body, "provider error"), res.headers);
  }
  return body;
}

const authHeaders = (t: { provider: OtherProvider; apiKey: string }): Record<string, string> =>
  t.provider === "gemini" ? { "x-goog-api-key": t.apiKey } : { authorization: `Bearer ${t.apiKey}` };

/** One model request to a provider other than Anthropic: the Anthropic-shaped params in, an Anthropic-shaped Message out. */
export async function sendToProvider(t: ProviderTarget, params: MessageCreateParamsNonStreaming): Promise<Message> {
  const base = baseUrlOf(t.provider, t.baseUrl);
  const headers = { "content-type": "application/json", ...authHeaders(t) };
  if (t.provider === "gemini") {
    const url = `${base}/models/${encodeURIComponent(params.model.replace(/^models\//, ""))}:generateContent`;
    const body = await request(t.provider, url, { method: "POST", headers, body: JSON.stringify(toGeminiRequest(params)) }, TIMEOUT_MS);
    return fromGeminiResponse(body, params.model);
  }
  const body = await request(t.provider, `${base}/chat/completions`, { method: "POST", headers, body: JSON.stringify(toChatRequest(params, t.provider)) }, TIMEOUT_MS);
  return fromChatResponse(body, params.model);
}

/**
 * Test a key with one small request that uses no tokens (so no ai_usage row): the model list (OpenAI, Gemini, an
 * OpenAI-compatible server) or OpenRouter's key info (its model list needs no key). true = accepted, false = the
 * provider refused the key (401 / 403), throws = no clear answer (network, 404, 5xx).
 */
export async function testProviderKey(provider: OtherProvider, apiKey: string, baseUrl?: string | null): Promise<boolean> {
  const base = baseUrlOf(provider, baseUrl);
  const url = provider === "openrouter" ? `${base}/key` : provider === "gemini" ? `${base}/models?pageSize=1` : `${base}/models`;
  try {
    await request(provider, url, { method: "GET", headers: authHeaders({ provider, apiKey }) }, TEST_TIMEOUT_MS);
    return true;
  } catch (e) {
    if (e instanceof ProviderError && (e.status === 401 || e.status === 403)) return false;
    throw e;
  }
}

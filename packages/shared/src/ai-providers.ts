/**
 * BYOK AI providers (D-provider1). The user saves one key per provider in Settings and picks the active one.
 * Anthropic is the default and the recommended provider: FINORCH's prompts are written and tested for it. The others
 * go through packages/ai-proxy adapters (OpenAI Chat Completions, Gemini generateContent, any OpenAI-compatible server).
 */
import { z } from "zod";

export const AI_PROVIDERS = ["anthropic", "openai", "gemini", "openrouter", "openai_compat"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
export const zAiProvider = z.enum(AI_PROVIDERS);

/** Screen names. */
export const AI_PROVIDER_LABEL: Record<AiProvider, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  gemini: "Google Gemini",
  openrouter: "OpenRouter",
  openai_compat: "Other (OpenAI-compatible)",
};

/** Providers that need a model id per tier (small / large) in Settings. Anthropic keeps FINORCH's own per-step choice. */
export const needsModels = (p: AiProvider): boolean => p !== "anthropic";
/** Only the OpenAI-compatible choice takes a base URL; the others have a fixed one. */
export const needsBaseUrl = (p: AiProvider): boolean => p === "openai_compat";

const PRIVATE_V4 = [/^10\./, /^127\./, /^0\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./];

/**
 * A base URL the server may call for the user (an OpenAI-compatible API): https, no user:password, no query or
 * fragment, and not a name or literal address of this machine or a private network (the server makes the request).
 * Returns the URL without a trailing slash, or null.
 */
// shortcut: the host check reads the URL only; a public name that resolves to a private address is not caught — upgrade: resolve the name and check the address at request time (an egress proxy)
export function checkBaseUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) return null;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host.includes(".") && !host.includes(":")) return null; // localhost, single-label intranet names
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/.test(host)) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) && PRIVATE_V4.some((r) => r.test(host))) return null;
  if (host.includes(":") && (host === "::1" || host === "::" || /^(fc|fd|fe8|fe9|fea|feb)/.test(host) || host.startsWith("::ffff:"))) return null;
  return u.toString().replace(/\/+$/, "");
}

/** A model id as a provider names it (e.g. "vendor/model-name:variant"). Not checked against a list: providers add models often. */
export const zModelId = z.string().trim().min(1, "Enter a model id.").max(200, "Use 200 characters or fewer.")
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$/, "Use the model id exactly as your provider lists it.");

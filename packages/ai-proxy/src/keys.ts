/**
 * The user's own AI provider keys (BYOK, docs/11 §9; D-provider1: Anthropic, OpenAI, Gemini, OpenRouter, OpenAI-compatible).
 * Stored as envelope ciphertext in api_keys.key_ciphertext with aad = the api_keys row id, so a ciphertext copied to another row does not open.
 * Plaintext exists only inside ai-proxy, in memory, per call.
 */
import Anthropic, { AuthenticationError, PermissionDeniedError } from "@anthropic-ai/sdk";
import { decryptField, encrypt, keyProviderFromEnv } from "@orchesh/vault";
import type { AiProvider } from "@orchesh/shared";
import { z } from "zod";
import { testProviderKey } from "./providers.ts";

const zSealed = z.strictObject({ ciphertext: z.string(), dataKeyId: z.string() });

/** Values for a new api_keys row. Generate the row id first (uuidv7) and pass it here. */
export const sealApiKey = async (rowId: string, apiKey: string) => {
  const sealed = await encrypt(keyProviderFromEnv(), apiKey, rowId);
  return { keyCiphertext: JSON.stringify(sealed), keyLast4: apiKey.length >= 12 ? apiKey.slice(-4) : "" };
};

export const openApiKey = (row: { id: string; keyCiphertext: string }) =>
  decryptField(keyProviderFromEnv(), zSealed.parse(JSON.parse(row.keyCiphertext)), row.id);

/**
 * Test a key before saving it (Settings). Anthropic: lists models; the others: their model list or key info
 * (providers.ts testProviderKey). No tokens used, so no ai_usage row. true = accepted, false = refused, throws = no answer.
 */
export const testApiKey = async (apiKey: string, provider: AiProvider = "anthropic", baseUrl?: string | null): Promise<boolean> => {
  if (provider !== "anthropic") return testProviderKey(provider, apiKey, baseUrl);
  try {
    await new Anthropic({ apiKey, maxRetries: 0, timeout: 15_000 }).models.list({ limit: 1 });
    return true;
  } catch (e) {
    if (e instanceof AuthenticationError || e instanceof PermissionDeniedError) return false;
    throw e;
  }
};

/** Re-test a stored key (Settings). The key is opened here, inside ai-proxy, and never returned. */
export const testStoredApiKey = async (row: { id: string; keyCiphertext: string; provider?: AiProvider; baseUrl?: string | null }): Promise<boolean> =>
  testApiKey(await openApiKey(row), row.provider ?? "anthropic", row.baseUrl);

/** What Settings shows of a key: the last 4 characters only (never more, even of a short key). */
export const maskKey = (last4: string): string => `…${last4.slice(-4)}`;

/** Settings form schemas. Shared by the client forms (field errors) and the server actions (trust boundary). */
import { checkBaseUrl, needsBaseUrl, needsModels, STOP_ABOVE_MAX, STOP_ABOVE_MIN, zAiProvider, zModelId } from "@orchesh/shared";
import { z } from "zod";

const keyChars = (min: number) => z.string().trim()
  .min(min, "This key is too short.")
  .max(300, "This key is too long.")
  .regex(/^[\x21-\x7e]+$/, "The key has spaces or characters that are not allowed.");

/** An Anthropic key (the default provider). */
export const zAnthropicKey = keyChars(20).pipe(z.string().startsWith("sk-ant-", "An Anthropic key starts with sk-ant-."));

/**
 * D-provider1: add a key for one provider. Anthropic: label + key (FINORCH picks the model per step). Others: also a
 * model id for small and large steps; the OpenAI-compatible choice also a base URL (https, public host).
 */
export const zApiKeyForm = z.object({
  provider: zAiProvider.default("anthropic"),
  label: z.string().trim().min(1, "Enter a label.").max(60, "Use 60 characters or fewer."),
  apiKey: z.string(),
  baseUrl: z.string().trim().optional(),
  modelSmall: z.string().optional(),
  modelLarge: z.string().optional(),
}).transform((v, ctx) => {
  const key = (v.provider === "anthropic" ? zAnthropicKey : keyChars(v.provider === "openai_compat" ? 8 : 20)).safeParse(v.apiKey);
  // one message per field (the first rule it breaks)
  if (!key.success) ctx.addIssue({ code: "custom", path: ["apiKey"], message: key.error.issues[0]!.message });
  let baseUrl: string | null = null;
  if (needsBaseUrl(v.provider)) {
    baseUrl = v.baseUrl ? checkBaseUrl(v.baseUrl) : null;
    if (!baseUrl) ctx.addIssue({ code: "custom", path: ["baseUrl"], message: "Enter the https address of the API, e.g. https://api.example.com/v1 (no local or private address)." });
  }
  const models = { modelSmall: null as string | null, modelLarge: null as string | null };
  if (needsModels(v.provider)) {
    for (const f of ["modelSmall", "modelLarge"] as const) {
      const m = zModelId.safeParse(v[f] ?? "");
      if (m.success) models[f] = m.data;
      else ctx.addIssue({ code: "custom", path: [f], message: m.error.issues[0]!.message });
    }
  }
  return { provider: v.provider, label: v.label, apiKey: key.success ? key.data : "", baseUrl, ...models };
});
export type ApiKeyForm = z.output<typeof zApiKeyForm>;

/** D-provider1: the provider every AI call uses. */
export const zActiveProvider = zAiProvider;

/** Credits plan: "stop a task above N credits" (users.settings.creditStopAbove). */
export const zCreditStopForm = z.object({
  creditStopAbove: z.coerce
    .number("Enter a number.")
    .int("Enter a whole number.")
    .min(STOP_ABOVE_MIN, `Use at least ${STOP_ABOVE_MIN} credits.`)
    .max(STOP_ABOVE_MAX, `Use at most ${STOP_ABOVE_MAX.toLocaleString("en-US")} credits.`),
});

export const zLimitsForm = z.object({
  monthlyTokenLimit: z.coerce
    .number("Enter a number.")
    .int("Enter a whole number.")
    .min(10_000, "Use at least 10,000 tokens.")
    .max(1_000_000_000, "Use at most 1,000,000,000 tokens."),
  alertPct: z.coerce
    .number("Enter a number.")
    .int("Enter a whole number.")
    .min(1, "Use 1 to 100.")
    .max(100, "Use 1 to 100."),
});

export const zRowId = z.uuid();

export type ActionResult = { ok: true } | { ok: false; error: string; fields?: Record<string, string> };

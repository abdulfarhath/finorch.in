/** Settings form schemas. Shared by the client forms (field errors) and the server actions (trust boundary). */
import { z } from "zod";

export const zApiKeyForm = z.object({
  label: z.string().trim().min(1, "Enter a label.").max(60, "Use 60 characters or fewer."),
  apiKey: z
    .string()
    .trim()
    .startsWith("sk-ant-", "An Anthropic key starts with sk-ant-.")
    .min(20, "This key is too short.")
    .max(300, "This key is too long.")
    .regex(/^[\x21-\x7e]+$/, "The key has spaces or characters that are not allowed."),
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

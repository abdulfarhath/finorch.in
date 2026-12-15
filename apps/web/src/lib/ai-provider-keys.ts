/**
 * D-provider1: the rules of Settings › api key as pure functions (the server actions in settings/keys-actions.ts apply
 * them in one transaction). One main key per provider; Anthropic may also keep one spare (F-14). The active provider
 * (users.settings.aiProvider) always points at a provider with a usable key when there is one.
 */
import { AI_PROVIDERS, type AiProvider } from "@orchesh/shared";

type Row = { id: string; provider: AiProvider; status: string };

export type AddPlan =
  | { kind: "insert"; status: "active" | "spare"; role: "main" | "spare" }
  | { kind: "replace"; id: string }
  | { kind: "full" };

/** What saving a new, tested key for `provider` does to the user's rows of that provider. */
export function planAdd(rows: readonly Row[], provider: AiProvider): AddPlan {
  const mine = rows.filter((r) => r.provider === provider);
  const main = mine.find((r) => r.status !== "spare");
  if (provider === "anthropic") {
    if (!main) return { kind: "insert", status: "active", role: "main" };
    if (mine.some((r) => r.status === "spare")) return { kind: "full" };
    return { kind: "insert", status: "spare", role: "spare" };
  }
  return main ? { kind: "replace", id: main.id } : { kind: "insert", status: "active", role: "main" };
}

const usable = (rows: readonly Row[], p: AiProvider) => rows.some((r) => r.provider === p && r.status === "active");

/**
 * The provider to keep active after a change: the current one while it has a usable key; else Anthropic when it has
 * one (recommended); else the first provider with a usable key; else undefined (the default, Anthropic, with no key).
 */
export function activeAfter(current: AiProvider | undefined, rows: readonly Row[]): AiProvider | undefined {
  const now = current ?? "anthropic";
  if (usable(rows, now)) return current;
  if (usable(rows, "anthropic")) return undefined; // absent = Anthropic
  return AI_PROVIDERS.find((p) => usable(rows, p));
}

/** The one key row of a provider a status change applies to after a main key is removed: Anthropic's spare moves up. */
export const spareToPromote = (rows: readonly Row[], removed: { provider: AiProvider; status: string }): string | undefined =>
  removed.provider === "anthropic" && removed.status !== "spare" ? rows.find((r) => r.provider === "anthropic" && r.status === "spare")?.id : undefined;

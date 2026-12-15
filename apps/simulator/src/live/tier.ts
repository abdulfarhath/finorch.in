// The live workflow's `tier` input (owner, 15 Dec 2026): empty = the shipped default config; "fast" = the app runs with
// FINORCH_MODEL_TIER=fast (cheaper page reads and confirms: apps/web/src/lib/ai/models.ts). The shipped defaults never change
// here. The effective tier and models are read back from the app's own code (app-config.ts) into report.json, and the release
// gate (gate.ts) blocks any run whose config differs from the shipped one, a "fast" run included. Pure.
import type { AppConfig } from "./report.ts";

export type LiveTier = "" | "fast";

/** The workflow input (LIVE_TIER) as a tier. Unset = null (a local run: the env is left as it is). Anything else is an error. */
export function liveTier(raw: string | undefined): LiveTier | null {
  if (raw === undefined) return null;
  const t = raw.trim().toLowerCase();
  if (t === "" || t === "default" || t === "shipped") return "";
  if (t === "fast") return "fast";
  throw new Error(`unknown live tier "${raw.slice(0, 40)}": leave it empty (the shipped default) or use "fast"`);
}

/** The app's env for the tier: "fast" sets FINORCH_MODEL_TIER=fast; "" removes any override so the shipped default runs. */
export function tierEnv(tier: LiveTier | null, env: NodeJS.ProcessEnv): void {
  if (tier === null) return;
  if (tier === "fast") env.FINORCH_MODEL_TIER = "fast";
  else delete env.FINORCH_MODEL_TIER;
}

/** Null when the app's effective config is the tier the workflow asked for; else what differs (the harness then stops). */
export function tierMismatch(tier: LiveTier | null, cfg: Pick<AppConfig, "tier" | "env" | "error">): string | null {
  if (tier === null || cfg.error) return null;
  if (tier === "fast" && cfg.tier !== "fast") return `the workflow asked for tier fast, the app runs ${cfg.tier}`;
  if (tier === "" && cfg.env.FINORCH_MODEL_TIER) return `the workflow asked for the shipped default, the app's env sets FINORCH_MODEL_TIER=${cfg.env.FINORCH_MODEL_TIER}`;
  return null;
}

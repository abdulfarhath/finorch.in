/**
 * Teach session states and the stored draft (B6.2, docs/05). Structure only: roles, labels, bind names,
 * page signatures and step ids. The draft never holds a value (R2, R3).
 */
import type { Fieldmap, Gates, Recipe } from "@orchesh/shared";

// shortcut: teach status is a text column with this list, not a pg enum in enums.ts (like skills.status) — upgrade: add `teachStatus` to packages/shared/src/enums.ts and a pg enum.
export const TEACH_STATUSES = [
  "recording", // session open; extension may fetch binds and upload the trace
  "uploaded", // trace stored; recipe not written yet
  "drafting", // recipe writer call in flight
  "ready", // checker passed; draft shown for approval
  "blocked", // checker failed; draft not shown
  "failed", // AI call or stored trace failed
  "approved", // skill version written and signed
] as const;
export type TeachStatus = (typeof TEACH_STATUSES)[number];

export type DryRunResult = "pass" | "fail" | "gate" | "not_checked";

export interface DryRunStep {
  stepId: string;
  intent: string;
  result: DryRunResult;
  detail?: string;
}

export interface TeachPlacement {
  agentId: string | null;
  score: number;
  keywords: string[];
  domains: string[];
}

export interface TeachDraft {
  /** Only when the checker passed (docs/12 B6: the user sees only checked output). */
  files?: { recipe: Recipe; fieldmap: Fieldmap; gates: Gates };
  problems: string[];
  warnings: string[];
  dryRun: DryRunStep[];
  placement?: TeachPlacement;
  /** Plain message for a failed AI call or stored trace. */
  error?: string;
}

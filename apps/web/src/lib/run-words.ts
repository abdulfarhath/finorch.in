/** State words for the run pages and the right panel: icon + word + colour (docs/09 U3). Amber = needs you only. */
import { Ban, CircleCheck, CircleX, Clock, Hand, Loader, Pause, type LucideIcon } from "lucide-react";
import type { HandoverKind, RunMode, RunStatus, StepMethod } from "@orchesh/shared";

type Tone = "green" | "amber" | "red" | "dim";
export type StatusWord = { icon: LucideIcon; word: string; tone: Tone };

// shortcut: same map as RUN_STATUS in usage/page.tsx (not exported there) — upgrade: export one copy and import it in both.
export const RUN_STATUS = {
  queued: { icon: Clock, word: "Queued", tone: "dim" },
  running: { icon: Loader, word: "Running", tone: "green" },
  waiting_human: { icon: Hand, word: "Needs you", tone: "amber" },
  paused: { icon: Pause, word: "Paused", tone: "dim" },
  ready_to_submit: { icon: Hand, word: "Ready for you to submit", tone: "amber" },
  done: { icon: CircleCheck, word: "Done", tone: "green" },
  failed: { icon: CircleX, word: "Failed", tone: "red" },
  stopped: { icon: Ban, word: "Stopped", tone: "red" },
} satisfies Record<RunStatus, StatusWord>;

export const MODE_WORD: Record<RunMode, string> = { training: "Training", replay: "Replay", demo: "Demo", prepare: "Prepare + check" };

/** Step method; the UI word for "human" is "You" (enums.ts). */
export const METHOD_WORD: Record<StepMethod, string> = {
  replay: "Replay", cache: "Cache", rule: "Rule", ai: "AI", repair: "Repair", human: "You",
};

// shortcut: words copied from GATE in components/cards/YourTurnCard.tsx (not exported) — upgrade: export that map and reuse it.
export const GATE_WORD: Record<HandoverKind, string> = {
  LOGIN: "Login", CAPTCHA: "Captcha", OTP: "OTP", AADHAAR: "Aadhaar", GSK: "GSK visit", DSC: "DSC sign", EVC: "EVC",
  PAYMENT: "Payment", SUBMIT: "Final submit", BLOCKED: "Blocked", MISSING_DATA: "Missing data", PORTAL_DOWN: "Portal down",
};

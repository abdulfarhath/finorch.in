/** State words for the queue, task and run pages: icon + word + colour (docs/09 U3). Amber = needs you only. */
import {
  Ban, CircleCheck, CircleDashed, CircleX, Clock, Hand, Loader, Pause, type LucideIcon,
} from "lucide-react";
import {
  zTaskStatus, type Autonomy, type HandoverKind, type RunMode, type RunStatus, type StepMethod, type TaskStatus, type Tier,
} from "@orchesh/shared";

type Tone = "green" | "amber" | "red" | "dim";
export type StatusWord = { icon: LucideIcon; word: string; tone: Tone };

export const TASK_STATUS = {
  todo: { icon: CircleDashed, word: "To do", tone: "dim" },
  needs_you: { icon: Hand, word: "Needs you", tone: "amber" },
  running: { icon: Loader, word: "Running", tone: "green" },
  done: { icon: CircleCheck, word: "Done", tone: "green" },
  blocked: { icon: CircleX, word: "Blocked", tone: "red" },
} satisfies Record<TaskStatus, StatusWord>;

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

const T = zTaskStatus.enum;
/** Queue tabs in the order of docs/09 §3 (needs you first). "all" is the tab with no filter. */
export const QUEUE_TABS: readonly TaskStatus[] = [T.needs_you, T.running, T.todo, T.done, T.blocked];

export const AUTONOMY_WORD: Record<Autonomy, string> = {
  suggest: "Suggest",
  fill_pause_page: "Fill + pause per page",
  fill_all_review: "Fill all + review",
};

export const MODE_WORD: Record<RunMode, string> = { training: "Training", replay: "Autofill", demo: "Demo", prepare: "Prepare + check" };

/** Step method; the UI word for "human" is "You" (enums.ts). */
export const METHOD_WORD: Record<StepMethod, string> = {
  replay: "Replay", cache: "Cache", rule: "Rule", ai: "AI", repair: "Repair", human: "You",
};

export const TIER_WORD: Record<Tier, string> = {
  T0_api: "T0 API", T1_cache: "T1 cache", T2_rule: "T2 rule", T3_ai: "T3 AI", H_human: "You",
};

// shortcut: words copied from GATE in components/cards/YourTurnCard.tsx (not exported) — upgrade: export that map and reuse it.
export const GATE_WORD: Record<HandoverKind, string> = {
  LOGIN: "Login", CAPTCHA: "Captcha", OTP: "OTP", AADHAAR: "Aadhaar", GSK: "GSK visit", DSC: "DSC sign", EVC: "EVC",
  PAYMENT: "Payment", SUBMIT: "Final submit", BLOCKED: "Blocked", MISSING_DATA: "Missing data", PORTAL_DOWN: "Portal down",
};

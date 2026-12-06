/** State words for the run pages and the right panel: icon + word + colour (docs/09 U3). Amber = needs you only. */
import { Ban, CircleCheck, CircleX, Clock, Hand, Loader, Pause, Wrench, type LucideIcon } from "lucide-react";
import type { RunStatus } from "@orchesh/shared";

type Tone = "green" | "amber" | "red" | "dim";
export type StatusWord = { icon: LucideIcon; word: string; tone: Tone };

// shortcut: same map as RUN_STATUS in usage/page.tsx (not exported there) — upgrade: export one copy and import it in both.
export const RUN_STATUS = {
  queued: { icon: Clock, word: "Queued", tone: "dim" },
  running: { icon: Loader, word: "Running", tone: "green" },
  waiting_human: { icon: Hand, word: "Needs you", tone: "amber" },
  paused: { icon: Pause, word: "Paused", tone: "dim" },
  ready_to_submit: { icon: Hand, word: "Ready for you to submit", tone: "amber" },
  needs_repair: { icon: Wrench, word: "Needs repair", tone: "amber" },
  done: { icon: CircleCheck, word: "Done", tone: "green" },
  failed: { icon: CircleX, word: "Failed", tone: "red" },
  stopped: { icon: Ban, word: "Stopped", tone: "red" },
} satisfies Record<RunStatus, StatusWord>;

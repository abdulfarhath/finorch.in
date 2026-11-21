import {
  CircleCheck, CircleDashed, CircleDot, CircleX, Hand, Loader, OctagonX, ShieldCheck, Upload, type LucideIcon,
} from "lucide-react";
import type { DryRunResult, TeachStatus } from "@orchesh/db";

type S = { icon: LucideIcon; word: string; tone: "green" | "amber" | "red" | "dim" };

/** Session state = icon + word + colour (docs/09 U3). */
export const TEACH_STATUS: Record<string, S> = {
  recording: { icon: CircleDot, word: "Recording", tone: "amber" },
  uploaded: { icon: Upload, word: "Trace received", tone: "dim" },
  drafting: { icon: Loader, word: "Writing recipe", tone: "dim" },
  ready: { icon: Hand, word: "Ready for your approval", tone: "amber" },
  blocked: { icon: OctagonX, word: "Blocked by checker", tone: "red" },
  failed: { icon: CircleX, word: "Failed", tone: "red" },
  approved: { icon: ShieldCheck, word: "Approved", tone: "green" },
} satisfies Record<TeachStatus, S>;

export const DRY_RUN: Record<DryRunResult, S> = {
  pass: { icon: CircleCheck, word: "Pass", tone: "green" },
  fail: { icon: CircleX, word: "Fail", tone: "red" },
  gate: { icon: Hand, word: "You do it", tone: "amber" },
  not_checked: { icon: CircleDashed, word: "Not checked", tone: "dim" },
};

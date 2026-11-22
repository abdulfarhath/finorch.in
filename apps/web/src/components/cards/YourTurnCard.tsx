import {
  Ban, BadgeCheck, Building2, CircleDashed, CloudOff, CreditCard, Fingerprint, KeyRound, LogIn, PenLine, Puzzle, Send,
  type LucideIcon,
} from "lucide-react";
import type { HandoverKind } from "@orchesh/shared";
import { Button } from "@/components/ui/button";
import type { OnAction } from "./actions";
import { CardShell } from "./CardShell";
import type { YourTurnCardData } from "./schema";

/** Each human gate (R1): icon, word, and what the user does on the portal tab (U6). */
const GATE: Record<HandoverKind, { icon: LucideIcon; word: string; todo: string }> = {
  LOGIN: { icon: LogIn, word: "Login", todo: "Log in on the portal tab." },
  CAPTCHA: { icon: Puzzle, word: "Captcha", todo: "Enter the captcha on the portal tab." },
  OTP: { icon: KeyRound, word: "OTP", todo: "Enter the OTP on the portal tab." },
  AADHAAR: { icon: Fingerprint, word: "Aadhaar", todo: "Complete Aadhaar authentication on the portal tab." },
  GSK: { icon: Building2, word: "GSK visit", todo: "Book or complete the GST Suvidha Kendra visit." },
  DSC: { icon: PenLine, word: "DSC sign", todo: "Sign with the DSC on the portal tab." },
  EVC: { icon: BadgeCheck, word: "EVC", todo: "Verify with EVC on the portal tab." },
  PAYMENT: { icon: CreditCard, word: "Payment", todo: "Make the payment on the portal tab." },
  SUBMIT: { icon: Send, word: "Final submit", todo: "Check the form and submit it on the portal tab." },
  BLOCKED: { icon: Ban, word: "Blocked", todo: "The page needs a person. Finish this step on the portal tab." },
  MISSING_DATA: { icon: CircleDashed, word: "Missing data", todo: "Add the missing value in the client profile." },
  PORTAL_DOWN: { icon: CloudOff, word: "Portal down", todo: "The portal is not responding. Try again later." },
};

/** Human gate. Amber = needs you. Continue tells the run the user has finished the gate. */
export function YourTurnCard({ card, onAction }: { card: YourTurnCardData; onAction: OnAction }) {
  const gate = GATE[card.gate];
  return (
    <CardShell
      title={`Your turn · ${card.client_name}`}
      status={{ icon: gate.icon, word: gate.word, tone: "amber" }}
      actions={
        <Button variant="primary" size="sm" onClick={() => onAction({ type: "continue", runId: card.run_id })}>
          Continue
        </Button>
      }
    >
      <p className="text-sm text-text-dim">
        {card.task_name}
        {card.step && ` · ${card.step}`}
      </p>
      <p className="text-sm">{gate.todo}</p>
    </CardShell>
  );
}

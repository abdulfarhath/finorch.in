"use client";

import Link from "next/link";
import {
  Activity, Ban, BadgeCheck, Building2, CalendarClock, CircleDashed, Clock, CloudOff, CreditCard, Fingerprint, KeyRound,
  LogIn, PenLine, Puzzle, Send, UserRound, type LucideIcon,
} from "lucide-react";
import { zRunStatus, type HandoverKind } from "@orchesh/shared";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Status } from "@/app/(app)/settings/Status";
import { GATE_WORD, RUN_STATUS } from "@/app/(app)/queue/status";
import { needsYouCount, usePanel } from "./usePanel";

// shortcut: gate icons copied from GATE in components/cards/YourTurnCard.tsx (not exported) — upgrade: export one gate map (icon + word) and reuse it here, in the queue and in the card.
const GATE_ICON: Record<HandoverKind, LucideIcon> = {
  LOGIN: LogIn, CAPTCHA: Puzzle, OTP: KeyRound, AADHAAR: Fingerprint, GSK: Building2, DSC: PenLine, EVC: BadgeCheck,
  PAYMENT: CreditCard, SUBMIT: Send, BLOCKED: Ban, MISSING_DATA: CircleDashed, PORTAL_DOWN: CloudOff,
};

const row = "flex flex-col gap-1 rounded-md border bg-bg p-2.5 text-sm";
const link = "font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 rounded-sm";
const empty = "text-sm text-text-dim";

function Who({ runId, clientName, subagentName }: { runId: string; clientName: string; subagentName: string }) {
  return (
    <Link href={`/runs/${runId}`} className={link}>
      {clientName} <span className="font-normal text-text-dim">· {subagentName}</span>
    </Link>
  );
}

const When = ({ at, text, prefix }: { at: string; text: string; prefix: string }) => (
  <span className="text-xs text-text-dim">{prefix} <time dateTime={at}>{text}</time></span>
);

const dueWord = (d: number) => (d < 0 ? `${-d} d overdue` : d === 0 ? "due today" : `due in ${d} d`);

// shortcut: the panel is hidden below lg width and there is no mobile menu for it or the side nav — upgrade: collapsible nav and panel (Radix Dialog sheet) on narrow screens
/** Right panel: Needs you · Running · Recent (docs/09 §1), live from the database via usePanel (R13). */
export function RightPanel() {
  const p = usePanel();
  const needs = needsYouCount(p);
  return (
    <aside aria-labelledby="activity-heading" className="hidden w-80 shrink-0 flex-col gap-3 overflow-y-auto border-l bg-surface p-4 lg:flex">
      <h2 id="activity-heading" className="text-base font-semibold">
        Activity
      </h2>
      <Tabs defaultValue="needs-you" className="flex flex-col gap-3">
        <TabsList aria-label="Activity filter">
          <TabsTrigger value="needs-you" className="data-[state=active]:text-amber">
            <span className="inline-flex items-center gap-1.5">
              <UserRound aria-hidden className="size-3.5" /> Needs you {needs}
            </span>
          </TabsTrigger>
          <TabsTrigger value="running" className="data-[state=active]:text-green">
            <span className="inline-flex items-center gap-1.5">
              <Activity aria-hidden className="size-3.5" /> Running {p.running.length}
            </span>
          </TabsTrigger>
          <TabsTrigger value="recent">
            <span className="inline-flex items-center gap-1.5">
              <Clock aria-hidden className="size-3.5" /> Recent
            </span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="needs-you">
          {needs === 0 ? (
            <p className={empty}>Nothing needs you right now.</p>
          ) : (
            <ul className="flex flex-col gap-2" aria-label="Needs you">
              {p.needsYou.map((r) => (
                <li key={r.runId} className={row}>
                  <Who {...r} />
                  {r.gate ? (
                    <Status icon={GATE_ICON[r.gate]} word={GATE_WORD[r.gate]} tone="amber" />
                  ) : (
                    <Status {...RUN_STATUS[r.status]} />
                  )}
                  <span className="flex items-center justify-between gap-2">
                    <When at={r.at} text={r.atText} prefix="Since" />
                    {r.status === zRunStatus.enum.ready_to_submit && (
                      <Link href={`/runs/${r.runId}/review`} className={`${link} text-xs text-amber`}>
                        Review
                      </Link>
                    )}
                  </span>
                </li>
              ))}
              {p.reminders.map((r) => (
                <li key={r.id} className={row}>
                  <Who {...r} />
                  <Status icon={CalendarClock} word={`${r.label} ${dueWord(r.daysLeft)}`} tone="amber" />
                  <span className="text-xs text-text-dim">Due {r.dueText}</span>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="running">
          {p.running.length === 0 ? (
            <p className={empty}>No runs in progress.</p>
          ) : (
            <ul className="flex flex-col gap-2" aria-label="Running">
              {p.running.map((r) => (
                <li key={r.runId} className={row}>
                  <Who {...r} />
                  <Status {...RUN_STATUS[r.status]} />
                  <span className="text-xs text-text-dim">Step: {r.stepId ?? "not started"}</span>
                  <When at={r.at} text={r.atText} prefix="Started" />
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="recent">
          {p.recent.length === 0 ? (
            <p className={empty}>No recent runs.</p>
          ) : (
            <ul className="flex flex-col gap-2" aria-label="Recent runs">
              {p.recent.map((r) => (
                <li key={r.runId} className={row}>
                  <Who {...r} />
                  <Status {...RUN_STATUS[r.status]} />
                  <When at={r.at} text={r.atText} prefix="Ended" />
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
    </aside>
  );
}

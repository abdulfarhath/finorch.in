"use client";

import { useActionState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { Autonomy } from "@orchesh/shared";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/field";
import { autonomyAction, type AutonomyState } from "./actions";

type Level = { value: Autonomy; word: string };

/** Raise is enabled only when canRaise (server-computed); lower goes to any lower level. Gates stay human (R1). */
export function AutonomyControl({
  subagentId, skillId, next, raiseOk, raiseHint, lower,
}: {
  subagentId: string;
  skillId: string;
  next: Level | null;
  raiseOk: boolean;
  raiseHint: string;
  lower: Level[];
}) {
  const [state, action, pending] = useActionState<AutonomyState, FormData>(autonomyAction, {});
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-4">
        {next && (
          <form action={action} className="flex flex-col gap-1.5">
            <input type="hidden" name="subagentId" value={subagentId} />
            <input type="hidden" name="skillId" value={skillId} />
            <input type="hidden" name="dir" value="raise" />
            <input type="hidden" name="to" value={next.value} />
            <Button type="submit" disabled={!raiseOk || pending} aria-describedby="raise-hint">
              <ArrowUp aria-hidden />
              {pending ? "Saving…" : `Raise to ${next.word}`}
            </Button>
            <p id="raise-hint" className="text-xs text-text-dim">{raiseHint}</p>
          </form>
        )}
        {lower.length > 0 && (
          <form action={action} className="flex items-end gap-2">
            <input type="hidden" name="subagentId" value={subagentId} />
            <input type="hidden" name="skillId" value={skillId} />
            <input type="hidden" name="dir" value="lower" />
            <div className="flex flex-col gap-1.5">
              <label htmlFor="lower-to" className="text-sm font-medium">Lower to</label>
              <select id="lower-to" name="to" className="h-9 rounded-lg border border-border-strong bg-bg px-2 text-sm">
                {lower.map((l) => <option key={l.value} value={l.value}>{l.word}</option>)}
              </select>
            </div>
            <Button type="submit" disabled={pending}>
              <ArrowDown aria-hidden />
              Lower
            </Button>
          </form>
        )}
      </div>
      <FormMessage error={state.error} />
    </div>
  );
}

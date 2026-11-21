"use client";

import { useActionState } from "react";
import { GraduationCap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/field";
import { startTeach, type TeachActionResult } from "./actions";

export interface TargetOption { value: string; label: string }

const SELECT = "h-9 rounded-lg border border-border-strong bg-bg px-2 text-sm";

export function StartForm({
  clients,
  targets,
  defaultTarget,
}: {
  clients: { id: string; name: string }[];
  targets: { group: string; options: TargetOption[] }[];
  defaultTarget: string;
}) {
  const [state, action, pending] = useActionState<TeachActionResult, FormData>(startTeach, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="clientId" className="text-sm font-medium">Client</label>
        <select id="clientId" name="clientId" required defaultValue="" aria-describedby="clientId-hint" className={SELECT}>
          <option value="" disabled>Choose a client</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <p id="clientId-hint" className="text-xs text-text-dim">
          Use this client&apos;s profile in the portal. The extension matches what you type to profile fields on your PC; values never leave it.
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="target" className="text-sm font-medium">Where the skill goes (optional)</label>
        <select id="target" name="target" defaultValue={defaultTarget} aria-describedby="target-hint" className={SELECT}>
          <option value="">Suggest after recording</option>
          {targets.map((g) => (
            <optgroup key={g.group} label={g.group}>
              {g.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </optgroup>
          ))}
        </select>
        <p id="target-hint" className="text-xs text-text-dim">You can change this before you approve.</p>
      </div>
      <FormMessage error={state.error} />
      <div>
        <Button type="submit" variant="primary" disabled={pending || clients.length === 0}>
          <GraduationCap aria-hidden />
          {pending ? "Opening…" : "Open Teach session"}
        </Button>
      </div>
    </form>
  );
}

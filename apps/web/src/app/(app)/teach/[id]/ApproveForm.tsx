"use client";

import { useActionState } from "react";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FormMessage } from "@/components/ui/field";
import { approveTeach, type TeachActionResult } from "../actions";

/** Approve = the user's sign-off (R8): new skill version, content hash, signature. Autonomy starts at suggest. */
export function ApproveForm({
  sessionId,
  target,
  baseSkillId,
  defaultName,
}: {
  sessionId: string;
  target: string;
  baseSkillId: string;
  defaultName: string;
}) {
  const [state, action, pending] = useActionState<TeachActionResult, FormData>(approveTeach, {});
  const newSub = !target.startsWith("sub:");
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="target" value={target} />
      <input type="hidden" name="baseSkillId" value={baseSkillId} />
      {target === "new" && <Field id="agentName" label="New agent name" required maxLength={60} defaultValue="" />}
      {newSub && <Field id="subagentName" label="Sub-agent name" maxLength={80} defaultValue={defaultName} />}
      <FormMessage error={state.error} />
      <div>
        <Button type="submit" variant="primary" disabled={pending}>
          <ShieldCheck aria-hidden />
          {pending ? "Approving…" : "Approve and sign"}
        </Button>
      </div>
      <p className="text-xs text-text-dim">The new version starts at autonomy “Suggest”. Gates stay yours at every level.</p>
    </form>
  );
}

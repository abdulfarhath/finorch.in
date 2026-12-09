"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FIND_TERMS as T } from "@orchesh/shared";
import { mergeSkill } from "./merge-actions";

/** "Merge into...": pick the skill to keep; this skill is retired and its ways of asking move there. */
export function MergeSkill({ dropId, targets }: { dropId: string; targets: { id: string; name: string }[] }) {
  const router = useRouter();
  const [keepId, setKeepId] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  if (!targets.length) return <p className="muted small">{T.merge.none}</p>;
  return (
    <div>
      <p className="note">{T.merge.note}</p>
      <div className="btns">
        <select className="btn btn--secondary btn--sm" aria-label={T.merge.pick} value={keepId} onChange={(e) => setKeepId(e.target.value)}>
          <option value="" disabled>{T.merge.action}</option>
          {targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <button
          type="button" className="btn btn--secondary btn--sm" disabled={!keepId || pending} aria-busy={pending || undefined}
          onClick={() => start(async () => {
            setError("");
            const r = await mergeSkill({ dropId, keepId });
            if (r.ok) router.push("/agents"); else setError(r.error ?? T.merge.refused);
          })}
        >
          {T.merge.button}
        </button>
      </div>
      {error && <p className="errline" role="alert">{error}</p>}
    </div>
  );
}

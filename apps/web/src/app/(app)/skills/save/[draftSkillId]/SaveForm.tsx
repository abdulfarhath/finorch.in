"use client";

import { useActionState, useState } from "react";
import { SAVE_SOLDIER_TERMS as T } from "@orchesh/shared";
import { Avatar, type AvatarWho } from "@/components/Avatar";
import type { PlacementOption } from "@/lib/save-soldier";
import { discardDraft, saveSoldier, type SaveState } from "./actions";

/**
 * Placement + name + [save and sign] / [discard] (SaveSoldier.html). Placement is a radio group: best match first,
 * then the other officers, then "new officer" with a name field. Hidden when the draft is a new version.
 */
export function SaveForm({
  draftSkillId, defaultName, placement, nextWho, newVersion, currentAgentId, initialPlace, initialNewOfficer, children,
}: {
  /** From the chat's save_subagent card (`?agent=` / `?newAgent=`, zod-checked by the page): "agent:<id>" or "new". */
  initialPlace?: string;
  initialNewOfficer?: string;
  /** Shown between the placement and the buttons (the saved steps). */
  children?: React.ReactNode;
  draftSkillId: string;
  defaultName: string;
  placement: PlacementOption[];
  nextWho: AvatarWho;
  newVersion: boolean;
  currentAgentId: string;
}) {
  const [state, save, saving] = useActionState<SaveState, FormData>(saveSoldier, {});
  const [dState, discard, discarding] = useActionState<SaveState, FormData>(discardDraft, {});
  const best = placement[0];
  const [place, setPlace] = useState(
    newVersion ? `agent:${currentAgentId}` : initialPlace ?? (best && best.pct > 0 ? `agent:${best.agentId}` : "new"),
  );
  const error = state.error ?? dState.error;

  return (
    <>
      <form id="save-form" action={save} className="panel">
        <input type="hidden" name="draftSkillId" value={draftSkillId} />
        <div className="field">
          <label htmlFor="soldier-name">{T.name}</label>
          <input id="soldier-name" name="name" className="input" required minLength={2} maxLength={40} defaultValue={defaultName}
            readOnly={newVersion} />
        </div>

        {newVersion ? (
          <input type="hidden" name="place" value={place} />
        ) : (
          <fieldset className="panel" style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
            <legend className="section-head"><h2>{T.putUnder}</h2></legend>
            <ul className="well rows">
              {placement.map((o, i) => {
                const id = `place-${o.agentId}`;
                return (
                  <li key={o.agentId}>
                    <Avatar role="officer" who={o.who} state="idle" size={48} decorative />
                    <label className="row-text" htmlFor={id}>
                      <span className="row-title">{T.officerName(o.name)}</span>
                      <span className={i === 0 && o.pct > 0 ? "readout live" : "readout"}>
                        {i === 0 && o.pct > 0 ? T.best(o.pct, o.samePortal ? T.samePortal : T.sameWords) : T.alsoFits(o.pct)}
                      </span>
                    </label>
                    <input id={id} type="radio" name="place" value={`agent:${o.agentId}`}
                      checked={place === `agent:${o.agentId}`} onChange={() => setPlace(`agent:${o.agentId}`)} />
                  </li>
                );
              })}
              <li>
                <Avatar role="officer" who={nextWho} state="idle" size={48} decorative />
                <div className="row-text">
                  <label className="row-title" htmlFor="place-new">{T.newOfficer}</label>
                  {place === "new" ? (
                    <input name="newOfficer" className="input" aria-label={T.newOfficerName} required minLength={2} maxLength={40}
                      placeholder={T.nameIt} defaultValue={initialNewOfficer} />
                  ) : <span className="readout">{T.nameIt}</span>}
                </div>
                <input id="place-new" type="radio" name="place" value="new" checked={place === "new"} onChange={() => setPlace("new")} />
              </li>
            </ul>
          </fieldset>
        )}
      </form>

      {children}

      {error &&<p className="errline" role="alert">{error}</p>}

      <div className="btns">
        <button type="submit" form="save-form" className="btn btn--primary" disabled={saving || discarding} aria-busy={saving || undefined}>
          {saving ? T.saving : T.save}
        </button>
        <form action={discard} onSubmit={(e) => { if (!window.confirm(T.discardConfirm)) e.preventDefault(); }}>
          <input type="hidden" name="draftSkillId" value={draftSkillId} />
          <button type="submit" className="btn btn--secondary" disabled={saving || discarding}>{T.discard}</button>
        </form>
      </div>
    </>
  );
}

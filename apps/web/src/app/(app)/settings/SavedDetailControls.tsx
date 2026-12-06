"use client";

import { useState } from "react";
import { SHELL_TERMS } from "@orchesh/shared";
import { changeSavedDetail, forgetSavedDetail, type SavedResult } from "./saved-details-actions";

const T = SHELL_TERMS.settings.saved;

/**
 * CORE2-1b: [change] (one input line for a new value; the old value is never shown) and [forget] for one saved
 * detail. One click to forget, as memory rules: the user can save it again.
 */
export function SavedDetailControls({ name, label, changeable }: { name: string; label: string; changeable: boolean }) {
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(false);
  const [value, setValue] = useState("");
  const [msg, setMsg] = useState<SavedResult | null>(null);
  async function run(fn: () => Promise<SavedResult>) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      setMsg(r);
      if (r.ok) { setEdit(false); setValue(""); }
    } catch {
      setMsg({ ok: false, message: "Something went wrong. Try again." });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="btns">
      {edit ? (
        <form className="btns" onSubmit={(e) => { e.preventDefault(); void run(() => changeSavedDetail(name, value)); }}>
          <label className="sr-only" htmlFor={`saved-${name}`}>{T.newValue(label)}</label>
          <input id={`saved-${name}`} className="input input--sm" type="text" autoComplete="off" spellCheck={false} maxLength={500}
            value={value} onChange={(e) => setValue(e.target.value)} placeholder={T.newValue(label)} autoFocus />
          <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !value.trim()}>{T.save}</button>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => { setEdit(false); setValue(""); }}>{T.cancel}</button>
        </form>
      ) : (
        <>
          {changeable && (
            <button type="button" className="btn btn--secondary btn--sm" disabled={busy} aria-label={`${T.change}: ${label}`} onClick={() => setEdit(true)}>
              {T.change}
            </button>
          )}
          <button type="button" className="btn btn--secondary btn--sm" disabled={busy} aria-label={`${T.forget}: ${label}`}
            onClick={() => run(() => forgetSavedDetail(name))}>
            {T.forget}
          </button>
        </>
      )}
      <span role="status" aria-live="polite" className={msg?.ok ? "note" : "errline"}>{msg?.message}</span>
    </div>
  );
}

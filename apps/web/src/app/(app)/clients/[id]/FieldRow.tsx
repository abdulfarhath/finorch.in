"use client";

import { useEffect, useRef, useState, useTransition, type FocusEvent, type FormEvent, type KeyboardEvent } from "react";
import { CircleAlert, CircleCheck, CircleDashed, CircleX, Eye, EyeOff, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FIELDS } from "@/lib/clients";
import type { ProfileField } from "@/lib/clients-server";
import { revealField, saveField } from "../actions";

/** A revealed value is hidden again after this long (docs/11 T5: values live ≤ 30 s). */
const REVEAL_MS = 30_000;

function FieldState({ f }: { f: ProfileField }) {
  const [Icon, word, cls] = f.unreadable
    ? [CircleX, "Cannot read", "text-red"]
    : f.shown === null
      ? [CircleDashed, "Not set", "text-text-dim"]
      : f.valid
        ? [CircleCheck, "Valid", "text-green"]
        : [CircleAlert, "Check", "text-amber"];
  return (
    <span className={`inline-flex items-center gap-1.5 ${cls}`}>
      <Icon aria-hidden className="size-4 shrink-0" />
      {word}
    </span>
  );
}

/** One profile field: masked value, Show (one field, audited), inline edit. */
export function FieldRow({ clientId, field: f, locked }: { clientId: string; field: ProfileField; locked: boolean }) {
  const def = FIELDS[f.key];
  const [editing, setEditing] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const editBtn = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const inputId = `f-${f.key.replace(".", "-")}`;

  // Hide a revealed value after REVEAL_MS.
  useEffect(() => {
    if (revealed === null) return;
    const t = setTimeout(() => setRevealed(null), REVEAL_MS);
    return () => clearTimeout(t);
  }, [revealed]);

  // Return focus to Edit when the edit form closes.
  useEffect(() => {
    if (wasEditing.current && !editing) editBtn.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  function show() {
    setError("");
    start(async () => {
      const r = await revealField({ clientId, key: f.key });
      if (r.error) setError(r.error);
      else setRevealed(r.value ?? null);
    });
  }

  /** Hide when focus leaves the value cell (blur), but not when it moves inside it. */
  function onBlur(e: FocusEvent<HTMLDivElement>) {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setRevealed(null);
  }

  function onSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const raw = String(new FormData(e.currentTarget).get("value") ?? "").trim();
    const v = def.schema.safeParse(def.normalise ? def.normalise(raw) : raw);
    if (!v.success) return setError(v.error.issues[0]?.message ?? `Check ${def.label}.`);
    setError("");
    start(async () => {
      const r = await saveField({ clientId, key: f.key, value: raw });
      if (r.error) return setError(r.error);
      setRevealed(null);
      setEditing(false);
    });
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") {
      setError("");
      setEditing(false);
    }
  }

  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;

  return (
    <tr className="h-9 border-b align-middle last:border-b-0">
      <th scope="row" className="px-3 text-left font-normal text-text-dim">
        {editing ? <label htmlFor={inputId}>{def.label}</label> : def.label}
      </th>
      <td className="px-3 py-1">
        {editing ? (
          <form onSubmit={onSave} onKeyDown={onKey} noValidate className="flex flex-wrap items-center gap-2">
            <input
              id={inputId}
              name="value"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              maxLength={500}
              // PII is never pre-filled: the full value is not sent to the browser for editing.
              defaultValue={def.pii ? "" : (f.shown ?? "")}
              placeholder={def.pii ? `Enter new ${def.label}` : `Enter ${def.label}`}
              aria-invalid={error ? true : undefined}
              aria-describedby={[def.hint && hintId, error && errorId].filter(Boolean).join(" ") || undefined}
              className="h-8 min-w-56 flex-1 rounded-lg border border-border-strong bg-bg px-2 font-mono text-sm aria-invalid:border-red"
            />
            <Button type="submit" size="sm" variant="primary" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => { setError(""); setEditing(false); }}>
              Cancel
            </Button>
            {def.hint && <p id={hintId} className="w-full text-xs text-text-dim">{def.hint}</p>}
          </form>
        ) : (
          <div onBlur={onBlur} className="flex items-center gap-2">
            <span className="font-mono" aria-live="polite" tabIndex={revealed !== null ? 0 : undefined}>
              {revealed ?? f.shown ?? <span className="text-text-faint">—</span>}
            </span>
            {def.pii && f.shown !== null && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => (revealed !== null ? setRevealed(null) : show())}
              >
                {revealed !== null ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                {revealed !== null ? "Hide" : "Show"}
                <span className="sr-only">{def.label}</span>
              </Button>
            )}
          </div>
        )}
        {error && (
          <p id={errorId} role="alert" className="flex items-center gap-1 py-1 text-xs text-red">
            <CircleAlert aria-hidden className="size-3.5 shrink-0" />
            {error}
          </p>
        )}
      </td>
      <td className="px-3">
        <FieldState f={f} />
      </td>
      <td className="px-3 text-right">
        {!editing && !locked && (
          <Button ref={editBtn} type="button" size="sm" variant="ghost" onClick={() => { setError(""); setRevealed(null); setEditing(true); }}>
            <Pencil aria-hidden />
            Edit<span className="sr-only"> {def.label}</span>
          </Button>
        )}
      </td>
    </tr>
  );
}

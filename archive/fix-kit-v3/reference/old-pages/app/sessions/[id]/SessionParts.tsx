"use client";
/**
 * Interactive parts of the session page (Session.html): rename, values with a per-value reveal, files (add, view,
 * remove), delete. Values arrive as names and flags only; a value is fetched only when the user asks to see that one.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { SESSION_TERMS as T } from "@orchesh/shared";
import { ListEmpty } from "@/components/states";
import type { UploadResult } from "@/lib/session-upload";
import { deleteSessionAction, removeSessionFileAction, renameSessionAction, revealSessionValue } from "../actions";
import { suggestFileName } from "../format";

export interface ValueView { name: string; short: string; label: string; from: string; state: "filled" | "empty" | "invalid" }
export interface FileView { id: string; name: string; fileName: string; size: string; added: string; addedIso: string }

const STATE_CLASS = { filled: "readout live", empty: "readout", invalid: "errline" } as const;
const FILE_NAME_RE = /^file\.[a-z][a-z0-9_]{0,59}$/;

// ── Title + rename ──────────────────────────────────────────────────────────

export function SessionTitle({ sessionId, title }: { sessionId: string; title: string }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(title);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const id = useId();
  const renameBtn = useRef<HTMLButtonElement>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await renameSessionAction({ sessionId, title: value });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setError(null);
    setEditing(false);
    router.refresh();
    requestAnimationFrame(() => renameBtn.current?.focus());
  };

  if (!editing) {
    return (
      <div className="btns">
        <h1>{T.heading(title)}</h1>
        <button ref={renameBtn} type="button" className="btn btn--secondary btn--sm" onClick={() => { setValue(title); setEditing(true); }}>
          {T.rename}
        </button>
      </div>
    );
  }
  return (
    <form onSubmit={save} className="field" noValidate>
      <h1 className="sr-only">{T.heading(title)}</h1>
      <label htmlFor={`${id}-t`}>{T.titleLabel}</label>
      <input
        id={`${id}-t`} className="input" value={value} maxLength={200} autoFocus autoComplete="off"
        onChange={(e) => setValue(e.target.value)} aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-e` : undefined}
        onKeyDown={(e) => { if (e.key === "Escape") setEditing(false); }}
      />
      {error && <p id={`${id}-e`} className="errline" role="alert">{error}</p>}
      <div className="btns">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy} aria-busy={busy || undefined}>{T.save}</button>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => setEditing(false)}>{T.cancel}</button>
      </div>
    </form>
  );
}

// ── Values ──────────────────────────────────────────────────────────────────

/** One value cell: masked; "show" asks the server for this one value (audited); "hide" drops it from memory. */
function ValueCell({ sessionId, row }: { sessionId: string; row: ValueView }) {
  const [shown, setShown] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (row.state === "empty") return <span className="muted">—</span>;
  const show = async () => {
    setBusy(true);
    const r = await revealSessionValue({ sessionId, name: row.name });
    setBusy(false);
    if (r.ok) { setShown(r.value); setError(null); } else setError(r.error);
  };
  return (
    <span className="btns">
      <span aria-live="polite">{shown ?? <span aria-label={T.valueState.filled}>{T.masked}</span>}</span>
      {shown === null ? (
        <button type="button" className="btn btn--secondary btn--sm" onClick={show} disabled={busy} aria-label={T.showLabel(row.short)}>
          {T.show}
        </button>
      ) : (
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => setShown(null)} aria-label={T.hideLabel(row.short)}>
          {T.hide}
        </button>
      )}
      {error && <span className="errline" role="alert">{error}</span>}
    </span>
  );
}

/** `highlight`: a value name from `?value=session.x` (run page field review "edit"): that row is scrolled to and marked. */
export function ValuesTable({ sessionId, rows, highlight }: { sessionId: string; rows: ValueView[]; highlight?: string }) {
  const hl = useRef<HTMLTableRowElement>(null);
  useEffect(() => { hl.current?.scrollIntoView({ block: "center" }); }, [highlight]);
  return (
    <section className="panel" aria-labelledby="session-values">
      <div className="section-head"><h2 id="session-values">{T.valuesTitle}</h2></div>
      {rows.length === 0 ? <ListEmpty text={T.noValues} /> : (
        <>
          <div className="well tablebox">
            <table>
              <thead>
                <tr>
                  <th scope="col">{T.cols.field}</th>
                  <th scope="col">{T.cols.value}</th>
                  <th scope="col">{T.cols.from}</th>
                  <th scope="col">{T.cols.state}</th>
                </tr>
              </thead>
              <tbody>
                {/* shortcut: `?value=session.x` marks the row with an inline outline (no design token) — upgrade: a highlight token in the design CSS */}
                {rows.map((r) => (
                  <tr
                    key={r.name}
                    ref={r.name === highlight ? hl : undefined}
                    aria-current={r.name === highlight ? "true" : undefined}
                    style={r.name === highlight ? { outline: "2px solid currentColor", outlineOffset: -2 } : undefined}
                  >
                    <th scope="row">
                      {r.short}
                      <span className="small muted"> · {r.label}</span>
                    </th>
                    <td><ValueCell sessionId={sessionId} row={r} /></td>
                    <td className="readout">{r.from}</td>
                    <td className={STATE_CLASS[r.state]}>{T.valueState[r.state]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="note">{T.revealNote}</p>
        </>
      )}
    </section>
  );
}

// ── Files ───────────────────────────────────────────────────────────────────

function RemoveFile({ sessionId, file }: { sessionId: string; file: FileView }) {
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  if (!confirm) {
    return (
      <button type="button" className="btn btn--secondary btn--sm" onClick={() => setConfirm(true)} aria-label={T.removeLabel(file.fileName)}>
        {T.remove}
      </button>
    );
  }
  const remove = async () => {
    setBusy(true);
    const r = await removeSessionFileAction({ sessionId, fileId: file.id });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    router.refresh();
  };
  return (
    <span className="btns">
      <button type="button" className="btn btn--secondary btn--sm" onClick={remove} disabled={busy} autoFocus aria-label={`${T.confirmRemove}: ${file.fileName}`}>
        {T.confirmRemove}
      </button>
      <button type="button" className="btn btn--secondary btn--sm" onClick={() => setConfirm(false)}>{T.keep}</button>
      {error && <span className="errline" role="alert">{error}</span>}
    </span>
  );
}

function AddFileForm({ sessionId, onDone }: { sessionId: string; onDone: (msg: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const id = useId();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) { setError("Choose a file."); return; }
    if (!FILE_NAME_RE.test(name)) { setError("Use file. and lowercase words, like file.pan_card."); return; }
    setBusy(true);
    setError(null);
    const body = new FormData();
    body.set("name", name);
    body.set("file", file);
    const res = await fetch(`/api/sessions/${sessionId}/files`, { method: "POST", body }).catch(() => null);
    const r = (await res?.json().catch(() => null)) as UploadResult | null;
    setBusy(false);
    if (!r || !r.ok) { setError(r?.error ?? "The file could not be saved. Try again."); return; }
    onDone(r.extract === "found" ? T.extract.found(r.values.length) : r.extract === "none" ? T.extract.none
      : r.extract === "no_text" ? T.extract.noText : T.extract.image);
    router.refresh();
  };

  return (
    <form id={`${sessionId}-add`} onSubmit={submit} className="well pad" noValidate aria-busy={busy || undefined}>
      <div className="formrow">
        <div className="field">
          <label htmlFor={`${id}-f`}>{T.fileLabel}</label>
          <input
            id={`${id}-f`} type="file" className="input" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
            aria-describedby={`${id}-fh`}
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f) setName(suggestFileName(f.name));
            }}
          />
          <p id={`${id}-fh`} className="note">{T.fileHint}</p>
        </div>
        <div className="field">
          <label htmlFor={`${id}-n`}>{T.fileNameLabel}</label>
          <input
            id={`${id}-n`} className="input" value={name} maxLength={65} autoComplete="off" spellCheck={false}
            onChange={(e) => setName(e.target.value.trim().toLowerCase())} aria-describedby={`${id}-nh`}
          />
          <p id={`${id}-nh`} className="note">{T.fileNameHint}</p>
        </div>
      </div>
      {error && <p className="errline" role="alert">{error}</p>}
      <div className="btns">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>{busy ? T.uploading : T.upload}</button>
      </div>
    </form>
  );
}

export function FilesPanel({ sessionId, rows }: { sessionId: string; rows: FileView[] }) {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <section className="panel" aria-labelledby="session-files">
      <div className="section-head">
        <h2 id="session-files">{T.filesTitle}</h2>
        <button
          type="button" className="btn btn--secondary btn--sm" aria-expanded={open} aria-controls={`${sessionId}-add`}
          onClick={() => setOpen((o) => !o)}
        >
          {T.addFile}
        </button>
      </div>
      {open && <AddFileForm sessionId={sessionId} onDone={(m) => { setMsg(m); setOpen(false); }} />}
      <p className="note" role="status">{msg}</p>
      {rows.length === 0 ? <ListEmpty text={T.noFiles} /> : (
        <div className="well tablebox">
          <table>
            <thead>
              <tr>
                <th scope="col">{T.cols.file}</th>
                <th scope="col">{T.cols.aiName}</th>
                <th scope="col" className="num">{T.cols.size}</th>
                <th scope="col" className="num">{T.cols.added}</th>
                <th scope="col"><span className="sr-only">{T.cols.action}</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.id}>
                  <th scope="row">{f.fileName}</th>
                  <td className="readout">{f.name}</td>
                  <td className="num readout">{f.size}</td>
                  <td className="num readout"><time dateTime={f.addedIso}>{f.added}</time></td>
                  <td className="act">
                    <span className="btns">
                      <a
                        className="btn btn--secondary btn--sm" href={`/api/sessions/${sessionId}/files/${f.id}`} target="_blank"
                        rel="noopener noreferrer" aria-label={T.viewLabel(f.fileName)}
                      >
                        {T.view}
                      </a>
                      <RemoveFile sessionId={sessionId} file={f} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ── Delete ──────────────────────────────────────────────────────────────────

export function DeleteSession({ sessionId }: { sessionId: string }) {
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState<{ error: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();

  const del = async () => {
    setBusy(true);
    const r = await deleteSessionAction({ sessionId });
    setBusy(false);
    setConfirm(false);
    if (!r.ok) setMsg({ error: true, text: r.error });
  };

  return (
    <section className="panel" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="sr-only">{T.deleteSession}</h2>
      {confirm ? (
        <div className="well pad" role="group" aria-labelledby={`${id}-n`}>
          <p id={`${id}-n`}>{T.deleteNote}</p>
          <div className="btns">
            <button type="button" className="btn btn--primary btn--sm" onClick={del} disabled={busy} autoFocus>{T.confirmDelete}</button>
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => setConfirm(false)}>{T.keepSession}</button>
          </div>
        </div>
      ) : (
        <div className="btns">
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setConfirm(true)}>{T.deleteSession}</button>
        </div>
      )}
      {msg && <p className={msg.error ? "errline" : "note"} role={msg.error ? "alert" : "status"}>{msg.text}</p>}
    </section>
  );
}

"use client";

/**
 * #5 WORKFLOWS: the small controls of the editor. Every control has a visible label; a value is chosen from NAMES
 * that earlier steps made (by name only, R2). No real value is typed or shown here.
 */
import { useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { WORKFLOW_UI_TERMS as T } from "@orchesh/shared";
import { insertName, isValueName, tidyName } from "@/lib/workflows/editor-model";

/** A select of names. A current value that is not on offer (a step was moved) stays visible, so the error is understood. */
export function NamePicker({ id, label, value, options, onChange, hideLabel }: {
  id: string; label: string; value: string; options: readonly string[]; onChange: (v: string) => void; hideLabel?: boolean;
}) {
  const list = value && !options.includes(value) ? [value, ...options] : options;
  return (
    <div className="field">
      <label htmlFor={id} className={hideLabel ? "sr-only" : undefined}>{label}</label>
      <select id={id} className="select wf-select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{T.pickValue}</option>
        {list.map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
    </div>
  );
}

/** A list of names as chips, each removable, with one way to add: pick from `options`, or type a new name. */
export function NameList({ id, label, note, names, onChange, options, example, accept = isValueName }: {
  id: string; label: string; note?: string; names: readonly string[]; onChange: (n: string[]) => void;
  /** Given: pick from these. Not given: type a name. */
  options?: readonly string[]; example?: string;
  /** Which typed names are taken (default: any `session.x` / `file.x`; a start value or a recipient takes `session.x` only). */
  accept?: (name: string) => boolean;
}) {
  const [typed, setTyped] = useState("");
  const [picked, setPicked] = useState("");
  const add = (raw: string) => {
    const n = tidyName(raw);
    if (!accept(n) || names.includes(n)) return;
    onChange([...names, n]);
    setTyped("");
    setPicked("");
  };
  const free = options?.filter((o) => !names.includes(o));
  return (
    <div className="wf-section">
      <span id={`${id}-l`} className="note">{label}</span>
      {note && <p className="wf-help" id={`${id}-n`}>{note}</p>}
      {names.length > 0 && (
        <ul className="wf-chips" aria-labelledby={`${id}-l`}>
          {names.map((n) => (
            <li key={n} className="wf-chip">
              {n}
              <button type="button" aria-label={T.removeInput(n)} onClick={() => onChange(names.filter((x) => x !== n))}><X aria-hidden size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="wf-row">
        {free ? (
          <div className="field">
            <label htmlFor={`${id}-pick`} className="sr-only">{label}</label>
            <select id={`${id}-pick`} className="select wf-select" value={picked} onChange={(e) => setPicked(e.target.value)}>
              <option value="">{free.length ? T.pickValue : T.noNames}</option>
              {free.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
        ) : (
          <div className="field">
            <label htmlFor={`${id}-type`} className="sr-only">{label}</label>
            <input
              id={`${id}-type`} className="input wf-text" value={typed} placeholder={example} autoComplete="off" spellCheck={false}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(typed); } }}
            />
          </div>
        )}
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => add(free ? picked : typed)} disabled={free ? !picked : !accept(tidyName(typed))}>
          <Plus aria-hidden size={14} /> {T.addInput}
        </button>
      </div>
    </div>
  );
}

/** Rows of `left -> value name` (a skill's own names, or an HTTP body's keys). Rows with an empty left side stay local. */
export function PairsEditor({ id, label, note, pairs, onChange, names, leftLabel, leftPlaceholder, addLabel, removeLabel, tidyLeft }: {
  id: string; label: string; note?: string; pairs: Record<string, string>; onChange: (p: Record<string, string>) => void;
  names: readonly string[]; leftLabel: string; leftPlaceholder: string; addLabel: string; removeLabel: (k: string) => string; tidyLeft: (s: string) => string;
}) {
  const [rows, setRows] = useState<[string, string][]>(() => Object.entries(pairs));
  const push = (next: [string, string][]) => {
    setRows(next);
    const rec: Record<string, string> = {};
    for (const [k, v] of next) if (k) rec[k] = v;
    onChange(rec);
  };
  return (
    <div className="wf-section" role="group" aria-labelledby={`${id}-l`}>
      <span id={`${id}-l`} className="note">{label}</span>
      {note && <p className="wf-help">{note}</p>}
      {rows.map(([k, v], i) => (
        <div className="wf-pair" key={i}>
          <div className="field">
            <label htmlFor={`${id}-k${i}`}>{leftLabel}</label>
            <input
              id={`${id}-k${i}`} className="input wf-text" value={k} placeholder={leftPlaceholder} autoComplete="off" spellCheck={false}
              onChange={(e) => push(rows.map((r, j): [string, string] => (j === i ? [tidyLeft(e.target.value), r[1]] : r)))}
            />
          </div>
          <NamePicker id={`${id}-v${i}`} label={T.inputValue} value={v} options={names} onChange={(nv) => push(rows.map((r, j): [string, string] => (j === i ? [r[0], nv] : r)))} />
          <button type="button" className="wf-iconbtn" aria-label={removeLabel(k || String(i + 1))} onClick={() => push(rows.filter((_, j) => j !== i))}><X aria-hidden size={16} /></button>
        </div>
      ))}
      <div>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => push([...rows, ["", ""]])}><Plus aria-hidden size={14} /> {addLabel}</button>
      </div>
    </div>
  );
}

/** Text with `{session.x}` places: a picker inserts the chosen name at the cursor. `multiline` = a textarea. */
export function TemplateField({ id, label, note, value, onChange, names, multiline }: {
  id: string; label: string; note?: string; value: string; onChange: (v: string) => void; names: readonly string[]; multiline?: boolean;
}) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const put = (name: string) => {
    if (!name) return;
    const el = ref.current;
    const at = el?.selectionStart ?? undefined;
    const r = insertName(value, name, at ?? undefined);
    onChange(r.text);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(r.cursor, r.cursor); });
  };
  const common = { id, ref, value, autoComplete: "off", "aria-describedby": note ? `${id}-n` : undefined, onChange: (e: { target: { value: string } }) => onChange(e.target.value) };
  return (
    <div className="wf-section">
      <div className="field">
        <label htmlFor={id}>{label}</label>
        {multiline ? <textarea className="wf-text input" rows={5} {...common} /> : <input className="input wf-text" {...common} />}
        {note && <p id={`${id}-n`} className="note">{note}</p>}
      </div>
      <div className="field">
        <label htmlFor={`${id}-ins`}>{T.insertName}</label>
        <select id={`${id}-ins`} className="select wf-select" value="" onChange={(e) => put(e.target.value)} disabled={names.length === 0}>
          <option value="">{names.length ? T.insertPick : T.noNames}</option>
          {names.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </div>
    </div>
  );
}

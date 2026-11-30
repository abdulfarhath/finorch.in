"use client";

import { useState, type FormEvent } from "react";
import { SETTINGS_TERMS as T } from "@orchesh/shared";
import { fieldErrors } from "@/components/ui/field";
import { zApiKeyForm } from "@/lib/settings";
import { addApiKey, removeApiKey, testApiKeyById, type KeyResult } from "./keys-actions";

export type KeyRow = { id: string; label: string; last4: string; status: string };

const STATUS_CLASS: Record<string, string> = { active: "readout live", spare: "readout", invalid: "readout err" };

/** API keys table (SettingsKeys.html): add, test, remove. The browser only ever sees the label and the last 4 characters. */
export function KeysPanel({ keys }: { keys: KeyRow[] }) {
  const [adding, setAdding] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<KeyResult | null>(null);
  const [busy, setBusy] = useState("");
  const [confirm, setConfirm] = useState("");
  const full = keys.length >= 2;

  async function run(tag: string, fn: () => Promise<KeyResult>): Promise<boolean> {
    setResult(null);
    setBusy(tag);
    try {
      const res = await fn();
      setResult(res);
      setErrors(res.fields ?? {});
      return res.ok;
    } catch {
      setResult({ ok: false, message: "Something went wrong. Try again." });
      return false;
    } finally {
      setBusy("");
    }
  }

  async function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const parsed = zApiKeyForm.safeParse({ label: fd.get("label"), apiKey: fd.get("apiKey") });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    if (await run("add", () => addApiKey(parsed.data))) {
      form.reset();
      setAdding(false);
    }
  }

  return (
    <section className="panel" id="api-key" aria-labelledby="keys-h">
      <div className="section-head">
        <h2 id="keys-h">{T.sections.key}</h2>
        {!full && !adding && (
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setAdding(true)}>{T.addKey}</button>
        )}
      </div>

      <div role="status" aria-live="polite" className={result?.ok ? "note" : "errline"}>{result?.message}</div>

      {keys.length === 0 ? (
        <p className="note">{T.emptyKeys}</p>
      ) : (
        <div className="well tablebox">
          <table>
            <thead>
              <tr>
                <th scope="col">{T.cols.label}</th>
                <th scope="col">{T.cols.provider}</th>
                <th scope="col">{T.cols.key}</th>
                <th scope="col">{T.cols.status}</th>
                <th scope="col"><span className="sr-only">{T.cols.action}</span></th>
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id}>
                  <th scope="row">{k.label}</th>
                  <td className="readout">anthropic</td>
                  <td className="readout" aria-label={T.keyEnds(k.last4)}>sk-…{k.last4}</td>
                  <td className={STATUS_CLASS[k.status] ?? "readout"}>{T.status[k.status as keyof typeof T.status] ?? k.status}</td>
                  <td className="act">
                    {confirm === k.id ? (
                      <span role="group" aria-label={T.removeAsk(k.label)}>
                        <button type="button" className="btn btn--primary btn--sm" disabled={!!busy} autoFocus
                          onClick={() => run("remove", () => removeApiKey(k.id)).then(() => setConfirm(""))}>
                          {T.removeYes}
                        </button>{" "}
                        <button type="button" className="btn btn--secondary btn--sm" onClick={() => setConfirm("")}>{T.cancel}</button>
                      </span>
                    ) : (
                      <>
                        <button type="button" className="btn btn--secondary btn--sm" disabled={!!busy}
                          aria-label={`${T.test} ${k.label}`} onClick={() => run(`test${k.id}`, () => testApiKeyById(k.id))}>
                          {busy === `test${k.id}` ? T.testing : T.test}
                        </button>{" "}
                        <button type="button" className="btn btn--secondary btn--sm" disabled={!!busy}
                          aria-label={`${T.remove} ${k.label}`} onClick={() => setConfirm(k.id)}>
                          {T.remove}
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {confirm && <p className="note">{T.removeAsk(keys.find((k) => k.id === confirm)?.label ?? "")}</p>}

      {adding && (
        <form onSubmit={onAdd} noValidate className="well card" aria-labelledby="newkey-h">
          <h3 id="newkey-h" className="row-title">{T.newKeyHeading}</h3>
          <p className="note">{T.newKeyHelp} {keys.length === 0 ? T.newKeyMain : T.newKeySpare}</p>
          <div className="formrow">
            <div className="field">
              <label htmlFor="key-label">{T.labelField}</label>
              <input id="key-label" name="label" className="input" maxLength={60} required autoComplete="off"
                aria-invalid={errors.label ? true : undefined} aria-describedby={errors.label ? "key-label-e" : undefined} />
              {errors.label && <p id="key-label-e" className="errline">{errors.label}</p>}
            </div>
            <div className="field">
              <label htmlFor="key-value">{T.keyField}</label>
              <input id="key-value" name="apiKey" type="password" className="input" autoComplete="off" spellCheck={false} required
                aria-invalid={errors.apiKey ? true : undefined} aria-describedby={errors.apiKey ? "key-value-e" : "key-value-h"} />
              {errors.apiKey ? <p id="key-value-e" className="errline">{errors.apiKey}</p> : <p id="key-value-h" className="note">{T.keyHint}</p>}
            </div>
          </div>
          <div className="btns">
            <button type="submit" className="btn btn--primary" disabled={!!busy}>{busy === "add" ? T.saving : T.save}</button>
            <button type="button" className="btn btn--secondary" onClick={() => { setAdding(false); setErrors({}); }}>{T.cancel}</button>
          </div>
        </form>
      )}
    </section>
  );
}

"use client";

import { useState, type FormEvent } from "react";
import { AI_PROVIDER_LABEL, AI_PROVIDERS, needsBaseUrl, needsModels, SETTINGS_TERMS as T, type AiProvider } from "@orchesh/shared";
import { fieldErrors } from "@/components/ui/field";
import { zApiKeyForm } from "@/lib/settings";
import { addApiKey, removeApiKey, setActiveProvider, testApiKeyById, type KeyResult } from "./keys-actions";

/** What the browser gets of a key: never the key, only its last 4 characters (and the non-secret provider settings). */
export type KeyRow = { id: string; label: string; last4: string; status: string; provider: AiProvider; modelSmall: string | null; modelLarge: string | null };

const STATUS_CLASS: Record<string, string> = { active: "readout live", spare: "readout", invalid: "readout err" };

/**
 * API keys (SettingsKeys.html; D-provider1): pick a provider, paste its key, save (tested first), test, remove, and the
 * active provider every AI call uses. Anthropic is the default and the recommended one.
 */
export function KeysPanel({ keys, active }: { keys: KeyRow[]; active: AiProvider }) {
  const [adding, setAdding] = useState(false);
  const [provider, setProvider] = useState<AiProvider>("anthropic");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<KeyResult | null>(null);
  const [busy, setBusy] = useState("");
  const [confirm, setConfirm] = useState("");
  const usable = AI_PROVIDERS.filter((p) => keys.some((k) => k.provider === p && k.status === "active"));
  const [choice, setChoice] = useState<AiProvider>(active);
  const anthropicKeys = keys.filter((k) => k.provider === "anthropic");
  const has = (p: AiProvider) => keys.some((k) => k.provider === p);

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
    const raw = {
      provider, label: fd.get("label"), apiKey: fd.get("apiKey"),
      ...(needsBaseUrl(provider) ? { baseUrl: fd.get("baseUrl") } : {}),
      ...(needsModels(provider) ? { modelSmall: fd.get("modelSmall"), modelLarge: fd.get("modelLarge") } : {}),
    };
    const parsed = zApiKeyForm.safeParse(raw);
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    if (await run("add", () => addApiKey(raw))) {
      form.reset();
      setAdding(false);
      setProvider("anthropic");
    }
  }

  const field = (id: string, name: string, label: string, hint: string, extra: Record<string, unknown> = {}) => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} name={name} className="input" autoComplete="off" spellCheck={false} required {...extra}
        aria-invalid={errors[name] ? true : undefined} aria-describedby={errors[name] ? `${id}-e` : `${id}-h`} />
      {errors[name] ? <p id={`${id}-e`} className="errline">{errors[name]}</p> : <p id={`${id}-h`} className="note">{hint}</p>}
    </div>
  );

  return (
    <section className="panel" id="api-key" aria-labelledby="keys-h">
      <div className="section-head">
        <h2 id="keys-h">{T.sections.key}</h2>
        {!adding && (
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setAdding(true)}>{T.addKey}</button>
        )}
      </div>

      <div role="status" aria-live="polite" className={result?.ok ? "note" : "errline"}>{result?.message}</div>
      {active !== "anthropic" && keys.length > 0 && <p className="provider-warn">{T.otherProviderWarning}</p>}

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
                  <td>
                    {AI_PROVIDER_LABEL[k.provider]}
                    {k.provider === active && k.status === "active" && <> <span className="readout live">{T.activeBadge}</span></>}
                    {needsModels(k.provider) && k.modelSmall && <><br /><span className="note">{k.modelSmall} · {k.modelLarge}</span></>}
                  </td>
                  <td className="readout" aria-label={T.keyEnds(k.last4)}>{T.keyMask(k.last4)}</td>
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

      {usable.length > 1 && (
        <form className="well card" aria-labelledby="active-h"
          onSubmit={(e) => { e.preventDefault(); void run("active", () => setActiveProvider(choice)); }}>
          <h3 id="active-h" className="row-title">{T.activeHeading}</h3>
          <p className="note">{T.activeHelp}</p>
          <div className="formrow">
            <div className="field">
              <label htmlFor="active-provider" className="sr-only">{T.activeHeading}</label>
              <select id="active-provider" className="input" value={choice} onChange={(e) => setChoice(e.target.value as AiProvider)}>
                {usable.map((p) => (
                  <option key={p} value={p}>{AI_PROVIDER_LABEL[p]}{p === "anthropic" ? ` (${T.recommended})` : ""}</option>
                ))}
              </select>
            </div>
          </div>
          {choice !== "anthropic" && <p className="provider-warn">{T.otherProviderWarning}</p>}
          <div className="btns">
            <button type="submit" className="btn btn--secondary" disabled={!!busy || choice === active}>{T.activeSave}</button>
          </div>
        </form>
      )}

      {adding && (
        <form onSubmit={onAdd} noValidate className="well card" aria-labelledby="newkey-h">
          <h3 id="newkey-h" className="row-title">{T.newKeyHeading}</h3>
          <p className="note">
            {T.newKeyHelp}{" "}
            {provider === "anthropic" ? (anthropicKeys.length === 0 ? T.newKeyMain : T.newKeySpare) : has(provider) ? T.newKeyReplaces(AI_PROVIDER_LABEL[provider]) : ""}
          </p>
          <div className="field">
            <span id="key-provider-l">{T.providerField}</span>
            <div className="seg seg--wrap" role="group" aria-labelledby="key-provider-l">
              {AI_PROVIDERS.map((p) => (
                <button key={p} type="button" aria-pressed={provider === p} onClick={() => { setProvider(p); setErrors({}); }}>
                  {AI_PROVIDER_LABEL[p]}{p === "anthropic" ? ` (${T.recommended})` : ""}
                </button>
              ))}
            </div>
            {provider !== "anthropic" && <p className="provider-warn">{T.otherProviderWarning}</p>}
          </div>
          <div className="formrow">
            {field("key-label", "label", T.labelField, T.labelHint, { maxLength: 60 })}
            {field("key-value", "apiKey", T.keyField, T.keyHints[provider] ?? T.keyHint, { type: "password" })}
          </div>
          {needsBaseUrl(provider) && (
            <div className="formrow">
              {field("key-base-url", "baseUrl", T.baseUrlField, T.baseUrlHint, { type: "url", inputMode: "url", placeholder: "https://" })}
            </div>
          )}
          {needsModels(provider) && (
            <div className="formrow">
              {field("key-model-small", "modelSmall", T.modelSmallField, T.modelHint, { placeholder: T.modelPlaceholder, maxLength: 200 })}
              {field("key-model-large", "modelLarge", T.modelLargeField, T.modelHint, { placeholder: T.modelPlaceholder, maxLength: 200 })}
            </div>
          )}
          <div className="btns">
            <button type="submit" className="btn btn--primary" disabled={!!busy}>{busy === "add" ? T.saving : T.save}</button>
            <button type="button" className="btn btn--secondary" onClick={() => { setAdding(false); setErrors({}); setProvider("anthropic"); }}>{T.cancel}</button>
          </div>
        </form>
      )}
    </section>
  );
}

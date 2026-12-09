"use client";

import { useState, type FormEvent } from "react";
import { API_TERMS as T } from "@orchesh/shared";
import { addWebhookAction, createKeyAction, removeWebhookAction, revokeKeyAction, type ApiActionResult } from "./actions";

const SCOPES = ["skills:read", "runs:read", "runs:write", "files:read", "workflows:run"] as const;

type KeyRow = { id: string; name: string; prefix: string; scopes: string[]; lastUsedAt: string | null; revoked: boolean };
type HookRow = { id: string; url: string };

/** A value shown once with a copy button (a new key or a signing secret). */
function Once({ label, value, onDone }: { label: string; value: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="well card" role="status">
      <p className="note">{label}</p>
      <p><code className="readout" style={{ wordBreak: "break-all" }}>{value}</code></p>
      <div className="btns">
        <button type="button" className="btn btn--secondary btn--sm"
          onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => undefined)}>{copied ? T.copied : T.copy}</button>
        <button type="button" className="btn btn--primary btn--sm" onClick={onDone}>{T.done}</button>
      </div>
    </div>
  );
}

/** #15: Settings › API. One main button per block (TASTE.md); the key and the secret are shown once. */
export function ApiPanel({ keys, hooks }: { keys: KeyRow[]; hooks: HookRow[] }) {
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [shown, setShown] = useState<{ label: string; value: string } | null>(null);
  const [confirm, setConfirm] = useState("");

  async function run(tag: string, fn: () => Promise<ApiActionResult>): Promise<ApiActionResult | null> {
    setBusy(tag);
    setMsg("");
    try {
      const r = await fn();
      if (!r.ok) setMsg(r.message);
      return r;
    } catch {
      setMsg(T.failed);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function onCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const r = await run("create", () => createKeyAction({ name: String(fd.get("name") ?? ""), scopes: fd.getAll("scope").map(String) }));
    if (r?.ok && r.key) {
      setShown({ label: T.shownOnce, value: r.key });
      setAdding(false);
    }
  }

  async function onHook(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const r = await run("hook", () => addWebhookAction(String(new FormData(form).get("url") ?? "")));
    if (r?.ok && r.secret) {
      setShown({ label: T.secretOnce, value: r.secret });
      form.reset();
    }
  }

  return (
    <>
      <section className="panel" aria-labelledby="apikeys-h">
        <div className="section-head">
          <h2 id="apikeys-h">{T.keysHeading}</h2>
          {!adding && <button type="button" className="btn btn--secondary btn--sm" onClick={() => setAdding(true)}>{T.newKey}</button>}
        </div>
        <p className="note">{T.intro} <a href="/api/v1/openapi.json">{T.docs}</a></p>
        <div role="status" aria-live="polite" className="errline">{msg}</div>
        {shown && <Once label={shown.label} value={shown.value} onDone={() => setShown(null)} />}

        {adding && (
          <form onSubmit={onCreate} className="well card" aria-labelledby="newapikey-h">
            <h3 id="newapikey-h" className="row-title">{T.newKey}</h3>
            <div className="field">
              <label htmlFor="apikey-name">{T.keyName}</label>
              <input id="apikey-name" name="name" className="input" maxLength={60} required autoComplete="off" />
            </div>
            <fieldset className="field">
              <legend>{T.scopes}</legend>
              {SCOPES.map((s) => (
                <label key={s} style={{ display: "block" }}>
                  <input type="checkbox" name="scope" value={s} defaultChecked={s !== "workflows:run"} /> {T.scopeWords[s]}
                </label>
              ))}
            </fieldset>
            <div className="btns">
              <button type="submit" className="btn btn--primary" disabled={!!busy}>{busy === "create" ? T.creating : T.create}</button>
              <button type="button" className="btn btn--secondary" onClick={() => setAdding(false)}>{T.cancel}</button>
            </div>
          </form>
        )}

        {keys.length === 0 ? <p className="note">{T.noKeys}</p> : (
          <div className="well tablebox">
            <table>
              <thead>
                <tr>
                  <th scope="col">{T.cols.name}</th><th scope="col">{T.cols.key}</th><th scope="col">{T.cols.scopes}</th>
                  <th scope="col">{T.cols.lastUsed}</th><th scope="col"><span className="sr-only">{T.cols.action}</span></th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.id}>
                    <th scope="row">{k.name}</th>
                    <td className="readout">fo_{k.prefix}_…</td>
                    <td>{k.scopes.map((s) => T.scopeWords[s] ?? s).join(", ")}</td>
                    <td className="readout">{k.revoked ? T.revoked : k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : T.never}</td>
                    <td className="act">
                      {k.revoked ? null : confirm === k.id ? (
                        <span role="group" aria-label={T.revokeAsk(k.name)}>
                          <button type="button" className="btn btn--primary btn--sm" disabled={!!busy} autoFocus
                            onClick={() => void run("revoke", () => revokeKeyAction(k.id)).then(() => setConfirm(""))}>{T.revokeYes}</button>{" "}
                          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setConfirm("")}>{T.cancel}</button>
                        </span>
                      ) : (
                        <button type="button" className="btn btn--secondary btn--sm" disabled={!!busy} aria-label={`${T.revoke} ${k.name}`} onClick={() => setConfirm(k.id)}>{T.revoke}</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {confirm && <p className="note">{T.revokeAsk(keys.find((k) => k.id === confirm)?.name ?? "")}</p>}
      </section>

      <section className="panel" aria-labelledby="hooks-h">
        <div className="section-head"><h2 id="hooks-h">{T.webhooksHeading}</h2></div>
        <p className="note">{T.webhookHelp}</p>
        <form onSubmit={onHook} className="formrow">
          <div className="field">
            <label htmlFor="hook-url">{T.webhookUrl}</label>
            <input id="hook-url" name="url" type="url" inputMode="url" className="input" required placeholder="https://" pattern="https://.*" maxLength={2048} autoComplete="off" />
          </div>
          <div className="btns"><button type="submit" className="btn btn--secondary" disabled={!!busy}>{T.addWebhook}</button></div>
        </form>
        {hooks.length === 0 ? <p className="note">{T.noWebhooks}</p> : (
          <ul className="well">
            {hooks.map((h) => (
              <li key={h.id} className="formrow">
                <span className="readout" style={{ wordBreak: "break-all" }}>{h.url}</span>{" "}
                <button type="button" className="btn btn--secondary btn--sm" disabled={!!busy} aria-label={`${T.remove} ${h.url}`}
                  onClick={() => void run("rmhook", () => removeWebhookAction(h.id))}>{T.remove}</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

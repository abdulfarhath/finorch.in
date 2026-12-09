"use client";

import { useState } from "react";
import { PWMGR_TERMS as T } from "@orchesh/shared";
import { connectPasswordManager, disconnectPasswordManager, saveLoginSource, testPasswordManager } from "./pwmgr-actions";

export type PmField = { key: string; label: string; secret: boolean; optional?: boolean; placeholder?: string };
export type PmRow = { provider: string; name: string; status: "connected" | "error" | "none"; label: string | null; fields: readonly PmField[] };
type Said = { provider: string; text: string; bad: boolean };
type WhyKey = keyof typeof T.why;

const statusWord = (s: PmRow["status"]) => (s === "connected" ? T.connected : s === "error" ? T.broken : T.notConnected);
const whyText = (why: string) => (why in T.why ? T.why[why as WhyKey] : T.why.bad_input);

/** Feature #12: Settings › Security › Password managers. No secret ever comes in as a prop; a typed token lives only until submit. */
export function PasswordManagers({ sources, loginSource }: { sources: readonly PmRow[]; loginSource: "vault" | "password_manager" }) {
  const [pending, setPending] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const [values, setValues] = useState<Record<string, Record<string, string>>>({});
  const [wins, setWins] = useState(loginSource);

  async function run(provider: string, job: () => Promise<{ ok: boolean; why?: string }>, okText: string) {
    setSaid(null);
    setPending(true);
    try {
      const r = await job();
      setSaid({ provider, text: r.ok ? okText : whyText(r.why ?? "bad_input"), bad: !r.ok });
    } catch {
      setSaid({ provider, text: T.why.unreachable, bad: true });
    } finally {
      setValues((v) => ({ ...v, [provider]: {} })); // the typed token leaves the page state at once, success or not
      setPending(false);
    }
  }

  async function chooseWins(want: "vault" | "password_manager") {
    const before = wins;
    setWins(want);
    setSaid(null);
    setPending(true);
    try {
      const r = await saveLoginSource(want);
      if (!r.ok) setWins(before);
      setSaid({ provider: "", text: r.ok ? T.saved : T.why.bad_input, bad: !r.ok });
    } catch {
      setWins(before);
      setSaid({ provider: "", text: T.why.unreachable, bad: true });
    } finally {
      setPending(false);
    }
  }

  const line = (provider: string) =>
    said && said.provider === provider && <p className={said.bad ? "errline" : "note"} role="status">{said.text}</p>;

  return (
    <section className="panel" id="password-managers" aria-labelledby="pwmgr-h">
      <div className="section-head"><h2 id="pwmgr-h">{T.heading}</h2></div>
      <p className="note">{T.help}</p>
      {sources.map((s) => {
        const on = s.status !== "none";
        return (
          <div className="well card" key={s.provider}>
            <div className="section-head">
              <h3 className="row-title">{s.name}</h3>
              <span className={`tpl-state readout ${s.status === "connected" ? "live" : "wait"}`}>{statusWord(s.status)}</span>
            </div>
            {s.label && <p className="note">{s.label}</p>}
            {on ? (
              <div className="btns">
                <button type="button" className="btn btn--secondary" disabled={pending} onClick={() => void run(s.provider, () => testPasswordManager(s.provider), T.testOk)}>{T.test}</button>{" "}
                <button type="button" className="btn btn--secondary" disabled={pending} onClick={() => void run(s.provider, () => disconnectPasswordManager(s.provider), T.disconnected)}>{T.disconnect}</button>
              </div>
            ) : (
              <form className="form-col form-col--tight" onSubmit={(e) => { e.preventDefault(); void run(s.provider, () => connectPasswordManager(s.provider, values[s.provider] ?? {}), T.saved); }}>
                {s.fields.map((f) => {
                  const id = `pm-${s.provider}-${f.key}`;
                  return (
                    <div className="field" key={f.key}>
                      <label htmlFor={id}>{f.label}</label>
                      <input id={id} className="input" name={f.key} type={f.secret ? "password" : "text"} autoComplete="off" spellCheck={false}
                        required={!f.optional} placeholder={f.placeholder} disabled={pending}
                        value={values[s.provider]?.[f.key] ?? ""}
                        onChange={(e) => { const val = e.target.value; setValues((v) => ({ ...v, [s.provider]: { ...v[s.provider], [f.key]: val } })); }} />
                    </div>
                  );
                })}
                <div className="btns"><button type="submit" className="btn btn--primary" disabled={pending}>{T.connect}</button></div>
              </form>
            )}
            {line(s.provider)}
          </div>
        );
      })}
      <fieldset className="well card" aria-describedby="pwmgr-wins-help" disabled={pending}>
        <legend>{T.winsHeading}</legend>
        <label className="tpl-fine">
          <input type="radio" name="pwmgr-wins" checked={wins === "vault"} onChange={() => void chooseWins("vault")} /> {T.winsVault}
        </label>
        <br />
        <label className="tpl-fine">
          <input type="radio" name="pwmgr-wins" checked={wins === "password_manager"} onChange={() => void chooseWins("password_manager")} /> {T.winsPm}
        </label>
        <p className="note" id="pwmgr-wins-help">{T.winsHelp}</p>
        {line("")}
      </fieldset>
    </section>
  );
}

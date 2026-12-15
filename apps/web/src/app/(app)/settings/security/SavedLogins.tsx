"use client";

import { useState } from "react";
import { SAVED_LOGIN_TERMS as T } from "@orchesh/shared";
import { forgetLogin, saveLogin } from "./saved-logins-actions";

export type SavedLoginRow = { host: string; username: string | null };

/**
 * D-stop: Settings › Security › Saved logins. Site host, user name and a write-only password: the password box is cleared after every
 * save, success or not, and is never filled from the server. The list shows the host and the user name only, with Delete.
 */
export function SavedLogins({ rows }: { rows: SavedLoginRow[] }) {
  const [host, setHost] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [said, setSaid] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setSaid(null);
    try {
      const r = await saveLogin({ host, username, password });
      setSaid(r.message);
      if (r.ok) { setHost(""); setUsername(""); }
    } catch {
      setSaid(T.failed);
    } finally {
      setPassword("");
      setPending(false);
    }
  }

  async function forget(h: string) {
    setPending(true);
    setSaid(null);
    try {
      setSaid((await forgetLogin(h)).message);
    } catch {
      setSaid(T.failed);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel" id="saved-logins" aria-labelledby="saved-logins-h">
      <div className="section-head"><h2 id="saved-logins-h">{T.heading}</h2></div>
      <div className="well card">
        <p className="note">{T.help}</p>
        {rows.length === 0 ? <p className="note">{T.none}</p> : (
          <ul className="tpl-list">
            {rows.map((r) => (
              <li key={r.host}>
                <span>{r.host}</span>{" · "}<span>{r.username ?? T.noUser}</span>{" "}
                <button type="button" className="btn" disabled={pending} onClick={() => void forget(r.host)} aria-label={`${T.delete} ${r.host}`}>{T.delete}</button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={(e) => void save(e)}>
          <label htmlFor="sl-host">{T.host}</label>
          <input id="sl-host" type="text" autoComplete="off" value={host} onChange={(e) => setHost(e.target.value)} disabled={pending} />
          <label htmlFor="sl-user">{T.username}</label>
          <input id="sl-user" type="text" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} disabled={pending} />
          <label htmlFor="sl-pass">{T.password}</label>
          <input id="sl-pass" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={pending} />
          <button type="submit" className="btn" disabled={pending}>{T.save}</button>
        </form>
        {said && <p className="note" role="status">{said}</p>}
      </div>
    </section>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { HTTP_ALLOWLIST_TERMS as T } from "@orchesh/shared";

/** The list with [remove] per row and one add field. Calls /api/http-allowlist, then refreshes the page. */
export function HttpAllowlistControls({ hosts }: { hosts: string[] }) {
  const router = useRouter();
  const [said, setSaid] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function call(method: "POST" | "DELETE", host: string): Promise<boolean> {
    setPending(true);
    setSaid("");
    setError("");
    try {
      const res = await fetch("/api/http-allowlist", { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ host }) });
      const j = (await res.json().catch(() => ({}))) as { host?: string };
      if (!res.ok) { setError(res.status === 400 ? T.bad : T.failed); return false; }
      setSaid(method === "POST" ? T.added(j.host ?? host) : T.removed(host));
      router.refresh();
      return true;
    } catch {
      setError(T.failed);
      return false;
    } finally {
      setPending(false);
    }
  }

  function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const host = String(new FormData(form).get("host") ?? "").trim();
    if (host) void call("POST", host).then((ok) => ok && form.reset());
  }

  return (
    <div className="well card">
      {hosts.length === 0 ? <p className="note">{T.empty}</p> : (
        <ul className="list">
          {hosts.map((h) => (
            <li key={h} className="line">
              <span className="row-title">{h}</span>
              <button type="button" className="btn quiet" disabled={pending} onClick={() => void call("DELETE", h)} aria-label={`${T.remove} ${h}`}>{T.remove}</button>
            </li>
          ))}
        </ul>
      )}
      <div role="status" aria-live="polite" className="note">{said}</div>
      <div role="alert" className="errline">{error}</div>
      <form onSubmit={onAdd} noValidate className="formrow">
        <div className="field">
          <label htmlFor="http-host">{T.label}</label>
          <input id="http-host" name="host" className="input" placeholder={T.placeholder} autoComplete="off" spellCheck={false} required />
        </div>
        <button type="submit" className="btn" disabled={pending}>{T.add}</button>
      </form>
    </div>
  );
}

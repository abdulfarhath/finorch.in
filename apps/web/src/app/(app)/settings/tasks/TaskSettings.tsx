"use client";

/** D-cloudrun6: Settings › Tasks. Each change is saved at once; the words say what each choice does. */
import { useId, useState } from "react";
import { SHELL_TERMS, TASK_SETTINGS_TERMS as T } from "@orchesh/shared";
import { saveDefaultWhere, saveKeepSignedIn } from "./actions";

type W = "ask" | "local" | "server";
const CHOICES: { v: W; label: string }[] = [{ v: "ask", label: T.ask }, { v: "local", label: T.myChrome }, { v: "server", label: T.live }];

export function TaskSettings({ initialWhere, initialSites }: { initialWhere: W; initialSites: string[] }) {
  const id = useId();
  const [where, setWhere] = useState<W>(initialWhere);
  const [sites, setSites] = useState(initialSites);
  const [site, setSite] = useState("");
  const [said, setSaid] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function pick(w: W) {
    const was = where;
    setWhere(w);
    setPending(true);
    setSaid(null);
    const r = await saveDefaultWhere(w).catch(() => ({ ok: false }));
    if (!r.ok) setWhere(was);
    setSaid(r.ok ? T.saved : T.failed);
    setPending(false);
  }

  async function keep(raw: string, on: boolean) {
    setPending(true);
    setSaid(null);
    const r = await saveKeepSignedIn({ site: raw, on }).catch(() => ({ ok: false, error: undefined, site: undefined }));
    if (r.ok && r.site) {
      setSites((now) => (on ? [...new Set([...now, r.site!])] : now.filter((s) => s !== r.site)));
      if (on) setSite("");
    }
    setSaid(r.ok ? T.saved : r.error === "bad_site" ? T.badSite : r.error === "too_many" ? T.tooMany : T.failed);
    setPending(false);
  }

  return (
    <section className="panel" id="tasks" aria-labelledby={`${id}-h`}>
      <div className="section-head"><h2 id={`${id}-h`}>{SHELL_TERMS.settings.sections.tasks}</h2></div>
      <div className="well card">
        <fieldset disabled={pending}>
          <legend>{T.whereHeading}</legend>
          <p className="note">{T.whereHelp}</p>
          {CHOICES.map((c) => (
            <label key={c.v} className="radio-row">
              <input type="radio" name={`${id}-where`} value={c.v} checked={where === c.v} onChange={() => void pick(c.v)} /> {c.label}
            </label>
          ))}
        </fieldset>
      </div>
      <div className="well card">
        <h3>{T.keepHeading}</h3>
        <p className="note">{T.keepHelp}</p>
        {sites.length === 0 ? <p className="note">{T.keepNone}</p> : (
          <ul className="plain-list">
            {sites.map((s) => (
              <li key={s}>
                {s} <button type="button" className="btn btn--sm btn--ghost" disabled={pending} onClick={() => void keep(s, false)}>{T.keepRemove}</button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={(e) => { e.preventDefault(); if (site.trim()) void keep(site, true); }}>
          <label htmlFor={`${id}-site`}>{T.keepSite}</label>{" "}
          <input id={`${id}-site`} className="input" value={site} maxLength={300} onChange={(e) => setSite(e.target.value)} placeholder="example.com" autoComplete="off" />{" "}
          <button type="submit" className="btn btn--sm" disabled={pending || !site.trim()}>{T.keepAdd}</button>
        </form>
      </div>
      {said && <p className="note" role="status">{said}</p>}
    </section>
  );
}

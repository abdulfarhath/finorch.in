"use client";

import { useId, useState, useTransition } from "react";
import { CONNECTOR_GROUPS, CONNECTOR_TERMS as T, CONNECTORS, canNotify, type Connector } from "@orchesh/shared";
import { toggleConnectorInterest } from "./actions";

/** Connectors whose name, line or group words hold every word of the search (case and spaces ignored). */
export function matchConnectors(list: readonly Connector[], q: string): Connector[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...list];
  return list.filter((x) => {
    const hay = `${x.name} ${x.how} ${CONNECTOR_GROUPS.find((g) => g.id === x.group)?.name ?? ""} ${T.state[x.state]}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Up to 2 letters for the mark: first letters of the first two words of the name. */
export const markOf = (name: string) => name.split(/[\s-]+/).slice(0, 2).map((w) => w[0] ?? "").join("").toUpperCase();

/** The search box and the cards, grouped. One button per card at most ("notify me"); the state is a word, not only a colour. */
export function ConnectorsView({ interested }: { interested: string[] }) {
  const [q, setQ] = useState("");
  const [on, setOn] = useState(() => new Set(interested));
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const searchId = useId();
  const shown = matchConnectors(CONNECTORS, q);

  const toggle = (x: Connector) => {
    setErr("");
    start(async () => {
      const r = await toggleConnectorInterest(x.id);
      if ("error" in r) return setErr(T.notifyFailed);
      setOn((s) => {
        const n = new Set(s);
        if (r.on) n.add(x.id);
        else n.delete(x.id);
        return n;
      });
    });
  };

  return (
    <div className="conn">
      <label htmlFor={searchId} className="sr-only">{T.search}</label>
      <input id={searchId} className="input conn-search" type="search" placeholder={T.search} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      <p role="status" className={err ? "small conn-err" : "sr-only"}>{err}</p>
      {shown.length === 0 && <p className="note">{T.noMatch}</p>}
      {CONNECTOR_GROUPS.map((g) => {
        const items = shown.filter((x) => x.group === g.id);
        if (!items.length) return null;
        return (
          <section key={g.id} className="conn-group" aria-labelledby={`conn-${g.id}`}>
            <h2 id={`conn-${g.id}`} className="conn-group-name">{g.name}</h2>
            <ul className="conn-grid">
              {items.map((x) => {
                const asked = on.has(x.id);
                return (
                  <li key={x.id} className="conn-card well" data-state={x.state}>
                    <span className="conn-mark" aria-hidden="true">{markOf(x.name)}</span>
                    <span className="conn-text">
                      <span className="conn-name">{x.name}</span>
                      <span className="small muted">{x.how}</span>
                      <span className={`conn-chip is-${x.state}`}>{T.state[x.state]}</span>
                    </span>
                    {canNotify(x) && (
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm conn-btn"
                        aria-pressed={asked}
                        aria-label={asked ? T.notifiedLabel(x.name) : T.notifyLabel(x.name)}
                        disabled={pending}
                        onClick={() => toggle(x)}
                      >
                        {asked ? <><span aria-hidden="true">✓ </span>{T.notified}</> : T.notify}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

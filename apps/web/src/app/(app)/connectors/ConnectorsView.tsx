"use client";

import { useId, useState, useTransition } from "react";
import { CONNECTOR_TERMS as T, CONNECTORS, type Connector } from "@orchesh/shared";
import { toggleConnectorInterest } from "./actions";
import { ConnectorsGrid, matchConnectors } from "./ConnectorsGrid";

/** D-156: the search box and the cards; "notify me" goes to the server and the card shows the new state. */
export function ConnectorsView({ interested }: { interested: string[] }) {
  const [q, setQ] = useState("");
  const [on, setOn] = useState(() => new Set(interested));
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const searchId = useId();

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
      <ConnectorsGrid shown={matchConnectors(CONNECTORS, q)} on={on} pending={pending} onToggle={toggle} />
    </div>
  );
}

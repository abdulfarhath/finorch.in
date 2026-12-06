"use client";

import { useId, useState, useTransition } from "react";
import { CONNECTOR_TERMS as T, CONNECTORS, type Connector } from "@orchesh/shared";
import { disconnect, toggleConnectorInterest } from "./actions";
import { ConnectorsGrid, matchConnectors, type LinkState } from "./ConnectorsGrid";

/** D-156: the search box and the cards; "notify me" goes to the server and the card shows the new state. */
export function ConnectorsView({ interested, links = {}, notice = "" }: {
  interested: string[];
  /** C1 (D-conn1): link state per connector id. */
  links?: Record<string, LinkState>;
  /** C1: one line after a connect ("Gmail is connected.") or a failed one. */
  notice?: string;
}) {
  const [q, setQ] = useState("");
  const [linked, setLinked] = useState(links);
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

  const unlink = (x: Connector) => {
    setErr("");
    start(async () => {
      const r = await disconnect(x.id);
      if ("error" in r) return setErr(T.disconnectFailed);
      setLinked((m) => ({ ...m, [x.id]: { ready: m[x.id]?.ready ?? false } }));
    });
  };

  return (
    <div className="conn">
      {notice && <p role="status" className="small">{notice}</p>}
      <label htmlFor={searchId} className="sr-only">{T.search}</label>
      <input id={searchId} className="input conn-search" type="search" placeholder={T.search} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      <p role="status" className={err ? "small conn-err" : "sr-only"}>{err}</p>
      <ConnectorsGrid shown={matchConnectors(CONNECTORS, q)} on={on} pending={pending} onToggle={toggle} links={linked} onDisconnect={unlink} />
    </div>
  );
}

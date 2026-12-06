"use client";

import { useId, useState, useTransition } from "react";
import { CONNECTOR_TERMS as T, CONNECTORS, type Connector } from "@orchesh/shared";
import { connectTally, tallyConnectLine } from "@/lib/tally-link";
import { toggleConnectorInterest } from "./actions";
import { ConnectorsGrid, matchConnectors, type LinkState } from "./ConnectorsGrid";

/**
 * D-156: the search box and the cards; "notify me" goes to the server and the card shows the new state. C3a (D-157):
 * "connect" on TallyPrime asks the extension (permission window, then a test) and shows the answer in plain words.
 */
export function ConnectorsView({ interested, extensionId }: { interested: string[]; extensionId: string | null }) {
  const [q, setQ] = useState("");
  const [on, setOn] = useState(() => new Set(interested));
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const searchId = useId();
  const [links, setLinks] = useState<Record<string, LinkState>>({});

  // Only TallyPrime has a [connect] today (canConnect = state "local").
  const connect = (x: Connector) => {
    setLinks((l) => ({ ...l, [x.id]: { at: "working" } }));
    void connectTally(extensionId).then((r) => setLinks((l) => ({ ...l, [x.id]: { at: r.ok ? "ok" : "error", line: tallyConnectLine(r) } })));
  };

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
      <ConnectorsGrid shown={matchConnectors(CONNECTORS, q)} on={on} pending={pending} onToggle={toggle} links={links} onConnect={connect} />
    </div>
  );
}

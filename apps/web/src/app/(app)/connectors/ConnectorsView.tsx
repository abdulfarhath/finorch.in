"use client";

import { useId, useState, useTransition } from "react";
import { CONNECTOR_TERMS as T, CONNECTORS, type Connector } from "@orchesh/shared";
import { connectTally, tallyConnectLine } from "@/lib/tally-link";
import { disconnect } from "./actions";
import { ConnectorsGrid, matchConnectors, type LinkState, type LocalLink } from "./ConnectorsGrid";
import { McpPanel } from "./McpPanel";
import type { McpServerView } from "./McpServers";

/**
 * D-156, D-169: the search box and the cards (app accounts only; one control per card). C3a (D-157):
 * "connect" on TallyPrime asks the extension (permission window, then a test) and shows the answer in plain words.
 * C1 (D-conn1): OAuth apps show [connect] (a link to /api/connect/<id>/start) or "connected as" + [disconnect].
 * C4 / D-169: the Custom MCP card's button opens the MCP form and servers inline under the Custom cards.
 */
export function ConnectorsView({ links = {}, notice = "", extensionId, mcpServers = [] }: {
  /** C1 (D-conn1): link state per connector id. */
  links?: Record<string, LinkState>;
  /** C1: one line after a connect ("Gmail is connected.") or a failed one. */
  notice?: string;
  /** C3a: the extension to ask for TallyPrime; null when not set. */
  extensionId: string | null;
  /** C4: the user's custom MCP servers (no token, no secret). */
  mcpServers?: McpServerView[];
}) {
  const [q, setQ] = useState("");
  const [linked, setLinked] = useState(links);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const searchId = useId();
  const [local, setLocal] = useState<Record<string, LocalLink>>({});
  const [mcpList, setMcpList] = useState(mcpServers);
  const [mcpOpen, setMcpOpen] = useState(false);

  // Only TallyPrime has a local [connect] today (canConnect = state "local").
  const connectLocal = (x: Connector) => {
    setLocal((l) => ({ ...l, [x.id]: { at: "working" } }));
    void connectTally(extensionId).then((r) => setLocal((l) => ({ ...l, [x.id]: { at: r.ok ? "ok" : "error", line: tallyConnectLine(r) } })));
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
      <ConnectorsGrid
        shown={matchConnectors(CONNECTORS, q)}
        pending={pending}
        links={linked}
        onDisconnect={unlink}
        local={local}
        onConnectLocal={connectLocal}
        mcp={{ count: mcpList.length, open: mcpOpen, onToggle: () => setMcpOpen((o) => !o) }}
        mcpPanel={<McpPanel list={mcpList} setList={setMcpList} onClose={() => setMcpOpen(false)} />}
      />
    </div>
  );
}

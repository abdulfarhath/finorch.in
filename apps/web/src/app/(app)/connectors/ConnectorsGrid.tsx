/** @jsxRuntime automatic */
import type { ReactNode } from "react";
import { CONNECTOR_GROUPS, CONNECTOR_TERMS as T, TALLY_TERMS as TT, canConnect, type Connector } from "@orchesh/shared";

/** C3a (D-157): the [connect] state of a card on this computer (TallyPrime): idle, pressed, connected, or not. */
export type LocalLink = { at: "idle" | "working" | "ok" | "error"; line?: string };

/** Connectors whose name, line or group name hold every word of the search (case and spaces ignored). */
export function matchConnectors(list: readonly Connector[], q: string): Connector[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...list];
  return list.filter((x) => {
    const hay = `${x.name} ${x.how} ${CONNECTOR_GROUPS.find((g) => g.id === x.group)?.name ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Up to 2 letters for the mark: first letters of the first two words of the name. */
export const markOf = (name: string) => name.split(/[\s-]+/).slice(0, 2).map((w) => w[0] ?? "").join("").toUpperCase();

/** C1 (D-conn1): a card's link state: connected (with the account label) or ready to connect (env set). */
export type LinkState = { connected?: { label: string | null; status: string }; ready?: boolean };

/**
 * D-169: the ONE control of a card, as in Claude's connectors page. A linked account: [disconnect]. An app this
 * server is set up for (client id and secret in env): [connect]. TallyPrime: its local [connect] / [test again]
 * (C3a). The Custom MCP card: one disclosure button that opens its form and servers inline (C4). Anything else: a
 * muted "not set up". Every card button is secondary (outline), as in Claude: the page's one
 * primary button is the MCP panel's [connect] (DR-PRIMARY).
 */
export type CardControl = "disconnect" | "connect" | "local" | "open" | "not-set-up";
export function cardControl(x: Connector, link: LinkState | undefined, local: boolean, mcp = false): CardControl {
  if (x.id === "mcp" && mcp) return "open";
  if (link?.connected) return "disconnect";
  if (link?.ready) return "connect";
  if (canConnect(x) && local) return "local";
  return "not-set-up";
}

/**
 * D-156, D-169: the cards, one grid per group. A card = letter, name, one line, one control (cardControl). No state
 * chips and no "notify me". No server imports: the page test renders it.
 */
/** D-169: the Custom MCP card's disclosure: how many servers are added, open or closed, and the toggle. */
export type McpCard = { count: number; open: boolean; onToggle: () => void };

export function ConnectorsGrid({ shown, pending, links = {}, onDisconnect, local = {}, onConnectLocal, mcp, mcpPanel }: {
  shown: readonly Connector[];
  pending: boolean;
  /** C1: link state per connector id (connected / ready). */
  links?: Readonly<Record<string, LinkState>>;
  onDisconnect?: (x: Connector) => void;
  /** C3a: [connect] state per app on this computer (canConnect); no button without onConnectLocal. */
  local?: Readonly<Record<string, LocalLink>>;
  onConnectLocal?: (x: Connector) => void;
  /** C4: the Custom MCP card's disclosure; its form (mcpPanel, id "conn-mcp") shows under the Custom cards when open. */
  mcp?: McpCard;
  mcpPanel?: ReactNode;
}) {
  if (shown.length === 0) return <p className="note">{T.noMatch}</p>;
  return (
    <>
      {CONNECTOR_GROUPS.map((g) => {
        const items = shown.filter((x) => x.group === g.id);
        if (!items.length) return null;
        return (
          <section key={g.id} className="conn-group" aria-labelledby={`conn-${g.id}`}>
            <h2 id={`conn-${g.id}`} className="conn-group-name">{g.name}</h2>
            <ul className="conn-grid">
              {items.map((x) => {
                const link = links[x.id];
                const linked = link?.connected;
                const control = cardControl(x, link, !!onConnectLocal, !!mcp);
                const near = control === "local" ? (local[x.id] ?? { at: "idle" }) : null;
                const live = near?.at === "ok";
                return (
                  <li key={x.id} className="conn-card well" data-id={x.id}>
                    <span className="conn-mark" aria-hidden="true">{markOf(x.name)}</span>
                    <span className="conn-text">
                      <span className="conn-name">{x.name}</span>
                      <span className="small muted">
                        {control === "open" && mcp && mcp.count > 0
                          ? T.mcpCount(mcp.count)
                          : linked
                            ? linked.status === "connected" ? (linked.label ? T.connectedAs(linked.label) : T.connectedNoLabel) : T.expired
                            : x.how}
                      </span>
                      {near && (
                        <span role="status" className={near.at === "idle" ? "sr-only" : near.at === "error" ? "small conn-err" : "small muted"}>{near.at === "working" ? TT.wait : near.line ?? ""}</span>
                      )}
                    </span>
                    {control === "disconnect" ? (
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm conn-btn"
                        aria-label={T.disconnectLabel(x.name)}
                        disabled={pending}
                        onClick={() => onDisconnect?.(x)}
                      >
                        {T.disconnect}
                      </button>
                    ) : control === "connect" ? (
                      <a className="btn btn--secondary btn--sm conn-btn" href={`/api/connect/${x.id}/start`} aria-label={T.connectLabel(x.name)}>{T.connect}</a>
                    ) : control === "open" && mcp ? (
                      <button type="button" id="conn-mcp-toggle" className="btn btn--secondary btn--sm conn-btn" aria-label={mcp.count > 0 ? T.mcpManageLabel : T.connectLabel(x.name)} aria-expanded={mcp.open} aria-controls="conn-mcp" onClick={mcp.onToggle}>
                        {mcp.count > 0 ? T.mcpManage : T.connect}
                      </button>
                    ) : control === "local" && near ? (
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm conn-btn"
                        aria-label={live ? TT.testAgainLabel : TT.connectLabel}
                        aria-busy={near.at === "working" || undefined}
                        disabled={near.at === "working"}
                        onClick={() => onConnectLocal?.(x)}
                      >
                        {near.at === "working" ? TT.working : live ? TT.testAgain : TT.connect}
                      </button>
                    ) : (
                      <span className="small muted conn-off">{T.notSetUp}</span>
                    )}
                  </li>
                );
              })}
            </ul>
            {mcp?.open && items.some((x) => x.id === "mcp") && mcpPanel}
          </section>
        );
      })}
    </>
  );
}

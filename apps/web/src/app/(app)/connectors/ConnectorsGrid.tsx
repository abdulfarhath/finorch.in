/** @jsxRuntime automatic */
import { CONNECTOR_GROUPS, CONNECTOR_TERMS as T, TALLY_TERMS as TT, canConnect, canNotify, type Connector } from "@orchesh/shared";

/** C3a (D-157): the [connect] state of a card on this computer (TallyPrime): idle, pressed, connected, or not. */
export type LocalLink = { at: "idle" | "working" | "ok" | "error"; line?: string };

/** Connectors whose name, line, group or state words hold every word of the search (case and spaces ignored). */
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

/** C1 (D-conn1): a card's link state: connected (with the account label) or ready to connect (env set). */
export type LinkState = { connected?: { label: string | null; status: string }; ready?: boolean };

/**
 * D-156: the cards, one grid per group. One button per card at most ("notify me", only where the connector does not
 * work yet; C3a: "connect" on an app on this computer; C1: "connect" / "disconnect" on an OAuth app); the state is a
 * word in a chip, not only a colour. No server imports: the page test renders it.
 */
export function ConnectorsGrid({ shown, on, pending, onToggle, links = {}, onDisconnect, local = {}, onConnectLocal }: {
  shown: readonly Connector[];
  on: ReadonlySet<string>;
  pending: boolean;
  onToggle: (x: Connector) => void;
  /** C1: link state per connector id (connected / ready). */
  links?: Readonly<Record<string, LinkState>>;
  onDisconnect?: (x: Connector) => void;
  /** C3a: [connect] state per app on this computer (canConnect); no button without onConnectLocal. */
  local?: Readonly<Record<string, LocalLink>>;
  onConnectLocal?: (x: Connector) => void;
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
                const asked = on.has(x.id);
                const link = links[x.id];
                const linked = link?.connected;
                const near = canConnect(x) ? (local[x.id] ?? { at: "idle" }) : null;
                const live = near?.at === "ok";
                const state = linked || live ? "connected" : x.state;
                return (
                  <li key={x.id} className="conn-card well" data-state={state}>
                    <span className="conn-mark" aria-hidden="true">{markOf(x.name)}</span>
                    <span className="conn-text">
                      <span className="conn-name">{x.name}</span>
                      <span className="small muted">
                        {linked
                          ? linked.status === "connected" ? (linked.label ? T.connectedAs(linked.label) : T.connectedNoLabel) : T.expired
                          : x.how}
                      </span>
                      <span className={`conn-chip is-${state}`}>{live && !linked ? TT.connected : state === "account" && !link?.ready ? T.notSetUp : T.state[state]}</span>
                      {near && !linked && <span role="status" className={near.at === "error" ? "small conn-err" : "small muted"}>{near.at === "working" ? TT.wait : near.line ?? ""}</span>}
                    </span>
                    {linked ? (
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm conn-btn"
                        aria-label={T.disconnectLabel(x.name)}
                        disabled={pending}
                        onClick={() => onDisconnect?.(x)}
                      >
                        {T.disconnect}
                      </button>
                    ) : link?.ready ? (
                      <a className="btn btn--primary btn--sm conn-btn" href={`/api/connect/${x.id}/start`} aria-label={T.connectLabel(x.name)}>{T.connect}</a>
                    ) : near ? (
                      onConnectLocal && (
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm conn-btn"
                          aria-label={live ? TT.testAgainLabel : TT.connectLabel}
                          aria-busy={near.at === "working" || undefined}
                          disabled={near.at === "working"}
                          onClick={() => onConnectLocal(x)}
                        >
                          {near.at === "working" ? TT.working : live ? TT.testAgain : TT.connect}
                        </button>
                      )
                    ) : canNotify(x) && (
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm conn-btn"
                        aria-pressed={asked}
                        aria-label={asked ? T.notifiedLabel(x.name) : T.notifyLabel(x.name)}
                        disabled={pending}
                        onClick={() => onToggle(x)}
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
    </>
  );
}

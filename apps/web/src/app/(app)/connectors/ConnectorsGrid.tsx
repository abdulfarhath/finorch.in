/** @jsxRuntime automatic */
import { CONNECTOR_GROUPS, CONNECTOR_TERMS as T, TALLY_TERMS as TT, canConnect, canNotify, type Connector } from "@orchesh/shared";

/** C3a (D-157): the [connect] state of a card on this computer (TallyPrime): idle, pressed, connected, or not. */
export type LinkState = { at: "idle" | "working" | "ok" | "error"; line?: string };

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

/**
 * D-156: the cards, one grid per group. One button per card at most ("notify me", only where the connector does not
 * work yet; C3a: "connect" on an app on this computer); the state is a word in a chip, not only a colour. No server
 * imports: the page test renders it.
 */
export function ConnectorsGrid({ shown, on, pending, onToggle, links = {}, onConnect }: {
  shown: readonly Connector[];
  on: ReadonlySet<string>;
  pending: boolean;
  onToggle: (x: Connector) => void;
  links?: Readonly<Record<string, LinkState>>;
  onConnect?: (x: Connector) => void;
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
                const link = canConnect(x) ? (links[x.id] ?? { at: "idle" }) : null;
                const live = link?.at === "ok";
                return (
                  <li key={x.id} className="conn-card well" data-state={x.state}>
                    <span className="conn-mark" aria-hidden="true">{markOf(x.name)}</span>
                    <span className="conn-text">
                      <span className="conn-name">{x.name}</span>
                      <span className="small muted">{x.how}</span>
                      <span className={`conn-chip is-${live ? "connected" : x.state}`}>{live ? TT.connected : T.state[x.state]}</span>
                      {link && <span role="status" className={link.at === "error" ? "small conn-err" : "small muted"}>{link.at === "working" ? TT.wait : link.line ?? ""}</span>}
                    </span>
                    {link && onConnect && (
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm conn-btn"
                        aria-label={live ? TT.testAgainLabel : TT.connectLabel}
                        aria-busy={link.at === "working" || undefined}
                        disabled={link.at === "working"}
                        onClick={() => onConnect(x)}
                      >
                        {link.at === "working" ? TT.working : live ? TT.testAgain : TT.connect}
                      </button>
                    )}
                    {canNotify(x) && (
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

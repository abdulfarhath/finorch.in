import { DECK_TERMS as T, TERMS } from "@orchesh/shared";
import { Avatar } from "@/components/Avatar";
import { DeckOrders } from "@/components/deck/DeckOrders";
import { loadDeck, type DeckRoute } from "@/lib/deck-data";
import { withRequestUser } from "@/lib/session";
import { SESSION_UPLOAD_ROUTE } from "@/lib/sessions-api";

/**
 * Command deck (FX4.3, design/screens/Main.html, F-10): commander greeting + counts, the order box, the route of
 * the last order, the officer cards. The right panel (your turn, on mission, tokens) is the shell's.
 * Orders go to the commander chat at /chat.
 */
export default async function DeckPage() {
  const { deck, name } = await withRequestUser(async (tx, user) => ({ deck: await loadDeck(tx), name: user.name }));
  return (
    <>
      <section className="lead" aria-labelledby="greet">
        <Avatar role="commander" size={150} label={TERMS.orchestrator} />
        <div className="lead-text">
          <h1 id="greet">{T.greeting(name)}</h1>
          <p>{T.lead}</p>
          <ul className="counts">
            <li className="readout live">{T.counts.live(deck.counts.live)}</li>
            <li className="readout wait">{T.counts.turn(deck.counts.turn)}</li>
            <li className="readout">{T.counts.soldiers(deck.counts.soldiers)}</li>
          </ul>
        </div>
      </section>
      <DeckOrders officers={deck.officers} uploadRoute={SESSION_UPLOAD_ROUTE} route={<RouteFigure route={deck.route} />} />
    </>
  );
}

/** "route of your last order": you → commander → officer → soldier → site, with avatars (Main.html). */
function RouteFigure({ route }: { route: DeckRoute | null }) {
  return (
    <figure className="well route" aria-labelledby="route-title">
      <figcaption>
        <span id="route-title">{T.routeTitle}</span>
        {route?.caption && <span className="readout">{route.caption}</span>}
      </figcaption>
      {route ? (
        <ol>
          {route.nodes.map((n, i) => (
            <li key={i} className={n.state === "off" ? undefined : n.state} aria-current={n.state === "here" ? "step" : undefined}>
              <span className="node" />
              {i === 1 && <Avatar role="commander" size={32} decorative />}
              {i === 2 && route.who && <Avatar role="officer" who={route.who} state="idle" size={32} decorative />}
              {i === 3 && route.who && <Avatar role="soldier" who={route.who} state={route.soldierState} size={32} decorative />}
              <span className="node-name">{n.name}</span>
              {n.note && <span className={`readout${n.live ? " live" : ""}`}>{n.note}</span>}
            </li>
          ))}
        </ol>
      ) : (
        <p className="small muted">{T.routeNone}</p>
      )}
    </figure>
  );
}

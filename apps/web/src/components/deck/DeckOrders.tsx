"use client";

/**
 * Command deck client part (FX4.3, Main.html): the order box, the route figure (server-rendered, passed in), and
 * the officer cards. An officer card's button fills the order box with its first soldier and picks the officer.
 * Giving an order opens the commander chat (`/chat`), where the reply card is.
 */
import { useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { DECK_TERMS as T, TERMS } from "@orchesh/shared";
import { Avatar } from "@/components/Avatar";
import type { DeckOfficer } from "@/lib/deck-data";
import { OrderBox, type OrderBoxHandle } from "./OrderBox";
import { checkSites } from "./site-check-client";

export function DeckOrders({
  officers, uploadRoute, route,
}: {
  officers: DeckOfficer[];
  uploadRoute: string | null;
  route: ReactNode;
}) {
  const router = useRouter();
  const box = useRef<OrderBoxHandle>(null);
  const soldiers = officers.reduce((n, o) => n + o.soldiers, 0);

  return (
    <>
      <OrderBox
        ref={box}
        officers={officers.map((o) => ({ id: o.id, name: o.name }))}
        placeholder={T.orderPlaceholder}
        uploadRoute={uploadRoute}
        onDone={(r) => {
          // The terms check runs on (fetch survives the client navigation); its rule card lands in the chat.
          if (r.checking?.length) void checkSites(r.checking).then(() => router.refresh());
          router.push("/chat");
        }}
      />
      {route}
      <section className="panel" aria-labelledby="deck-officers">
        <div className="section-head">
          <h2 id="deck-officers">{T.officersTitle}</h2>
          <span className="readout">{T.officersCount(officers.length, soldiers)}</span>
        </div>
        {officers.length === 0 ? (
          <p className="muted">{T.noOfficers}</p>
        ) : (
          <ul className="officers">
            {officers.map((o) => {
              const tone = o.state === "working" ? " live" : o.state === "waiting" ? " wait" : "";
              const label = o.firstSoldier ? o.firstSoldier.toLowerCase() : T.trainSoldier;
              return (
                <li key={o.id} className="well officer">
                  <Avatar role="agent" palette={o.who} working={o.state === "working"} size={96} decorative />
                  <h3>{o.name.toLowerCase()}</h3>
                  <span className={`readout${tone}`}>{TERMS.stateLabel[o.state]}</span>
                  <span className="small muted">{T.soldierCount(o.soldiers)}</span>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    aria-label={`${label}, ${o.name.toLowerCase()} ${TERMS.agent}`}
                    onClick={() => box.current?.fill(o.firstSoldier ?? "", o.id)}
                  >
                    {label}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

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
import type { DeckAgent } from "@/lib/deck-data";
import { OrderBox, type OrderBoxHandle } from "./OrderBox";
import { checkSites } from "./site-check-client";

export function DeckOrders({
  agents, uploadRoute, route,
}: {
  agents: DeckAgent[];
  uploadRoute: string | null;
  route: ReactNode;
}) {
  const router = useRouter();
  const box = useRef<OrderBoxHandle>(null);
  const subagents = agents.reduce((n, o) => n + o.subagents, 0);

  return (
    <>
      <OrderBox
        ref={box}
        agents={agents.map((o) => ({ id: o.id, name: o.name }))}
        placeholder={T.orderPlaceholder}
        uploadRoute={uploadRoute}
        onDone={(r) => {
          // The terms check runs on (fetch survives the client navigation); its rule card lands in the chat.
          if (r.checking?.length) void checkSites(r.checking, r.chatId).then(() => router.refresh());
          router.push("/chat");
        }}
      />
      {route}
      <section className="panel" aria-labelledby="deck-agents">
        <div className="section-head">
          <h2 id="deck-agents">{T.agentsTitle}</h2>
          <span className="readout">{T.agentsCount(agents.length, subagents)}</span>
        </div>
        {agents.length === 0 ? (
          <p className="muted">{T.noAgents}</p>
        ) : (
          <ul className="agent-tiles">
            {agents.map((o) => {
              const tone = o.state === "working" ? " live" : o.state === "waiting" ? " wait" : "";
              const label = o.firstSubagent ? o.firstSubagent.toLowerCase() : T.trainSubagent;
              return (
                <li key={o.id} className="well agent-tile">
                  <Avatar role="agent" palette={o.who} working={o.state === "working"} size={96} decorative />
                  <h3>{o.name.toLowerCase()}</h3>
                  <span className={`readout${tone}`}>{TERMS.stateLabel[o.state]}</span>
                  <span className="small muted">{T.subagentCount(o.subagents)}</span>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    aria-label={`${label}, ${o.name.toLowerCase()} ${TERMS.agent}`}
                    onClick={() => box.current?.fill(o.firstSubagent ?? "", o.id)}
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

import { GraduationCap, Play } from "lucide-react";
import { zOrchestratorCard } from "@orchesh/shared";
import { Button } from "@/components/ui/button";
import type { OnAction } from "./actions";
import { CardShell } from "./CardShell";
import type { AgentSuggestCardData } from "./schema";

const RUN = zOrchestratorCard.options[0].shape.action.enum.run;

/** Run a sub-agent or start Teach. Names and ids come from `facts` (DB), never from the AI text (R13). */
export function AgentSuggestCard({ card, onAction }: { card: AgentSuggestCardData; onAction: OnAction }) {
  const { agent = null, subagent = null, client = null } = card.facts ?? {};
  const teach = (
    <Button
      variant={card.action === RUN && subagent ? "secondary" : "primary"}
      size="sm"
      onClick={() => onAction({ type: "teach", agentId: agent?.id ?? null })}
    >
      <GraduationCap aria-hidden />
      Teach a new sub-agent
    </Button>
  );

  if (card.action === RUN && subagent) {
    return (
      <CardShell
        title={
          <>
            Run {subagent.name} <span className="font-mono text-text-dim">v{subagent.version}</span>
            {client && ` for ${client.name}`}
          </>
        }
        actions={
          client ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => onAction({ type: "start_run", subagentId: subagent.id, clientId: client.id })}
            >
              <Play aria-hidden />
              Start run
            </Button>
          ) : (
            <Button variant="primary" size="sm" onClick={() => onAction({ type: "open_client", clientId: null })}>
              Open clients
            </Button>
          )
        }
      >
        {agent && <p className="text-sm text-text-dim">{agent.name}</p>}
        {card.reason && <p className="text-sm">{card.reason}</p>}
        {!client && (
          <p className="text-sm text-text-dim">
            {card.client_ref ? `No client matches “${card.client_ref}”.` : "No client was named."} Pick or add the client first.
          </p>
        )}
      </CardShell>
    );
  }

  return (
    <CardShell title={agent ? `Teach ${agent.name} a new sub-agent` : "Teach a new sub-agent"} actions={teach}>
      {card.action === RUN && <p className="text-sm text-text-dim">No sub-agent fits this request yet.</p>}
      {card.reason && <p className="text-sm">{card.reason}</p>}
    </CardShell>
  );
}

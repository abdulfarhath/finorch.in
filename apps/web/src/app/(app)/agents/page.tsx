import type { Metadata } from "next";
import Link from "next/link";
import { chatList } from "@orchesh/db";
import { AGENTS_TERMS as T, TERMS } from "@orchesh/shared";
import { Avatar, StatusChip, type HelperName } from "@/components/Avatar";
import { ListEmpty } from "@/components/states";
import { loadAgentsPage, type AgentActivity } from "@/lib/agents-page";
import { fmtDay } from "@/lib/list-format";
import { withRequestUser } from "@/lib/session";

export const metadata: Metadata = { title: T.pageTitle };

const HELPERS: readonly HelperName[] = ["explorer", "resolver", "recipe-tidy", "router"];

function activityText(a: AgentActivity): string {
  if (a.state === "working" && a.subagent) return T.working(a.subagent);
  if (a.state === "waiting" && a.subagent) return T.waiting(a.subagent);
  return a.at ? T.idleSince(fmtDay(a.at)) : T.idleNever;
}

/**
 * Agents page (loop 9.3, SPEC-2 §2, vcfo-export/Agents.dc.html): totals as chips, one card per agent (avatar,
 * subagent count, activity line with a status dot, chips), then the shared helpers. A card opens the agent's
 * subagent list (/agents/[id]). M6 E5: first the user's chats (one chat = one agent being built), newest first, each
 * with its name and the last run's outcome line; a row opens that chat on Home (`/?chat=<id>`).
 */
export default async function AgentsPage() {
  const { agents, totals, chats } = await withRequestUser(async (tx) => ({ ...(await loadAgentsPage(tx)), chats: await chatList(tx) }));

  return (
    <>
      <div className="section-head agents-head">
        <div>
          <h1>{T.pageTitle}</h1>
          <p className="muted">{T.lede}</p>
        </div>
        <div className="agents-chips">
          <StatusChip state="working" count={totals.running} />
          <StatusChip state="waiting" count={totals.waiting} />
        </div>
      </div>

      <p className="note agents-rule"><strong>{T.rule}</strong> {T.ruleDetail}</p>

      {chats.length > 0 && (
        <section className="panel" aria-labelledby="agents-chats">
          <div className="section-head">
            <h2 id="agents-chats">{T.chatsTitle}</h2>
            <span className="small muted">{T.chatsNote}</span>
          </div>
          <ul className="chat-list">
            {chats.map((c) => (
              <li key={c.id}>
                <Link className="chat-list-row" href={`/?chat=${c.id}`}>
                  <span className="chat-list-name">{c.name}</span>
                  <span className="chat-list-outcome">{c.outcome ?? T.noOutcome}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {agents.length === 0 ? (
        <ListEmpty text={T.empty} action={{ label: TERMS.giveOrder, href: "/" }} />
      ) : (
        <ul className="agents-grid">
          {agents.map((a) => (
            <li key={a.id}>
              <Link className="well agent-card" href={`/agents/${a.id}`} aria-label={T.openAria(a.name)}>
                <div className="agent-card-top">
                  <Avatar role="agent" palette={a.palette} working={a.running > 0} size={96} decorative />
                  <div className="agent-card-name">
                    <div className="agent-card-meta">
                      <span className="readout agent-code">{a.code}</span>
                      <span className="small muted">{T.subagentCount(a.subagents)}</span>
                    </div>
                    <h2>{a.name}</h2>
                    <p className="small muted">{T.describe(a.subagentNames)}</p>
                  </div>
                </div>
                <p className="agent-card-activity">
                  <span className={`agent-dot is-${a.activity.state}`} aria-hidden="true" />
                  <span>{activityText(a.activity)}</span>
                </p>
                <div className="agent-card-chips">
                  {a.running > 0 ? <StatusChip state="working" count={a.running} /> : <StatusChip state="idle" />}
                  {a.waiting > 0 ? <StatusChip state="waiting" count={a.waiting} /> : <span className="status-chip">{T.nothingWaiting}</span>}
                  <span className="agent-open" aria-hidden="true">{T.open} →</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <section className="panel agents-helpers" aria-labelledby="agents-helpers">
        <div className="section-head">
          <h2 id="agents-helpers">{T.helpersTitle}</h2>
          <span className="small muted">{T.helpersNote}</span>
        </div>
        <ul className="agents-helper-list">
          {HELPERS.map((h) => (
            <li key={h}>
              <Avatar role="helper" glyph={h} size={32} decorative />
              <span>{T.helpers[h]}</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

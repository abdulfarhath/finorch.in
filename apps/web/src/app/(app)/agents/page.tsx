import type { Metadata } from "next";
import { z } from "zod";
import { AGENTS_TERMS as T, PAGES_TERMS } from "@orchesh/shared";
import { AgentTree } from "@/components/agents/AgentTree";
import "@/components/agents/agent-tree.css";
import { buildAgentTree } from "@/lib/agent-tree";
import { loadAgentsPage } from "@/lib/agents-page";
import { withRequestUser } from "@/lib/session";
import { describeMissing } from "@/lib/skills/find/describe";
import { ImportButton } from "./ImportButton";

export const metadata: Metadata = { title: T.pageTitle };

const zOpen = z.uuid().optional().catch(undefined);

/**
 * Agents page (U5/U6, D-166): one chart. FINORCH on top, the user's agents below (from the database, RLS), and the
 * ready-made tasks (the old library) as grey "not learned yet" skills under their agent. An agent opens its skills;
 * a skill opens its page, a grey one a new chat with the order filled in. `?open=<agent id>` opens one agent (the
 * skill page's crumb links back here). The recorder import (was a Library row) is the one button in the head.
 */
export default async function AgentsPage({ searchParams }: { searchParams: Promise<{ open?: string | string[] }> }) {
  const openId = zOpen.parse((await searchParams).open);
  const { agents } = await withRequestUser(async (tx, user) => {
    // FIND: skills saved before descriptions existed are described the first time they are listed (at most 3 model calls).
    await describeMissing(tx, { userId: user.id }).catch(() => 0);
    return loadAgentsPage(tx);
  });
  const tree = buildAgentTree({
    agents: agents.map((a) => ({ id: a.id, name: a.name, slug: a.slug, palette: a.palette, state: a.activity.state })),
    skills: agents.flatMap((a) => a.skillList.map((s) => ({ id: s.id, agentId: a.id, name: s.name }))),
    catalog: PAGES_TERMS.library,
  });

  return (
    <>
      <div className="section-head agents-head">
        <div>
          <h1>{T.pageTitle}</h1>
          <p className="muted small">{T.lede}</p>
        </div>
        <ImportButton />
      </div>
      <AgentTree tree={tree} initialOpen={openId ? `a:${openId}` : undefined} />
    </>
  );
}

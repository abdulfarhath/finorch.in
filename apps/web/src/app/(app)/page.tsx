import { z } from "zod";
import { agents, and, asc, chats, desc, eq, isNotNull, runs, skills, sql, subagents, workSessions, type Tx } from "@orchesh/db";
import { DECK_TERMS } from "@orchesh/shared";
import { waitingAsk } from "@/lib/chat-answer";
import { extensionId } from "@/lib/extension-id";
import { pickSuggestions, type SavedSubagent, type Suggestion } from "@/lib/home-suggestions";
import { loadThread } from "@/lib/orchestrator-chat";
import { withRequestUser } from "@/lib/session";
import { SESSION_UPLOAD_ROUTE } from "@/lib/sessions-api";
import { initialsOf } from "@/lib/shell-data";
import { Chat } from "./chat/Chat";

/** Saved (approved, signed) subagents of the user (RLS) with the time of their newest run (loop 8.4). */
async function savedSubagents(tx: Tx): Promise<SavedSubagent[]> {
  return tx.select({
    subagentId: subagents.id,
    agentId: subagents.agentId,
    name: subagents.name,
    agentName: agents.name,
    lastRunAt: sql<string | null>`to_char(max(${runs.createdAt}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`,
  }).from(skills)
    .innerJoin(subagents, eq(subagents.id, skills.subagentId))
    .innerJoin(agents, eq(agents.id, subagents.agentId))
    .leftJoin(runs, eq(runs.skillId, skills.id))
    .where(and(eq(skills.status, "approved"), isNotNull(skills.approvedAt), isNotNull(skills.kmsSignature)))
    .groupBy(subagents.id, subagents.agentId, subagents.name, agents.name);
}

/**
 * Home is the chat (loop 4.3, SPEC-2 brief §6 stage 1): the order box and the thread. `/` = the current chat;
 * `/?session=<id>` = the chat of that work session (`/chat` redirects here). The thread is read from the DB on
 * every request; nothing is written on GET.
 */
export default async function HomePage({ searchParams }: { searchParams: Promise<{ session?: string }> }) {
  const sp = z.uuid().safeParse((await searchParams).session);
  const sessionId = sp.success ? sp.data : undefined;
  const data = await withRequestUser(async (tx, user) => {
    let chatId: string | null = null;
    let session: string | undefined;
    if (sessionId) {
      const [s] = await tx.select({ id: workSessions.id, chatId: workSessions.chatId }).from(workSessions)
        .where(eq(workSessions.id, sessionId)).limit(1);
      if (s) {
        session = s.id;
        chatId = s.chatId;
      }
    } else {
      const [c] = await tx.select({ id: chats.id }).from(chats).orderBy(desc(chats.createdAt)).limit(1);
      chatId = c?.id ?? null;
    }
    const thread = chatId ? await loadThread(tx, chatId) : [];
    const officers = await tx.select({ id: agents.id, name: agents.name }).from(agents).orderBy(asc(agents.createdAt));
    const w = chatId ? await waitingAsk(tx, chatId) : null;
    const waiting = w ? { runId: w.runId, runNo: w.runNo, count: w.items.length, label: w.label } : null;
    // Empty state (loop 8.4): only when the chat has no message yet.
    const suggestions: Suggestion[] = thread.length ? [] : pickSuggestions(await savedSubagents(tx), DECK_TERMS.exampleOrders);
    return { thread, officers, session, waiting, suggestions, initials: initialsOf(user.name || user.email) };
  });
  return (
    <Chat
      thread={data.thread}
      officers={data.officers}
      sessionId={data.session}
      extensionId={extensionId()}
      uploadRoute={SESSION_UPLOAD_ROUTE}
      userInitials={data.initials}
      waiting={data.waiting}
      suggestions={data.suggestions}
    />
  );
}

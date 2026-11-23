import { z } from "zod";
import { agents, asc, chats, desc, eq, workSessions } from "@orchesh/db";
import { waitingAsk } from "@/lib/chat-answer";
import { extensionId } from "@/lib/extension-id";
import { loadThread } from "@/lib/orchestrator-chat";
import { withRequestUser } from "@/lib/session";
import { SESSION_UPLOAD_ROUTE } from "@/lib/sessions-api";
import { initialsOf } from "@/lib/shell-data";
import { Chat } from "./Chat";

/**
 * Commander chat (FX4.4). `/chat` = the current chat; `/chat?session=<id>` = the chat of that work session
 * (the sessions pages link here). The thread is read from the DB on every request; nothing is written on GET.
 */
export default async function ChatPage({ searchParams }: { searchParams: Promise<{ session?: string }> }) {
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
    return { thread, officers, session, waiting, initials: initialsOf(user.name || user.email) };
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
    />
  );
}

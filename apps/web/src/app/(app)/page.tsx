import { z } from "zod";
import { agents, asc, chatHead, chatReactions, currentChatId, inArray, NEW_CHAT_NAME, runs } from "@orchesh/db";
import { DECK_TERMS } from "@orchesh/shared";
import { waitingAsk } from "@/lib/chat-answer";
import { extensionId } from "@/lib/extension-id";
import { pickSuggestions, type Suggestion } from "@/lib/home-suggestions";
import { loadSavedSubagents } from "@/lib/saved-subagents";
import { loadThread } from "@/lib/orchestrator-chat";
import { withRequestUser } from "@/lib/session";
import { SESSION_UPLOAD_ROUTE } from "@/lib/sessions-api";
import { Chat } from "./chat/Chat";
import { cardRunIds } from "./chat/groups";

/**
 * Home is the chat (loop 4.3, SPEC-2 brief §6 stage 1): the order box and the thread of one chat (the old `/chat`
 * page is gone, U9). M6 (D-chat1): one chat = one agent. Home shows the newest chat, or the chat named by `?chat=<id>` (the agents
 * list and the other-chat card's [go to it]; RLS: only the caller's own, else the newest). The whole chat is shown
 * (its first order on), under a thin header with the agent's name. Nothing is written on GET.
 */
export default async function HomePage({ searchParams }: { searchParams: Promise<{ chat?: string | string[]; fill?: string | string[] }> }) {
  const sp = await searchParams;
  const asked = z.uuid().safeParse(sp.chat).data;
  // library "use" (menu plan): a fixed order template to put in the order box; never sent by itself
  const fill = z.string().max(300).safeParse(sp.fill).data;
  const data = await withRequestUser(async (tx) => {
    const head = (asked ? await chatHead(tx, asked) : null) ?? await newestHead(tx);
    const chatId = head?.id ?? null;
    const thread = chatId ? await loadThread(tx, chatId) : [];
    // Panel feature 2: the caller's 👍 / 👎 in this chat (RLS: own rows only).
    const reactions = Object.fromEntries((chatId ? await chatReactions(tx, chatId) : []).map((r) => [r.messageId, r.vote]));
    // M9 H4: the status of the runs that your-turn and other-chat cards name (RLS: only the caller's runs), so a used
    // card shows one quiet line instead of live buttons (chat/groups.ts quietCards).
    const ids = cardRunIds(thread);
    const runStatus: Record<string, string> = Object.fromEntries(ids.length
      ? (await tx.select({ id: runs.id, status: runs.status }).from(runs).where(inArray(runs.id, ids))).map((r) => [r.id, r.status])
      : []);
    const agentList = await tx.select({ id: agents.id, name: agents.name }).from(agents).orderBy(asc(agents.createdAt));
    const w = chatId ? await waitingAsk(tx, chatId) : null;
    const waiting = w ? { runId: w.runId, runName: w.runName, count: w.items.length, label: w.label } : null;
    // The empty state's cards (loop 8.4) only when the chat has no message yet; saved subagents come first in them.
    // U9 (D-165): the saved-subagents strip under the chat is gone (the agents page lists them).
    const saved = await loadSavedSubagents(tx);
    const suggestions: Suggestion[] = thread.length ? [] : pickSuggestions(saved, DECK_TERMS.exampleOrders);
    // `chatId` goes to the page only when it is not the newest chat (the default of every action).
    const skills = saved.map((s) => ({ subagentId: s.subagentId, name: s.name, agentName: s.agentName, palette: s.palette }));
    return { thread, reactions, runStatus, skills, agents: agentList, waiting, suggestions, chatId: asked && head?.id === asked ? asked : undefined, title: head?.name ?? NEW_CHAT_NAME };
  });
  return (
    <Chat
      thread={data.thread}
      runStatus={data.runStatus}
      agents={data.agents}
      extensionId={extensionId()}
      uploadRoute={SESSION_UPLOAD_ROUTE}
      waiting={data.waiting}
      suggestions={data.suggestions}
      chatId={data.chatId}
      title={data.title}
      fill={fill}
      skills={data.skills}
      reactions={data.reactions}
    />
  );
}

/** The newest chat with its name (no chat yet: null). */
async function newestHead(tx: Parameters<typeof currentChatId>[0]) {
  const id = await currentChatId(tx);
  return id ? chatHead(tx, id) : null;
}

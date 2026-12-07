/**
 * D-rev24 (5): the chat's controller path (chat/actions.ts controlChat) for callers that are not server actions (the
 * side panel entry, lib/controller/panel.ts). chat/actions.ts registers it when it loads; a "use server" file exports
 * only actions, so the panel's entry lives outside it and reaches the chat through this.
 */
import type { Handled, UserEvent } from "./handle";

export type ChatEntry = {
  controlChat(
    where: { chatId?: string }, ev: (chatId: string) => UserEvent,
    o: { panel?: { toLoop: boolean }; handled?: (h: Handled) => void },
  ): Promise<{ error?: string }>;
};

let entry: ChatEntry | null = null;

export function setChatEntry(e: ChatEntry): void {
  entry = e;
}

export function chatEntry(): ChatEntry {
  if (!entry) throw new Error("chat entry not registered");
  return entry;
}

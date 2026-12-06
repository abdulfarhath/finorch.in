/** @jsxRuntime automatic */
import type { Ref } from "react";
import { SHELL_TERMS as T } from "@orchesh/shared";
import { ChatList, type ChatRow } from "./ChatsPanel";
import { ICONS } from "./icons";

/** How many chats the "previous chats" popover lists before "all chats". */
export const POPOVER_CHATS = 8;

/**
 * D-165 / U4 (owner, 6 Dec night; like Claude Code in VS Code): two icons at the top right of the chat, icons only, the
 * name as a tooltip and as the aria-label: new chat, and previous chats (a small popover: recent chats + "all chats").
 * Hook-free view, so it renders in a unit test; ChatHeaderIcons holds the state.
 */
export function ChatHeaderIconsView({ open, pending, chats, current, popId, onNew, onToggle, onPick, btnRef, boxRef }: {
  open: boolean;
  pending: boolean;
  chats: readonly ChatRow[];
  current?: string;
  popId: string;
  onNew: () => void;
  onToggle: () => void;
  onPick?: (href: string) => void;
  btnRef?: Ref<HTMLButtonElement>;
  boxRef?: Ref<HTMLDivElement>;
}) {
  return (
    <div className="chat-head-icons">
      <button type="button" className="chat-head-icon" aria-label={T.newChat} title={T.newChat} disabled={pending} aria-busy={pending || undefined} onClick={onNew}>
        {ICONS.newChat}
      </button>
      <div className="chat-head-pop-wrap">
        <button
          ref={btnRef}
          type="button"
          className="chat-head-icon"
          aria-label={T.previousChats}
          title={T.previousChats}
          aria-expanded={open}
          aria-controls={popId}
          onClick={onToggle}
        >
          {ICONS.history}
        </button>
        <div id={popId} ref={boxRef} className="chat-head-pop" hidden={!open}>
          <ChatList chats={chats.slice(0, POPOVER_CHATS)} current={current} onPick={onPick} />
        </div>
      </div>
    </div>
  );
}

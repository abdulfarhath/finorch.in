/** @jsxRuntime automatic */
import Link from "next/link";
import { SHELL_TERMS as T } from "@orchesh/shared";
import { ALL_CHATS_HREF, CHATS_PANEL_ID, chatHref } from "./nav";

/** `waiting`: a run of this chat waits for the user (D-rev18; replaces the your-turn count). */
export type ChatRow = { id: string; name: string; waiting: boolean };

/** D-rev18: some chat waits for the user (the dot on the menu's chats row). */
export const anyWaiting = (chats: readonly ChatRow[]): boolean => chats.some((c) => c.waiting);

/**
 * D-165 / U2 + U4: the recent chats as plain links (one line each, the chat open now marked), then "all chats". Used
 * by the chat list beside the menu and by the "previous chats" popover in the chat header. Hook-free, so it renders in
 * a unit test, and in a server page (/chats: no `onPick`, so no event handler crosses to the client Link). `all`
 * false: no "all chats" link (the /chats page itself).
 */
export function ChatList({ chats, current, onPick, all = true }: {
  chats: readonly ChatRow[];
  current?: string;
  onPick?: (href: string) => void;
  all?: boolean;
}) {
  return (
    <>
      {chats.length === 0 && <p className="chat-mini-empty small muted">{T.noChats}</p>}
      <ul className="chat-mini">
        {chats.map((c) => {
          const href = chatHref(c.id);
          return (
            <li key={c.id}>
              <Link className="chat-mini-row" href={href} title={c.name} aria-current={c.id === current ? "page" : undefined} onClick={onPick ? () => onPick(href) : undefined}>
                {c.name}
                {c.waiting && <span className="chat-mini-dot" role="img" aria-label={T.waitsForYou} />}
              </Link>
            </li>
          );
        })}
        {all && <li>
          <Link className="chat-mini-row chat-mini-all" href={ALL_CHATS_HREF} onClick={onPick ? () => onPick(ALL_CHATS_HREF) : undefined}>{T.allChats}</Link>
        </li>}
      </ul>
    </>
  );
}

/**
 * D-165 / U2: the chat list that opens beside the menu when "chats" is picked (the menu shrinks to an icon rail). On a
 * phone it is a full-width list under the top bar (shell.css). The chats button names it with aria-controls.
 */
export function ChatsPanel({ chats, current, onPick }: { chats: readonly ChatRow[]; current?: string; onPick?: (href: string) => void }) {
  return (
    <section id={CHATS_PANEL_ID} className="chats-panel" aria-labelledby="chats-panel-h">
      <h2 id="chats-panel-h" className="chats-panel-head">{T.chatsHead}</h2>
      <ChatList chats={chats} current={current} onPick={onPick} />
    </section>
  );
}

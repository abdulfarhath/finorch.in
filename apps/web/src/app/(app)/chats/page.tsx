import type { Metadata } from "next";
import { z } from "zod";
import { chatList } from "@orchesh/db";
import { SHELL_TERMS } from "@orchesh/shared";
import { ChatList } from "@/components/shell/ChatsPanel";
import { ListEmpty } from "@/components/states";
import { withWaiting } from "@/lib/shell-data";
import { withRequestUser } from "@/lib/session";
import { filterChats } from "./filter";

const T = SHELL_TERMS.chatsPage;

export const metadata: Metadata = { title: T.title };

// shortcut: the page lists the newest 500 chats, filtered in memory — upgrade: page the list and search in SQL (ILIKE on the chat name) when a user has more chats
const ALL_CHATS_MAX = 500;

const zQ = z.string().trim().max(100).catch("");

/**
 * D-165 (owner, 6 Dec night; review of lane ui-agents): "all chats" from the chat list beside the menu and from the chat
 * header popover opens here: every chat of the user (RLS), newest first, each opening on home, with a plain GET search.
 */
export default async function ChatsPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const q = zQ.parse((await searchParams).q);
  const all = await withRequestUser(async (tx) => withWaiting(tx, await chatList(tx, ALL_CHATS_MAX)));
  const rows = filterChats(all, q);
  return (
    <>
      <div className="section-head"><h1>{T.title}</h1></div>
      <p className="note">{T.note}</p>
      {all.length > 0 && (
        <form role="search" method="get" action="/chats" className="list-search">
          <label className="sr-only" htmlFor="chats-q">{T.search}</label>
          <input id="chats-q" name="q" type="search" className="input" defaultValue={q} maxLength={100} placeholder={T.search} />
          <button type="submit" className="btn btn--secondary btn--sm">{T.searchButton}</button>
        </form>
      )}
      {all.length === 0 ? (
        <ListEmpty text={SHELL_TERMS.noChats} />
      ) : rows.length === 0 ? (
        <ListEmpty text={T.noMatch(q)} />
      ) : (
        <div className="chats-page-list">
          <ChatList chats={rows} all={false} />
        </div>
      )}
    </>
  );
}

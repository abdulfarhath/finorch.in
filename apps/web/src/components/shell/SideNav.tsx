"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { SHELL_TERMS as T } from "@orchesh/shared";
import type { ShellData } from "@/lib/shell-data";
import { ExtDot, type ExtLink } from "./ExtensionLink";
import { BuildBadge } from "./BuildBadge";
import { BrandMark, BrandWordmark, ICONS } from "./icons";
import { focusLeft } from "./shell-rules";
import { NAV, USER_LINKS } from "./nav";
import { SignOutButton } from "./SignOutButton";
import { newChat } from "@/app/(app)/chat/actions";

/**
 * M9 H8 (owner, 6 Dec: "the side navbar should be open. Not only icons, I need the names as well."; replaces the M4 W3
 * 56px icon rail): an open nav, about 184px. Logo + name, then one 36px row per item, icon + name: new chat (M6 E1),
 * home, agents, settings (SPEC-2 §2); the page open now is highlighted. At the bottom the extension (a dot + the word)
 * and the user's initials + name, which open a small menu (name, key limit, sign out). Under 60rem it is a top bar
 * of icons with a small name under each, like a tab bar.
 */
export function SideNav({ data, ext }: { data: ShellData; ext: ExtLink }) {
  const pathname = usePathname();
  const current = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));

  return (
    <aside className="side snav" aria-label={T.sideLabel}>
      <Link href="/" className="snav-brand" aria-label={T.brandHome}>
        {/* final logo (F-23): the wordmark in the open menu, the O alone in the narrow top bar */}
        <span className="snav-brand-word" aria-hidden="true"><BrandWordmark height={22} tagline={T.tagline} /></span>
        <span className="snav-brand-o" aria-hidden="true"><BrandMark /></span>
      </Link>
      <nav aria-label={T.navLabel}>
        <ul className="snav-list">
          <li><NewChatButton /></li>
          {NAV.map((n) => {
            // menu plan: "your turn" shows how many runs wait on the user (shell data, polled every 5 s by AppFrame)
            const count = n.href === "/your-turn" ? data.yourTurn.length + data.pendingRules.length : 0;
            return (
              <li key={n.href}>
                <Link className="snav-row" href={n.href} aria-current={current(n.href) ? "page" : undefined}>
                  {ICONS[n.icon]}
                  <span className="nav-name">{n.label}</span>
                  {count > 0 && <span className="snav-count"><span aria-hidden="true">{count}</span><span className="sr-only">{T.waitingCount(count)}</span></span>}
                </Link>
              </li>
            );
          })}
        </ul>
        {data.chats.length > 0 && (
          <div className="snav-chats">
            <p className="snav-chats-head" id="snav-chats-head">{T.chatsHead}</p>
            <ul className="snav-chat-list" aria-labelledby="snav-chats-head">
              {data.chats.map((c) => (
                <li key={c.id}>
                  <Link className="snav-chat" href={`/?chat=${c.id}`} title={c.name}>{c.name}</Link>
                </li>
              ))}
              <li><Link className="snav-chat snav-chat-all" href="/agents">{T.allChats}</Link></li>
            </ul>
          </div>
        )}
      </nav>
      <div className="snav-end">
        <ExtDot ext={ext} />
        <UserMenu data={data} />
        <BuildBadge />
      </div>
    </aside>
  );
}

/**
 * M6 E1: opens a new, empty chat (server action `newChat`), then Home shows it with the cursor in the order box. The
 * chat open now (`?chat=`) is passed so its open site question is dropped; a run of it goes on there.
 */
function NewChatButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="snav-row"
      disabled={pending}
      aria-busy={pending}
      onClick={() => start(async () => {
        const open = new URLSearchParams(window.location.search).get("chat");
        const r = await newChat(open ? { chatId: open } : {});
        if (r.error) return;
        router.push("/");
        router.refresh();
        requestAnimationFrame(() => document.getElementById("order")?.focus());
      })}
    >
      {ICONS.newChat}
      <span className="nav-name">{T.newChat}</span>
    </button>
  );
}

/**
 * Initials button + a small menu (disclosure: Tab goes on into it). Escape, a click outside or focus leaving it closes
 * it; Escape puts focus back on the button.
 */
function UserMenu({ data }: { data: ShellData }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const warn = data.keyLimit.pct >= 80;
  const limit = T.keyLimit(data.keyLimit.pct);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      btn.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  return (
    <div
      className="snav-user"
      // Review fix 10: Tab out of the menu (focus leaves the button and the menu) closes it.
      onBlur={(e) => { if (open && focusLeft(e.currentTarget, e.relatedTarget)) setOpen(false); }}
    >
      <button
        ref={btn}
        type="button"
        className={`snav-row snav-me${warn ? " is-warn" : ""}`}
        aria-label={`${T.accountMenu(data.user.name)}, ${limit}`}
        title={data.user.name}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="snav-initials" aria-hidden="true">{data.user.initials}</span>
        <span className="nav-name snav-me-name" aria-hidden="true">{data.user.name}</span>
      </button>
      <div id={id} ref={box} className="snav-menu" hidden={!open}>
        <p className="snav-menu-name">{data.user.name}</p>
        <p className={`small ${warn ? "snav-warn" : "muted"}`}>{limit}</p>
        <ul className="snav-menu-links">
          {USER_LINKS.map((l) => (
            <li key={l.href}><Link className="snav-menu-link" href={l.href} onClick={() => setOpen(false)}>{l.label}</Link></li>
          ))}
        </ul>
        <SignOutButton />
      </div>
    </div>
  );
}

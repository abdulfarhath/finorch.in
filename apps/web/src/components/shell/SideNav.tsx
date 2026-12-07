"use client";

import { Suspense, useEffect, useReducer, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { openHome } from "@/app/(app)/chat/actions";
import { SHELL_TERMS as T } from "@orchesh/shared";
import type { ShellData } from "@/lib/shell-data";
import { ChatsPanel, anyWaiting, type ChatRow } from "./ChatsPanel";
import { BuildBadge } from "./BuildBadge";
import { ExtDot, type ExtLink } from "./ExtensionLink";
import { BrandMark, BrandWordmark, ICONS } from "./icons";
import { BOTTOM_LINKS, CHATS_PANEL_ID, NAV, PROFILE_HREF } from "./nav";
import { RAIL_CLOSED, railMode, railReduce } from "./rail";
import { escapeIsOurs, focusLeft } from "./shell-rules";
import { SignOutButton } from "./SignOutButton";

/** Hover opens the menu over the chat list only with a real pointer on a wide screen (not on a phone's tap). */
const HOVER = "(hover: hover) and (min-width: 60.0625rem)";
/** At and above this width the chat list sits beside the menu; below it is a full-screen sheet (shell.css). */
const WIDE = "(min-width: 60.0625rem)";

/**
 * M9 H8 (owner, 6 Dec: "the side navbar should be open. Not only icons, I need the names as well."): an open nav,
 * about 184px. Logo, then one 36px row per item, icon + name; the page open now is highlighted.
 * D-165 (owner, 6 Dec night): home is the chat; "chats" shrinks the menu to an icon rail and opens the chat list beside
 * it; hovering or focusing the rail shows the open menu over the list (rail.ts). Esc closes the overlay, then the list.
 * D-168: at the bottom the extension (a dot + the word), the user's avatar + name (profile), a settings icon and a help
 * icon, then the build badge (D-live1). Under 60rem the menu is a top bar of icons with a small name under each; the chat list is then full width.
 */
export function SideNav({ data, ext }: { data: ShellData; ext: ExtLink }) {
  const pathname = usePathname();
  const [rail, send] = useReducer(railReduce, RAIL_CLOSED);
  const mode = railMode(rail);
  const chatsBtn = useRef<HTMLButtonElement>(null);
  const aside = useRef<HTMLElement>(null);
  const current = (href: string) => (href === "/" ? pathname === "/" && !rail.panel : pathname === href || pathname.startsWith(`${href}/`));
  const hover = (type: "enter" | "leave") => {
    if (window.matchMedia(HOVER).matches) send({ type });
  };
  // D-rev18: a pick on a phone closes the sheet (rail.ts), so the page or chat picked shows
  const pick = (href: string) => send({ type: "pick", href, wide: window.matchMedia(WIDE).matches });
  const router = useRouter();
  // Home is the newest chat, so with a chat open on "/" a plain link is a no-op: make a fresh chat first (openHome), keep
  // the chat's own address in the history (back returns to it), then go to "/".
  const goHome = (e: React.MouseEvent<HTMLAnchorElement>) => {
    pick("/");
    if (pathname !== "/" || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    const asked = new URLSearchParams(window.location.search).get("chat");
    void openHome(asked ? { chatId: asked } : {}).then((r) => {
      if (r.error) return;
      if (r.from && !asked) window.history.replaceState(null, "", `/?chat=${encodeURIComponent(r.from)}`);
      router.push("/");
      router.refresh();
      requestAnimationFrame(() => document.getElementById("order")?.focus());
    });
  };

  useEffect(() => {
    if (!rail.panel) return;
    const onKey = (e: KeyboardEvent) => {
      // D-rev18: not an Esc another control used, and only with focus in the menu or the list
      if (!escapeIsOurs(e, document.activeElement, [aside.current])) return;
      e.preventDefault();
      send({ type: "escape" });
      // the list closes: focus goes back to the button that opened it (after the escape, so its focus does not peek)
      if (!rail.peek) chatsBtn.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [rail.panel, rail.peek]);

  return (
    <aside ref={aside} className={`side snav is-${mode}`} aria-label={T.sideLabel}>
      <div
        className="snav-main"
        onMouseEnter={() => hover("enter")}
        onMouseLeave={() => hover("leave")}
        // keyboard: focus on the rail shows the open menu too; focus leaving it hides the overlay
        onFocus={() => send({ type: "enter" })}
        onBlur={(e) => { if (focusLeft(e.currentTarget, e.relatedTarget)) send({ type: "leave" }); }}
      >
        <Link href="/" className="snav-brand" aria-label={T.brandHome} onClick={goHome}>
          {/* final logo (F-23): the wordmark in the open menu, the O alone in the rail and the narrow top bar */}
          <span className="snav-brand-word" aria-hidden="true"><BrandWordmark height={22} /></span>
          <span className="snav-brand-o" aria-hidden="true"><BrandMark /></span>
        </Link>
        <nav aria-label={T.navLabel}>
          <ul className="snav-list">
            {NAV.map((n) => (
              <li key={n.id}>
                {n.href === null ? (
                  <button
                    ref={chatsBtn}
                    type="button"
                    className="snav-row"
                    aria-expanded={rail.panel}
                    aria-controls={CHATS_PANEL_ID}
                    onClick={() => send({ type: "toggle" })}
                  >
                    {ICONS[n.icon]}
                    <span className="nav-name">{n.label}</span>
                    {/* D-rev18: replaces the your-turn count: a dot when a run of some chat waits for the user */}
                    {anyWaiting(data.chats) && <span className="snav-dot" role="img" aria-label={T.chatWaits} />}
                  </button>
                ) : (
                  <Link className="snav-row" href={n.href} aria-current={current(n.href) ? "page" : undefined} onClick={n.href === "/" ? goHome : () => pick(n.href)}>
                    {ICONS[n.icon]}
                    <span className="nav-name">{n.label}</span>
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </nav>
        <div className="snav-end">
          <ExtDot ext={ext} />
          <UserBlock data={data} onPick={pick} current={current} />
          {/* CORE2-6 (D-live1): which build runs, muted, under the avatar + name */}
          <BuildBadge />
        </div>
      </div>
      {rail.panel && (
        <Suspense fallback={<ChatsPanel chats={data.chats} onPick={pick} />}>
          <LiveChatsPanel chats={data.chats} onPick={pick} />
        </Suspense>
      )}
    </aside>
  );
}

/**
 * The chat list with the chat open now marked: `?chat=` on home. Without it home shows the user's current chat, which
 * may be a new empty one that is not in the list, so nothing is marked then.
 */
function LiveChatsPanel({ chats, onPick }: { chats: readonly ChatRow[]; onPick: (href: string) => void }) {
  const pathname = usePathname();
  const asked = useSearchParams().get("chat");
  const current = pathname === "/" ? (asked ?? undefined) : undefined;
  return <ChatsPanel chats={chats} current={current} onPick={onPick} />;
}

/**
 * D-168 (owner, 6 Dec night; like Claude and ChatGPT): the user's avatar + name opens the profile section of settings;
 * beside it a settings icon, a help icon and a sign-out icon (D-rev18) (names as tooltips and aria-labels). The key-limit warning stays a ring on
 * the avatar.
 */
function UserBlock({ data, onPick, current }: { data: ShellData; onPick: (href: string) => void; current: (href: string) => boolean }) {
  const warn = data.keyLimit.pct >= 80;
  const limit = T.keyLimit(data.keyLimit.pct);
  return (
    <div className="snav-user">
      <Link
        className={`snav-row snav-me${warn ? " is-warn" : ""}`}
        href={PROFILE_HREF}
        aria-label={`${T.profileLink(data.user.name)}${warn ? `, ${limit}` : ""}`}
        title={warn ? `${data.user.name}, ${limit}` : data.user.name}
        onClick={() => onPick(PROFILE_HREF)}
      >
        <span className="snav-initials" aria-hidden="true">{data.user.initials}</span>
        <span className="nav-name snav-me-name" aria-hidden="true">{data.user.name}</span>
      </Link>
      {BOTTOM_LINKS.map((l) => (
        <Link
          key={l.id}
          className="snav-icon"
          href={l.href}
          aria-label={l.label}
          title={l.label}
          aria-current={current(l.href) ? "page" : undefined}
          onClick={() => onPick(l.href)}
        >
          {ICONS[l.icon]}
        </Link>
      ))}
      {/* D-rev18: sign out back beside the user (also in Settings › Security) */}
      <SignOutButton icon />
    </div>
  );
}

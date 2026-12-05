"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { SHELL_TERMS as T } from "@orchesh/shared";
import type { ShellData } from "@/lib/shell-data";
import { ExtDot, type ExtLink } from "./ExtensionLink";
import { BrandMark, ICONS } from "./icons";
import { focusLeft } from "./shell-rules";
import { NAV } from "./nav";
import { SignOutButton } from "./SignOutButton";
import { newChat } from "@/app/(app)/chat/actions";

/**
 * M4 W3: a 56px icon rail (owner, 6 Dec: "the side navigation bar has taken a lot of space"). Logo mark, the 3 menu
 * items (SPEC-2 §2) as icons with a name (aria-label, title, and a tooltip shown on keyboard focus), the extension
 * dot, and the user's initials, which open a small menu (name, key limit, sign out). On narrow screens the rail is a
 * top bar. M6 E1: a "new chat" button under the logo (one chat = one agent; a new order starts in a new chat).
 */
export function SideNav({ data, ext }: { data: ShellData; ext: ExtLink }) {
  const pathname = usePathname();
  const current = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));

  return (
    <aside className="side rail" aria-label={T.sideLabel}>
      <Link href="/" className="rail-btn rail-brand" aria-label={T.brandHome} title={T.brand}>
        <BrandMark />
      </Link>
      <NewChatButton />
      <nav aria-label={T.navLabel}>
        <ul className="rail-list">
          {NAV.map((n) => (
            <li key={n.href}>
              <Link className="rail-btn" href={n.href} aria-label={n.label} title={n.label} aria-current={current(n.href) ? "page" : undefined}>
                {ICONS[n.icon]}
                <span className="rail-tip" aria-hidden="true">{n.label}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="rail-end">
        <ExtDot ext={ext} />
        <UserMenu data={data} />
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
      className="rail-btn rail-new"
      aria-label={T.newChat}
      title={T.newChat}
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
      <span className="rail-tip" aria-hidden="true">{T.newChat}</span>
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
      className="rail-user"
      // Review fix 10: Tab out of the menu (focus leaves the button and the menu) closes it.
      onBlur={(e) => { if (open && focusLeft(e.currentTarget, e.relatedTarget)) setOpen(false); }}
    >
      <button
        ref={btn}
        type="button"
        className={`rail-initials${warn ? " is-warn" : ""}`}
        aria-label={`${T.accountMenu(data.user.name)}, ${limit}`}
        title={data.user.name}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        {data.user.initials}
      </button>
      <div id={id} ref={box} className="rail-menu" hidden={!open}>
        <p className="rail-menu-name">{data.user.name}</p>
        <p className={`readout${warn ? " wait" : ""}`}>{limit}</p>
        <SignOutButton />
      </div>
    </div>
  );
}

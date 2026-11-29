"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { SHELL_TERMS as T, TERMS } from "@orchesh/shared";
import type { ShellData } from "@/lib/shell-data";
import { authClient } from "@/lib/auth-client";
import { BrandMark, ICONS } from "./icons";

/** Officer colour marks: hallmark.css has gst / shop / rep / hr; shell.css adds sand / cyan. */
const MARK = { gst: "gst", shopping: "shop", reports: "rep", hr: "hr", sand: "sand", cyan: "cyan" } as const;

// Nav targets are the v3 paths (plan/UI.md §2). Pages that do not exist yet are built in FX4.3 / FX8.x.
const NAV = [
  { href: "/", label: T.nav.home, icon: ICONS.home },
  { href: "/runs", label: T.nav.runs, icon: ICONS.runs, live: true },
  { href: "/skills", label: T.nav.subagents, icon: ICONS.skills },
  { href: "/files", label: T.nav.files, icon: ICONS.files },
  { href: "/usage", label: T.nav.usage, icon: ICONS.usage },
  { href: "/settings", label: T.nav.settings, icon: ICONS.settings },
] as const;

/** Side nav (Main.html): brand, new session, pages, officers with soldier counts, user block with key-limit line. */
export function SideNav({ data }: { data: ShellData }) {
  const pathname = usePathname();
  const router = useRouter();
  const current = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));
  const live = data.onMission.length;

  async function signOut() {
    await authClient.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <aside className="side" aria-label={T.sideLabel}>
      <Link href="/" className="brand shell-brand">
        <BrandMark />
        {T.brand}
      </Link>
      {/* shortcut: "new session" links to the planned path; the page comes with FX4.5 — upgrade: point at the real new-session flow */}
      <Link href="/sessions/new" className="btn btn--secondary">
        {TERMS.newSession}
      </Link>
      <nav aria-label={T.navLabel}>
        <ul className="navlist">
          {NAV.map((n) => (
            <li key={n.href}>
              <Link className="navlink" href={n.href} aria-current={current(n.href) ? "page" : undefined}>
                {n.icon}
                {n.label}
                {"live" in n && live > 0 && <span className="end readout live">{T.live(live)}</span>}
              </Link>
            </li>
          ))}
        </ul>
        {data.officers.length > 0 && (
          <>
            <h2 id="nav-officers" className="navgroup shell-navgroup">{T.officersGroup}</h2>
            <ul className="navlist" aria-labelledby="nav-officers">
              {data.officers.map((o) => (
                <li key={o.id}>
                  {/* shortcut: officer links point at the planned officers page with a filter (FX8.2) — upgrade: link the officer page once it exists */}
                  <Link className="navlink" href={`/skills?officer=${encodeURIComponent(o.slug)}`}>
                    <span className={`mark ${MARK[o.who]}`} aria-hidden="true" />
                    {o.name.toLowerCase()}
                    <span className="end readout">
                      {o.soldiers}
                      <span className="sr-only"> {o.soldiers === 1 ? TERMS.subagent : TERMS.subagents}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </nav>
      <div className="user">
        <span className="initials" aria-hidden="true">{data.user.initials}</span>
        <div className="shell-user-text">
          <p className="small">{data.user.name}</p>
          <p className={`readout${data.keyLimit.pct >= 80 ? " wait" : ""}`}>{T.keyLimit(data.keyLimit.pct)}</p>
        </div>
        <button type="button" className="btn btn--secondary btn--sm" onClick={signOut}>
          {T.signOut}
        </button>
      </div>
    </aside>
  );
}

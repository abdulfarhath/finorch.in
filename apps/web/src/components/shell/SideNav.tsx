"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { SHELL_TERMS as T } from "@orchesh/shared";
import type { ShellData } from "@/lib/shell-data";
import { authClient } from "@/lib/auth-client";
import { BrandMark, ICONS } from "./icons";
import { NAV } from "./nav";

/** Side nav: brand, the 3 menu items (SPEC-2 §2), user block with key-limit line. */
export function SideNav({ data }: { data: ShellData }) {
  const pathname = usePathname();
  const router = useRouter();
  const current = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));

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
      <nav aria-label={T.navLabel}>
        <ul className="navlist">
          {NAV.map((n) => (
            <li key={n.href}>
              <Link className="navlink" href={n.href} aria-current={current(n.href) ? "page" : undefined}>
                {ICONS[n.icon]}
                {n.label}
              </Link>
            </li>
          ))}
        </ul>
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

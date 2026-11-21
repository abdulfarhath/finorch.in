"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Sparkles } from "lucide-react";
import { AGENTS_NAV, MAIN_NAV, WORKSPACE_NAV, type NavItem } from "@/lib/nav";
import { cn } from "@/lib/utils";

function NavLink({ item, active }: { item: NavItem; active: boolean }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-9 items-center gap-3 rounded-lg px-3 text-sm text-text-dim transition-colors hover:bg-surface-2 hover:text-text",
        active && "bg-surface-2 font-medium text-text",
      )}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      {item.label}
    </Link>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <h2 className="px-3 pb-2 text-xs font-medium tracking-wider text-text-dim uppercase">{children}</h2>;
}

export function SideNav() {
  const pathname = usePathname();
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

  return (
    <nav aria-label="Main" className="flex w-64 shrink-0 flex-col gap-4 border-r bg-surface p-3">
      <div className="flex items-center gap-3 px-2 py-1">
        <span aria-hidden className="flex size-8 items-center justify-center rounded-lg bg-purple text-white">
          <Sparkles className="size-4" />
        </span>
        <div className="leading-tight">
          <p className="text-sm font-semibold">Orchesh</p>
          <p className="text-xs text-text-dim">Workspace</p>
        </div>
      </div>

      <ul className="flex flex-col gap-1">
        {MAIN_NAV.map((item) => (
          <li key={item.href}>
            <NavLink item={item} active={isActive(item.href)} />
          </li>
        ))}
      </ul>

      <section aria-labelledby="nav-agents" className="border-t pt-4">
        <SectionHeading>
          <span id="nav-agents">Agents</span>
        </SectionHeading>
        <ul className="flex flex-col gap-1">
          <li>
            <NavLink item={{ ...AGENTS_NAV, label: "All agents" }} active={isActive(AGENTS_NAV.href)} />
          </li>
        </ul>
      </section>

      <section aria-labelledby="nav-workspace" className="border-t pt-4">
        <SectionHeading>
          <span id="nav-workspace">Workspace</span>
        </SectionHeading>
        <ul className="flex flex-col gap-1">
          {WORKSPACE_NAV.map((item) => (
            <li key={item.href}>
              <NavLink item={item} active={isActive(item.href)} />
            </li>
          ))}
        </ul>
      </section>
    </nav>
  );
}

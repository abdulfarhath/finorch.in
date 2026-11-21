"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Activity, ChevronRight, UserRound } from "lucide-react";
import { zTaskStatus } from "@orchesh/shared";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { ThemeToggle } from "@/components/ThemeToggle";
import { SignOutButton } from "@/components/SignOutButton";
import { navLabel } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { needsYouCount, usePanel } from "./usePanel";

const chip = "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs hover:bg-surface-2";

/** Breadcrumb · Needs you n · Running n · [/] Ask (docs/09 §2). Counts are live from usePanel (B7.8, R13). */
export function TopBar() {
  const pathname = usePathname();
  const router = useRouter();
  const panel = usePanel();
  const needs = needsYouCount(panel);
  const running = panel.running.length;

  // "/" focuses the Orchestrator input from anywhere (docs/09 U1).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
      e.preventDefault();
      const ask = document.getElementById("ask");
      if (ask) ask.focus();
      else router.push("/");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b px-4">
      <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
        <ol className="flex items-center gap-1.5 text-sm text-text-dim">
          <li>Orchesh</li>
          <li aria-hidden>
            <ChevronRight className="size-3.5" />
          </li>
          <li aria-current="page" className="truncate text-text">
            {navLabel(pathname)}
          </li>
        </ol>
      </nav>

      <Link
        href={`/queue?tab=${zTaskStatus.enum.needs_you}`}
        className={cn(chip, needs > 0 ? "border-amber/40 text-amber" : "text-text-dim")}
      >
        <UserRound aria-hidden className="size-3.5" />
        Needs you <span className="tabular-nums">{needs}</span>
      </Link>
      <Link
        href={`/queue?tab=${zTaskStatus.enum.running}`}
        className={cn(chip, running > 0 ? "border-green/40 text-green" : "text-text-dim")}
      >
        <Activity aria-hidden className="size-3.5" />
        Running <span className="tabular-nums">{running}</span>
      </Link>

      <Button variant="ghost" size="sm" asChild>
        <Link href="/" aria-keyshortcuts="/">
          Ask <Kbd>/</Kbd>
        </Link>
      </Button>
      <ThemeToggle />
      <SignOutButton />
    </header>
  );
}

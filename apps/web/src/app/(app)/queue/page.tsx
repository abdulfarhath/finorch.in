import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { zTaskStatus } from "@orchesh/shared";
import { extensionId } from "@/lib/extension-id";
import { listQueue, newTaskOptions } from "@/lib/queue";
import { withRequestUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { QueueView } from "./QueueView";
import { QUEUE_TABS, TASK_STATUS } from "./status";

export const metadata: Metadata = { title: "Queue" };

const zTab = z.union([z.literal("all"), zTaskStatus]).catch("all");

/** Queue (docs/09 §3, A-05): every task across clients. Tabs are links (`?tab=`), so each filter has its own URL. */
export default async function QueuePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const tab = zTab.parse((await searchParams).tab);
  const { rows, options } = await withRequestUser(async (tx) => ({ rows: await listQueue(tx), options: await newTaskOptions(tx) }));
  const count = (s: (typeof QUEUE_TABS)[number]) => rows.filter((r) => r.status === s).length;
  const shown = tab === "all" ? rows : rows.filter((r) => r.status === tab);

  const tabs = [
    { value: "all", word: "All", n: rows.length, icon: null, tone: "dim" as const },
    ...QUEUE_TABS.map((s) => ({ value: s, word: TASK_STATUS[s].word, n: count(s), icon: TASK_STATUS[s].icon, tone: TASK_STATUS[s].tone })),
  ];

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Queue</h1>
        <p className="text-sm text-text-dim">Your tasks across clients. Press <span className="font-mono">?</span> for keyboard shortcuts.</p>
      </div>

      <nav aria-label="Filter tasks by status">
        <ul className="flex flex-wrap gap-1 rounded-lg border bg-surface-2 p-1">
          {tabs.map((t) => {
            const active = t.value === tab;
            const Icon = t.icon;
            return (
              <li key={t.value}>
                <Link
                  href={t.value === "all" ? "/queue" : `/queue?tab=${t.value}`}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-sm text-text-dim hover:text-text focus-visible:outline-2 focus-visible:outline-purple-bright",
                    active && "bg-bg text-text",
                    active && t.tone === "amber" && "text-amber",
                  )}
                >
                  {Icon && <Icon aria-hidden className="size-3.5" />}
                  {t.word}
                  <span className="font-mono text-xs">({t.n})</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <QueueView
        rows={shown}
        totalTasks={rows.length}
        tabWord={tabs.find((t) => t.value === tab)!.word}
        options={options}
        extensionId={extensionId()}
      />
    </div>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarClock, Keyboard, Play, Plus, TriangleAlert, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { zRunStatus } from "@orchesh/shared";
import { Status } from "@/app/(app)/settings/Status";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import type { QueueRow } from "@/lib/queue";
import { cn } from "@/lib/utils";
import { startRun } from "./actions";
import { NewTaskForm } from "./NewTaskForm";
import { AUTONOMY_WORD, RUN_STATUS, TASK_STATUS } from "./status";
import { tellExtension } from "@/lib/tell-extension";

type Options = React.ComponentProps<typeof NewTaskForm>["options"];

/** docs/09 §3 + U1. "/" (ask) is handled by TopBar. */
const SHORTCUTS: { keys: string[]; what: string }[] = [
  { keys: ["J"], what: "Next task" },
  { keys: ["K"], what: "Previous task" },
  { keys: ["Enter"], what: "Open the selected task" },
  { keys: ["R"], what: "Open review for the selected task" },
  { keys: ["N"], what: "New task" },
  { keys: ["/"], what: "Ask the Orchestrator" },
  { keys: ["?"], what: "Show these shortcuts" },
];

const th = "h-8 px-3 text-left text-xs font-medium text-text-dim";
const td = "h-9 px-3";

const openHref = (r: QueueRow) => (r.lastRun ? `/runs/${r.lastRun.id}` : `/tasks/${r.id}`);
const reviewHref = (r: QueueRow) =>
  r.lastRun?.status === zRunStatus.enum.ready_to_submit ? `/runs/${r.lastRun.id}/review` : null;

/** True when a key press belongs to something else: typing, a modifier chord, or an open dialog. */
function notOurs(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return true;
  const t = e.target as HTMLElement;
  return t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || !!t.closest?.("[role=dialog]");
}

function Due({ r }: { r: QueueRow }) {
  if (r.daysLeft === null) return <span className="text-text-dim">—<span className="sr-only">No due date</span></span>;
  const left =
    r.daysLeft > 0 ? `${r.daysLeft} d left` : r.daysLeft === 0 ? "Due today" : `${-r.daysLeft} d overdue`;
  const Icon = r.daysLeft < 0 ? TriangleAlert : CalendarClock;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <Icon aria-hidden className="size-3.5 shrink-0 text-text-dim" />
      <span className="font-mono">{r.due}</span>
      <span className="text-text-dim">· {left}</span>
    </span>
  );
}

/** Queue table + New task + keyboard (J/K, Enter, R, N, ?). Facts come from the server render (R13). */
export function QueueView({
  rows, totalTasks, tabWord, options, extensionId,
}: { rows: QueueRow[]; totalTasks: number; tabWord: string; options: Options; extensionId: string | null }) {
  const router = useRouter();
  const [sel, setSel] = useState(0);
  const [showNew, setShowNew] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [status, setStatus] = useState("");
  const [startingId, setStartingId] = useState<string | null>(null);
  const [, start] = useTransition();
  const tableRef = useRef<HTMLTableSectionElement>(null);
  const current = rows[Math.min(sel, rows.length - 1)];

  const focusRow = useCallback((i: number) => {
    setSel(i);
    tableRef.current?.querySelector<HTMLAnchorElement>(`tr[data-row="${i}"] a[data-open]`)?.focus();
  }, []);

  const openNew = useCallback(() => {
    setShowNew(true);
    // After the form renders.
    requestAnimationFrame(() => document.getElementById("clientId")?.focus());
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (notOurs(e)) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key; // caps lock still works
      if (k === "?") {
        e.preventDefault();
        setHelpOpen(true);
        return;
      }
      if (e.shiftKey) return;
      if (k === "j" || k === "k") {
        if (rows.length === 0) return;
        e.preventDefault();
        const i = Math.min(sel, rows.length - 1);
        focusRow(k === "j" ? Math.min(i + 1, rows.length - 1) : Math.max(i - 1, 0));
      } else if (k === "n") {
        e.preventDefault();
        openNew();
      } else if (k === "r" && current) {
        e.preventDefault();
        const href = reviewHref(current);
        if (href) router.push(href);
        else setStatus(`${current.clientName}: nothing is ready for review.`);
      } else if (k === "Enter" && current) {
        // A focused link or button handles Enter itself.
        if ((e.target as HTMLElement).closest("a,button,summary,[role=button]")) return;
        e.preventDefault();
        router.push(openHref(current));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, sel, current, focusRow, openNew, router]);

  const onTaskAdded = useCallback((msg: string) => setStatus(msg), []);

  function onStart(r: QueueRow) {
    if (startingId) return;
    setStatus("");
    setStartingId(r.id);
    start(async () => {
      const res = await startRun(r.id);
      setStartingId(null);
      if (res.error) setStatus(`Error: ${res.error}`);
      else if (res.runId) setStatus(await tellExtension(extensionId, res.runId));
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={showNew ? "secondary" : "primary"}
          aria-expanded={showNew}
          aria-controls="new-task"
          aria-keyshortcuts="n"
          onClick={() => (showNew ? setShowNew(false) : openNew())}
        >
          {showNew ? <X aria-hidden /> : <Plus aria-hidden />}
          {showNew ? "Close new task" : "New task"}
          {!showNew && <Kbd className="bg-transparent text-white/80">N</Kbd>}
        </Button>
        <Button variant="ghost" size="sm" aria-keyshortcuts="Shift+?" onClick={() => setHelpOpen(true)}>
          <Keyboard aria-hidden /> Shortcuts <Kbd>?</Kbd>
        </Button>
        <p role="status" aria-live="polite" className="min-h-5 flex-1 text-sm text-text-dim">
          {status}
        </p>
      </div>

      <div id="new-task" hidden={!showNew}>
        {showNew && <NewTaskForm options={options} onDone={onTaskAdded} />}
      </div>

      <p id="queue-keys" className="sr-only">
        Keyboard: J and K move between tasks, Enter opens the selected task, R opens its review, N adds a task,
        slash asks the Orchestrator, question mark lists all shortcuts.
      </p>

      <div className="overflow-x-auto rounded-xl border bg-surface">
        <table className="w-full text-sm" aria-describedby="queue-keys">
          <caption className="sr-only">Tasks: {tabWord}</caption>
          <thead>
            <tr className="border-b">
              <th scope="col" className={th}>Client</th>
              <th scope="col" className={th}>Sub-agent</th>
              <th scope="col" className={th}>Due</th>
              <th scope="col" className={th}>Status</th>
              <th scope="col" className={th}>Last run</th>
              <th scope="col" className={th}>Autonomy</th>
              <th scope="col" className={th}><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody ref={tableRef}>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-text-dim">
                  {totalTasks === 0 ? "No tasks yet." : `No tasks in ${tabWord}.`}{" "}
                  {totalTasks === 0 && (
                    <button type="button" onClick={openNew} className="underline underline-offset-2 hover:text-text">
                      Add a task
                    </button>
                  )}
                </td>
              </tr>
            ) : (
              rows.map((r, i) => {
                const review = reviewHref(r);
                const selected = r === current;
                return (
                  <tr
                    key={r.id}
                    data-row={i}
                    aria-current={selected ? "true" : undefined}
                    onFocus={() => setSel(i)}
                    onClick={() => setSel(i)}
                    className={cn("border-b last:border-b-0 hover:bg-surface-2/60", selected && "bg-surface-2")}
                  >
                    <td className={td}>
                      <Link
                        href={openHref(r)}
                        data-open
                        className="rounded font-medium hover:underline focus-visible:outline-2 focus-visible:outline-purple-bright"
                      >
                        {r.clientName}
                        <span className="sr-only">, {r.subagentName}, open {r.lastRun ? "latest run" : "task"}</span>
                      </Link>
                    </td>
                    <td className={cn(td, "text-text-dim")}>{r.subagentName}</td>
                    <td className={td}><Due r={r} /></td>
                    <td className={td}><Status {...TASK_STATUS[r.status]} /></td>
                    <td className={td}>
                      {r.lastRun ? <Status {...RUN_STATUS[r.lastRun.status]} /> : <span className="text-text-dim">No run yet</span>}
                    </td>
                    <td className={cn(td, "text-text-dim whitespace-nowrap")}>{r.autonomy ? AUTONOMY_WORD[r.autonomy] : "—"}</td>
                    <td className={cn(td, "text-right")}>
                      <span className="inline-flex items-center gap-2">
                        {review && (
                          <Button variant="secondary" size="sm" asChild>
                            <Link href={review} aria-keyshortcuts={selected ? "r" : undefined}>
                              Review<span className="sr-only"> {r.clientName}</span>
                            </Link>
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={!!r.startBlock || startingId !== null}
                          title={r.startBlock ?? undefined}
                          aria-describedby={r.startBlock ? `start-block-${r.id}` : undefined}
                          onClick={() => onStart(r)}
                        >
                          <Play aria-hidden />
                          {startingId === r.id ? "Starting…" : "Start run"}
                          <span className="sr-only"> for {r.clientName}</span>
                        </Button>
                        {r.startBlock && <span id={`start-block-${r.id}`} className="sr-only">{r.startBlock}</span>}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <p aria-hidden className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-dim">
        <span><Kbd>N</Kbd> new</span>
        <span><Kbd>J</Kbd>/<Kbd>K</Kbd> move</span>
        <span><Kbd>Enter</Kbd> open</span>
        <span><Kbd>R</Kbd> review</span>
        <span><Kbd>/</Kbd> ask</span>
        <span><Kbd>?</Kbd> all shortcuts</span>
      </p>

      <Dialog.Root open={helpOpen} onOpenChange={setHelpOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60" />
          <Dialog.Content className="fixed top-1/2 left-1/2 z-50 flex w-full max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl border bg-surface p-5">
            <div className="flex items-start justify-between gap-3">
              <Dialog.Title className="font-medium">Keyboard shortcuts</Dialog.Title>
              <Dialog.Close asChild>
                <Button variant="ghost" size="icon" aria-label="Close">
                  <X aria-hidden />
                </Button>
              </Dialog.Close>
            </div>
            <Dialog.Description className="text-sm text-text-dim">
              They work on the Queue when you are not typing in a field.
            </Dialog.Description>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              {SHORTCUTS.map((s) => (
                <div key={s.what} className="contents">
                  <dt>{s.keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</dt>
                  <dd className="text-text-dim">{s.what}</dd>
                </div>
              ))}
            </dl>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

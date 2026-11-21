import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AUTONOMY_WORD, MODE_WORD, RUN_STATUS, TASK_STATUS } from "@/app/(app)/queue/status";
import { Status } from "@/app/(app)/settings/Status";
import { taskWithRuns } from "@/lib/queue";
import { withRequestUser } from "@/lib/session";

export const metadata: Metadata = { title: "Task" };

const fmt = (d: Date | null) =>
  d ? d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "—";
const th = "h-8 px-3 text-left text-xs font-medium text-text-dim";
const td = "h-9 px-3";
const link = "rounded underline underline-offset-2 hover:text-text focus-visible:outline-2 focus-visible:outline-purple-bright";

/** One task and its runs, newest first. Each run opens its run page. */
export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const data = await withRequestUser((tx) => taskWithRuns(tx, id.data));
  if (!data) notFound();
  const { task, runs } = data;

  return (
    <div className="flex max-w-5xl flex-col gap-4 p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">
          {task.clientName} · {task.subagentName}
        </h1>
        <p className="flex flex-wrap items-center gap-3 text-sm text-text-dim">
          <Status {...TASK_STATUS[task.status]} />
          <span>Due <span className="font-mono">{task.dueAt ? task.dueAt.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }) : "—"}</span></span>
          <Link href="/queue" className={link}>Queue</Link>
        </p>
      </div>

      <section aria-labelledby="runs-heading" className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
        <h2 id="runs-heading" className="font-medium">Runs</h2>
        {runs.length === 0 ? (
          <p className="text-sm text-text-dim">
            No runs yet. <Link href="/queue" className={link}>Start one from the Queue</Link>.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th scope="col" className={th}>Created</th>
                  <th scope="col" className={th}>Status</th>
                  <th scope="col" className={th}>Mode</th>
                  <th scope="col" className={th}>Autonomy</th>
                  <th scope="col" className={th}>Skill</th>
                  <th scope="col" className={th}>Ended</th>
                  <th scope="col" className={th}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} className="border-b last:border-b-0">
                    <td className={`${td} font-mono`}>{fmt(r.createdAt)}</td>
                    <td className={td}><Status {...RUN_STATUS[r.status]} /></td>
                    <td className={td}>{MODE_WORD[r.mode]}</td>
                    <td className={td}>{AUTONOMY_WORD[r.autonomyLevel]}</td>
                    <td className={`${td} font-mono`}>v{r.skillVersion}</td>
                    <td className={`${td} font-mono text-text-dim`}>{fmt(r.endedAt)}</td>
                    <td className={`${td} text-right`}>
                      <Link href={`/runs/${r.id}`} className={link}>
                        Open run<span className="sr-only"> from {fmt(r.createdAt)}</span>
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

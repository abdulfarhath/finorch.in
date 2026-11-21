import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Camera, FileText, Receipt } from "lucide-react";
import { z } from "zod";
import { clients, eq, runs, subagents, tasks } from "@orchesh/db";
import { KIND_LABEL, listEvidence } from "@/lib/evidence";
import { withRequestUser } from "@/lib/session";

export const metadata: Metadata = { title: "Evidence" };

const fmtTime = (d: Date) => d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const KIND_ICON = { screenshot: Camera, receipt: Receipt } as const;

/** A run's evidence: masked screenshots and receipts (docs/03 §5). Each view opens the image from the BlobStore. */
export default async function RunEvidencePage({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const runId = id.data;

  const data = await withRequestUser(async (tx) => {
    const [run] = await tx.select({ status: runs.status, clientName: clients.displayName, subagentName: subagents.name })
      .from(runs)
      .innerJoin(tasks, eq(tasks.id, runs.taskId))
      .innerJoin(clients, eq(clients.id, tasks.clientId))
      .innerJoin(subagents, eq(subagents.id, tasks.subagentId))
      .where(eq(runs.id, runId))
      .limit(1);
    return run ? { run, items: await listEvidence(tx, runId) } : null;
  });
  if (!data) notFound();
  const { run, items } = data;

  return (
    <div className="flex max-w-4xl flex-col gap-6 p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Evidence</h1>
        <p className="text-sm text-text-dim">
          {run.clientName} · {run.subagentName} · run {run.status.replaceAll("_", " ")}
        </p>
        <p className="text-sm text-text-dim">Values were covered in the browser before each screenshot was taken.</p>
      </div>

      <section aria-labelledby="evidence-heading" className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
        <h2 id="evidence-heading" className="font-medium">Screenshots and receipts</h2>
        {items.length === 0 ? (
          <p className="text-sm text-text-dim">No evidence for this run yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-text-dim">
              <tr className="h-8 border-b">
                <th scope="col" className="px-3 font-medium">Kind</th>
                <th scope="col" className="px-3 font-medium">Step</th>
                <th scope="col" className="px-3 font-medium">Captured</th>
                <th scope="col" className="px-3 font-medium">SHA-256</th>
                <th scope="col" className="px-3 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {items.map((e) => {
                const Icon = KIND_ICON[e.kind as keyof typeof KIND_ICON] ?? FileText;
                const label = KIND_LABEL[e.kind] ?? e.kind;
                return (
                  <tr key={e.id} className="h-9 border-b last:border-b-0">
                    <td className="px-3">
                      <span className="inline-flex items-center gap-2">
                        <Icon aria-hidden className="size-4 text-text-dim" />
                        {label}
                      </span>
                    </td>
                    <td className="px-3 font-mono text-text-dim">{e.stepId ?? "—"}</td>
                    <td className="px-3 font-mono text-text-dim">{fmtTime(e.createdAt)}</td>
                    <td className="px-3 font-mono text-text-dim" title={e.sha256}>{e.sha256.slice(0, 12)}…</td>
                    <td className="px-3 text-right">
                      <a
                        href={`/api/evidence/${e.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded text-sm underline underline-offset-2 hover:text-text focus-visible:outline-2"
                      >
                        View<span className="sr-only"> {label.toLowerCase()} from {fmtTime(e.createdAt)} (opens in a new tab)</span>
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

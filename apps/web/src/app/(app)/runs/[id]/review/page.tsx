import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  CircleAlert, CircleCheck, CircleDashed, CircleDot, CircleX, Clock, FileUp, Hand, History, Loader, Pause,
  PencilLine, Send, Square, UserRound,
} from "lucide-react";
import { z } from "zod";
import { SkillIntegrityError } from "@orchesh/db";
import { zRunStatus, type RunStatus } from "@orchesh/shared";
import { Status } from "@/app/(app)/settings/Status";
import { loadReview, ReviewError, type CheckState, type FillState, type ValueSource } from "@/lib/review";
import { withRequestUser } from "@/lib/session";
import { ApproveButton } from "./ApproveButton";
import { RevealValue } from "./RevealValue";

export const metadata: Metadata = { title: "Review before submit" };

type S = React.ComponentProps<typeof Status>;

const RUN_STATUS: Record<RunStatus, S> = {
  queued: { icon: Clock, word: "Queued", tone: "dim" },
  running: { icon: Loader, word: "Running", tone: "green" },
  waiting_human: { icon: Hand, word: "Needs you", tone: "amber" },
  paused: { icon: Pause, word: "Paused", tone: "amber" },
  ready_to_submit: { icon: UserRound, word: "Ready for your review", tone: "amber" },
  done: { icon: CircleCheck, word: "Done", tone: "green" },
  failed: { icon: CircleX, word: "Failed", tone: "red" },
  stopped: { icon: Square, word: "Stopped", tone: "dim" },
};

const SOURCE: Record<ValueSource, S> = {
  manual: { icon: PencilLine, word: "Profile", tone: "dim" },
  upload: { icon: FileUp, word: "Upload", tone: "dim" },
  you: { icon: UserRound, word: "You", tone: "dim" },
};

const CHECK: Record<CheckState, S> = {
  pass: { icon: CircleCheck, word: "Passes", tone: "green" },
  fail: { icon: CircleX, word: "Fails", tone: "red" },
  missing: { icon: CircleAlert, word: "No value", tone: "red" },
  empty: { icon: CircleDashed, word: "Optional, empty", tone: "dim" },
  none: { icon: CircleDashed, word: "No check set", tone: "dim" },
};

const FILL: Record<FillState, S> = {
  ok: { icon: CircleCheck, word: "Filled", tone: "green" },
  failed: { icon: CircleX, word: "Failed", tone: "red" },
  human: { icon: Hand, word: "Done by you", tone: "green" },
  not_reached: { icon: CircleDot, word: "Not reached", tone: "dim" },
};

/** Review screen (B7.4, docs/09 §4): field, masked value, source, check, portal fill, changed since run start (U4). */
export default async function RunReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const runId = id.data;

  const data = await withRequestUser(async (tx) => {
    try {
      return { review: await loadReview(tx, runId) };
    } catch (e) {
      if (e instanceof ReviewError) return null;
      if (e instanceof SkillIntegrityError) return { error: "This skill version failed its integrity check. The review cannot be shown." };
      throw e;
    }
  });
  if (!data) notFound();
  if ("error" in data) {
    return (
      <div className="flex max-w-5xl flex-col gap-4 p-6">
        <h1 className="text-xl font-semibold">Review before submit</h1>
        <p role="alert" className="flex items-center gap-2 text-sm text-red">
          <CircleX aria-hidden className="size-4 shrink-0" />
          {data.error}
        </p>
      </div>
    );
  }
  const r = data.review;
  const ready = r.status === zRunStatus.enum.ready_to_submit;
  const { total, filled, failing, changed } = r.summary;
  const profileHref = `/clients/${r.clientId}`;

  return (
    <div className="flex max-w-5xl flex-col gap-6 p-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold">Review before submit · {r.clientName}</h1>
        <div className="flex flex-wrap items-center gap-3 text-sm text-text-dim">
          <span>{r.subagentName}</span>
          <Status {...RUN_STATUS[r.status]} />
        </div>
        <ul aria-label="Summary" className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <li>
            <span className="font-mono">{filled}</span> of <span className="font-mono">{total}</span> fields filled
          </li>
          <li>
            <Status
              icon={failing > 0 ? CircleX : CircleCheck}
              word={`${failing} ${failing === 1 ? "check" : "checks"} failing`}
              tone={failing > 0 ? "red" : "green"}
            />
          </li>
          <li>
            <Status
              icon={History}
              word={`${changed} changed since this run started`}
              tone={changed > 0 ? "amber" : "dim"}
            />
          </li>
        </ul>
        <p className="text-sm text-text-dim">
          Values are shown masked. Use Show to see one value; each view is logged. Values are never sent to the AI.
        </p>
      </div>

      {r.pages.length === 0 && (
        <p className="rounded-xl border bg-surface p-4 text-sm text-text-dim">This skill fills no profile fields.</p>
      )}

      {r.pages.map((p, i) => (
        <section key={p.page} aria-labelledby={`page-${i}`} className="overflow-x-auto rounded-xl border bg-surface">
          <h2 id={`page-${i}`} className="border-b px-3 py-2 font-medium">{p.page || "Page"}</h2>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-text-dim">
              <tr className="h-8 border-b">
                <th scope="col" className="w-48 px-3 font-medium">Field</th>
                <th scope="col" className="px-3 font-medium">Value</th>
                <th scope="col" className="px-3 font-medium">Source</th>
                <th scope="col" className="px-3 font-medium">Check</th>
                <th scope="col" className="px-3 font-medium">On the portal</th>
                <th scope="col" className="px-3 font-medium">Changed</th>
              </tr>
            </thead>
            <tbody>
              {p.rows.map((f) => (
                <tr key={f.bind} className="h-9 border-b align-middle last:border-b-0">
                  <th scope="row" className="px-3 text-left font-normal text-text-dim">{f.label}</th>
                  <td className="px-3 py-1">
                    {f.shown === null ? (
                      <span className="text-text-faint">—<span className="sr-only">No value</span></span>
                    ) : f.canReveal ? (
                      <RevealValue runId={r.runId} bind={f.bind} label={f.label} masked={f.shown} />
                    ) : (
                      <span className="font-mono">{f.shown}</span>
                    )}
                  </td>
                  <td className="px-3">
                    {f.source ? <Status {...SOURCE[f.source]} /> : <span className="text-text-faint">—<span className="sr-only">None</span></span>}
                  </td>
                  <td className="px-3"><Status {...CHECK[f.check]} /></td>
                  <td className="px-3"><Status {...FILL[f.fill]} /></td>
                  <td className="px-3">
                    {f.changed ? (
                      <Status icon={History} word="Changed since this run started" tone="amber" />
                    ) : (
                      <span className="text-text-faint">—<span className="sr-only">Not changed</span></span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}

      <section aria-labelledby="actions-heading" className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
        <h2 id="actions-heading" className="font-medium">Next step</h2>
        {ready ? (
          <>
            <p id="approve-note" className="flex items-start gap-2 text-sm text-text-dim">
              <Send aria-hidden className="mt-0.5 size-4 shrink-0" />
              Approving hands the run back to the extension. It stops at the submit step; you submit on the portal yourself.
            </p>
            {changed > 0 && (
              <p className="flex items-start gap-2 text-sm text-amber">
                <History aria-hidden className="mt-0.5 size-4 shrink-0" />
                Some values changed after this run started. The portal may still hold the old value: check those fields there before you submit.
              </p>
            )}
            {failing > 0 && (
              <p className="flex items-start gap-2 text-sm text-red">
                <CircleX aria-hidden className="mt-0.5 size-4 shrink-0" />
                Fix the failing checks in the client profile before you approve.
              </p>
            )}
            <div className="flex flex-wrap items-start gap-3">
              <ApproveButton runId={r.runId} disabled={failing > 0} />
              {failing > 0 && (
                <Link href={profileHref} className="inline-flex h-9 items-center rounded-lg border border-border-strong px-4 text-sm font-medium hover:bg-surface-2">
                  Back to client profile
                </Link>
              )}
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-text-dim">
              This run is not waiting for review ({RUN_STATUS[r.status].word.toLowerCase()}). This page is read-only.
            </p>
            {failing > 0 && (
              <Link href={profileHref} className="self-start text-sm text-text-dim underline hover:text-text">
                Back to client profile
              </Link>
            )}
          </>
        )}
      </section>
    </div>
  );
}

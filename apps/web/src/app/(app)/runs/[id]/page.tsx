import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CircleCheck, CircleX, Clock, Hand, Wrench } from "lucide-react";
import { z } from "zod";
import { isTerminal, PAUSE_REPAIR, RUN_TRANSITIONS, RunError } from "@orchesh/db";
import { zRunStatus } from "@orchesh/shared";
import { AUTONOMY_WORD, GATE_WORD, METHOD_WORD, MODE_WORD, RUN_STATUS, TIER_WORD } from "@/app/(app)/queue/status";
import { Status } from "@/app/(app)/settings/Status";
import { extensionId } from "@/lib/extension-id";
import { runPage } from "@/lib/queue";
import { withRequestUser } from "@/lib/session";
import { HoldState, LegalHold } from "@/app/(app)/clients/LegalHold";
import { setRunHold } from "./hold-actions";
import { RunControls } from "./RunControls";

export const metadata: Metadata = { title: "Run" };

const S = zRunStatus.enum;
const fmt = (d: Date | null) =>
  d ? d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "—";
const n = (v: number) => v.toLocaleString("en-IN");
const dur = (secs: number) => (secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)} min ${secs % 60} s`);

const th = "h-8 px-3 text-left text-xs font-medium text-text-dim";
const thNum = `${th} text-right`;
const td = "h-9 px-3";
const tdNum = `${td} text-right font-mono`;
const link = "rounded text-sm underline underline-offset-2 hover:text-text focus-visible:outline-2 focus-visible:outline-purple-bright";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-text-dim">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

/** Task detail = run page (docs/09 §1): status, mode, autonomy, steps, gates, controls. Facts from the DB (R13). */
export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const data = await withRequestUser((tx) => runPage(tx, id.data)).catch((e: unknown) => {
    if (e instanceof RunError) return null;
    throw e;
  });
  if (!data) notFound();
  const { run, steps, gates, ctx, pauseReason } = data;

  const openGate = gates.find((g) => !g.closedAt) ?? null;
  const repair = pauseReason?.startsWith(PAUSE_REPAIR) ?? false;
  const terminal = isTerminal(run.status);
  const now = Date.now();

  return (
    <div className="flex max-w-5xl flex-col gap-4 p-6">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold">
            {ctx.clientName} · {ctx.subagentName}
          </h1>
          <HoldState held={run.legalHold} />
        </div>
        <p className="flex flex-wrap gap-3 text-sm text-text-dim">
          <Link href={`/runs/${run.id}/review`} className={link}>Review</Link>
          <Link href={`/runs/${run.id}/evidence`} className={link}>Evidence</Link>
          <Link href={`/tasks/${run.taskId}`} className={link}>All runs of this task</Link>
          <Link href="/queue" className={link}>Queue</Link>
        </p>
      </div>

      <section aria-labelledby="run-heading" className="flex flex-col gap-4 rounded-xl border bg-surface p-4">
        <h2 id="run-heading" className="sr-only">Run</h2>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Fact label="Status"><Status {...RUN_STATUS[run.status]} /></Fact>
          <Fact label="Mode">{MODE_WORD[run.mode]}</Fact>
          <Fact label="Autonomy">{AUTONOMY_WORD[run.autonomyLevel]}</Fact>
          <Fact label="Skill version"><span className="font-mono">v{ctx.skillVersion}</span></Fact>
          <Fact label="Started"><span className="font-mono">{fmt(run.startedAt)}</span></Fact>
          <Fact label="Ended"><span className="font-mono">{fmt(run.endedAt)}</span></Fact>
          <Fact label="Tokens"><span className="font-mono">{n(run.tokensTotal)}</span></Fact>
          <Fact label="Your time at gates"><span className="font-mono">{dur(run.activeHumanS)}</span></Fact>
        </dl>

        {openGate && !terminal && (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Status icon={Hand} word={`Needs you: ${GATE_WORD[openGate.kind]}`} tone="amber" />
            <span className="text-text-dim">Finish it on the portal tab, then press Continue.</span>
          </p>
        )}
        {run.status === S.paused && pauseReason && (repair ? (
          <div className="flex flex-col gap-1 text-sm">
            <Status icon={Wrench} word={PAUSE_REPAIR} tone="amber" />
            <p>{pauseReason.slice(PAUSE_REPAIR.length).replace(/^:\s*/, "")}</p>
            <p className="text-text-dim">
              Resume only checks the page again. To go on, <Link href="/teach" className={link}>teach the sub-agent again</Link> on
              the changed portal; or stop this run.
            </p>
          </div>
        ) : (
          <p className="text-sm">
            <span className="text-text-dim">Why it paused: </span>
            {pauseReason}
          </p>
        ))}

        {!terminal && (
          <RunControls
            runId={run.id}
            extensionId={extensionId()}
            canPause={RUN_TRANSITIONS[run.status].includes(S.paused)}
            canResume={run.status === S.paused}
            canStop={RUN_TRANSITIONS[run.status].includes(S.stopped)}
            canContinue={!!openGate}
          />
        )}
      </section>

      <section aria-labelledby="steps-heading" className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
        <h2 id="steps-heading" className="font-medium">Steps</h2>
        {steps.length === 0 ? (
          <p className="text-sm text-text-dim">No steps logged yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th scope="col" className={th}>Step</th>
                  <th scope="col" className={th}>Tier</th>
                  <th scope="col" className={th}>Method</th>
                  <th scope="col" className={th}>Check</th>
                  <th scope="col" className={th}>Failure</th>
                  <th scope="col" className={thNum}>Time (ms)</th>
                  <th scope="col" className={thNum}>AI turns</th>
                </tr>
              </thead>
              <tbody>
                {steps.map((s) => (
                  <tr key={s.id} className="border-b last:border-b-0">
                    <td className={`${td} font-mono`}>
                      {s.stepId}
                      {s.stepId === run.confirmedStepId && <span className="text-text-dim"> · last confirmed</span>}
                    </td>
                    <td className={td}>{s.tier ? TIER_WORD[s.tier] : "—"}</td>
                    <td className={td}>{s.method ? METHOD_WORD[s.method] : "—"}</td>
                    <td className={td}>
                      {s.ok === null ? (
                        <Status icon={Clock} word="Not checked" tone="dim" />
                      ) : s.ok ? (
                        <Status icon={CircleCheck} word="Passed" tone="green" />
                      ) : (
                        <Status icon={CircleX} word="Failed" tone="red" />
                      )}
                    </td>
                    <td className={`${td} font-mono text-text-dim`}>{s.failureClass ?? "—"}</td>
                    <td className={tdNum}>{s.ms === null ? "—" : n(s.ms)}</td>
                    <td className={tdNum}>{s.aiTurns}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="gates-heading" className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
        <h2 id="gates-heading" className="font-medium">Gates</h2>
        <p className="text-sm text-text-dim">You do every gate yourself: login, captcha, OTP, signing, payment, final submit.</p>
        {gates.length === 0 ? (
          <p className="text-sm text-text-dim">No gates yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th scope="col" className={th}>Gate</th>
                  <th scope="col" className={th}>Step</th>
                  <th scope="col" className={th}>Opened</th>
                  <th scope="col" className={th}>Closed</th>
                  <th scope="col" className={thNum}>Your time</th>
                </tr>
              </thead>
              <tbody>
                {gates.map((g) => {
                  const end = g.closedAt?.getTime() ?? now;
                  return (
                    <tr key={g.id} className="border-b last:border-b-0">
                      <td className={td}>{GATE_WORD[g.kind]}</td>
                      <td className={`${td} font-mono text-text-dim`}>{g.stepId ?? "—"}</td>
                      <td className={`${td} font-mono`}>{fmt(g.openedAt)}</td>
                      <td className={td}>
                        {g.closedAt ? (
                          <span className="font-mono">{fmt(g.closedAt)}</span>
                        ) : (
                          <Status icon={Hand} word="Open: needs you" tone="amber" />
                        )}
                      </td>
                      <td className={tdNum}>
                        {dur(Math.max(0, Math.round((end - g.openedAt.getTime()) / 1000)))}
                        {!g.closedAt && <span className="text-text-dim"> so far</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="hold-heading" className="rounded-xl border bg-surface p-4">
        <LegalHold held={run.legalHold} covers="this run's steps, gates and evidence" action={setRunHold.bind(null, run.id)} />
      </section>
    </div>
  );
}

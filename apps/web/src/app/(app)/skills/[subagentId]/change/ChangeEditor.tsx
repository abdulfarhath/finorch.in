"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CircleAlert, Equal, FileDiff, ShieldAlert, ShieldCheck, TriangleAlert } from "lucide-react";
import { Status } from "@/app/(app)/settings/Status";
import { SkillDiff } from "@/components/SkillDiff";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/field";
import type { FileKey, Preview, RawFiles } from "@/lib/skill-change";
import { approveAction, proposeAction, type ApproveState, type ProposeState } from "../actions";

const KEYS: FileKey[] = ["recipe", "fieldmap", "gates"];
const LABEL: Record<FileKey, string> = { recipe: "recipe.json", fieldmap: "fieldmap.json", gates: "gates.json" };
const RISK = {
  low: { icon: ShieldCheck, word: "Low risk", tone: "green" },
  medium: { icon: TriangleAlert, word: "Medium risk", tone: "amber" },
  high: { icon: ShieldAlert, word: "High risk", tone: "red" },
} as const;

function ApproveForm({ p }: { p: Preview }) {
  const [state, action, pending] = useActionState<ApproveState, FormData>(approveAction, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="subagentId" value={p.subagentId} />
      <input type="hidden" name="baseSkillId" value={p.baseSkillId} />
      <input type="hidden" name="hash" value={p.hash} />
      {KEYS.map((k) => <input key={k} type="hidden" name={k} value={p.files[k]} />)}
      <FormMessage error={state.error} />
      <div>
        <Button type="submit" variant="primary" disabled={pending}>
          <ShieldCheck aria-hidden />
          {pending ? "Approving…" : "Approve and sign"}
        </Button>
      </div>
      <p className="text-xs text-text-dim">
        Signs exactly the files in this diff as v{p.baseVersion + 1} and retires v{p.baseVersion}. The new version starts at
        autonomy “Suggest”. Gates stay yours at every level.
      </p>
    </form>
  );
}

function PreviewView({ p }: { p: Preview }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [p]);
  return (
    <section aria-labelledby="preview-heading" className="flex flex-col gap-4 rounded-xl border bg-surface p-4">
      <h2 id="preview-heading" ref={ref} tabIndex={-1} className="font-medium outline-none">Diff against live v{p.baseVersion}</h2>
      {p.noChange ? (
        <p className="flex items-center gap-2 text-sm">
          <Status icon={Equal} word="No change" tone="dim" />
          <span className="text-text-dim">The files match the live version. No new version is made.</span>
        </p>
      ) : (
        <>
          {p.newDomains.length > 0 && (
            <div role="note" className="flex flex-col gap-1 rounded-lg border border-amber/50 p-3 text-sm">
              {p.newDomains.map((d) => (
                <p key={d} className="flex items-start gap-1.5">
                  <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-amber" />
                  <span>
                    New domain <span className="font-mono">{d}</span> needs a legality check before a run goes there.{" "}
                    <Link href="/settings/rules" className="text-purple-light underline underline-offset-2">Check site rules</Link>
                  </span>
                </p>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-2 rounded-lg border p-3">
            <h3 className="text-sm font-semibold">AI summary <span className="font-normal text-text-dim">(check it against the diff)</span></h3>
            {p.summary ? (
              <>
                <p className="flex flex-wrap items-center gap-2 text-sm"><Status {...RISK[p.summary.risk]} /> {p.summary.headline}</p>
                <ul className="list-disc pl-5 text-sm text-text-dim">
                  {p.summary.changes.map((c, i) => <li key={i}>{c}</li>)}
                </ul>
              </>
            ) : (
              <p className="flex items-center gap-1.5 text-sm text-text-dim"><CircleAlert aria-hidden className="size-4 shrink-0" />{p.summaryError}</p>
            )}
          </div>
          <SkillDiff before={p.before} after={p.after} />
          <ApproveForm p={p} />
        </>
      )}
    </section>
  );
}

/** Editor for the three skill files (A-37). "Show diff" validates (zod + cross-file) and writes nothing. */
export function ChangeEditor({ subagentId, initial }: { subagentId: string; initial: RawFiles }) {
  const [state, action, pending] = useActionState<ProposeState, FormData>(proposeAction, {});
  const [files, setFiles] = useState(initial);
  const [dirty, setDirty] = useState(false);
  useEffect(() => setDirty(false), [state]);

  return (
    <div className="flex flex-col gap-6">
      <form action={action} className="flex flex-col gap-4 rounded-xl border bg-surface p-4">
        <input type="hidden" name="subagentId" value={subagentId} />
        {KEYS.map((k) => {
          const err = state.errors?.[k];
          return (
            <div key={k} className="flex flex-col gap-1.5">
              <label htmlFor={`file-${k}`} className="font-mono text-sm font-medium">{LABEL[k]}</label>
              <textarea
                id={`file-${k}`}
                name={k}
                value={files[k]}
                onChange={(e) => { setFiles({ ...files, [k]: e.target.value }); setDirty(true); }}
                rows={k === "recipe" ? 18 : 8}
                spellCheck={false}
                aria-invalid={err ? true : undefined}
                aria-describedby={err ? `file-${k}-error` : undefined}
                className="rounded-lg border border-border-strong bg-bg p-2 font-mono text-xs aria-invalid:border-red"
              />
              {err && (
                <p id={`file-${k}-error`} className="flex items-start gap-1 text-xs text-red">
                  <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  <span className="break-words">{err}</span>
                </p>
              )}
            </div>
          );
        })}
        <FormMessage error={state.error ?? (state.errors ? "Fix the files marked above." : undefined)} />
        <div>
          <Button type="submit" disabled={pending}>
            <FileDiff aria-hidden />
            {pending ? "Checking…" : "Show diff"}
          </Button>
        </div>
      </form>
      {state.preview && !dirty && <PreviewView p={state.preview} />}
      {state.preview && dirty && (
        <p className="text-sm text-text-dim">You edited the files after the diff. Show the diff again to approve.</p>
      )}
    </div>
  );
}

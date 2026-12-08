"use client";

/**
 * #5 WORKFLOWS: the visual editor. A vertical LIST of steps (blocks): add one of a kind, move it up or down with
 * buttons (keyboard and screen reader friendly, no drag library), delete it, open it to set it up in place. The model
 * (lib/workflows/editor-model.ts) is pure and tested; this file is the thin view. Save is the one main button; the
 * same zod check the server runs shows its messages next to the step they belong to.
 */
import { useId, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowLeft, ArrowUp, ChevronDown, ChevronRight, CircleAlert, Plus, Trash2, X } from "lucide-react";
import { WORKFLOW_BLOCK_KINDS, WORKFLOW_UI_TERMS as T, type WorkflowBlockKind } from "@orchesh/shared";
import { FormMessage } from "@/components/ui/field";
import {
  addBlock, blockTitle, canAddBlock, cronToWords, CRON_PRESETS, deleteBlock, freshBlockId, isSessionName, isValueName, moveBlock, namesAvailable, presetOf,
  updateBlock, validateDraft, type DraftErrors, type WorkflowDraft,
} from "@/lib/workflows/editor-model";
import { archiveWorkflow, runWorkflowNow, saveWorkflow } from "./actions";
import { BlockForm, type SkillOption } from "./BlockForm";
import { NameList } from "./fields";

export interface EditorProps {
  /** Set for an existing workflow. */
  id?: string;
  initial: WorkflowDraft;
  skills: SkillOption[];
  /** The live saved state's number and the earlier ones (numbers and dates as text). */
  version?: number;
  saves?: { version: number; when: string }[];
}

export function WorkflowEditor({ id, initial, skills, version, saves = [] }: EditorProps) {
  const router = useRouter();
  const uid = useId();
  const [d, setD] = useState<WorkflowDraft>(initial);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<DraftErrors | null>(null);
  const [said, setSaid] = useState("");
  const [formError, setFormError] = useState<string | undefined>();
  const [dirty, setDirty] = useState(!id);
  const [kind, setKind] = useState<WorkflowBlockKind>("skill");
  const [live, setLive] = useState(version);
  const [startVals, setStartVals] = useState<Record<string, string>>({});
  const [pending, run] = useTransition();
  const [busy, setBusy] = useState<"save" | "run" | "archive" | null>(null);

  const change = (f: (x: WorkflowDraft) => WorkflowDraft) => { setD(f); setDirty(true); setSaid(""); };
  const toggle = (bid: string) => setOpen((s) => { const n = new Set(s); if (n.has(bid)) n.delete(bid); else n.add(bid); return n; });

  const add = () => {
    const bid = freshBlockId(d.blocks.map((b) => b.id));
    change((x) => ({ ...x, blocks: addBlock(x.blocks, kind, bid) }));
    setOpen((s) => new Set(s).add(bid));
  };

  const save = () => {
    setFormError(undefined);
    const v = validateDraft(d);
    if (!v.ok) {
      setErrors(v.errors);
      // open the steps that need a fix, so the message is next to the field
      setOpen((s) => new Set([...s, ...Object.keys(v.errors.byBlock)]));
      setSaid(T.fixFirst(v.errors.count));
      return;
    }
    setErrors(null);
    setBusy("save");
    run(async () => {
      const r = await saveWorkflow({ id, save: v.save });
      setBusy(null);
      if (r.errors) { setErrors(r.errors); setSaid(T.fixFirst(r.errors.count)); return; }
      if (r.error) { setFormError(r.error); return; }
      setDirty(false);
      setLive(r.version);
      setSaid(T.savedOk);
      if (!id && r.id) router.replace(`/workflows/${r.id}`);
      else router.refresh();
    });
  };

  const runNow = () => {
    if (!id) return;
    setFormError(undefined);
    const values = Object.fromEntries(d.startValues.map((n) => [n, startVals[n] ?? ""]));
    if (d.startValues.some((n) => !values[n])) { setFormError(T.startNeeds); return; }
    setBusy("run");
    run(async () => {
      const r = await runWorkflowNow({ id, values: d.startValues.length ? values : undefined });
      setBusy(null);
      if (r.error || !r.id) { setFormError(r.error ?? ""); return; }
      router.push(`/workflows/runs/${r.id}`);
    });
  };

  const remove = () => {
    if (!id) return;
    setBusy("archive");
    run(async () => {
      const r = await archiveWorkflow({ id });
      setBusy(null);
      if (r.error) { setFormError(r.error); return; }
      router.push("/workflows");
    });
  };

  const preset = presetOf(d.schedule);
  const words = cronToWords(d.schedule);

  return (
    <form className="wf-page wf-form" noValidate onSubmit={(e) => { e.preventDefault(); save(); }} aria-labelledby={`${uid}-title`}>
      <div className="wf-head">
        <Link className="wf-back" href="/workflows"><ArrowLeft aria-hidden size={16} />{T.back}</Link>
      </div>
      <div className="section-head">
        <h1 id={`${uid}-title`}>{id ? (d.name || T.newTitle) : T.newTitle}</h1>
        {live != null && <span className="note">{T.saved(live)}</span>}
      </div>

      <div className="wf-section">
        <div className="field">
          <label htmlFor={`${uid}-name`}>{T.nameLabel}</label>
          <input id={`${uid}-name`} className="input wf-text" value={d.name} maxLength={80} placeholder={T.namePlaceholder} autoComplete="off" aria-invalid={errors?.general.includes("Give the workflow a name") ? true : undefined} onChange={(e) => change((x) => ({ ...x, name: e.target.value }))} />
        </div>
      </div>

      <div className="wf-section">
        <h2>{T.scheduleLabel}</h2>
        <div className="wf-row">
          <div className="field">
            <label htmlFor={`${uid}-sched`}>{T.scheduleLabel}</label>
            <select
              id={`${uid}-sched`} className="select wf-select" value={preset}
              onChange={(e) => {
                const p = CRON_PRESETS.find((x) => x.id === e.target.value);
                change((x) => ({ ...x, schedule: p ? p.cron : (x.schedule ?? "0 9 * * *") }));
              }}
            >
              {CRON_PRESETS.map((p) => <option key={p.id} value={p.id}>{T.presets[p.id]}</option>)}
              <option value="custom">{T.scheduleCustom}</option>
            </select>
          </div>
          {preset === "custom" && (
            <div className="field">
              <label htmlFor={`${uid}-cron`}>{T.scheduleCronLabel}</label>
              <input id={`${uid}-cron`} className="input wf-text" value={d.schedule ?? ""} autoComplete="off" spellCheck={false} aria-describedby={`${uid}-cron-n`} onChange={(e) => change((x) => ({ ...x, schedule: e.target.value }))} />
            </div>
          )}
        </div>
        {preset === "custom" && <p id={`${uid}-cron-n`} className="note">{T.scheduleCronNote}</p>}
        <p className="note" aria-live="polite">{words}</p>
      </div>

      <NameList
        id={`${uid}-start`} label={T.startLabel} note={T.startNote} names={d.startValues}
        onChange={(n) => change((x) => ({ ...x, startValues: n }))} example="session.gstin" accept={isSessionName}
      />

      <div className="wf-section">
        <h2>{T.blocksLabel}</h2>
        {d.blocks.length > 0 && (
          <ol className="wf-blocks">
            {d.blocks.map((b, i) => {
              const isOpen = open.has(b.id);
              const errs = errors?.byBlock[b.id] ?? [];
              const title = blockTitle(b);
              const names = namesAvailable(d.startValues, d.blocks, i);
              return (
                <li key={b.id} className={`wf-block${errs.length ? " has-error" : ""}`} aria-label={T.blockN(i + 1, T.kinds[b.kind], b.label)}>
                  <div className="wf-block__head">
                    <button type="button" className="wf-toggle" aria-expanded={isOpen} aria-controls={`${b.id}-panel`} aria-label={isOpen ? T.close(title) : T.edit(title)} onClick={() => toggle(b.id)}>
                      {isOpen ? <ChevronDown aria-hidden size={16} /> : <ChevronRight aria-hidden size={16} />}
                      <span className="wf-num">{i + 1}.</span>
                      <span className="wf-kind">{T.kinds[b.kind]}</span>
                      <span className="wf-btitle">{b.label.trim()}</span>
                      {errs.length > 0 && <span className="wf-fix"><CircleAlert aria-hidden size={14} />{T.blockHasErrors}</span>}
                    </button>
                    <div className="wf-tools">
                      <button type="button" className="wf-iconbtn" aria-label={T.moveUp(title)} disabled={i === 0} onClick={() => change((x) => ({ ...x, blocks: moveBlock(x.blocks, i, -1) }))}><ArrowUp aria-hidden size={16} /></button>
                      <button type="button" className="wf-iconbtn" aria-label={T.moveDown(title)} disabled={i === d.blocks.length - 1} onClick={() => change((x) => ({ ...x, blocks: moveBlock(x.blocks, i, 1) }))}><ArrowDown aria-hidden size={16} /></button>
                      <button type="button" className="wf-iconbtn" aria-label={T.remove(title)} onClick={() => change((x) => ({ ...x, blocks: deleteBlock(x.blocks, b.id) }))}><Trash2 aria-hidden size={16} /></button>
                    </div>
                  </div>
                  {errs.length > 0 && (
                    <ul className="wf-errors wf-blockerr" role="alert">
                      {errs.map((m) => <li key={m}><CircleAlert aria-hidden size={14} /><span>{m}</span></li>)}
                    </ul>
                  )}
                  <div id={`${b.id}-panel`} hidden={!isOpen}>
                    {isOpen && (
                      <BlockForm
                        block={b} index={i} blocks={d.blocks} names={names} skills={skills}
                        onChange={(patch) => change((x) => ({ ...x, blocks: updateBlock(x.blocks, b.id, patch) }))}
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        <div className="wf-add">
          <div className="field">
            <label htmlFor={`${uid}-kind`}>{T.addKind}</label>
            <select id={`${uid}-kind`} className="select wf-select" value={kind} onChange={(e) => setKind(e.target.value as WorkflowBlockKind)}>
              {WORKFLOW_BLOCK_KINDS.map((k) => <option key={k} value={k}>{T.kinds[k]}</option>)}
            </select>
          </div>
          <button type="button" className="btn btn--secondary" onClick={add} disabled={!canAddBlock(d.blocks)}><Plus aria-hidden size={16} />{T.addBlock}</button>
        </div>
      </div>

      {errors && errors.general.length > 0 && (
        <div className="wf-section" role="alert">
          <h2>{T.generalErrors}</h2>
          <ul className="wf-errors">{errors.general.map((m) => <li key={m}><CircleAlert aria-hidden size={14} /><span>{m}</span></li>)}</ul>
        </div>
      )}

      {id && d.startValues.length > 0 && (
        <div className="wf-section">
          <h2>{T.startLabel}</h2>
          {d.startValues.filter(isValueName).map((n) => (
            <div className="field" key={n}>
              <label htmlFor={`${uid}-sv-${n}`}>{n}</label>
              <input id={`${uid}-sv-${n}`} className="input wf-text" value={startVals[n] ?? ""} autoComplete="off" onChange={(e) => setStartVals((s) => ({ ...s, [n]: e.target.value }))} />
            </div>
          ))}
        </div>
      )}

      <FormMessage error={formError} />
      <p className="wf-said" role="status" aria-live="polite">{said}</p>

      <div className="wf-bar">
        <button type="submit" className="btn btn--primary" disabled={pending}>{busy === "save" ? T.saving : T.save}</button>
        {id && <button type="button" className="btn btn--secondary" onClick={runNow} disabled={pending || dirty}>{busy === "run" ? T.starting : T.runNow}</button>}
        {id && dirty && <span className="wf-said">{T.runSaveFirst}</span>}
        {id && <button type="button" className="btn btn--ghost" onClick={remove} disabled={pending}><X aria-hidden size={14} />{T.archive}</button>}
      </div>

      {saves.length > 1 && (
        <div className="wf-section">
          <h2>{T.more}</h2>
          <ul className="wf-saves">{saves.map((s) => <li key={s.version}>{T.saved(s.version)}, {s.when}</li>)}</ul>
        </div>
      )}
    </form>
  );
}

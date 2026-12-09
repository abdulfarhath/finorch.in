"use client";

/**
 * #5 WORKFLOWS: the settings of one block, in place. Pickers offer only names made by EARLIER steps or start values
 * (`names`, from namesAvailable), so a step can read nothing it was not given (by name only, R2). The owner types the
 * web address of a web call; everything else is a name or plain words.
 */
import { WORKFLOW_OUTCOMES, WORKFLOW_UI_TERMS as T, type WorkflowBlock } from "@orchesh/shared";
import { conditionTargets, FILE_EXAMPLE, fileNames, gotoTargets, NAME_EXAMPLE, blockTitle, isSessionName, sessionNames, tidyName } from "@/lib/workflows/editor-model";
import { NameList, NamePicker, PairsEditor, TemplateField } from "./fields";

export interface SkillOption { id: string; name: string; agentName: string }

type Cond = Extract<WorkflowBlock, { kind: "condition" }>;
const gotoOf = (t: Cond["then"]): string => (typeof t === "object" ? `goto:${t.goto}` : t);
const targetOf = (v: string): Cond["then"] => (v.startsWith("goto:") ? { goto: v.slice(5) } : v === "end" ? "end" : "next");

export function BlockForm({ block, index, blocks, names, skills, onChange }: {
  block: WorkflowBlock; index: number; blocks: readonly WorkflowBlock[]; names: readonly string[]; skills: readonly SkillOption[];
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const id = block.id;
  const skillPicker = (value: string) => (
    skills.length === 0 ? <p className="note">{T.noSkills}</p> : (
      <div className="field">
        <label htmlFor={`${id}-skill`}>{T.skillLabel}</label>
        <select id={`${id}-skill`} className="select wf-select" value={value} onChange={(e) => onChange({ subagentId: e.target.value })}>
          <option value="">{T.skillPick}</option>
          {skills.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.agentName})</option>)}
        </select>
      </div>
    )
  );
  const outputs = (value: string[]) => (
    <NameList id={`${id}-out`} label={T.outputsLabel} note={T.outputsNote} names={value} onChange={(n) => onChange({ outputs: n })} example={FILE_EXAMPLE} />
  );
  const inputs = (
    <PairsEditor
      id={`${id}-in`} label={T.inputsLabel} note={T.inputsNote} pairs={block.inputs} onChange={(p) => onChange({ inputs: p })} names={names}
      leftLabel={T.inputParam} leftPlaceholder={NAME_EXAMPLE} addLabel={T.addInput} removeLabel={T.removeInput} tidyLeft={tidyName}
    />
  );

  return (
    <div className="wf-block__body">
      <p className="wf-help">{T.kindHelp[block.kind]}</p>
      <div className="wf-row">
        <div className="field">
          <label htmlFor={`${id}-label`}>{T.labelLabel}</label>
          <input id={`${id}-label`} className="input wf-text" value={block.label} maxLength={80} autoComplete="off" onChange={(e) => onChange({ label: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-onfail`}>{T.onFailLabel}</label>
          <select id={`${id}-onfail`} className="select wf-select" value={block.onFail} onChange={(e) => onChange({ onFail: e.target.value })}>
            <option value="stop">{T.onFail.stop}</option>
            <option value="continue">{T.onFail.continue}</option>
          </select>
        </div>
      </div>

      {block.kind === "skill" && (<>{skillPicker(block.subagentId)}{inputs}{outputs(block.outputs)}</>)}

      {block.kind === "loop" && (
        <>
          <NamePicker id={`${id}-over`} label={T.overLabel} value={block.over} options={names} onChange={(v) => onChange({ over: v })} />
          {skillPicker(block.subagentId)}
          <div className="field">
            <label htmlFor={`${id}-item`}>{T.itemAsLabel}</label>
            <input id={`${id}-item`} className="input wf-text" value={block.itemAs} placeholder={NAME_EXAMPLE} autoComplete="off" spellCheck={false} onChange={(e) => onChange({ itemAs: tidyName(e.target.value) })} />
          </div>
          {inputs}
          {outputs(block.outputs)}
        </>
      )}

      {block.kind === "extract" && (
        <>
          <NamePicker id={`${id}-from`} label={T.fromLabel} value={block.from} options={fileNames(names)} onChange={(v) => onChange({ from: v })} />
          <div className="field">
            <label htmlFor={`${id}-as`}>{T.asLabel}</label>
            <input id={`${id}-as`} className="input wf-text" value={block.as} placeholder={FILE_EXAMPLE} autoComplete="off" spellCheck={false} onChange={(e) => onChange({ as: tidyName(e.target.value) })} />
          </div>
        </>
      )}

      {block.kind === "condition" && (() => {
        const before = conditionTargets(blocks, index);
        const after = gotoTargets(blocks, index);
        const choices = (
          <>
            <option value="next">{T.condNext}</option>
            <option value="end">{T.condEnd}</option>
            {after.map((b) => <option key={b.id} value={`goto:${b.id}`}>{T.condGoto(blockTitle(b))}</option>)}
          </>
        );
        return (
          <>
            {before.length === 0 && <p className="note">{T.noEarlier}</p>}
            <div className="wf-row">
              <div className="field">
                <label htmlFor={`${id}-test`}>{T.condBlockLabel}</label>
                <select id={`${id}-test`} className="select wf-select" value={block.block} onChange={(e) => onChange({ block: e.target.value })}>
                  <option value="">{T.skillPick}</option>
                  {before.map((b, i) => <option key={b.id} value={b.id}>{i + 1}. {blockTitle(b)}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor={`${id}-is`}>{T.condIsLabel}</label>
                <select id={`${id}-is`} className="select wf-select" value={block.is} onChange={(e) => onChange({ is: e.target.value })}>
                  {WORKFLOW_OUTCOMES.map((o) => <option key={o} value={o}>{T.outcomes[o]}</option>)}
                </select>
              </div>
            </div>
            <div className="wf-row">
              <div className="field">
                <label htmlFor={`${id}-then`}>{T.condThenLabel}</label>
                <select id={`${id}-then`} className="select wf-select" value={gotoOf(block.then)} onChange={(e) => onChange({ then: targetOf(e.target.value) })}>{choices}</select>
              </div>
              <div className="field">
                <label htmlFor={`${id}-else`}>{T.condElseLabel}</label>
                <select id={`${id}-else`} className="select wf-select" value={gotoOf(block.else)} onChange={(e) => onChange({ else: targetOf(e.target.value) })}>{choices}</select>
              </div>
            </div>
          </>
        );
      })()}

      {block.kind === "wait" && (
        <div className="field">
          <label htmlFor={`${id}-min`}>{T.minutesLabel}</label>
          <input id={`${id}-min`} className="input wf-text" type="number" inputMode="numeric" min={1} max={10080} value={Number.isFinite(block.minutes) ? block.minutes : ""} onChange={(e) => onChange({ minutes: e.target.value === "" ? 0 : Math.trunc(Number(e.target.value)) })} />
        </div>
      )}

      {block.kind === "email" && (
        <>
          <NameList id={`${id}-to`} label={T.toLabel} names={block.to} options={sessionNames(names)} accept={isSessionName} onChange={(n) => onChange({ to: n })} />
          <TemplateField id={`${id}-subject`} label={T.subjectLabel} value={block.subject} names={sessionNames(names)} onChange={(v) => onChange({ subject: v })} />
          <TemplateField id={`${id}-body`} label={T.bodyLabel} note={T.bodyNote} value={block.body} names={sessionNames(names)} onChange={(v) => onChange({ body: v })} multiline />
          <NameList id={`${id}-att`} label={T.attachLabel} names={block.attachments} options={fileNames(names)} onChange={(n) => onChange({ attachments: n })} />
        </>
      )}

      {block.kind === "http" && (
        <>
          <div className="wf-row">
            <div className="field" style={{ flex: "3 1 260px" }}>
              <label htmlFor={`${id}-url`}>{T.urlLabel}</label>
              <input id={`${id}-url`} className="input wf-text" type="url" inputMode="url" value={block.url} autoComplete="off" spellCheck={false} aria-describedby={`${id}-url-n`} onChange={(e) => onChange({ url: e.target.value.trim() })} />
              <p id={`${id}-url-n`} className="note">{T.urlNote}</p>
            </div>
            <div className="field" style={{ flex: "1 1 100px" }}>
              <label htmlFor={`${id}-method`}>{T.methodLabel}</label>
              <select id={`${id}-method`} className="select wf-select" value={block.method} onChange={(e) => onChange({ method: e.target.value })}>
                <option value="POST">POST</option>
                <option value="PUT">PUT</option>
              </select>
            </div>
          </div>
          <PairsEditor
            id={`${id}-body`} label={T.inputsLabel} pairs={block.body} onChange={(p) => onChange({ body: p })} names={sessionNames(names)}
            leftLabel={T.bodyKeyLabel} leftPlaceholder={T.bodyKeyPlaceholder} addLabel={T.addField} removeLabel={T.removeField} tidyLeft={(s) => s.replace(/[^A-Za-z0-9_]/g, "")}
          />
        </>
      )}
    </div>
  );
}

"use client";

import { useId, useState } from "react";
import { Avatar } from "../Avatar";
import type {
  AgentCreateData, AgentSuggestData, SaveSubagentData, SubagentPickData, TeachData,
} from "../schemas";
import { TERMS } from "../shared-shim";
import { Btn, fmtDate, fmtTokenRange, fmtTokens, methodWord, pct, Pending, Shell, VERDICT, type RendererProps } from "../ui";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function soldierReadout(s: NonNullable<NonNullable<AgentSuggestData["facts"]>["subagent"]>): string {
  const parts = [
    s.status === "ready" ? TERMS.stateLabel.idle : "draft",
    `v${s.version}${s.signed ? " signed" : ""}`,
    s.lastRunAt ? `last run ${fmtDate(s.lastRunAt)}` : "never run",
  ];
  if (s.avgTokens !== null) parts.push(`avg ${fmtTokens(s.avgTokens)}`);
  return parts.join(", ");
}

// ---- 3.1 agent_suggest ----
export function AgentSuggest({ data, onAction }: RendererProps<AgentSuggestData>) {
  const f = data.facts;
  const title = f?.agent && f.subagent
    ? `${cap(f.agent.name)} ${TERMS.agent} / ${cap(f.subagent.name)} ${TERMS.subagent}`
    : `${cap(TERMS.subagent)} found`;
  return (
    <Shell
      title={title}
      head={<Avatar role="soldier" who={f?.agent?.palette} state="idle" size={40} />}
      actions={
        <>
          <Btn primary onClick={() => onAction({ type: "run_start", subagentId: data.subagentId, contextLabel: data.context?.label, taskText: data.taskText })}>
            run here
          </Btn>
          <Btn onClick={() => onAction({ type: "open_officer", agentId: data.agentId })}>open {TERMS.agent}</Btn>
          <Btn onClick={() => onAction({ type: "pick_another", taskText: data.taskText })}>pick another</Btn>
        </>
      }
    >
      <p>{data.taskText}</p>
      {data.context && <p className="small muted">For: {data.context.label}</p>}
      {f?.subagent ? <span className="readout">{soldierReadout(f.subagent)}</span> : !f && <Pending what={TERMS.subagent} />}
    </Shell>
  );
}

// ---- 3.2 agent_create ----
export function AgentCreate({ data, onAction }: RendererProps<AgentCreateData>) {
  const [name, setName] = useState(data.suggestedName);
  const inputId = useId();
  const errId = useId();
  const valid = name.trim().length >= 2 && name.trim().length <= 40;
  return (
    <Shell
      title={`No ${TERMS.agent} fits “${data.taskText}”`}
      head={<Avatar role="officer" state="idle" size={40} />}
      actions={
        <>
          <Btn
            primary
            disabled={!valid}
            describedBy={valid ? undefined : errId}
            onClick={() => onAction({ type: "agent_create", name: name.trim(), taskText: data.taskText })}
          >
            create and teach
          </Btn>
          <Btn onClick={() => onAction({ type: "dismiss" })}>cancel</Btn>
        </>
      }
    >
      <div className="field">
        <label htmlFor={inputId}>new {TERMS.agent} name</label>
        <input
          id={inputId}
          className="input"
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={!valid}
          aria-describedby={valid ? undefined : errId}
        />
        {!valid && <p id={errId} className="errline">Use 2 to 40 characters.</p>}
      </div>
      <p className="small muted">{data.description}</p>
      {data.facts && (
        <span className="readout">
          {data.facts.closest ? `closest now: ${data.facts.closest.name}, ${pct(data.facts.closest.score)}` : "closest now: none"}
          {`, ${data.facts.agentCount} ${TERMS.agents}`}
        </span>
      )}
    </Shell>
  );
}

// ---- 3.3 subagent_pick ----
export function SubagentPick({ data, onAction }: RendererProps<SubagentPickData>) {
  const [picked, setPicked] = useState(data.options[0]!.subagentId);
  const name = useId();
  const legend = useId();
  return (
    <Shell
      title={`Which one? “${data.taskText}”`}
      actions={
        <>
          <Btn primary onClick={() => onAction({ type: "run_start", subagentId: picked, taskText: data.taskText })}>run selected</Btn>
          {data.allowTeachNew && (
            <Btn onClick={() => onAction({ type: "teach_start", mode: "training", taskText: data.taskText })}>
              teach a new one
            </Btn>
          )}
        </>
      }
    >
      <fieldset className="tpl-fieldset" aria-labelledby={legend}>
        <legend id={legend} className="tpl-sr-only">
          pick a {TERMS.subagent}
        </legend>
        <ul className="well rows">
          {data.options.map((o) => {
            const s = data.facts?.subagents[o.subagentId];
            const id = `${name}-${o.subagentId}`;
            return (
              <li key={o.subagentId}>
                <Avatar role="soldier" who={s?.agent.palette} state="idle" size={32} />
                <label htmlFor={id} className="row-text tpl-pick">
                  <span className="row-title">
                    {s ? `${cap(s.agent.name)} / ${s.name}` : o.subagentId}
                  </span>
                  <span className="small muted">{o.why}</span>
                  {s && <span className="readout">{soldierReadout(s)}</span>}
                </label>
                <input
                  id={id}
                  type="radio"
                  name={name}
                  value={o.subagentId}
                  checked={picked === o.subagentId}
                  onChange={() => setPicked(o.subagentId)}
                />
              </li>
            );
          })}
        </ul>
      </fieldset>
    </Shell>
  );
}

// ---- 3.4 teach ----
export function Teach({ data, onAction }: RendererProps<TeachData>) {
  const f = data.facts;
  const rule = f?.siteRule;
  const base = { taskText: data.taskText, agentId: data.agentId };
  return (
    <Shell
      title={`No ${TERMS.subagent} does “${data.taskText}” yet. I can learn it now.`}
      head={<Avatar role="officer" who={f?.agent?.palette} state="idle" size={40} />}
      actions={
        <>
          <Btn primary onClick={() => onAction({ type: "teach_start", mode: "training", ...base, startUrl: data.startUrl })}>
            {TERMS.startTraining}
          </Btn>
          <Btn onClick={() => onAction({ type: "teach_upload_guide", ...base })}>{TERMS.uploadGuide}</Btn>
          <Btn onClick={() => onAction({ type: "teach_start", mode: "demo", ...base, startUrl: data.startUrl })}>
            {TERMS.showYourself}
          </Btn>
        </>
      }
    >
      <dl className="kv">
        <dt>how</dt>
        <dd>I open the site in your browser and do the steps. You do login, OTP, payment and submit. I save every step.</dd>
        {f?.newSite && (
          <>
            <dt>site</dt>
            <dd>
              <span className="readout">{f.newSite}</span> new site: you allow it after {TERMS.startTraining}.
            </dd>
          </>
        )}
        {data.startUrl && (
          <>
            <dt>start page</dt>
            <dd>
              <span className="readout">{data.startUrl}</span>
            </dd>
          </>
        )}
        {f?.replayTokens && (
          <>
            <dt>next time</dt>
            <dd>
              <span className="readout">
                {TERMS.replay}, about {fmtTokenRange(f.replayTokens.min, f.replayTokens.max)}
              </span>
            </dd>
          </>
        )}
        {rule && (
          <>
            <dt>site rule</dt>
            <dd>
              <span className={`readout ${VERDICT[rule.verdict].tone}`}>
                {rule.domain}: {VERDICT[rule.verdict].word} for {rule.action}
              </span>
            </dd>
          </>
        )}
      </dl>
    </Shell>
  );
}

// ---- 3.9 save_subagent ----
export function SaveSubagent({ data, onAction }: RendererProps<SaveSubagentData>) {
  const f = data.facts;
  const [name, setName] = useState(data.name);
  const [pick, setPick] = useState(0);
  const firstNew = data.placement.find((p) => !p.agentId)?.newAgentName ?? "";
  const [newName, setNewName] = useState(firstNew);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const nameId = useId();
  const newId = useId();
  const group = useId();
  const legend = useId();

  const chosen = data.placement[pick]!;
  const nameOk = name.trim().length >= 2;
  const newOk = chosen.agentId !== undefined || newName.trim().length >= 2;
  const youSteps = f?.steps.filter((s) => s.by !== "ai") ?? [];

  const save = () =>
    onAction({
      type: "subagent_save",
      draftSkillId: data.draftSkillId,
      name: name.trim(),
      place: chosen.agentId ? { kind: "agent", agentId: chosen.agentId } : { kind: "new", name: newName.trim() },
    });

  return (
    <Shell
      title={`Done. Save this as a ${TERMS.subagent}?`}
      head={<Avatar role="soldier" who={chosen.agentId ? f?.agents[chosen.agentId]?.palette : f?.nextPalette} state="done" size={40} />}
      actions={
        <>
          <Btn primary disabled={!nameOk || !newOk} onClick={save}>
            {TERMS.saveSubagent}
          </Btn>
          <Btn onClick={() => onAction({ type: "open_draft", draftSkillId: data.draftSkillId })}>review steps</Btn>
          {confirmDiscard ? (
            <>
              <Btn onClick={() => onAction({ type: "draft_discard", draftSkillId: data.draftSkillId })}>yes, discard</Btn>
              <Btn onClick={() => setConfirmDiscard(false)}>keep it</Btn>
            </>
          ) : (
            <Btn onClick={() => setConfirmDiscard(true)}>discard</Btn>
          )}
        </>
      }
    >
      <p className="small muted">{data.description}</p>
      <div className="field">
        <label htmlFor={nameId}>{TERMS.subagent} name</label>
        <input id={nameId} className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} aria-invalid={!nameOk} />
      </div>
      <fieldset className="tpl-fieldset" aria-labelledby={legend}>
        <legend id={legend} className="small muted">
          put it under
        </legend>
        <ul className="well rows">
          {data.placement.map((p, i) => {
            const agent = p.agentId ? f?.agents[p.agentId] : undefined;
            const id = `${group}-${i}`;
            const label = p.agentId ? `${cap(agent?.name ?? p.agentId)} ${TERMS.agent}` : `New ${TERMS.agent}`;
            return (
              <li key={i}>
                <Avatar role="officer" who={agent?.palette ?? (p.agentId ? undefined : f?.nextPalette)} state="idle" size={48} />
                <label htmlFor={id} className="row-text tpl-pick">
                  <span className="row-title">{label}</span>
                  <span className={`readout${i === 0 ? " live" : ""}`}>
                    {i === 0 ? `best match ${pct(p.score)}` : `also fits ${pct(p.score)}`}
                  </span>
                </label>
                <input id={id} type="radio" name={group} checked={pick === i} onChange={() => setPick(i)} />
              </li>
            );
          })}
        </ul>
      </fieldset>
      {!chosen.agentId && (
        <div className="field">
          <label htmlFor={newId}>new {TERMS.agent} name</label>
          <input id={newId} className="input" value={newName} maxLength={40} onChange={(e) => setNewName(e.target.value)} aria-invalid={!newOk} />
        </div>
      )}
      {f ? (
        <>
          <span className="readout">
            {f.steps.length} steps
            {youSteps.length > 0 && `, you do: ${youSteps.map((s) => s.title).join(", ")}`}
          </span>
          <span className="readout">
            next run: {TERMS.replay}, about {fmtTokenRange(f.replayTokens.min, f.replayTokens.max)}
          </span>
          {f.steps.length > 0 && (
            <div className="well tablebox">
              <table>
                <caption className="tpl-sr-only">saved steps</caption>
                <thead>
                  <tr>
                    <th scope="col" className="num">no</th>
                    <th scope="col">step</th>
                    <th scope="col">who</th>
                  </tr>
                </thead>
                <tbody>
                  {f.steps.map((s) => (
                    <tr key={s.no}>
                      <th scope="row" className="num">{s.no}</th>
                      <td>{s.title}</td>
                      <td className={`readout${s.by === "ai" ? "" : " wait"}`}>
                        {s.by === "ai" ? TERMS.replay : s.by === "gate" ? TERMS.gate : methodWord("human")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <Pending what="steps" />
      )}
    </Shell>
  );
}

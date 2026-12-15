"use client";
/** @jsxRuntime automatic */

import { Fragment, useContext, useId, useState, type CSSProperties, type FormEvent } from "react";
import { ChevronRight } from "lucide-react";
import type { TemplateAction } from "../actions";
import { parseMarkdown, type Inline } from "../markdown";
import type { TextData } from "../schemas";
import { TERMS } from "../shared-shim";
import { Btn, LatestOk, type RendererProps } from "../ui";
import { CALM_TERMS, EXTEND_TERMS, EXTRACT_TERMS, FIND_TERMS, OTHER_CHAT_TERMS, answerChips, calmText, chipsToShow } from "@orchesh/shared";
import { ListCard } from "./list";

// loop 9.6: table, chart, compare and file_card are no longer shown; old messages of those kinds use OldCard.

/** One line of inline parts. React elements only: no HTML string is ever set. */
function Line({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.t === "b" ? <strong key={i}>{p.v}</strong> : p.t === "code" ? <code key={i} className="tpl-code">{p.v}</code> : <Fragment key={i}>{p.v}</Fragment>,
      )}
    </>
  );
}

/** Markdown blocks (paragraphs, headings, lists, small tables) as React elements only: no HTML string is ever set. */
function Blocks({ markdown }: { markdown: string }) {
  return (
    <>
      {parseMarkdown(markdown).map((b, i) => {
        switch (b.t) {
          case "h":
            return <p key={i} className="tpl-title"><Line parts={b.line} /></p>;
          case "ul":
            return <ul key={i} className="tpl-list">{b.items.map((it, j) => <li key={j}><Line parts={it} /></li>)}</ul>;
          case "ol":
            return (
              <ol key={i} className="tpl-ol" start={b.start === 1 ? undefined : b.start} style={b.start === 1 ? undefined : ({ "--tpl-start": b.start } as CSSProperties)}>
                {b.items.map((it, j) => <li key={j}><span><Line parts={it} /></span></li>)}
              </ol>
            );
          case "table":
            return (
              <div key={i} className="tpl-table-wrap">
                <table className="tpl-table">
                  <thead><tr>{b.head.map((c, j) => <th key={j} scope="col"><Line parts={c} /></th>)}</tr></thead>
                  <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}><Line parts={c} /></td>)}</tr>)}</tbody>
                </table>
              </div>
            );
          default:
            return (
              <p key={i} className="tpl-wrap">
                {b.lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}<Line parts={l} /></Fragment>)}
              </p>
            );
        }
      })}
    </>
  );
}

// ---- 3.17 text ----
// Basic markdown (paragraphs, headings, bullets, numbered lists, small tables, bold, code; links as plain text): ../markdown.ts.
export function Text({ data, onAction }: RendererProps<TextData>) {
  const other = data.otherChat;
  // M12 J3: "No, do this instead" (reject_click) opens a small text box; its words go with the action (steer).
  // C1 (D-conn1): the connector approve card's "No, do this instead" (reject_tool) opens the same box.
  const [instead, setInstead] = useState<Extract<TemplateAction, { type: "reject_click" | "reject_tool" }> | null>(null);
  const [words, setWords] = useState("");
  const insteadId = useId();
  // EXT (lane X): the end card's name field (the new skill's name); it starts as "<skill> extended".
  const [newName, setNewName] = useState(`${data.extendResult?.name ?? ""} extended`.trim().slice(0, 40));
  const sendInstead = (e: FormEvent) => {
    e.preventDefault();
    if (!instead) return;
    const w = words.trim();
    onAction({ ...instead, ...(w ? { words: w.slice(0, 400) } : {}) });
    setInstead(null);
    setWords("");
  };
  // Calm chat (owner, 15 Dec 2026): a plain answer (no buttons or other parts) shows one short lead line and the rest
  // under "details"; the newest one that asks a question with known answers gets them as chips (typing still works).
  const plainCard = !data.buttons && !other && !data.extract && !data.pageLoad && !data.doneAsk && !data.known && !data.pick
    && !data.extend && !data.list && !data.extendResult && !data.memory && !data.feedbackAsk;
  const calm = plainCard ? calmText(data.markdown) : { lead: data.markdown, rest: null };
  const latest = useContext(LatestOk);
  const [chipSent, setChipSent] = useState(false);
  // Panel feature 1: the agent's own chips, else the question's own options; only on the newest message (LatestOk is
  // false while the user types or a message is on its way), gone after a tap, none about a stop-list act.
  const chips = chipsToShow({ chips: data.chips, markdown: data.markdown, latest, plain: plainCard, tapped: chipSent, guess: answerChips });
  const sayAll = !!data.buttons?.length && data.buttons.every((x) => x.action.type === "say");
  return (
    <article className="well card" aria-label={`${TERMS.orchestrator} answer`}>
      <Blocks markdown={calm.lead} />
      {calm.rest && (
        <details className="tpl-more tpl-calm-more">
          <summary>
            <ChevronRight aria-hidden="true" size={14} className="tpl-more__icon" />
            {CALM_TERMS.button.details}
          </summary>
          <Blocks markdown={calm.rest} />
        </details>
      )}
      {chips.length > 0 && (
        <div className="tpl-chips" role="group" aria-label={CALM_TERMS.orType}>
          {chips.map((c) => (
            <button key={c} type="button" className="tpl-chip" onClick={() => { setChipSent(true); onAction({ type: "say", text: c }); }}>{c}</button>
          ))}
          <span className="tpl-chips__or">{CALM_TERMS.orType}</span>
        </div>
      )}
      {other && (
        <div className="btns">
          <Btn
            primary
            onClick={() => onAction(other.chatId ? { type: "open_chat", chatId: other.chatId } : { type: "open_run", runId: other.runId })}
          >
            {OTHER_CHAT_TERMS.go}
          </Btn>
        </div>
      )}
      {data.extract?.answer && (
        <dl className="tpl-answer">
          {data.extract.answer.map((a, i) => <Fragment key={i}><dt>{a.label}</dt><dd>{a.value}</dd></Fragment>)}
        </dl>
      )}
      {data.extract && (
        <div className="btns">
          <a className="btn tpl-btn btn--primary" href={`/api/extract/${encodeURIComponent(data.extract.fileId)}`} style={{ textDecoration: "none" }} download>{EXTRACT_TERMS.download}</a>
        </div>
      )}
      {data.pageLoad && (
        <div className="btns">
          <Btn primary onClick={() => onAction({ type: "load_opened", runId: data.pageLoad!.runId })}>I opened it</Btn>
          <Btn onClick={() => onAction({ type: "load_retry", runId: data.pageLoad!.runId })}>try again</Btn>
        </div>
      )}
      {data.doneAsk && (
        <div className="btns">
          <Btn primary onClick={() => onAction({ type: "done_anyway", runId: data.doneAsk!.runId, ...(data.doneAsk!.stepId ? { stepId: data.doneAsk!.stepId } : {}) })}>yes</Btn>
          <Btn onClick={() => onAction({ type: "dismiss" })}>no</Btn>
        </div>
      )}
      {data.known && !data.known.closed && (
        <div className="btns">
          <Btn primary onClick={() => onAction({ type: "run_start", subagentId: data.known!.subagentId, taskText: data.known!.taskText, ...(data.known!.orderAction ? { orderAction: data.known!.orderAction } : {}) })}>
            run it
          </Btn>
          <Btn
            onClick={() => onAction({
              // D-fixg: [learn again] on a known card relearns THAT skill (the next version of it), never a new skill.
              type: "teach_start", mode: "training", taskText: data.known!.taskText, relearn: data.known!.subagentId,
              ...(data.known!.agentId ? { agentId: data.known!.agentId } : {}),
              ...(data.known!.startUrl ? { startUrl: data.known!.startUrl } : {}),
              ...(data.known!.orderAction ? { orderAction: data.known!.orderAction } : {}),
            })}
          >
            learn again
          </Btn>
        </div>
      )}
      {data.pick && !data.pick.closed && (
        <div className="btns">
          <Btn primary onClick={() => onAction({ type: "skill_pick", choice: "yes" })}>{FIND_TERMS.yes}</Btn>
          {data.pick.others.length > 0 && (
            <select
              className="btn"
              aria-label={FIND_TERMS.other}
              defaultValue=""
              onChange={(e) => { if (e.target.value) onAction({ type: "skill_pick", choice: "other", subagentId: e.target.value }); }}
            >
              <option value="" disabled>{FIND_TERMS.otherPick}</option>
              {data.pick.others.map((o) => <option key={o.subagentId} value={o.subagentId}>{o.name}</option>)}
            </select>
          )}
          <Btn onClick={() => onAction({ type: "skill_pick", choice: "new" })}>{FIND_TERMS.learn}</Btn>
        </div>
      )}
      {data.extend && !data.extend.closed && (
        <div className="btns">
          <Btn primary onClick={() => onAction({ type: "extend_start", subagentId: data.extend!.subagentId })}>{EXTEND_TERMS.use}</Btn>
          <Btn
            onClick={() => onAction({
              type: "teach_start", mode: "training", taskText: data.extend!.taskText,
              ...(data.extend!.agentId ? { agentId: data.extend!.agentId } : {}),
              ...(data.extend!.startUrl ? { startUrl: data.extend!.startUrl } : {}),
              ...(data.extend!.orderAction ? { orderAction: data.extend!.orderAction } : {}),
            })}
          >
            {EXTEND_TERMS.scratch}
          </Btn>
          <Btn onClick={() => onAction({ type: "run_start", subagentId: data.extend!.subagentId, taskText: data.extend!.taskText, ...(data.extend!.orderAction ? { orderAction: data.extend!.orderAction } : {}) })}>
            {EXTEND_TERMS.replay}
          </Btn>
        </div>
      )}
      {data.list && <ListCard listId={data.list.listId} f={data.facts?.list} onAction={onAction} />}
      {data.extendResult && <ExtendResult r={data.extendResult} name={newName} setName={setNewName} onAction={onAction} />}
      {/* M10 I2: the brain's reply buttons (code-made template actions); one small row, the first primary.
          M12 J8: ask_choice options (`say`) are equal answers: none is drawn as the main one. */}
      {data.buttons && sayAll && (
        <div className="tpl-chips" role="group" aria-label={CALM_TERMS.orType}>
          {data.buttons.map((b, i) => (
            <button key={i} type="button" className="tpl-chip" disabled={chipSent} onClick={() => { setChipSent(true); onAction(b.action); }}>{b.label}</button>
          ))}
        </div>
      )}
      {data.buttons && !sayAll && (
        <div className="btns">
          {data.buttons.map((b, i) => (
            <Btn key={i} primary={i === 0 && b.action.type !== "say"} onClick={() => (b.action.type === "reject_click" || b.action.type === "reject_tool" ? setInstead(b.action) : onAction(b.action))}>{b.label}</Btn>
          ))}
        </div>
      )}
      {instead && (
        <form className="tpl-form" onSubmit={sendInstead}>
          <label htmlFor={insteadId} className="tpl-sr-only">What should I do instead?</label>
          <div className="tpl-inline">
            <input
              id={insteadId}
              className="input"
              type="text"
              autoComplete="off"
              maxLength={400}
              placeholder="What should I do instead?"
              value={words}
              onChange={(e) => setWords(e.target.value)}
            />
            <Btn primary type="submit">send</Btn>
          </div>
        </form>
      )}
    </article>
  );
}

/** EXT (lane X): the diff of an extend run (labels only) and the three choices; the one code picked is the main button. */
function ExtendResult({ r, name, setName, onAction }: { r: NonNullable<TextData["extendResult"]>; name: string; setName: (s: string) => void; onAction: OnAction }) {
  const nameId = useId();
  const said = (s: { act: string; value?: string | undefined; target?: string | undefined }) => [s.act, s.value, s.target ? `on ${s.target}` : undefined].filter(Boolean).join(" ");
  const choose = (choice: "update" | "new" | "none") => onAction({ type: "extend_finish", runId: r.runId, choice, ...(choice === "new" && name.trim().length >= 2 ? { name: name.trim().slice(0, 40) } : {}) });
  if (r.decided) {
    const d = r.decided;
    return <p className="tpl-wrap">{d.choice === "update" ? EXTEND_TERMS.result.done.update(r.name) : d.choice === "new" ? EXTEND_TERMS.result.done.new(d.name ?? r.name) : EXTEND_TERMS.result.done.none}</p>;
  }
  return (
    <>
      <ul className="tpl-list" aria-label="What changed">
        {r.rows.map((row, i) => (
          <li key={i}>
            <strong>{EXTEND_TERMS.result.ops[row.op]}</strong> {said(row.step)}
            {row.was ? <> ({EXTEND_TERMS.result.was} {said(row.was)})</> : null}
          </li>
        ))}
        {r.more ? <li>{EXTEND_TERMS.result.more(r.more)}</li> : null}
      </ul>
      <p className="tpl-wrap">{EXTEND_TERMS.result.unchanged(r.kept)}{r.loop ? ` ${EXTEND_TERMS.result.loop}` : ""}</p>
      <div className="tpl-inline">
        <label htmlFor={nameId} className="tpl-sr-only">{EXTEND_TERMS.result.nameLabel}</label>
        <input id={nameId} className="input" type="text" autoComplete="off" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="btns">
        <Btn primary={r.def === "update"} onClick={() => choose("update")}>{EXTEND_TERMS.result.update(r.name)}</Btn>
        <Btn primary={r.def === "new"} onClick={() => choose("new")} disabled={name.trim().length < 2}>{EXTEND_TERMS.result.saveNew}</Btn>
        <Btn onClick={() => choose("none")}>{EXTEND_TERMS.result.dont}</Btn>
      </div>
    </>
  );
}
type OnAction = (a: TemplateAction) => void;

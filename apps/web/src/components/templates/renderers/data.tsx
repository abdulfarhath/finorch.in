"use client";
/** @jsxRuntime automatic */

import { Fragment, useId, useState, type CSSProperties, type FormEvent } from "react";
import type { TemplateAction } from "../actions";
import { parseMarkdown, type Inline } from "../markdown";
import type { TextData } from "../schemas";
import { TERMS } from "../shared-shim";
import { Btn, type RendererProps } from "../ui";
import { OTHER_CHAT_TERMS } from "@orchesh/shared";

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

// ---- 3.17 text ----
// Basic markdown (paragraphs, headings, bullets, numbered lists, small tables, bold, code; links as plain text): ../markdown.ts.
export function Text({ data, onAction }: RendererProps<TextData>) {
  const other = data.otherChat;
  // M12 J3: "No, do this instead" (reject_click) opens a small text box; its words go with the action (steer).
  // C1 (D-conn1): the connector approve card's "No, do this instead" (reject_tool) opens the same box.
  const [instead, setInstead] = useState<Extract<TemplateAction, { type: "reject_click" | "reject_tool" }> | null>(null);
  const [words, setWords] = useState("");
  const insteadId = useId();
  const sendInstead = (e: FormEvent) => {
    e.preventDefault();
    if (!instead) return;
    const w = words.trim();
    onAction({ ...instead, ...(w ? { words: w.slice(0, 400) } : {}) });
    setInstead(null);
    setWords("");
  };
  return (
    <article className="well card" aria-label={`${TERMS.orchestrator} answer`}>
      {parseMarkdown(data.markdown).map((b, i) => {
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
              type: "teach_start", mode: "training", taskText: data.known!.taskText,
              ...(data.known!.agentId ? { agentId: data.known!.agentId } : {}),
              ...(data.known!.startUrl ? { startUrl: data.known!.startUrl } : {}),
              ...(data.known!.orderAction ? { orderAction: data.known!.orderAction } : {}),
            })}
          >
            learn again
          </Btn>
        </div>
      )}
      {/* M10 I2: the brain's reply buttons (code-made template actions); one small row, the first primary.
          M12 J8: ask_choice options (`say`) are equal answers: none is drawn as the main one. */}
      {data.buttons && (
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

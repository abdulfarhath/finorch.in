"use client";
/** @jsxRuntime automatic */

import { Fragment } from "react";
import { parseMarkdown, type Inline } from "../markdown";
import type { TextData } from "../schemas";
import { TERMS } from "../shared-shim";
import { Btn, type RendererProps } from "../ui";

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
// Basic markdown (paragraphs, headings, bullets, numbered lists, bold, code; links as plain text): ../markdown.ts.
export function Text({ data, onAction }: RendererProps<TextData>) {
  const next = data.newOrder;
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
              <ol key={i} className="tpl-ol" start={b.start === 1 ? undefined : b.start}>
                {b.items.map((it, j) => <li key={j}><Line parts={it} /></li>)}
              </ol>
            );
          default:
            return (
              <p key={i} className="tpl-wrap">
                {b.lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}<Line parts={l} /></Fragment>)}
              </p>
            );
        }
      })}
      {next && (
        <div className="btns">
          <Btn primary onClick={() => onAction({ type: "stop_and_order", runId: next.runId, taskText: next.taskText })}>
            stop it and do my new order
          </Btn>
        </div>
      )}
      {data.pageLoad && (
        <div className="btns">
          <Btn primary onClick={() => onAction({ type: "load_opened", runId: data.pageLoad!.runId })}>I opened it</Btn>
          <Btn onClick={() => onAction({ type: "load_retry", runId: data.pageLoad!.runId })}>try again</Btn>
        </div>
      )}
      {data.known && (
        <div className="btns">
          <Btn primary onClick={() => onAction({ type: "run_start", subagentId: data.known!.subagentId, taskText: data.known!.taskText })}>
            run it
          </Btn>
          <Btn
            onClick={() => onAction({
              type: "teach_start", mode: "training", taskText: data.known!.taskText,
              ...(data.known!.agentId ? { agentId: data.known!.agentId } : {}),
              ...(data.known!.startUrl ? { startUrl: data.known!.startUrl } : {}),
            })}
          >
            learn again
          </Btn>
        </div>
      )}
      {data.newTask && !next && (
        <div className="btns">
          <Btn onClick={() => onAction({ type: "new_task" })}>new task</Btn>
        </div>
      )}
    </article>
  );
}

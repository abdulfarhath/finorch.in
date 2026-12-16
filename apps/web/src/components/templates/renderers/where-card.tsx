"use client";
/** @jsxRuntime automatic */

/**
 * D-startcard1: the chat-start card "How should I do this?" (a code-built `text` card with `data.where`). Open: the question, why one
 * place is first and the balance (the card's own words), one button per place (the first drawn is the main one; a place the balance
 * does not cover is off) and "Remember my choice". Picked: one line. Closed (the start it held is gone): the question only.
 */
import { useId, useState } from "react";
import { START_CARD_TERMS } from "@orchesh/shared";
import { parseMarkdown } from "../markdown";
import type { TextData } from "../schemas";
import { Btn, type RendererProps } from "../ui";

export function WhereCard({ data, onAction }: RendererProps<TextData>) {
  const id = useId();
  const tick = useId();
  const [remember, setRemember] = useState(false);
  const [sent, setSent] = useState(false);
  const w = data.where!;
  const blocks = parseMarkdown(data.markdown);
  const text = (i: number) => {
    const b = blocks[i];
    return b?.t === "p" ? b.lines.map((l) => l.map((p) => p.v).join("")).join(" ") : "";
  };
  const question = text(0) || START_CARD_TERMS.question;
  const note = blocks.slice(1).map((_, i) => text(i + 1)).filter(Boolean).join(" ");
  if (w.picked) {
    return (
      <article className="well card" aria-labelledby={id} data-state="picked">
        <p id={id} className="tpl-wrap">{START_CARD_TERMS.picked(w.picked)}{w.remembered ? ` ${START_CARD_TERMS.remembered}` : ""}</p>
      </article>
    );
  }
  const open = !w.closed;
  return (
    <article className="well card" aria-labelledby={id} data-state={open ? "open" : "closed"}>
      <h3 id={id} className="tpl-title">{question}</h3>
      {note && <p className="tpl-wrap">{note}</p>}
      {open ? (
        <>
          <div className="btns" role="group" aria-labelledby={id}>
            {(data.buttons ?? []).map((b, i) => {
              if (b.action.type !== "where_pick") return null;
              const off = w.off?.includes(b.action.where) ?? false;
              const act = b.action;
              return (
                <Btn
                  key={i}
                  primary={act.where === w.pick && !off}
                  disabled={sent || off}
                  label={off ? `${b.label}, ${START_CARD_TERMS.notEnough}` : undefined}
                  onClick={() => { setSent(true); onAction({ ...act, ...(remember ? { remember: true } : {}) }); }}
                >
                  {b.label}
                </Btn>
              );
            })}
          </div>
          <label className="tpl-fine" htmlFor={tick}>
            <input id={tick} type="checkbox" checked={remember} disabled={sent} onChange={(e) => setRemember(e.target.checked)} /> {START_CARD_TERMS.remember}
          </label>
        </>
      ) : (
        <p className="note" role="status">{START_CARD_TERMS.closed}</p>
      )}
    </article>
  );
}

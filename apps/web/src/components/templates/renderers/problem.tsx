"use client";
/** @jsxRuntime automatic */

import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { CALM_TERMS as C, type Problem, type ProblemNext } from "@orchesh/shared";
import { Btn } from "../ui";

/**
 * Calm chat (owner, 15 Dec 2026: "whenever there is a problem it should show up the problem in a properly structured ui
 * and ux rather than just directly giving a big big text"): a failure or stop as a small card. One title line (what went
 * wrong), one hint line (what you do now), "What I tried" (1-3 bullets), the next steps as buttons (the first is the one
 * main button), "stop" asks first, and the card's full words behind "details". The content comes from `problemOf`
 * (packages/shared calm.ts), the same as the extension side panel.
 */
export function ProblemCard({
  p, label, tone, labels, onNext, more, children,
}: {
  p: Problem;
  /** Accessible name of the card. */
  label: string;
  /** "wait": the run waits for you; "err": it failed or stopped. */
  tone: "wait" | "err";
  /** Button words that differ from CALM_TERMS (the hand-off word for done, "use this tab"). */
  labels?: Partial<Record<ProblemNext, string>>;
  onNext: (n: ProblemNext) => void;
  /** Extra controls inside "details" (edit steps). */
  more?: ReactNode;
  /** Extra content under the buttons (an input box). */
  children?: ReactNode;
}) {
  const [confirmStop, setConfirmStop] = useState(false);
  const word = (n: ProblemNext): string => labels?.[n] ?? WORD[n];
  const main = p.next.find((n) => n !== "stop");
  const others = p.next.filter((n) => n !== main && n !== "stop");
  const canStop = p.next.includes("stop");
  return (
    <article className={`card tpl-say tpl-problem is-${tone}`} aria-label={label}>
      <p className="tpl-problem__title">
        <span className="tpl-problem__dot" aria-hidden="true" />
        <span>{p.title}</span>
      </p>
      {p.hint && <p className="tpl-fine">{p.hint}</p>}
      {p.tried.length > 0 && (
        <div className="tpl-problem__tried">
          <p className="tpl-problem__label">{C.tried}</p>
          <ul className="tpl-problem__list">{p.tried.map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
      )}
      {children}
      <div className="btns tpl-acts">
        {main && <Btn primary onClick={() => onNext(main)}>{word(main)}</Btn>}
        {others.map((n) => <Btn key={n} onClick={() => onNext(n)}>{word(n)}</Btn>)}
        {canStop && (confirmStop ? (
          <span className="tpl-problem__ask" role="group" aria-label={C.stopAsk}>
            <span className="tpl-tiny-q">{C.stopAsk}</span>
            <button type="button" className="tpl-tiny" onClick={() => { setConfirmStop(false); onNext("stop"); }}>{C.button.stopYes}</button>
            <button type="button" className="tpl-tiny" onClick={() => setConfirmStop(false)}>{C.button.keepGoing}</button>
          </span>
        ) : (
          <button type="button" className="tpl-tiny" onClick={() => setConfirmStop(true)}>{C.button.stop}</button>
        ))}
      </div>
      {(p.details.length > 0 || more) && (
        <details className="tpl-more">
          <summary>
            <ChevronRight aria-hidden="true" size={14} className="tpl-more__icon" />
            {C.button.details}
          </summary>
          {p.details.map((d, i) => <p key={i} className="tpl-fine">{d}</p>)}
          {more}
        </details>
      )}
    </article>
  );
}

const WORD: Record<ProblemNext, string> = {
  done: "done",
  retry: C.button.retry,
  self: C.button.self,
  stop: C.button.stop,
  fix_key: C.button.fixKey,
  settings: C.button.settings,
  rules: C.button.rules,
  resume: C.button.resume,
};

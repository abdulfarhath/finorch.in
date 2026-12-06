import type { Metadata } from "next";
import { PAGES_TERMS as T } from "@orchesh/shared";

export const metadata: Metadata = { title: T.helpTitle };

/** Help (menu plan, owner 6 Dec 2026): how FINORCH works in four short steps, plus the two rules users ask about. */
export default function HelpPage() {
  return (
    <>
      <div className="section-head"><h1>{T.helpTitle}</h1></div>
      <ol className="well rows">
        {T.helpSteps.map((s) => (
          <li key={s.head}>
            <div className="row-text">
              <span className="row-title">{s.head}</span>
              <span className="small muted">{s.text}</span>
            </div>
          </li>
        ))}
      </ol>
      <p className="note">{T.helpExtension}</p>
      <p className="note">{T.helpValues}</p>
    </>
  );
}

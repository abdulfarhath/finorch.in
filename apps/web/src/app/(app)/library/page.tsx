import type { Metadata } from "next";
import { PAGES_TERMS as T } from "@orchesh/shared";
import { SubagentCircle } from "@/components/Avatar";
import { ImportRow } from "./ImportRow";
import { UseButton } from "./UseButton";

export const metadata: Metadata = { title: T.libraryTitle };

/**
 * Library (menu plan, owner 6 Dec 2026): ready agents. "use" opens a new chat with the order text filled in; the user
 * changes the [bracketed] words and sends it. Nothing runs until the user sends (the normal order flow and its checks).
 * M14.2: the last row imports a Chrome Recorder file; it ends on the result card with [Save] in a new chat.
 */
export default function LibraryPage() {
  return (
    <>
      <div className="section-head"><h1>{T.libraryTitle}</h1></div>
      <p className="note">{T.libraryNote}</p>
      <ul className="well rows">
        {T.library.map((a) => (
          <li key={a.code}>
            <SubagentCircle acronym={a.code} size={32} decorative />
            <div className="row-text">
              <span className="row-title">{a.name}</span>
              <span className="small muted one-line">{a.note}</span>
            </div>
            <UseButton order={a.order} label={T.labelForUse(a.name)} />
          </li>
        ))}
        <li>
          <SubagentCircle size={32} decorative />
          <div className="row-text">
            <span className="row-title">{T.makeOwn}</span>
            <span className="small muted one-line">{T.makeOwnNote}</span>
          </div>
          <UseButton order="" label={T.makeOwn} />
        </li>
        <ImportRow />
      </ul>
    </>
  );
}

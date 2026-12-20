"use client";

/**
 * D-fetchflow1 (owner, 17 Dec 2026): "whenever there is a communication happening from Outlook, SharePoint, or any other
 * source ... show the animation of it in a diagrammatical format ... logos of from where the data is being fetched".
 * The chat's right panel draws each REAL fetch (lib/fetch-flow/state.ts) as one line per source into the FINORCH box,
 * then one line to you: grey dashed while it connects, dots that move while data comes in (static marks with
 * prefers-reduced-motion), green when done, red with ✕ and a retry chip when it failed. Tapping a source shows the
 * names of the mails or files it read (titles only, never contents). When all is done it folds into one line.
 */
import { useState } from "react";
import { Check, FileUp, LoaderCircle, RotateCw, X } from "lucide-react";
import { FETCH_FLOW_TERMS as T, type FetchSource } from "@orchesh/shared";
import {
  flowLines, flowMode, foldedText, lineMarks, lineNote, resultState, type FlowLine, type FlowState,
} from "@/lib/fetch-flow/state";

/**
 * Official icons, where the brand's own terms allow this use and the file is in public/sources/ (see its NOTICE.md).
 * None today: each source shows a neutral monogram tile (SHORTCUTS, D-fetchflow1).
 */
const LOGO_SRC: Partial<Record<FetchSource, string>> = {};
const MONOGRAM: Record<Exclude<FetchSource, "upload">, string> = {
  outlook: "Ol", sharepoint: "Sp", onedrive: "Od", gmail: "Gm", gdrive: "Gd", other: "",
};
/** Items listed under a tapped source; the rest is counted. */
const LIST_MAX = 8;

export function SourceLogo({ source, name }: { source: FetchSource; name: string }) {
  const src = LOGO_SRC[source];
  if (src) return <img className="ff-logo" src={src} alt="" width={24} height={24} />;
  if (source === "upload") return <span className="ff-logo is-tile" aria-hidden="true"><FileUp /></span>;
  const letters = MONOGRAM[source] || (name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2) || "?");
  return <span className="ff-logo is-tile" aria-hidden="true">{letters}</span>;
}

/**
 * One wire. A moving wire carries its dots AND its static ● mark: CSS shows the mark (and hides the dots) with
 * prefers-reduced-motion, so it is right before the page's script runs too.
 */
function Wire({ line, motion }: { line: FlowLine; motion: boolean }) {
  const m = lineMarks(line.phase, motion);
  return (
    <span className={`ff-wire is-${m.style}`} aria-hidden="true">
      {Array.from({ length: m.dots }, (_, i) => <span key={i} className="ff-dot" style={{ animationDelay: `${i * 0.33}s` }} />)}
      {m.style !== "dashed" && <span className="ff-mark">{m.mark}</span>}
      <span className="ff-arrow" />
    </span>
  );
}

export function FetchFlow({ state, now, chatId, motion, onRetry }: {
  state: FlowState;
  now: number;
  chatId?: string | null;
  /** False with prefers-reduced-motion: no moving dots, the same states as marks and words. */
  motion: boolean;
  /** The retry chip: runs that source's fetch again; resolves with an error text or null. */
  onRetry?: (fetchId: string, source: FetchSource) => Promise<string | null>;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<Record<string, boolean>>({});
  const [retryErr, setRetryErr] = useState<Record<string, string>>({});
  const mode = flowMode(state, now, chatId);
  if (mode === "none") return null;
  const lines = flowLines(state, chatId);
  const failed = lines.filter((l) => l.failed);
  const retry = async (l: FlowLine) => {
    if (!l.failed || !onRetry) return;
    const id = l.failed.id;
    setRetrying((r) => ({ ...r, [id]: true }));
    setRetryErr((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== id)));
    const err = await onRetry(id, l.failed.source).catch(() => T.why.failed);
    setRetrying((r) => ({ ...r, [id]: false }));
    if (err) setRetryErr((r) => ({ ...r, [id]: err }));
  };
  const errorCards = failed.length > 0 && (
    <ul className="ff-errors">
      {failed.map((l) => (
        <li key={l.key} className="ff-error" role="alert">
          <span className="ff-error-text"><b>{l.name}</b> {T.failed}. {T.why[l.failed!.why]}</span>
          {retryErr[l.failed!.id] && <span className="ff-error-text">{retryErr[l.failed!.id]}</span>}
          {l.failed!.retry && onRetry && (
            <button type="button" className="ff-chip" disabled={!!retrying[l.failed!.id]} onClick={() => void retry(l)}>
              <RotateCw aria-hidden="true" />{retrying[l.failed!.id] ? T.retrying : T.retry}
            </button>
          )}
        </li>
      ))}
    </ul>
  );

  if (mode === "folded") {
    return (
      <section className="lp-sec ff" aria-label={T.aria}>
        <p className="ff-fold"><Check aria-hidden="true" />{foldedText(state, chatId)}</p>
        {errorCards}
      </section>
    );
  }

  const result = resultState(lines);
  const reading = lines.some((l) => l.phase === "read");
  const fields = lines.flatMap((l) => l.fields);
  const shown = open ? lines.find((l) => l.key === open) : undefined;
  return (
    <section className={`lp-sec ff${motion ? "" : " is-still"}`} aria-label={T.aria}>
      <h2 className="lp-h">{T.title}</h2>
      <div className="ff-grid" style={{ gridTemplateRows: `repeat(${lines.length}, auto)` }}>
        {lines.map((l, i) => (
          <div key={l.key} className={`ff-row is-${l.phase}`} style={{ gridRow: i + 1 }}>
            <button
              type="button" className="ff-src" aria-expanded={open === l.key} aria-controls="ff-list"
              aria-label={`${T.showRead(l.name)}: ${lineNote(l)}`} onClick={() => setOpen((o) => (o === l.key ? null : l.key))}
            >
              <SourceLogo source={l.source} name={l.name} />
              <span className="ff-src-text">
                <span className="ff-name">{l.name}</span>
                <span className="ff-note">{lineNote(l)}</span>
              </span>
            </button>
            <Wire line={l} motion={motion} />
          </div>
        ))}
        <span className="ff-bus" aria-hidden="true" style={{ gridRow: `1 / ${lines.length + 1}` }} />
        <div className={`ff-hub${reading && motion ? " is-reading" : ""}`} style={{ gridRow: `1 / ${lines.length + 1}` }}>
          <span className="ff-hub-name">{T.finorch}</span>
          <span className="ff-hub-note">{T.reads}</span>
          {fields.length > 0 && (
            <ul className="ff-fields" aria-label={T.reads}>
              {fields.slice(-4).map((f) => (
                <li key={f.key} className={f.done ? "is-done" : ""}>
                  <span className="ff-field-name">{f.label}</span>
                  {f.done ? <Check aria-label={T.done} /> : <LoaderCircle className="ff-spin" aria-label={T.reading} />}
                </li>
              ))}
              {fields.length > 4 && <li className="ff-more">{T.more(fields.length - 4)}</li>}
            </ul>
          )}
        </div>
      </div>
      <div className={`ff-out is-${result}`}>
        <Wire line={{ key: "out", source: "other", name: "", phase: result === "ready" ? "done" : result === "none" ? "connect" : reading ? "read" : "connect", counts: [], items: [], fields: [] }} motion={motion} />
        <span className="ff-you">
          {result === "ready" ? <Check aria-hidden="true" /> : result === "none" ? <X aria-hidden="true" /> : <LoaderCircle className="ff-spin" aria-hidden="true" />}
          <span><b>{T.you}</b> · {result === "ready" ? T.ready : result === "none" ? T.failed : T.working}</span>
        </span>
      </div>
      {shown && (
        <div id="ff-list" className="ff-list">
          <p className="lp-h2">{T.readList(shown.name)}</p>
          {shown.items.length ? (
            <ul>
              {shown.items.slice(0, LIST_MAX).map((it, i) => <li key={i}>{it.title}</li>)}
              {shown.items.length > LIST_MAX && <li className="ff-more">{T.more(shown.items.length - LIST_MAX)}</li>}
            </ul>
          ) : <p className="lp-quiet">{T.noNames}</p>}
        </div>
      )}
      {errorCards}
      <p className="ff-legend" aria-hidden="true">
        <span>● {T.legendMoving}</span><span>○ {T.legendWaiting}</span><span>✕ {T.legendFailed}</span>
      </p>
    </section>
  );
}

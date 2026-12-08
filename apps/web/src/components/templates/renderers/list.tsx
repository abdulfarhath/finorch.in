"use client";
/** @jsxRuntime automatic */
/**
 * #6 loop over a list: the list card. The column map (header words -> value labels), "N of M rows finished", one row per sheet
 * row (number, status as icon + word, a code note: never a cell value), the buttons of the state and the CSV download.
 * While the list runs and no row is live it asks for the next row once (list_next); the server decides again.
 */
import { useEffect } from "react";
import { LIST_TERMS } from "@orchesh/shared";
import type { TemplateAction } from "../actions";
import type { TextData } from "../schemas";
import { Btn } from "../ui";
import { listButtons, nextAskKey, resultHref } from "@/lib/list/card";

type Facts = NonNullable<NonNullable<TextData["facts"]>["list"]>;
const ICON: Record<Facts["rows"][number]["status"], string> = { queued: "○", running: "◐", done: "✓", failed: "✕", needs_you: "!" };
/** One next-row ask per key in this page (a re-render or a 5 s refresh never asks twice); asked again after 20 s (a press that was dropped while another action ran). */
const asked = new Map<string, number>();
const AGAIN_MS = 20_000;

export function ListCard({ listId, f, onAction }: { listId: string; f: Facts | undefined; onAction: (a: TemplateAction) => void }) {
  const key = f ? nextAskKey(listId, f) : null;
  useEffect(() => {
    if (!key) return;
    const ask = () => {
      if ((asked.get(key) ?? -Infinity) + AGAIN_MS > Date.now()) return;
      asked.set(key, Date.now());
      onAction({ type: "list_next", listId });
    };
    ask();
    // Review 2 LOW-2: while the facts still want a row (a refused or dropped ask, a resume within 20 s), ask again every 20 s.
    const t = setInterval(ask, AGAIN_MS);
    return () => clearInterval(t);
  }, [key, listId, onAction]);
  if (!f) return null;
  const href = resultHref(listId, f);
  return (
    <div className="tpl-list-run">
      {f.map.length > 0 && (
        <div className="tpl-table-wrap">
          <table className="tpl-table">
            <tbody>{f.map.map((m, i) => <tr key={i}><td>{m.header}</td><td aria-hidden="true">→</td><td>{m.label}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <p className="tpl-wrap" aria-live="polite">{LIST_TERMS.progress(f.ended, f.total)} · {LIST_TERMS.statusLine(f.status)}</p>
      {f.status !== "ready" && (
        <div className="tpl-table-wrap">
          <table className="tpl-table">
            <thead><tr><th scope="col">{LIST_TERMS.csv.row}</th><th scope="col">{LIST_TERMS.csv.status}</th><th scope="col">{LIST_TERMS.csv.note}</th></tr></thead>
            <tbody>
              {f.rows.map((r) => (
                <tr key={r.no}>
                  <td>{r.no}</td>
                  <td><span aria-hidden="true">{ICON[r.status]} </span>{LIST_TERMS.rowStatus[r.status]}</td>
                  <td>{r.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="btns">
        {listButtons(listId, f).map((b) => <Btn key={b.label} primary={b.primary} onClick={() => onAction(b.action)}>{LIST_TERMS[b.label]}</Btn>)}
        {href && <a className="btn tpl-btn btn--ghost" href={href} download>{LIST_TERMS.download}</a>}
      </div>
    </div>
  );
}

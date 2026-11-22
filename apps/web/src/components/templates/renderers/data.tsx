"use client";

import { FileText } from "lucide-react";
import type { ChartData, CompareData, FileCardData, TableData, TextData } from "../schemas";
import { TERMS } from "../shared-shim";
import { Btn, fmtBytes, fmtDate, fmtDateTime, Pending, Shell, type RendererProps } from "../ui";

// ---- 3.13 table ----
function safeHref(v: string): string | null {
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

function TableCell({ kind, value }: { kind: TableData["columns"][number]["kind"]; value: string | number | null | undefined }) {
  if (value === null || value === undefined || value === "") return <td className="muted">–</td>;
  switch (kind) {
    case "number":
      return <td className="num readout">{typeof value === "number" ? value.toLocaleString("en-IN") : value}</td>;
    case "date": {
      const ok = typeof value === "string" && !Number.isNaN(Date.parse(value));
      return <td className="readout">{ok ? fmtDate(value) : String(value)}</td>;
    }
    case "status":
      return <td className="readout">{String(value)}</td>;
    case "link": {
      const href = typeof value === "string" ? safeHref(value) : null;
      return (
        <td>
          {href ? (
            <a className="link" href={href} target="_blank" rel="noopener noreferrer nofollow">
              {href}
              <span className="tpl-sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            String(value)
          )}
        </td>
      );
    }
    default:
      return <td>{String(value)}</td>;
  }
}

export function Table({ data }: RendererProps<TableData>) {
  const fromDb = !!data.source;
  const waiting = fromDb && !data.facts;
  return (
    <Shell title={data.title}>
      {waiting ? (
        <Pending what="rows" />
      ) : data.rows.length === 0 ? (
        <p className="note">No rows.</p>
      ) : (
        <div className="well tablebox">
          <table>
            <caption className="tpl-sr-only">{data.title}</caption>
            <thead>
              <tr>
                {data.columns.map((c) => (
                  <th key={c.key} scope="col" className={c.kind === "number" ? "num" : undefined}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r, i) => (
                <tr key={i}>
                  {data.columns.map((c) => (
                    <TableCell key={c.key} kind={c.kind} value={r[c.key]} />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.facts && data.facts.total > data.rows.length && (
        <span className="readout">
          {data.rows.length} of {data.facts.total} rows
        </span>
      )}
    </Shell>
  );
}

// ---- 3.14 chart ----
// shortcut: every chart kind draws as a horizontal bar list (first series) plus an accessible data table — upgrade: real line/stacked charts
export function Chart({ data }: RendererProps<ChartData>) {
  const f = data.facts;
  if (!f) {
    return (
      <Shell title={data.title}>
        <Pending what="chart" />
      </Shell>
    );
  }
  const max = Math.max(1, ...f.points.map((p) => p.values[0] ?? 0));
  return (
    <Shell title={data.title}>
      <span className="readout">
        {data.query.replaceAll("_", " ")}, last {data.range}, {f.unit}
      </span>
      <ul className="tpl-bars" aria-hidden="true">
        {f.points.map((p, i) => (
          <li key={i}>
            <span className="readout">{p.label}</span>
            <div className="track">
              <div className="fill" style={{ width: `${Math.round(((p.values[0] ?? 0) / max) * 100)}%` }} />
            </div>
            <span className="readout">{(p.values[0] ?? 0).toLocaleString("en-IN")}</span>
          </li>
        ))}
      </ul>
      <details>
        <summary className="small muted">show as table</summary>
        <div className="tablebox">
          <table>
            <caption className="tpl-sr-only">{data.title}</caption>
            <thead>
              <tr>
                <th scope="col">label</th>
                {f.series.map((s) => (
                  <th key={s} scope="col" className="num">
                    {s}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {f.points.map((p, i) => (
                <tr key={i}>
                  <th scope="row">{p.label}</th>
                  {f.series.map((s, j) => (
                    <td key={s} className="num readout">
                      {(p.values[j] ?? 0).toLocaleString("en-IN")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </Shell>
  );
}

// ---- 3.15 compare ----
export function Compare({ data }: RendererProps<CompareData>) {
  return (
    <Shell title={data.title}>
      <ul className="tpl-compare" style={{ gridTemplateColumns: `repeat(${data.options.length}, minmax(0, 1fr))` }}>
        {data.options.map((o, i) => (
          <li key={i} className="well pad">
            <h4 className="row-title tpl-title">{o.name}</h4>
            <ul className="tpl-list small">
              {o.points.map((p, j) => (
                <li key={j}>{p}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {data.recommendation && (
        <p className="small">
          <span className="muted">{TERMS.orchestrator} suggests: </span>
          {data.recommendation}
        </p>
      )}
    </Shell>
  );
}

// ---- 3.16 file_card ----
export function FileCardTemplate({ data, onAction }: RendererProps<FileCardData>) {
  const f = data.facts;
  return (
    <Shell
      title={f ? f.name : "file"}
      head={<FileText aria-hidden="true" size={24} />}
      actions={
        <>
          <Btn onClick={() => onAction({ type: "file_open", fileId: data.fileId })}>open</Btn>
          <Btn onClick={() => onAction({ type: "file_download", fileId: data.fileId })}>download</Btn>
        </>
      }
    >
      {f ? (
        <>
          <span className="readout">
            {f.type}, {fmtBytes(f.sizeBytes)}, {f.source.replace("_", " ")}
            {f.masked && ", masked"}
          </span>
          <span className="readout">
            {f.fromLabel ? `from ${f.fromLabel}, ` : ""}added {fmtDateTime(f.uploadedAt)}
            {f.deleteAfter && `, delete after ${fmtDate(f.deleteAfter)}`}
          </span>
        </>
      ) : (
        <Pending what="file" />
      )}
      {data.note && <p className="small muted">{data.note}</p>}
    </Shell>
  );
}

// ---- 3.17 text ----
// shortcut: markdown shown as plain paragraphs (no markup parsed) — upgrade: a tiny safe markdown renderer (bold, lists, links)
export function Text({ data }: RendererProps<TextData>) {
  const paras = data.markdown.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  return (
    <article className="well card" aria-label={`${TERMS.orchestrator} answer`}>
      {paras.map((p, i) => (
        <p key={i} className="tpl-pre">
          {p}
        </p>
      ))}
    </article>
  );
}

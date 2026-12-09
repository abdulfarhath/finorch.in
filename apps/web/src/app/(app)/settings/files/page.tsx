import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { FILES_TERMS as T, STORED_FILES_TERMS as ST, TERMS } from "@orchesh/shared";
import { StoredFileActions, StoredFileClient } from "@/components/lists/StoredFileActions";
import { ListEmpty } from "@/components/states";
import { FILE_FILTERS, loadClientRefs, loadFiles, type FileFilter, type FileRow } from "@/lib/files-list";
import { fmtDay, fmtSize, iso, runNo } from "@/lib/list-format";
import { withRequestUser } from "@/lib/session";

export const metadata: Metadata = { title: T.pageTitle };

const zClient = z.string().trim().min(1).max(80);
const zFilter = z.enum(FILE_FILTERS).catch("all");

const nameOf = (f: FileRow) => f.fileName ?? T.evidenceName(T.kind[f.kind], f.runId ? runNo(f.runId) : "—");
/** Uploads open through the sessions view route (owner check + audit, FX4.5); evidence through /api/files/evidence. */
const href = (f: FileRow, download = false) => f.source === "stored"
  ? `/api/stored-files/${f.id}`
  : f.source === "upload"
  ? `/api/sessions/${f.sessionId}/files/${f.id}`
  : `/api/files/evidence/${f.id}${download ? "?download=1" : ""}`;

/**
 * D-168 / U10: Settings › Files (was the /files page; FX8.5, Files.html): files of every session (uploads) and of runs (receipts, masked screenshots).
 * Uploads open through /api/sessions/<session>/files/<id> (FX4.5); evidence through /api/files/evidence/<id>, which
 * checks ownership (RLS) and the stored sha256.
 * Session values are never listed here (R2, R3).
 */
export default async function SettingsFilesPage({ searchParams }: { searchParams: Promise<{ kind?: string | string[]; file?: string | string[]; client?: string | string[] }> }) {
  const sp = await searchParams;
  const filter: FileFilter = zFilter.parse(sp.kind);
  const picked = typeof sp.file === "string" ? sp.file : null;
  const client = zClient.safeParse(sp.client).data; // feature #8: only kept files carry a client label
  const { rows, clients } = await withRequestUser(async (tx) => ({
    rows: await loadFiles(tx, client ? "kept" : filter, { clientRef: client }),
    clients: await loadClientRefs(tx),
  }));

  return (
    <>
      <div className="section-head"><h2>{T.pageTitle}</h2></div>
      <nav className="tabs" aria-label={T.filterLabel}>
        {FILE_FILTERS.map((f) => (
          <Link key={f} className="tab" href={f === "all" ? "/settings/files" : `/settings/files?kind=${f}`} aria-current={f === filter ? "page" : undefined}>
            {T.filters[f]}
          </Link>
        ))}
      </nav>
      {clients.length > 0 && (
        <form className="files-client" method="get" action="/settings/files">
          <label className="readout" htmlFor="files-client">{ST.filterLabel}</label>
          <select id="files-client" name="client" defaultValue={client ?? ""}>
            <option value="">{ST.filterAll}</option>
            {clients.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <button type="submit" className="btn btn--secondary btn--sm">{ST.show}</button>
        </form>
      )}
      {rows.length === 0 ? (
        filter === "all"
          ? <ListEmpty text={T.empty} action={{ label: TERMS.giveOrder, href: "/" }} />
          : <ListEmpty text={T.emptyFilter} />
      ) : (
        <div className="well tablebox">
          <table>
            <caption className="sr-only">{T.caption}</caption>
            <thead>
              <tr>
                <th scope="col">{T.cols.file}</th>
                <th scope="col">{T.cols.session}</th>
                <th scope="col">{T.cols.run}</th>
                <th scope="col">{T.cols.kind}</th>
                <th scope="col">{ST.client}</th>
                <th scope="col" className="num">{T.cols.size}</th>
                <th scope="col" className="num">{T.cols.date}</th>
                <th scope="col"><span className="sr-only">{T.cols.action}</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => {
                const name = nameOf(f);
                return (
                  <tr key={`${f.source}-${f.id}`} aria-current={f.id === picked ? "true" : undefined} className={f.id === picked ? "is-current" : undefined}>
                    <th scope="row">
                      {f.source === "stored"
                        ? <span>{name}</span> // a kept file is always a download (never opened inline)
                        : <a className="link" href={href(f)} target="_blank" rel="noopener noreferrer" aria-label={T.openAria(name)}>{name}</a>}
                    </th>
                    <td className="readout">{f.sessionTitle ? f.sessionTitle.toLowerCase() : "—"}</td>
                    <td className="readout">
                      {f.runId ? <Link className="link" href={`/runs/${f.runId}`}>{`${TERMS.run} ${runNo(f.runId)}`}</Link> : "—"}
                    </td>
                    <td className="readout">{T.kind[f.kind]}</td>
                    <td className="readout">{f.source === "stored" ? <StoredFileClient id={f.id} name={name} clientRef={f.clientRef ?? null} /> : "—"}</td>
                    <td className="num readout">{f.size == null ? "—" : fmtSize(f.size)}</td>
                    <td className="num readout"><time dateTime={iso(f.at)}>{fmtDay(f.at)}</time></td>
                    <td className="act">
                      {f.source === "stored"
                        ? <StoredFileActions id={f.id} name={name} />
                        : <a className="btn btn--secondary btn--sm" href={href(f, true)} download aria-label={T.downloadAria(name)}>{T.download}</a>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

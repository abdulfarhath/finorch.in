import type { Metadata } from "next";
import Link from "next/link";
import { SESSION_TERMS as T } from "@orchesh/shared";
import { ListEmpty } from "@/components/states";
import { listSessions } from "@/lib/sessions";
import { withRequestUser } from "@/lib/session";
import { whenShort } from "./format";

export const metadata: Metadata = { title: T.listTitle };

/**
 * Sessions list (FX4.5 a). The design has no sessions screen; this is a plain Hallmark table in the style of
 * Files.html so a session can be opened again to reuse its values and files.
 */
export default async function SessionsPage() {
  const rows = await withRequestUser((tx) => listSessions(tx));
  return (
    <>
      <div className="section-head">
        <h1>{T.listTitle}</h1>
        <Link className="btn btn--secondary btn--sm" href="/sessions/new">{T.newTitle}</Link>
      </div>
      {rows.length === 0 ? (
        <ListEmpty text={T.noSessions} action={{ label: T.newTitle, href: "/sessions/new" }} />
      ) : (
        <div className="well tablebox">
          <table>
            <caption className="sr-only">{T.listTitle}</caption>
            <thead>
              <tr>
                <th scope="col">{T.cols.session}</th>
                <th scope="col" className="num">{T.cols.files}</th>
                <th scope="col" className="num">{T.cols.values}</th>
                <th scope="col" className="num">{T.cols.runs}</th>
                <th scope="col" className="num">{T.cols.lastUsed}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <th scope="row"><Link className="link" href={`/sessions/${s.id}`}>{s.title}</Link></th>
                  <td className="num readout">{s.files}</td>
                  <td className="num readout">{s.values}</td>
                  <td className="num readout">{s.runs}</td>
                  <td className="num readout"><time dateTime={s.lastUsed.toISOString()}>{whenShort(s.lastUsed)}</time></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

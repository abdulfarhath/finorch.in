import { listMemories } from "@orchesh/db";
import { SHELL_TERMS } from "@orchesh/shared";
import { ListEmpty } from "@/components/states";
import { withRequestUser } from "@/lib/session";
import { ForgetAll, ForgetOne } from "./MemoryControls";

const WHERE = { me: "everywhere", site: "on", subagent: "for a subagent" } as const;

const S = SHELL_TERMS.settings;

/**
 * M5 D6: Settings › What Orchesh remembers. D-168 / U10: the memory section of settings, with a search (`q`, a plain
 * GET form: case-blind "contains" on the rule text). The rules the user taught ("remember …", [keep this]), with a delete per
 * row and "forget all". Texts were checked when saved (no PII, secret or session value); RLS shows only the caller's.
 */
export async function MemorySection({ q = "" }: { q?: string }) {
  const all = await withRequestUser((tx) => listMemories(tx));
  const needle = q.toLowerCase();
  const rows = needle ? all.filter((r) => r.text.toLowerCase().includes(needle)) : all;
  return (
    <section className="panel" id="memory" aria-labelledby="memory-h">
      <div className="section-head"><h2 id="memory-h">What FINORCH remembers</h2></div>
      {all.length > 0 && (
        <form role="search" method="get" action="/settings/memory" className="memory-search">
          <label className="sr-only" htmlFor="memory-q">{S.memorySearch}</label>
          <input id="memory-q" name="q" type="search" className="input" defaultValue={q} maxLength={100} placeholder={S.memorySearch} />
          <button type="submit" className="btn btn--secondary btn--sm">{S.memorySearchButton}</button>
        </form>
      )}
      {all.length > 0 && rows.length === 0 ? (
        <ListEmpty text={S.memoryNoMatch(q)} />
      ) : rows.length === 0 ? (
        <ListEmpty text={'Nothing yet. Type "remember …", "always …" or "never …" in the chat to teach a rule.'} />
      ) : (
        <>
          <div className="well tablebox">
            <table>
              <thead>
                <tr>
                  <th scope="col">Rule</th>
                  <th scope="col">Where</th>
                  <th scope="col">State</th>
                  <th scope="col"><span className="sr-only">Forget</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{r.text}</th>
                    <td className="readout">{r.scope === "site" ? `${WHERE.site} ${r.scopeKey}` : WHERE[r.scope]}</td>
                    <td className={r.status === "approved" ? "readout" : "readout wait"}>{r.status === "approved" ? "kept" : "waiting for keep"}</td>
                    <td className="act"><ForgetOne id={r.id} text={r.text} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ForgetAll />
        </>
      )}
    </section>
  );
}

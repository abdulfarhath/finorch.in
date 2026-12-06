import { listMemories } from "@orchesh/db";
import { ListEmpty } from "@/components/states";
import { withRequestUser } from "@/lib/session";
import { ForgetAll, ForgetOne } from "./MemoryControls";

const WHERE = { me: "everywhere", site: "on", subagent: "for a subagent" } as const;

/**
 * M5 D6: Settings › What Orchesh remembers. The rules the user taught ("remember …", [keep this]), with a delete per
 * row and "forget all". Texts were checked when saved (no PII, secret or session value); RLS shows only the caller's.
 */
export async function MemorySection() {
  const rows = await withRequestUser((tx) => listMemories(tx));
  return (
    <section className="panel" id="memory" aria-labelledby="memory-h">
      <div className="section-head"><h2 id="memory-h">What FINORCH remembers</h2></div>
      {rows.length === 0 ? (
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

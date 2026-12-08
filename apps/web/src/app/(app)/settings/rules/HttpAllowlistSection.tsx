import { HTTP_ALLOWLIST_TERMS as T } from "@orchesh/shared";
import { withRequestUser } from "@/lib/session";
import { listAllowedHosts } from "@/lib/workflows/http";
import { HttpAllowlistControls } from "./HttpAllowlistControls";

/** Settings > Sites: the websites a workflow's web-call block may reach (#14, M4). Server part: reads the user's own list. */
export async function HttpAllowlistSection() {
  const hosts = (await withRequestUser((tx, user) => listAllowedHosts(tx, user.id))).sort();
  return (
    <section className="panel" id="http-allowlist" aria-labelledby="http-allow-h">
      <div className="section-head"><h3 id="http-allow-h">{T.heading}</h3></div>
      <p className="note">{T.help}</p>
      <HttpAllowlistControls hosts={hosts} />
    </section>
  );
}

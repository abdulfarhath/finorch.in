/** @jsxRuntime automatic */
import { CONNECTOR_TERMS as T } from "@orchesh/shared";

/** C4 (D-conn4): one connected custom MCP server as the page shows it (no token, no secret). */
export type McpServerView = {
  provider: string;
  host: string;
  status: string;
  tools: { name: string; description: string; allowed: boolean; ask: boolean }[];
};

/**
 * C4: the connected MCP servers, each with its tools and two marks per tool: "allow" and "ask me before it runs".
 * Tool names and descriptions come from the server: shown as plain text (React escapes them), never as markup. Pure
 * (no server imports): the page test renders it.
 */
export function McpServers({ servers, pending, onMark, onDisconnect }: {
  servers: readonly McpServerView[];
  pending: boolean;
  onMark: (provider: string, tool: string, marks: { allowed: boolean; ask: boolean }) => void;
  onDisconnect: (provider: string, host: string) => void;
}) {
  if (!servers.length) return null;
  return (
    <ul className="conn-mcp-list">
      {servers.map((s) => (
        <li key={s.provider} className="conn-mcp-server">
          <div className="conn-mcp-head">
            <span className="conn-name">{s.host}</span>
            <span className={`conn-chip is-${s.status === "connected" ? "connected" : "soon"}`}>{s.status === "connected" ? T.state.connected : T.expired}</span>
            <button type="button" className="btn btn--secondary btn--sm conn-btn" aria-label={T.disconnectLabel(s.host)} disabled={pending} onClick={() => onDisconnect(s.provider, s.host)}>
              {T.disconnect}
            </button>
          </div>
          {s.tools.length === 0 ? <p className="small muted">{T.mcpNoTools}</p> : (
            <table className="tpl-table conn-mcp-tools">
              <caption className="sr-only">{T.mcpTools}</caption>
              <thead><tr><th scope="col">{T.mcpTools}</th><th scope="col">{T.mcpAllow}</th><th scope="col">{T.mcpAsk}</th></tr></thead>
              <tbody>
                {s.tools.map((t) => (
                  <tr key={t.name}>
                    <td><span className="conn-name">{t.name}</span>{t.description && <span className="small muted"> {t.description}</span>}</td>
                    <td>
                      <input type="checkbox" aria-label={`${T.mcpAllow} ${t.name}`} checked={t.allowed} disabled={pending}
                        onChange={(e) => onMark(s.provider, t.name, { allowed: e.target.checked, ask: t.ask })} />
                    </td>
                    <td>
                      <input type="checkbox" aria-label={`${T.mcpAsk}: ${t.name}`} checked={t.ask} disabled={pending || !t.allowed}
                        onChange={(e) => onMark(s.provider, t.name, { allowed: t.allowed, ask: e.target.checked })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </li>
      ))}
    </ul>
  );
}

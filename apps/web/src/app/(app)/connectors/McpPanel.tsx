"use client";

import { useId, useState, useTransition, type FormEvent } from "react";
import { CONNECTOR_TERMS as T } from "@orchesh/shared";
import { connectMcp, disconnect, markMcpTool } from "./actions";
import { McpServers, type McpServerView } from "./McpServers";

/**
 * C4 (D-conn4): the "Custom MCP server" card: the server link (https), an optional access token, [connect], and the
 * connected servers with their tools. The token goes to the server action once and is sealed there; it is never shown
 * again.
 */
export function McpPanel({ servers }: { servers: McpServerView[] }) {
  const [list, setList] = useState(servers);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const urlId = useId();
  const tokenId = useId();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setMsg("");
    start(async () => {
      const r = await connectMcp({ url, ...(token.trim() ? { token } : {}) });
      if ("error" in r) return setMsg(r.error);
      setToken("");
      setUrl("");
      setMsg(T.connectedNow(r.provider.slice(4)));
    });
  };
  const mark = (provider: string, tool: string, marks: { allowed: boolean; ask: boolean }) => start(async () => {
    const r = await markMcpTool({ provider, tool, ...marks });
    if ("error" in r) return setMsg(T.notifyFailed);
    setList((l) => l.map((s) => (s.provider !== provider ? s : { ...s, tools: s.tools.map((t) => (t.name === tool ? { ...t, ...marks } : t)) })));
  });
  const unlink = (provider: string) => start(async () => {
    const r = await disconnect(provider);
    if ("error" in r) return setMsg(T.disconnectFailed);
    setList((l) => l.filter((s) => s.provider !== provider));
  });

  return (
    <section id="conn-mcp" className="conn-group conn-mcp well" aria-labelledby="conn-mcp-title">
      <h2 id="conn-mcp-title" className="conn-group-name">{T.mcpTitle}</h2>
      <form className="tpl-form" onSubmit={submit}>
        <label htmlFor={urlId} className="small">{T.mcpUrl}</label>
        <input id={urlId} className="input" type="url" inputMode="url" required autoComplete="off" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />
        <label htmlFor={tokenId} className="small">{T.mcpToken}</label>
        <input id={tokenId} className="input" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
        <button type="submit" className="btn btn--primary btn--sm" disabled={pending || !url.trim()}>{T.mcpConnect}</button>
      </form>
      <p role="status" className={msg ? "small" : "sr-only"}>{msg}</p>
      <McpServers servers={list} pending={pending} onMark={mark} onDisconnect={unlink} />
    </section>
  );
}

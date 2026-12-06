"use client";

import { useEffect, useId, useRef, useState, useTransition, type Dispatch, type FormEvent, type KeyboardEvent, type SetStateAction } from "react";
import { CONNECTOR_TERMS as T } from "@orchesh/shared";
import { connectMcp, disconnect, markMcpTool } from "./actions";
import { McpServers, type McpServerView } from "./McpServers";

/**
 * C4 (D-conn4): the Custom MCP server form: the server link (https), an optional access token, [connect], and the
 * connected servers with their tools. The token goes to the server action once and is sealed there; it is never shown
 * again. D-169: no standalone panel; the Custom MCP card's button opens this inline (a disclosure). Focus goes to the
 * link field when it opens; Esc closes it and gives focus back to the card's button.
 */
export function McpPanel({ list, setList, onClose }: {
  list: McpServerView[];
  setList: Dispatch<SetStateAction<McpServerView[]>>;
  onClose: () => void;
}) {
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const urlId = useId();
  const tokenId = useId();
  const urlRef = useRef<HTMLInputElement>(null);

  useEffect(() => { urlRef.current?.focus(); }, []);

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    onClose();
    document.getElementById("conn-mcp-toggle")?.focus();
  };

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
    if ("error" in r) return setMsg(T.saveFailed);
    setList((l) => l.map((s) => (s.provider !== provider ? s : { ...s, tools: s.tools.map((t) => (t.name === tool ? { ...t, ...marks } : t)) })));
  });
  const unlink = (provider: string) => start(async () => {
    const r = await disconnect(provider);
    if ("error" in r) return setMsg(T.disconnectFailed);
    setList((l) => l.filter((s) => s.provider !== provider));
  });

  return (
    <section id="conn-mcp" className="conn-mcp well" aria-label={T.mcpTitle} onKeyDown={onKey}>
      <McpServers servers={list} pending={pending} onMark={mark} onDisconnect={unlink} />
      <form className="tpl-form" onSubmit={submit}>
        <label htmlFor={urlId} className="small">{T.mcpUrl}</label>
        <input ref={urlRef} id={urlId} className="input" type="url" inputMode="url" required autoComplete="off" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />
        <label htmlFor={tokenId} className="small">{T.mcpToken}</label>
        <input id={tokenId} className="input" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
        <button type="submit" className="btn btn--primary btn--sm" disabled={pending || !url.trim()}>{T.mcpConnect}</button>
      </form>
      <p role="status" className={msg ? "small" : "sr-only"}>{msg}</p>
    </section>
  );
}

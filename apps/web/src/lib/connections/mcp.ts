/**
 * C4 (D-conn4): "Custom MCP server" — the user pastes the link of a remote MCP server (Streamable HTTP transport) and an
 * optional access token. A minimal MCP client written here with fetch (JSON-RPC 2.0 over HTTP POST; the answer is JSON
 * or a text/event-stream), no SDK: `initialize`, `notifications/initialized`, `tools/list`, `tools/call`.
 *
 * Storage: one `connections` row, provider `mcp:<host>`; the token sealed like an OAuth token (empty when none);
 * `config` = { url, tools: [{ name, description, allowed, ask }] } (no secrets). Each allowed tool is a ConnectorTool
 * `mcp.<host>.<tool>`, kind "read" unless the user (or the server's destructiveHint) marks it "ask me before it runs"
 * (then it works like "send": the approve card first, D-cc2).
 *
 * UNTRUSTED (R2/R3): the server's tool descriptions are capped, stripped of control and tag characters, and shown to
 * the brain as data marked "(from the server)". A tool's text answer goes to the session vault (putValue); the brain
 * and the chat get its name and a value-blind summary (length, item count), never the text.
 */
import { blindSummary, PROVIDER_RE, type ConnectorTool } from "@orchesh/shared";
import { z } from "zod";
import type { AvailableTool } from "./run-tool";
import { registerToolSource } from "./registry";
import { ConnectionError, type ConnStore } from "./tokens";

export const MCP_PROTOCOL = "2025-06-18";
const ANSWER_MAX = 1_000_000;
const TOOLS_MAX = 50;
const DESC_MAX = 300;
const TOOL_RE = /^[a-zA-Z0-9_.-]{1,64}$/;

export type McpToolConfig = { name: string; description: string; allowed: boolean; ask: boolean };
export type McpConfig = { url: string; tools: McpToolConfig[] };

const zMcpConfig = z.object({
  url: z.string().max(2000),
  tools: z.array(z.object({ name: z.string().regex(TOOL_RE), description: z.string().max(DESC_MAX), allowed: z.boolean(), ask: z.boolean() })).max(TOOLS_MAX),
});

export class McpError extends Error {
  constructor(readonly why: "bad_url" | "no_answer" | "not_mcp" | "auth" | "tool_error") {
    super(`mcp ${why}`);
    this.name = "McpError";
  }
}

const PRIVATE_V4 = /^(?:10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;

/**
 * The server link, checked: https only, no user:password, no private or local address (a pasted link must not reach
 * the app's own network). `allowLocalHttp`: tests only (a local fake server).
 */
// shortcut: private addresses are refused by the literal host only; a public name that resolves to a private address is not caught — upgrade: resolve the name and check every address before each request (or send through an egress proxy)
export function checkMcpUrl(raw: string, o: { allowLocalHttp?: boolean } = {}): URL {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw new McpError("bad_url"); }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const local = host === "localhost" || host === "127.0.0.1";
  if (u.username || u.password || u.hash) throw new McpError("bad_url");
  if (o.allowLocalHttp && local && (u.protocol === "http:" || u.protocol === "https:")) return u;
  if (u.protocol !== "https:") throw new McpError("bad_url");
  if (local || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || PRIVATE_V4.test(host) || host.includes(":")) throw new McpError("bad_url");
  if (!/^[a-z0-9.-]{1,253}$/.test(host) || !host.includes(".")) throw new McpError("bad_url");
  return u;
}

/** "mcp:<host>[:port]" for a server link. */
export const mcpProvider = (u: URL): string => {
  const id = `mcp:${u.host.toLowerCase()}`;
  if (!PROVIDER_RE.test(id)) throw new McpError("bad_url");
  return id;
};

/** One untrusted text from the server, made safe to show and to give the brain as data. */
export const cleanServerText = (s: unknown, max = DESC_MAX): string =>
  String(typeof s === "string" ? s : "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ") // eslint-disable-line no-control-regex
    .replace(/[<>{}`]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

type Send = (body: unknown, session?: string) => Promise<{ json: unknown; session: string | null }>;

/** One JSON-RPC POST (Streamable HTTP): JSON or SSE answer; the answer with our id is returned. */
function sender(url: string, token: string, f: typeof fetch): Send {
  return async (body, session) => {
    const headers: Record<string, string> = {
      "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": MCP_PROTOCOL,
    };
    if (token) headers.authorization = `Bearer ${token}`;
    if (session) headers["mcp-session-id"] = session;
    let r: Response;
    try {
      r = await f(url, { method: "POST", headers, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(20_000) });
    } catch (e) {
      if (e instanceof ConnectionError) throw e; // D-rev13: authFetch says the link ended ("connect again")
      throw new McpError("no_answer");
    }
    if (r.status === 401 || r.status === 403) throw new McpError("auth");
    const sid = r.headers.get("mcp-session-id");
    const id = (body as { id?: unknown }).id;
    if (id === undefined) return { json: null, session: sid }; // a notification: 202, no body
    if (!r.ok) throw new McpError("not_mcp");
    const text = await r.text();
    if (text.length > ANSWER_MAX) throw new McpError("not_mcp");
    const type = r.headers.get("content-type") ?? "";
    const msgs: unknown[] = [];
    if (type.includes("text/event-stream")) {
      // SSE: events split by a blank line; the data lines of one event join with "\n".
      for (const ev of text.split(/\r?\n\r?\n/)) {
        const data = ev.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
        if (data) try { msgs.push(JSON.parse(data)); } catch { /* not JSON: skip */ }
      }
    } else {
      try { msgs.push(JSON.parse(text)); } catch { throw new McpError("not_mcp"); }
    }
    const flat = msgs.flatMap((m) => (Array.isArray(m) ? m : [m])) as { jsonrpc?: unknown; id?: unknown; result?: unknown; error?: unknown }[];
    const mine = flat.find((m) => m && m.jsonrpc === "2.0" && m.id === id);
    if (!mine) throw new McpError("not_mcp");
    if (mine.error) throw new McpError("tool_error");
    return { json: mine.result, session: sid };
  };
}

/** A short MCP session: initialize, initialized, then `fn`. */
async function withSession<T>(url: string, token: string, f: typeof fetch, fn: (call: (method: string, params?: unknown) => Promise<unknown>) => Promise<T>): Promise<T> {
  const send = sender(url, token, f);
  let n = 0;
  const init = await send({
    jsonrpc: "2.0", id: ++n, method: "initialize",
    params: { protocolVersion: MCP_PROTOCOL, capabilities: {}, clientInfo: { name: "finorch", version: "0.1.0" } },
  });
  const r = init.json as { protocolVersion?: unknown } | null;
  if (!r || typeof r.protocolVersion !== "string") throw new McpError("not_mcp");
  const session = init.session ?? undefined;
  await send({ jsonrpc: "2.0", method: "notifications/initialized" }, session);
  return fn(async (method, params) => (await send({ jsonrpc: "2.0", id: ++n, method, ...(params ? { params } : {}) }, session)).json);
}

/** The server's tools (names checked, descriptions cleaned). A destructive tool (hint) asks first by default. */
export async function listMcpTools(url: string, token: string, f: typeof fetch = fetch): Promise<McpToolConfig[]> {
  return withSession(url, token, f, async (call) => {
    const out: McpToolConfig[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5 && out.length < TOOLS_MAX; page++) {
      const r = (await call("tools/list", cursor ? { cursor } : undefined)) as { tools?: unknown; nextCursor?: unknown } | null;
      if (!r || !Array.isArray(r.tools)) throw new McpError("not_mcp");
      for (const t of r.tools as { name?: unknown; description?: unknown; annotations?: { destructiveHint?: unknown; readOnlyHint?: unknown } }[]) {
        if (typeof t?.name !== "string" || !TOOL_RE.test(t.name) || out.some((x) => x.name === t.name)) continue;
        out.push({ name: t.name, description: cleanServerText(t.description), allowed: true, ask: t.annotations?.destructiveHint === true });
        if (out.length >= TOOLS_MAX) break;
      }
      cursor = typeof r.nextCursor === "string" && r.nextCursor ? r.nextCursor : undefined;
      if (!cursor) break;
    }
    return out;
  });
}

/** C4 connect: checks the link, lists the tools, saves the row (token sealed). Returns the provider id. */
export async function addMcpServer(store: ConnStore, input: { url: string; token?: string }, o: { fetch?: typeof fetch; allowLocalHttp?: boolean } = {}): Promise<{ provider: string; tools: McpToolConfig[] }> {
  const u = checkMcpUrl(input.url, o);
  const token = (input.token ?? "").trim().slice(0, 8192);
  const tools = await listMcpTools(u.toString(), token, o.fetch ?? fetch);
  const provider = mcpProvider(u);
  const config: McpConfig = { url: u.toString(), tools };
  await store.saveTokens(provider, { access_token: token }, { scopes: [], accountLabel: u.host, config });
  return { provider, tools };
}

/** C4: the user's allow / ask-first marks for one tool. */
export async function setMcpTool(store: ConnStore, provider: string, tool: string, marks: { allowed?: boolean; ask?: boolean }): Promise<boolean> {
  if (!provider.startsWith("mcp:")) return false;
  const row = await store.get(provider);
  const cfg = zMcpConfig.safeParse(row?.config);
  if (!row || !cfg.success) return false;
  const t = cfg.data.tools.find((x) => x.name === tool);
  if (!t) return false;
  if (marks.allowed !== undefined) t.allowed = marks.allowed;
  if (marks.ask !== undefined) t.ask = marks.ask;
  await store.setConfig(provider, cfg.data);
  return true;
}

/** "mcp.<host>.<tool>" */
export const mcpToolName = (provider: string, tool: string) => `mcp.${provider.slice(4)}.${tool}`;

/** The value name a tool's answer is saved as: session.mcp_<tool> (snake case, <= 60). */
export const mcpValueName = (tool: string) =>
  `session.${`mcp_${tool.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")}`.slice(0, 60).replace(/_+$/, "")}`;

/** The ConnectorTool for one allowed MCP tool. Its run calls tools/call through ctx.authFetch (the sealed token). */
export function mcpTool(provider: string, url: string, t: McpToolConfig): ConnectorTool<Record<string, unknown>> {
  const host = provider.slice(4);
  return {
    name: mcpToolName(provider, t.name),
    description: t.description || `The tool ${t.name} of ${host}.`,
    kind: t.ask ? "send" : "read",
    // shortcut: the input is checked as a JSON object of at most 8000 chars, not against the server's inputSchema (the server checks it) — upgrade: convert the tool's JSON Schema with z.fromJSONSchema and validate before the call
    input: z.record(z.string(), z.unknown()).refine((x) => JSON.stringify(x).length <= 8000, "input too long"),
    async run(ctx, input) {
      // The token goes through ctx.authFetch only (refused for any host but the server's).
      const f: typeof fetch = (u, init) => {
        const h = new Headers(init?.headers);
        h.delete("authorization");
        return ctx.authFetch(String(u), { ...init, headers: h });
      };
      const r = await withSession(url, "", f, (call) => call("tools/call", { name: t.name, arguments: input })) as { content?: unknown; isError?: unknown } | null;
      const parts = Array.isArray(r?.content) ? (r!.content as { type?: unknown; text?: unknown }[]) : [];
      const text = parts.filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => p.text as string).join("\n");
      const other = parts.length - parts.filter((p) => p?.type === "text").length;
      const failed = r?.isError === true;
      const name = mcpValueName(t.name);
      const label = `Answer of ${t.name}`.slice(0, 60);
      if (text.trim()) await ctx.putValue(name, label, text);
      const what = text.trim() ? `${blindSummary(text)}` : "no text";
      return {
        stored: text.trim() ? [{ name, label }] : [],
        summary: `${failed ? "The server said the call failed. " : ""}Got an answer: ${what}${other ? `, ${other} other parts not kept` : ""}.`,
      };
    },
  };
}

/** The tool source: every allowed tool of the user's connected MCP servers. */
export function mcpTools(rows: readonly { provider: string; status: string; config: Record<string, unknown> | null }[]): AvailableTool[] {
  const out: AvailableTool[] = [];
  for (const r of rows) {
    if (!r.provider.startsWith("mcp:") || r.status !== "connected") continue;
    const cfg = zMcpConfig.safeParse(r.config);
    if (!cfg.success) continue;
    let host: string;
    try { host = new URL(cfg.data.url).host; } catch { continue; }
    for (const t of cfg.data.tools) {
      if (!t.allowed) continue;
      out.push({ tool: mcpTool(r.provider, cfg.data.url, t) as ConnectorTool, provider: r.provider, app: r.provider.slice(4), apiHosts: [host], ask: t.ask });
    }
  }
  return out;
}

registerToolSource("mcp", mcpTools);

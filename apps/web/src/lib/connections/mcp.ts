/**
 * C4 (D-conn4): "Custom MCP server" — the user pastes the link of a remote MCP server (Streamable HTTP transport) and an
 * optional access token. A minimal MCP client written here with fetch (JSON-RPC 2.0 over HTTP POST; the answer is JSON
 * or a text/event-stream), no SDK: `initialize`, `notifications/initialized`, `tools/list`, `tools/call`.
 *
 * Storage: one `connections` row, provider `mcp:<host>`; the token sealed like an OAuth token (empty when none);
 * `config` = { url, tools: [{ name, description, allowed, ask }] } (no secrets). Each allowed tool is a ConnectorTool
 * `mcp.<id>.<tool>` (<id>: 6 hex chars from the connection row id, D-rev14), kind "read" only when the server marks
 * it readOnlyHint (MCP: destructiveHint defaults to true, D-rev14); else "ask me before it runs" (works like "send":
 * the approve card first, D-cc2). The user can change both marks; a reconnect keeps them by tool name.
 *
 * D-rev14 network rules: every request checks the link again and resolves its name (all addresses; any private or
 * local one is refused); the answer is read as a stream and cut at 1 MB ("too_big"); a timeout or reset while
 * reading is "no_answer". Connect lists the tools outside any DB transaction, then saves in one short transaction.
 *
 * UNTRUSTED (R2/R3): the server's tool descriptions are capped, stripped of control and tag characters, and shown to
 * the brain as data marked "(from the server)". A tool's text answer goes to the session vault (putValue); the brain
 * and the chat get its name and a value-blind summary (length, item count), never the text.
 */
import { createHash } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { blindSummary, PROVIDER_RE, type ConnectorTool } from "@orchesh/shared";
import { z } from "zod";
import type { AvailableTool } from "./run-tool";
import { registerToolSource } from "./registry";
import { ConnectionError, type ConnStore } from "./tokens";

export const MCP_PROTOCOL = "2025-06-18";
const ANSWER_MAX = 1_000_000;
const TOOLS_MAX = 50;
const DESC_MAX = 300;
/** D-rev14: an MCP tool name we accept (no dot: the brain-facing name is "mcp.<id>.<tool>"). Others are dropped. */
export const MCP_TOOL_RE = /^[A-Za-z0-9_-]{1,64}$/;

export type McpToolConfig = { name: string; description: string; allowed: boolean; ask: boolean };
export type McpConfig = { url: string; tools: McpToolConfig[] };

const zMcpConfig = z.object({
  url: z.string().max(2000),
  tools: z.array(z.object({ name: z.string().max(200), description: z.string().max(DESC_MAX), allowed: z.boolean(), ask: z.boolean() })).max(TOOLS_MAX),
});

export class McpError extends Error {
  constructor(readonly why: "bad_url" | "no_answer" | "not_mcp" | "auth" | "tool_error" | "too_big") {
    super(`mcp ${why}`);
    this.name = "McpError";
  }
}

/** D-rev14: local http MCP servers only outside production with ORCHESH_MCP_ALLOW_LOCAL=1 (tests, a dev server). */
export const mcpAllowLocal = (): boolean => process.env.NODE_ENV !== "production" && process.env.ORCHESH_MCP_ALLOW_LOCAL === "1";

/** IPv4 ranges never reached: this host, private, CGNAT, loopback, link-local, IETF, benchmark, multicast, reserved. */
const BLOCKED_V4: readonly [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
const v4num = (a: string): number => a.split(".").reduce((n, x) => n * 256 + Number(x), 0);

/** True for a dotted IPv4 address in a blocked range. */
export function privateV4(a: string): boolean {
  const n = v4num(a);
  return BLOCKED_V4.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(v4num(base) / 2 ** (32 - bits)));
}

/** The 8 groups of an IPv6 address (with an embedded IPv4 tail); null when it does not parse. */
function v6groups(a: string): number[] | null {
  let s = a.toLowerCase().replace(/%.*$/, "");
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    const n = v4num(tail[1]!);
    s = `${s.slice(0, -tail[1]!.length)}${(Math.floor(n / 65536)).toString(16)}:${(n % 65536).toString(16)}`;
  }
  const [head, rest, more] = s.split("::");
  if (more !== undefined) return null;
  const h = head ? head.split(":") : [];
  const r = rest !== undefined ? (rest ? rest.split(":") : []) : [];
  const fill = rest !== undefined ? 8 - h.length - r.length : 0;
  if (fill < 0 || (rest === undefined && h.length !== 8)) return null;
  const all = [...h, ...Array<string>(fill).fill("0"), ...r];
  if (all.length !== 8 || all.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return all.map((g) => parseInt(g, 16));
}

/** True for a blocked IPv6 address: ::, ::1, fc00::/7, fe80::/10, ::ffff:0:0/96 (mapped), 64:ff9b::/96. */
export function privateV6(a: string): boolean {
  const g = v6groups(a);
  if (!g) return true; // unknown form: refuse
  const zero5 = g.slice(0, 5).every((x) => x === 0);
  if (zero5 && g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true;
  if ((g[0]! & 0xfe00) === 0xfc00 || (g[0]! & 0xffc0) === 0xfe80) return true;
  if (zero5 && g[5] === 0xffff) return true;
  return g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0);
}

/** True when an address (v4 or v6) must never be reached. */
export const privateAddress = (a: string): boolean => (isIP(a) === 4 ? privateV4(a) : isIP(a) === 6 ? privateV6(a) : true);

/** The host as typed in the link (before the URL parser turns "0x7f.1" or "2130706433" into "127.0.0.1"). */
const typedHost = (raw: string): string => {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(raw.trim());
  return (m?.[1] ?? "").replace(/^.*@/, "").replace(/:\d*$/, "").toLowerCase();
};
const DOTTED = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/**
 * The server link, checked: https only, no user:password, no IP literal in an odd form (decimal, octal, hex), no
 * private or local address or name (a pasted link must not reach the app's own network). The host is normalised
 * (lowercase, no trailing dot). `allowLocalHttp`: tests only (a local fake server). DNS is checked per request
 * (`checkResolved`).
 */
// shortcut: the name is resolved and every address checked before each request, but fetch resolves it again (no IP pinning): DNS rebinding stays a known gap — upgrade: pin the checked address with an undici Agent `connect.lookup` (or send through an egress proxy)
export function checkMcpUrl(raw: string, o: { allowLocalHttp?: boolean } = {}): URL {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw new McpError("bad_url"); }
  if (u.username || u.password || u.hash || /@/.test(raw.trim().split(/[/?#]/, 3)[2] ?? "")) throw new McpError("bad_url");
  u.hostname = u.hostname.toLowerCase().replace(/\.+$/, "");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const local = host === "localhost" || host === "127.0.0.1";
  if (o.allowLocalHttp && local && (u.protocol === "http:" || u.protocol === "https:")) return u;
  if (u.protocol !== "https:") throw new McpError("bad_url");
  const typed = typedHost(raw).replace(/\.+$/, "");
  // An IP literal only as plain dotted decimal; "0x7f.1", "017700000001", "2130706433", "127.1" are refused.
  if (/^[0-9a-fx.]+$/.test(typed) && /^[0-9.]|^0x/.test(typed) && !DOTTED.test(typed)) throw new McpError("bad_url");
  if (isIP(host)) throw new McpError("bad_url"); // no IP literal (v4 or v6): a name only
  if (local || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".arpa")) throw new McpError("bad_url");
  if (!/^[a-z0-9.-]{1,253}$/.test(host) || !host.includes(".")) throw new McpError("bad_url");
  return u;
}

export type Lookup = (host: string) => Promise<readonly { address: string }[]>;
const realLookup: Lookup = (host) => dnsLookup(host, { all: true, verbatim: true });

/**
 * D-rev14: before each request: the link is checked again and its name resolved; every address must be public.
 * A name that does not resolve is "no_answer"; a private address is "bad_url".
 */
export async function checkResolved(url: string, o: { allowLocal?: boolean; lookup?: Lookup } = {}): Promise<void> {
  const u = checkMcpUrl(url, { allowLocalHttp: o.allowLocal ?? false });
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (o.allowLocal && (host === "localhost" || host === "127.0.0.1")) return;
  let addrs: readonly { address: string }[];
  try { addrs = await (o.lookup ?? realLookup)(host); } catch { throw new McpError("no_answer"); }
  if (!addrs.length) throw new McpError("no_answer");
  if (addrs.some((a) => privateAddress(a.address))) throw new McpError("bad_url");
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

/** How a request may go out: local http (tests) and the DNS lookup (tests pass a fake). */
export type NetOpts = { allowLocal?: boolean; lookup?: Lookup };

/** D-rev14: the answer body read as a stream, at most ANSWER_MAX bytes (after gzip); a read error is "no_answer". */
async function readCapped(r: Response): Promise<string> {
  if (!r.body) return "";
  const reader = r.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > ANSWER_MAX) {
        await reader.cancel().catch(() => undefined);
        throw new McpError("too_big");
      }
      parts.push(value);
    }
  } catch (e) {
    if (e instanceof McpError) throw e;
    throw new McpError("no_answer"); // timeout, reset, abort while reading
  }
  return new TextDecoder().decode(Buffer.concat(parts));
}

/** One JSON-RPC POST (Streamable HTTP): JSON or SSE answer; the answer with our id is returned. */
function sender(url: string, token: string, f: typeof fetch, net: NetOpts): Send {
  return async (body, session) => {
    await checkResolved(url, net); // D-rev14: before EACH request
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
    const drop = () => r.body?.cancel().catch(() => undefined);
    if (r.status === 401 || r.status === 403) { void drop(); throw new McpError("auth"); }
    const sid = r.headers.get("mcp-session-id");
    const id = (body as { id?: unknown }).id;
    if (id === undefined) { void drop(); return { json: null, session: sid }; } // a notification: 202, no body
    if (!r.ok) { void drop(); throw new McpError("not_mcp"); }
    const text = await readCapped(r);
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
async function withSession<T>(url: string, token: string, f: typeof fetch, net: NetOpts, fn: (call: (method: string, params?: unknown) => Promise<unknown>) => Promise<T>): Promise<T> {
  const send = sender(url, token, f, net);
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

/**
 * The server's tools (names checked, descriptions cleaned). D-rev14: only a tool the server marks readOnlyHint runs
 * without a Yes (MCP: destructiveHint defaults to true); a name outside [A-Za-z0-9_-]{1,64} is dropped.
 */
export async function listMcpTools(url: string, token: string, f: typeof fetch = fetch, net: NetOpts = {}): Promise<McpToolConfig[]> {
  return withSession(url, token, f, net, async (call) => {
    const out: McpToolConfig[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5 && out.length < TOOLS_MAX; page++) {
      const r = (await call("tools/list", cursor ? { cursor } : undefined)) as { tools?: unknown; nextCursor?: unknown } | null;
      if (!r || !Array.isArray(r.tools)) throw new McpError("not_mcp");
      for (const t of r.tools as { name?: unknown; description?: unknown; annotations?: { destructiveHint?: unknown; readOnlyHint?: unknown } }[]) {
        if (typeof t?.name !== "string" || !MCP_TOOL_RE.test(t.name) || out.some((x) => x.name === t.name)) continue;
        out.push({ name: t.name, description: cleanServerText(t.description), allowed: true, ask: t.annotations?.readOnlyHint !== true });
        if (out.length >= TOOLS_MAX) break;
      }
      cursor = typeof r.nextCursor === "string" && r.nextCursor ? r.nextCursor : undefined;
      if (!cursor) break;
    }
    return out;
  });
}

/** What connect learned from the server (network only; no DB). */
export type McpProbe = { provider: string; url: string; token: string; host: string; tools: McpToolConfig[] };

/** D-rev14 connect, step 1 (outside any DB transaction): checks the link and lists the tools. */
export async function probeMcpServer(input: { url: string; token?: string }, o: { fetch?: typeof fetch; allowLocalHttp?: boolean; lookup?: Lookup } = {}): Promise<McpProbe> {
  const u = checkMcpUrl(input.url, o);
  const token = (input.token ?? "").trim().slice(0, 8192);
  const tools = await listMcpTools(u.toString(), token, o.fetch ?? fetch, { allowLocal: o.allowLocalHttp ?? false, ...(o.lookup ? { lookup: o.lookup } : {}) });
  return { provider: mcpProvider(u), url: u.toString(), token, host: u.host, tools };
}

/**
 * D-rev14 connect, step 2 (one short DB transaction): saves the row (token sealed). A reconnect keeps the user's
 * allowed / ask marks by tool name; a new tool gets the defaults; a tool the server dropped goes.
 */
export async function saveMcpServer(store: ConnStore, p: McpProbe): Promise<{ provider: string; tools: McpToolConfig[] }> {
  const old = zMcpConfig.safeParse((await store.get(p.provider))?.config);
  const marks = new Map((old.success ? old.data.tools : []).map((t) => [t.name, t] as const));
  const tools = p.tools.map((t) => {
    const m = marks.get(t.name);
    return m ? { ...t, allowed: m.allowed, ask: m.ask } : t;
  });
  const config: McpConfig = { url: p.url, tools };
  await store.saveTokens(p.provider, { access_token: p.token }, { scopes: [], accountLabel: p.host, config });
  return { provider: p.provider, tools };
}

/** C4 connect in one call (tests; the app runs the two steps in separate places, see connectors/actions.ts). */
export async function addMcpServer(store: ConnStore, input: { url: string; token?: string }, o: { fetch?: typeof fetch; allowLocalHttp?: boolean; lookup?: Lookup } = {}): Promise<{ provider: string; tools: McpToolConfig[] }> {
  return saveMcpServer(store, await probeMcpServer(input, o));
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

/** D-rev14: the short, stable server id in tool names: 6 hex chars of a hash of the connection row id (not the host). */
export const mcpShortId = (rowId: string): string => createHash("sha256").update(rowId).digest("hex").slice(0, 6);

/** "mcp.<short id>.<tool>" (at most 75 chars: never cut). */
export const mcpToolName = (shortId: string, tool: string) => `mcp.${shortId}.${tool}`;

/** The value name a tool's answer is saved as: session.mcp_<tool> (snake case, <= 60). */
export const mcpValueName = (tool: string) =>
  `session.${`mcp_${tool.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")}`.slice(0, 60).replace(/_+$/, "")}`;

/** The ConnectorTool for one allowed MCP tool. Its run calls tools/call through ctx.authFetch (the sealed token). */
export function mcpTool(provider: string, shortId: string, url: string, t: McpToolConfig): ConnectorTool<Record<string, unknown>> {
  const host = provider.slice(4);
  return {
    name: mcpToolName(shortId, t.name),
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
      const r = await withSession(url, "", f, { allowLocal: mcpAllowLocal() }, (call) => call("tools/call", { name: t.name, arguments: input })) as { content?: unknown; isError?: unknown } | null;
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
export function mcpTools(rows: readonly { id: string; provider: string; status: string; config: Record<string, unknown> | null }[]): AvailableTool[] {
  const out: AvailableTool[] = [];
  for (const r of rows) {
    if (!r.provider.startsWith("mcp:") || r.status !== "connected") continue;
    const cfg = zMcpConfig.safeParse(r.config);
    if (!cfg.success) continue;
    let host: string;
    try { host = new URL(cfg.data.url).host; } catch { continue; }
    const id = mcpShortId(r.id);
    for (const t of cfg.data.tools) {
      if (!t.allowed || !MCP_TOOL_RE.test(t.name)) continue; // D-rev14: never a name the brain could misread
      out.push({ tool: mcpTool(r.provider, id, cfg.data.url, t) as ConnectorTool, provider: r.provider, app: r.provider.slice(4), apiHosts: [host], ask: t.ask });
    }
  }
  return out;
}

registerToolSource("mcp", mcpTools);

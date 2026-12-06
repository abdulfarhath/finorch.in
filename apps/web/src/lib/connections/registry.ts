/**
 * C1 (D-conn1): the connector registry. One file per connector in ./providers/<id>.ts calls `registerProvider` and
 * `registerTools`; ./providers/index.ts imports each one (one line per connector). Code that needs the registry
 * filled imports "./index" (lib/connections), not this file alone.
 *
 * A provider is "ready" (shows [connect]) when both env vars it names are set. The values are read here only to
 * check they exist; they are used by oauth.ts and tokens.ts and never logged.
 */
import type { ConnectionInfo } from "@orchesh/db";
import { PROVIDER_RE, TOOL_NAME_RE, type ConnectorTool, type OAuthProvider } from "@orchesh/shared";
import type { AvailableTool } from "./run-tool";

/** Tools that come from a connection row instead of the registry (C4: a custom MCP server's tools in its `config`). */
export type ToolSource = (rows: readonly ConnectionInfo[]) => AvailableTool[];

const g = globalThis as unknown as {
  finorchConnectors?: { providers: Map<string, OAuthProvider>; tools: Map<string, ConnectorTool[]>; sources: Map<string, ToolSource> };
};
// One registry per server process (Next.js may load this module more than once).
const reg = (g.finorchConnectors ??= { providers: new Map(), tools: new Map(), sources: new Map() });

export function registerProvider(p: OAuthProvider): void {
  if (!PROVIDER_RE.test(p.id) || p.id.startsWith("mcp:")) throw new Error(`bad provider id ${p.id}`);
  for (const u of [p.authorizeUrl, p.tokenUrl, ...(p.revokeUrl ? [p.revokeUrl] : [])]) {
    const url = new URL(u);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Error(`provider ${p.id}: https only`);
  }
  reg.providers.set(p.id, p);
}

export const providerById = (id: string): OAuthProvider | undefined => reg.providers.get(id);

/** Registered and both env vars (client id and secret) set. */
export function providerReady(id: string, env: Record<string, string | undefined> = process.env): boolean {
  const p = reg.providers.get(id);
  return !!p && !!env[p.clientIdEnv] && !!env[p.clientSecretEnv];
}

export function registerTools(providerId: string, tools: readonly ConnectorTool[]): void {
  for (const t of tools) {
    if (!TOOL_NAME_RE.test(t.name) || !t.name.startsWith(`${providerId}.`)) throw new Error(`tool ${t.name} must be named ${providerId}.<action>`);
  }
  const old: ConnectorTool[] = reg.tools.get(providerId) ?? [];
  reg.tools.set(providerId, [...old.filter((o) => !tools.some((t) => t.name === o.name)), ...tools]);
}

/** The tools of these providers (registry only; a custom MCP server's tools come from its connection, C4). */
export function toolsFor(providerIds: readonly string[]): ConnectorTool[] {
  return providerIds.flatMap((id) => reg.tools.get(id) ?? []);
}

/** Every registered provider id (for the /connectors page). */
export const registeredProviders = (): string[] => [...reg.providers.keys()];

/** C4: adds a source of per-connection tools (one per key; a second call replaces it). */
export const registerToolSource = (key: string, s: ToolSource): void => { reg.sources.set(key, s); };
export const toolSources = (): ToolSource[] => [...reg.sources.values()];

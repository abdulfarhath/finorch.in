import type { Metadata } from "next";
import { listConnections, listConnectorInterest } from "@orchesh/db";
import { CONNECTOR_TERMS as T, CONNECTORS } from "@orchesh/shared";
import { providerById, providerReady } from "@/lib/connections";
import { appName } from "@/lib/connections/server";
import { extensionId } from "@/lib/extension-id";
import { withRequestUser } from "@/lib/session";
import type { LinkState } from "./ConnectorsGrid";
import { McpPanel } from "./McpPanel";
import type { McpServerView } from "./McpServers";
import { ConnectorsView } from "./ConnectorsView";

export const metadata: Metadata = { title: T.title };

/**
 * Connectors (owner, 6 Dec 2026, D-156): the apps FINORCH can link to. The browser extension and uploads work today;
 * the others show how they will connect and what they wait for, with "notify me". The catalog is one data file
 * (packages/shared/src/connectors.ts); this page reads only which ones the user asked to hear about (RLS).
 */
export default async function ConnectorsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [interested, linked] = await withRequestUser(async (tx) => [await listConnectorInterest(tx), await listConnections(tx)] as const);
  // C1 (D-conn1): connected apps show "connected as <account>" + [disconnect]; apps whose env is set show [connect].
  const links: Record<string, LinkState> = {};
  for (const x of CONNECTORS) if (providerReady(x.id)) links[x.id] = { ready: true };
  for (const c of linked) if (!c.provider.startsWith("mcp:")) links[c.provider] = { ...links[c.provider], connected: { label: c.accountLabel, status: c.status } };
  // C4 (D-conn4): the catalog's "Custom MCP server" card points to the MCP panel below.
  links.mcp = { ready: true, href: "#conn-mcp" };
  const mcp: McpServerView[] = linked.filter((c) => c.provider.startsWith("mcp:")).map((c) => ({
    provider: c.provider, host: c.provider.slice(4), status: c.status,
    tools: Array.isArray((c.config as { tools?: unknown } | null)?.tools) ? (c.config as { tools: McpServerView["tools"] }).tools : [],
  }));
  const sp = await searchParams;
  const done = typeof sp.connected === "string" && providerById(sp.connected) ? sp.connected : "";
  const notice = done ? T.connectedNow(appName(done).slice(0, 60)) : sp.error ? T.connectFailed : "";
  return (
    <>
      <div className="section-head"><h1>{T.title}</h1></div>
      <p className="note">{T.lead}</p>
      <ConnectorsView interested={interested} links={links} notice={notice} extensionId={extensionId()} />
      <McpPanel servers={mcp} />
    </>
  );
}

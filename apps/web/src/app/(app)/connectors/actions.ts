"use server";
/**
 * D-156: "notify me" on a connector that does not work yet. The id comes from the browser, so it is checked against
 * the catalog (packages/shared/src/connectors.ts) before anything is written. One row per user and connector (RLS:
 * owner_only on user_id, store: packages/db/src/connector-interest.ts). Pressing it again takes the note away.
 */
import { revalidatePath } from "next/cache";
import { toggleConnectorInterest as toggle } from "@orchesh/db";
import { CONNECTOR_TERMS as T, notifiable, zProviderId } from "@orchesh/shared";
import { z } from "zod";
import "@/lib/connections";
import { MCP_TOOL_RE, mcpAllowLocal, McpError, probeMcpServer, saveMcpServer, setMcpTool } from "@/lib/connections/mcp";
import { dbStore, disconnectIn } from "@/lib/connections/tokens";

const zMcpForm = z.strictObject({ url: z.string().trim().min(8).max(2000), token: z.string().max(8192).optional() });
const zMcpMark = z.strictObject({
  provider: z.string().regex(/^mcp:[a-z0-9.-]{1,253}(?::\d{1,5})?$/), tool: z.string().regex(MCP_TOOL_RE),
  allowed: z.boolean(), ask: z.boolean(),
});
import { auditAs } from "@/lib/audit";
import { withRequestUser } from "@/lib/session";

export type InterestResult = { on: boolean } | { error: "unknown" };

export async function toggleConnectorInterest(id: unknown): Promise<InterestResult> {
  const x = notifiable(id);
  if (!x) return { error: "unknown" };
  const on = await withRequestUser(async (tx, user) => {
    const now = await toggle(tx, user.id, x.id);
    await auditAs(tx, { userId: user.id, actor: "user" }, now ? "connector.notify" : "connector.notify_off", x.id);
    return now;
  });
  revalidatePath("/connectors");
  return { on };
}

export type DisconnectResult = { ok: true } | { error: "unknown" };

/**
 * C1 (D-conn1): disconnect an app: revoke the token when the app has a revoke URL, then delete the link (RLS: only
 * the caller's row). The id comes from the browser: checked by shape first.
 */
export async function disconnect(provider: unknown): Promise<DisconnectResult> {
  const id = zProviderId.safeParse(provider);
  if (!id.success) return { error: "unknown" };
  const gone = await withRequestUser(async (tx, user) => {
    const had = await disconnectIn(dbStore(tx), id.data);
    if (had) await auditAs(tx, { userId: user.id, actor: "user" }, "connector.disconnect", id.data);
    return had;
  });
  revalidatePath("/connectors");
  return gone ? { ok: true } : { error: "unknown" };
}

export type McpResult = { ok: true; provider: string } | { error: string };

/**
 * C4 (D-conn4): add a custom MCP server: the link (https) and an optional access token from the form. Code lists its
 * tools (tools/list) and saves the link; the token is sealed like an OAuth token (RLS: the caller's row only).
 * D-rev14: the server is asked OUTSIDE any DB transaction (up to 7 requests); then one short transaction saves the
 * row (a reconnect keeps the user's marks) and the audit line.
 */
export async function connectMcp(input: unknown): Promise<McpResult> {
  const p = zMcpForm.safeParse(input);
  if (!p.success) return { error: T.mcpBadUrl };
  try {
    const probe = await probeMcpServer({ url: p.data.url, token: p.data.token }, { allowLocalHttp: mcpAllowLocal() });
    const r = await withRequestUser(async (tx, user) => {
      const out = await saveMcpServer(dbStore(tx), probe);
      await auditAs(tx, { userId: user.id, actor: "user" }, "connector.connect", out.provider, `${out.tools.length} tools`);
      return out;
    });
    revalidatePath("/connectors");
    return { ok: true, provider: r.provider };
  } catch (e) {
    if (e instanceof McpError) return { error: e.why === "bad_url" ? T.mcpBadUrl : T.mcpFailed };
    throw e;
  }
}

/** C4: the user's marks for one tool of a connected MCP server: allowed, and "ask me before it runs". */
export async function markMcpTool(input: unknown): Promise<{ ok: true } | { error: "unknown" }> {
  const p = zMcpMark.safeParse(input);
  if (!p.success) return { error: "unknown" };
  const ok = await withRequestUser(async (tx, user) => {
    const done = await setMcpTool(dbStore(tx), p.data.provider, p.data.tool, { allowed: p.data.allowed, ask: p.data.ask });
    if (done) await auditAs(tx, { userId: user.id, actor: "user" }, "connector.mcp_tool", p.data.provider, `${p.data.tool} allowed=${p.data.allowed} ask=${p.data.ask}`.slice(0, 300));
    return done;
  });
  revalidatePath("/connectors");
  return ok ? { ok: true } : { error: "unknown" };
}

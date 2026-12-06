/**
 * C1 (D-conn1): the real deps of the connector core, in the caller's RLS transaction. Values a tool reads go to the
 * chat's work session: a short one (<= 4096 chars) as a session value (vault, source `connector`), a longer text as a
 * session file `file.<name>`. The brain gets names only (R2/R3).
 */
import {
  claimConnectorCall, createConnectorCall, declineConnectorCall, finishConnectorCall, listConnections, putSessionValue, type Tx,
} from "@orchesh/db";
import { connectorById, CONNECTOR_TERMS as T, isSecretName } from "@orchesh/shared";
import type { TemplateCardValue } from "../../components/templates/parse";
import { valueToType } from "../engine/swapin";
import { putSessionText } from "../sessions-api";
import "./providers";
import { providerById, toolsFor } from "./registry";
import { runApproved, type AvailableTool, type ConnectorDeps } from "./run-tool";
import { dbStore } from "./tokens";

const VALUE_MAX = 4096;

/** The plain name of an app ("Demo", "Gmail"; an MCP server: its host). */
export const appName = (provider: string): string =>
  provider.startsWith("mcp:") ? provider.slice(4) : providerById(provider)?.name ?? connectorById(provider)?.name ?? provider;

/** Extra tool sources (C4 adds the custom MCP servers here). */
type ToolSource = (tx: Tx, rows: Awaited<ReturnType<typeof listConnections>>) => Promise<AvailableTool[]>;
const g = globalThis as unknown as { finorchToolSources?: ToolSource[] };
const sources = (g.finorchToolSources ??= []);
export const addToolSource = (s: ToolSource) => { if (!sources.includes(s)) sources.push(s); };

/** The tools of the user's connected apps (registry tools + other sources). */
export async function availableTools(tx: Tx): Promise<AvailableTool[]> {
  const rows = (await listConnections(tx)).filter((r) => r.status === "connected");
  const out: AvailableTool[] = [];
  for (const r of rows) {
    const p = providerById(r.provider);
    if (!p) continue;
    for (const tool of toolsFor([r.provider])) out.push({ tool, provider: r.provider, app: appName(r.provider), apiHosts: p.apiHosts ?? [] });
  }
  for (const s of sources) out.push(...await s(tx, rows));
  return out;
}

/** For the brain's context: names, kinds and descriptions of the connected apps' tools (no values, no tokens). */
export async function connectorToolList(tx: Tx): Promise<{ name: string; kind: string; description: string; app: string; untrusted: boolean }[]> {
  return (await availableTools(tx)).map((a) => ({
    name: a.tool.name, kind: a.ask ? "send" : a.tool.kind, description: a.tool.description, app: a.app, untrusted: a.provider.startsWith("mcp:"),
  }));
}

export function connectorDeps(tx: Tx, userId: string, o: { chatId: string; sessionId: string; runId?: string | null }): ConnectorDeps {
  return {
    store: dbStore(tx),
    userId,
    sessionId: o.sessionId,
    chatId: o.chatId,
    ...(o.runId ? { runId: o.runId } : {}),
    available: () => availableTools(tx),
    async putValue(name, label, value) {
      if (value.trim().length <= VALUE_MAX) {
        await putSessionValue(tx, { userId, sessionId: o.sessionId, name, value, source: "connector", label });
        return name;
      }
      const file = `file.${name.replace(/^session\./, "")}`;
      await putSessionText(tx, { id: userId }, { sessionId: o.sessionId, name: file, fileName: `${label}.txt`, text: value });
      return file;
    },
    valueOf: (name) => (isSecretName(name) ? Promise.resolve(null) : valueToType(tx, o.sessionId, name)), // never a secret (J4)
    createCall: (tool, input) => createConnectorCall(tx, { chatId: o.chatId, sessionId: o.sessionId, runId: o.runId ?? null, tool, input }),
  };
}

/**
 * The approve card's Yes: takes the one-time call (pending -> running; a replayed Yes gets null) and runs the tool.
 * Returns the card to post, or null when the question is closed.
 */
export async function approveConnectorCall(tx: Tx, userId: string, chatId: string, callId: string): Promise<TemplateCardValue | null> {
  const call = await claimConnectorCall(tx, callId, chatId);
  if (!call) return null;
  const r = await runApproved(connectorDeps(tx, userId, { chatId, sessionId: call.sessionId, runId: call.runId }), { tool: call.tool, input: call.input });
  await finishConnectorCall(tx, callId, r.ok ? "done" : "failed");
  return r.ok ? r.card : { t: "text", v: 1, data: { markdown: r.note } };
}

/** "No, do this instead": the call closes unrun. False when it was not open. */
export const declineConnector = (tx: Tx, chatId: string, callId: string) => declineConnectorCall(tx, callId, chatId);
export const DECLINED_WORDS = T.sendDeclined;

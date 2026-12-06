/**
 * C1 (D-conn1): the real deps of the connector core, in the caller's RLS transaction. Values a tool reads go to the
 * chat's work session: a short one (<= 4096 chars) as a session value (vault, source `connector`), a longer text as a
 * session file `file.<name>`. A file a tool gets (D-160, `ctx.putFile`, checked in run-tool) goes to the same session
 * file store as the user's upload, audited `session.file.add`. The brain gets names only (R2/R3).
 */
import {
  claimConnectorCall, createConnectorCall, declineConnectorCall, finishConnectorCall, listConnections, putSessionValue, sessionFile, valueStamps,
  type ConnectorCall, type Tx,
} from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { connectorById, CONNECTOR_TERMS as T, isSecretName } from "@orchesh/shared";
import { valueToType } from "../engine/swapin";
import { auditAs } from "../audit";
import { putSessionBytes, putSessionText } from "../sessions-api";
import "./providers";
import { providerById, toolsFor } from "./registry";
import { runApproved, stampsChanged, type AvailableTool, type ClosedWhy, type ConnectorDeps, type ConnectorOutcome } from "./run-tool";
import { dbStore, runnerStore, type ConnStore, type TxRunner } from "./tokens";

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
  return depsWith((fn) => fn(tx), dbStore(tx), userId, o);
}

/**
 * D-rev13: the deps for a send after Yes: outside any transaction; every store call (token refresh included) runs in
 * its own short RLS transaction and commits on its own.
 */
export const connectorDepsOutside = (run: TxRunner, userId: string, o: { chatId: string; sessionId: string; runId?: string | null }): ConnectorDeps =>
  depsWith(run, runnerStore(run), userId, o);

function depsWith(run: TxRunner, store: ConnStore, userId: string, o: { chatId: string; sessionId: string; runId?: string | null }): ConnectorDeps {
  return {
    store,
    userId,
    sessionId: o.sessionId,
    chatId: o.chatId,
    ...(o.runId ? { runId: o.runId } : {}),
    available: () => run((tx) => availableTools(tx)),
    putValue: (name, label, value) => run(async (tx) => {
      if (value.trim().length <= VALUE_MAX) {
        await putSessionValue(tx, { userId, sessionId: o.sessionId, name, value, source: "connector", label });
        return name;
      }
      const file = `file.${name.replace(/^session\./, "")}`;
      await putSessionText(tx, { id: userId }, { sessionId: o.sessionId, name: file, fileName: `${label}.txt`, text: value });
      return file;
    }),
    putFile: (name, fileName, mime, bytes) => run(async (tx) => {
      await putSessionBytes(tx, { id: userId }, { sessionId: o.sessionId, name, fileName, mime, bytes });
      await auditAs(tx, { userId, actor: "system" }, "session.file.add", o.sessionId, name);
    }),
    // D-161: a session file for a tool that sends it (Drive upload, rows for a sheet); its blob must sit under the user.
    fileOf: (name) => run(async (tx) => {
      const f = await sessionFile(tx, o.sessionId, name);
      if (!f || !f.s3Key.startsWith(`u/${userId}/`)) return null;
      const bytes = await blobStoreFromEnv().get(f.s3Key).catch(() => null);
      return bytes ? { fileName: f.fileName, mime: f.mime, bytes } : null;
    }),
    valueOf: (name) => (isSecretName(name) ? Promise.resolve(null) : run((tx) => valueToType(tx, o.sessionId, name))), // never a secret (J4)
    stamps: (names) => run((tx) => valueStamps(tx, o.sessionId, names)),
    createCall: (tool, input, stamps) => run((tx) => createConnectorCall(tx, { chatId: o.chatId, sessionId: o.sessionId, runId: o.runId ?? null, tool, input, valueStamps: stamps })),
  };
}

/**
 * The approve card's Yes, step 1 (its own transaction, D-rev13): takes the one-time call (pending -> running; a
 * replayed Yes gets "closed"), closes a call older than 30 minutes ("expired") and refuses one whose values changed
 * after the question ("changed", marked failed).
 */
export async function claimForYes(tx: Tx, chatId: string, callId: string): Promise<{ call: ConnectorCall } | { why: ClosedWhy }> {
  const call = await claimConnectorCall(tx, callId, chatId);
  if (call === "expired") return { why: "expired" };
  if (!call) return { why: "closed" };
  const names = Object.keys(call.valueStamps ?? {});
  if (names.length && stampsChanged(call.valueStamps, await valueStamps(tx, call.sessionId, names))) {
    await finishConnectorCall(tx, callId, "failed");
    return { why: "changed" };
  }
  return { call };
}

/** Step 2: runs the claimed call outside any transaction (the input is checked again). */
export const runClaimed = (run: TxRunner, userId: string, call: ConnectorCall): Promise<ConnectorOutcome> =>
  runApproved(connectorDepsOutside(run, userId, { chatId: call.chatId, sessionId: call.sessionId, runId: call.runId }), { tool: call.tool, input: call.input });

/** Step 3 (its own transaction): done / failed. */
export const finishClaimed = (tx: Tx, callId: string, ok: boolean) => finishConnectorCall(tx, callId, ok ? "done" : "failed");

/** The words of a Yes that did not run. */
export const closedWords = (why: ClosedWhy) => (why === "expired" ? T.sendStale : why === "changed" ? T.sendChanged : T.sendClosed);

/** "No, do this instead": the call closes unrun. False when it was not open. */
export const declineConnector = (tx: Tx, chatId: string, callId: string) => declineConnectorCall(tx, callId, chatId);
export const DECLINED_WORDS = T.sendDeclined;

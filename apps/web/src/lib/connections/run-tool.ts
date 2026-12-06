/**
 * C1 (D-conn1): the code behind the brain's `use_connector { tool, input }`. Pure apart from its deps (DB, vault and
 * fetch come in as `ConnectorDeps`), so tests run it with a fake store and a local fake server.
 *
 * Code checks, in order: the tool belongs to an app the user connected (and allowed, C4); the input passes the tool's
 * zod schema and holds no value or secret (R2: the brain names values, `session.x`); a "send" tool only posts the
 * approve card "Send <what> with <app>?" [Yes] [No, do this instead] (D-cc2) and runs on Yes (`runApproved`).
 * A run gets a ToolCtx: `authFetch` adds the token (only to the app's own hosts), `putValue` saves into the chat's
 * session vault. The brain and the chat get the value NAMES and a summary that code checks again: a summary that holds
 * a stored value, a token, a PII shape or a secret is replaced by a count.
 */
import { scanPii } from "@orchesh/ai-proxy";
import {
  CONNECTOR_TERMS as T, isSecretName, sessionNameOf, type ConnectorTool, type ToolCtx, type ToolResult,
} from "@orchesh/shared";
import type { TemplateCardValue } from "../../components/templates/parse";
import { hintHasSecret } from "../engine/hints";
import { ConnectionError, accessTokenIn, type ConnStore } from "./tokens";

/** One tool the user may use now, with the app it belongs to. */
export interface AvailableTool {
  tool: ConnectorTool;
  /** The `connections.provider` of its app (`demo`, `mcp:<host>`). */
  provider: string;
  /** The app's plain name ("Demo", "tools.example.com"). */
  app: string;
  /** Hosts the token may go to; empty = any https host (registry providers without `apiHosts`). */
  apiHosts: readonly string[];
  /** C4: the user marked this tool "ask me before it runs" (it then works like kind "send"). */
  ask?: boolean;
}

export interface ConnectorDeps {
  store: ConnStore;
  userId: string;
  sessionId: string;
  chatId: string;
  runId?: string;
  /** The tools of the user's connected (and allowed) apps. */
  available(): Promise<AvailableTool[]>;
  /** Saves a value; returns the name it was saved as (`session.x`, or `file.x` for a long text). */
  putValue(name: string, label: string, value: string): Promise<string>;
  getValue?(name: string): Promise<string | null>;
  /** Keeps a "send" call until the user's Yes; returns its one-time id. */
  createCall(tool: string, input: unknown): Promise<string>;
  /** Gets the access token (default: accessTokenIn on the store; MCP passes its own). */
  token?(provider: string): Promise<string>;
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
}

export type ConnectorOutcome =
  | { ok: true; card: TemplateCardValue; stored: { name: string; label: string }[]; summary: string; asked?: string }
  | { ok: false; note: string };

const SUMMARY_MAX = 300;
const LABEL_MAX = 60;
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const unsafe = (s: string) => scanPii([s]).length > 0 || hintHasSecret(s);
const note = (s: string) => `(${s})`;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The brain's call: checks, then runs a read / prepare tool or posts the approve card of a send tool. */
export async function useConnector(deps: ConnectorDeps, call: { tool: string; input: unknown }): Promise<ConnectorOutcome> {
  const found = (await deps.available()).find((a) => a.tool.name === call.tool);
  if (!found) return { ok: false, note: note(T.notConnected) };
  const parsed = found.tool.input.safeParse(call.input ?? {});
  if (!parsed.success) return { ok: false, note: note("I could not use that app: the input was not right.") };
  if (unsafe(JSON.stringify(parsed.data ?? {}))) return { ok: false, note: note("I did not pass that on: it looked like personal data.") };
  if (found.tool.kind === "send" || found.ask) {
    const callId = await deps.createCall(found.tool.name, parsed.data ?? {});
    return { ok: true, card: approveToolCard(deps.chatId, callId, found), stored: [], summary: "", asked: callId };
  }
  return runTool(deps, found, parsed.data);
}

/** A send call after the user's Yes (the caller took the one-time call id first). The input is checked again. */
export async function runApproved(deps: ConnectorDeps, call: { tool: string; input: unknown }): Promise<ConnectorOutcome> {
  const found = (await deps.available()).find((a) => a.tool.name === call.tool);
  if (!found) return { ok: false, note: note(T.notConnected) };
  const parsed = found.tool.input.safeParse(call.input ?? {});
  if (!parsed.success) return { ok: false, note: note(T.toolFailed) };
  return runTool(deps, found, parsed.data);
}

/** D-cc2: "Send the note with Demo?" [Yes] [No, do this instead]. Code-built (T6); the card holds only the call id. */
export function approveToolCard(chatId: string, callId: string, a: Pick<AvailableTool, "tool" | "app">): TemplateCardValue {
  const what = a.tool.sendWhat ? clip(clean(a.tool.sendWhat), 40) : a.tool.name.startsWith("mcp.") ? `"${clip(a.tool.name.split(".").at(-1) ?? "this", 40)}"` : "this";
  return {
    t: "text", v: 1,
    data: {
      markdown: T.sendAsk(what, clip(clean(a.app), 60)),
      buttons: [
        { label: T.sendYes, action: { type: "approve_tool", chatId, callId } },
        { label: T.sendNo, action: { type: "reject_tool", chatId, callId } },
      ],
    },
  };
}

async function runTool(deps: ConnectorDeps, a: AvailableTool, input: unknown): Promise<ConnectorOutcome> {
  const put: { name: string; label: string; value: string }[] = [];
  const secrets: string[] = [];
  const getToken = deps.token ?? ((p: string) => accessTokenIn(deps.store, p, { ...(deps.env ? { env: deps.env } : {}), ...(deps.fetch ? { fetch: deps.fetch } : {}) }));
  const f = deps.fetch ?? fetch;
  const ctx: ToolCtx = {
    userId: deps.userId,
    sessionId: deps.sessionId,
    ...(deps.runId ? { runId: deps.runId } : {}),
    async authFetch(url, init) {
      const u = new URL(url);
      const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
      if (u.protocol !== "https:" && !(local && u.protocol === "http:")) throw new Error("https only");
      if (a.apiHosts.length && !a.apiHosts.includes(u.host)) throw new Error("host not allowed for this app");
      const token = await getToken(a.provider);
      if (token) secrets.push(token);
      const headers = new Headers(init?.headers);
      if (token) headers.set("authorization", `Bearer ${token}`);
      return f(url, { ...init, headers, redirect: "error" });
    },
    async putValue(name, label, value) {
      const n = sessionNameOf(name);
      if (!n || isSecretName(n)) throw new Error("bad value name");
      if (!value.trim()) return; // nothing to keep
      const l = clip(clean(label), LABEL_MAX) || n;
      const saved = await deps.putValue(n, unsafe(l) ? n : l, value);
      put.push({ name: saved, label: unsafe(l) ? saved : l, value });
    },
    ...(deps.getValue ? {
      getValue: async (name: string) => {
        const n = sessionNameOf(name);
        if (!n || isSecretName(n)) return null;
        const v = await deps.getValue!(n);
        if (v) secrets.push(v);
        return v;
      },
    } : {}),
  };
  let r: ToolResult;
  try {
    r = await a.tool.run(ctx, input);
  } catch (e) {
    if (e instanceof ConnectionError) return { ok: false, note: note(e.why === "expired" ? `${a.app}: ${T.expired}` : T.notConnected) };
    return { ok: false, note: note(T.toolFailed) };
  }
  await deps.store.touch(a.provider).catch(() => undefined);
  // The names really saved (code's list), not the tool's claim.
  const stored = put.map((p) => ({ name: p.name, label: p.label }));
  const summary = safeSummary(r.summary, [...put.map((p) => p.value), ...secrets], stored.length);
  return { ok: true, card: resultCard(a.app, summary, stored), stored, summary };
}

/** The tool's summary, or a count when it could hold a value, a token, a PII shape or a secret. */
export function safeSummary(raw: string, values: readonly string[], n: number): string {
  const s = clip(clean(String(raw ?? "")), SUMMARY_MAX);
  const holds = values.some((v) => {
    const t = v.trim();
    if (t.length < 4) return false;
    if (s.includes(t)) return true;
    // A part of a long value (a line, a JSON field) is a leak too.
    return t.length > 12 && t.split(/[\n,{}[\]"]+/).some((part) => part.trim().length >= 6 && s.includes(part.trim()));
  });
  if (!s || holds || unsafe(s) || /\d{4,}/.test(s)) return n ? `Saved ${n} ${n === 1 ? "value" : "values"}.` : "Done.";
  return s;
}

/** The chat line after a tool ran: the summary and the names (the brain reads names in the next turn, R2). */
export function resultCard(app: string, summary: string, stored: readonly { name: string; label: string }[]): TemplateCardValue {
  const saved = stored.length ? ` Saved: ${stored.map((s) => `${s.label} [${s.name}]`).join(", ")}.` : "";
  return { t: "text", v: 1, data: { markdown: clip(`${clip(clean(app), 60)}: ${summary}${saved}`, 1200) } };
}

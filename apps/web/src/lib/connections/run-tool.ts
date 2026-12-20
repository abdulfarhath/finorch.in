/**
 * C1 (D-conn1): the code behind the brain's `use_connector { tool, input }`. Pure apart from its deps (DB, vault and
 * fetch come in as `ConnectorDeps`), so tests run it with a fake store and a local fake server.
 *
 * Code checks, in order: the tool belongs to an app the user connected (and allowed, C4); the input passes the tool's
 * zod schema and holds no value or secret (R2: the brain names values, `session.x`); a "send" tool only posts the
 * approve card "Send <what> with <app>?" [Yes] [No, do this instead] (D-cc2) and runs on Yes (`runApproved`).
 * D-rev13: the card also says what goes (the LABELS of the values the input names, never a value) and, for a tool
 * with a `recipient`, to whom (the user's card only: the brain's view of it is the first line, see brain/context.ts
 * cardLine). The values' stamps (their stored hashes) are kept with the call; a Yes after a value changed is refused.
 * A Yes runs in steps (`approveSteps`): claim + commit, the send outside any transaction, then done / failed.
 * A run gets a ToolCtx: `authFetch` adds the token (only to the app's own hosts), `putValue` saves into the chat's
 * session vault, `putFile` (D-160) saves a checked file (10 MB, allowed type by its bytes) as a session file. The brain and the chat get the value NAMES and a summary that code checks again: a summary that holds
 * a stored value, a token, a PII shape or a secret is replaced by a count.
 */
import { scanPii } from "@orchesh/ai-proxy";
import {
  CONNECTOR_TERMS as T, fetchTitle, inputValueNames, isSecretName, sessionFileNameOf, sessionNameOf, sourceOfProvider,
  type ConnectorTool, type FetchEvent, type FetchUnit, type ToolCtx, type ToolResult,
} from "@orchesh/shared";
import { checkFileBytes, cleanFileName } from "../session-upload";
import type { TemplateCardValue } from "../../components/templates/parse";
import { hintHasSecret } from "../engine/hints";
import { newFetchId, type RetryRecord } from "../fetch-flow/bus";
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
  /** D-172: the Authorization word before the token (default "Bearer"; Zoho: "Zoho-oauthtoken"). */
  authScheme?: string;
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
  /**
   * D-160: stores a file the tool got (bytes already checked: size and type) as the session file `name` (`file.x`).
   * Absent (tests, a context without a work session): `ctx.putFile` throws.
   */
  putFile?(name: string, fileName: string, mime: string, bytes: Buffer): Promise<void>;
  getValue?(name: string): Promise<string | null>;
  /**
   * D-161, D-162: a session file by name (`file.x`): its file name, type and bytes, for a tool that sends it to the
   * app. null when there is none.
   */
  fileOf?(name: string): Promise<{ fileName: string; mime: string; bytes: Uint8Array } | null>;
  /** D-rev13: label and stamp (stored hash) of each named value / file of the session; never a value. */
  stamps?(names: readonly string[]): Promise<Map<string, { label: string; stamp: string }>>;
  /** Keeps a "send" call until the user's Yes, with the stamps of the values it names; returns its one-time id. */
  createCall(tool: string, input: unknown, stamps: Record<string, string>): Promise<string>;
  /**
   * Gets the access token (default: accessTokenIn on the store; MCP passes its own). `failed`: the token the app just
   * refused with a 401 (get a new one, D-rev13).
   */
  token?(provider: string, failed?: string): Promise<string>;
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  /**
   * D-fetchflow1: the user's own panel. A READ tool's run emits start / item / field / done / error events (names,
   * counts, labels and titles the user may see; never to the AI). Absent: no events.
   */
  fetchFlow?: FetchFlowSink;
}

/** Where one user's fetch events go (lib/fetch-flow/bus.ts binds it to the user). */
export interface FetchFlowSink {
  emit(e: FetchEvent): void;
  /** Keeps what the retry chip needs to run this read again. */
  keepRetry?(id: string, r: RetryRecord): void;
  /** The failed fetch this run tries again (its line is replaced). */
  retryOf?: string;
  now?(): number;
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

/**
 * D-rev14: the ONE tool with exactly this name; none when no tool or more than one has it (two servers that map to
 * the same name are never guessed between).
 */
export function onlyTool(list: readonly AvailableTool[], name: string): AvailableTool | undefined {
  const hits = list.filter((a) => a.tool.name === name);
  return hits.length === 1 ? hits[0] : undefined;
}

/** The brain's call: checks, then runs a read / prepare tool or posts the approve card of a send tool. */
export async function useConnector(deps: ConnectorDeps, call: { tool: string; input: unknown }): Promise<ConnectorOutcome> {
  const found = onlyTool(await deps.available(), call.tool);
  if (!found) return { ok: false, note: note(T.notConnected) };
  const parsed = found.tool.input.safeParse(call.input ?? {});
  if (!parsed.success) return { ok: false, note: note("I could not use that app: the input was not right.") };
  if (unsafe(JSON.stringify(parsed.data ?? {}))) return { ok: false, note: note("I did not pass that on: it looked like personal data.") };
  if (found.tool.kind === "send" || found.ask) {
    const names = inputValueNames(parsed.data);
    const meta = names.length && deps.stamps ? await deps.stamps(names) : new Map<string, { label: string; stamp: string }>();
    const stamps = Object.fromEntries([...meta].map(([n, m]) => [n, m.stamp]));
    const callId = await deps.createCall(found.tool.name, parsed.data ?? {}, stamps);
    const to = await recipientOf(deps, found.tool, parsed.data);
    const labels = names.map((n) => meta.get(n)?.label ?? n);
    return { ok: true, card: approveToolCard(deps.chatId, callId, found, { labels, ...(to ? { to } : {}) }), stored: [], summary: "", asked: callId };
  }
  return runTool(deps, found, parsed.data);
}

/** A send call after the user's Yes (the caller took the one-time call id first). The input is checked again. */
export async function runApproved(deps: ConnectorDeps, call: { tool: string; input: unknown }): Promise<ConnectorOutcome> {
  const found = onlyTool(await deps.available(), call.tool);
  if (!found) return { ok: false, note: note(T.notConnected) };
  const parsed = found.tool.input.safeParse(call.input ?? {});
  if (!parsed.success) return { ok: false, note: note(T.toolFailed) };
  return runTool(deps, found, parsed.data);
}

/** For the user's card only: the tool's recipient, read from the vault when it is a value name. */
async function recipientOf(deps: ConnectorDeps, tool: ConnectorTool, input: unknown): Promise<string | undefined> {
  const r = tool.recipient?.(input);
  if (!r) return undefined;
  const n = sessionNameOf(r);
  if (r.startsWith("session.") && n && !isSecretName(n)) return (await deps.getValue?.(n)) ?? undefined;
  return r;
}

/**
 * D-cc2: "Send the note with Demo?" [Yes] [No, do this instead]. Code-built (T6); the card holds only the call id.
 * D-rev13: then "It sends: <labels>." and "To: <recipient>" (for the user; the brain reads only the first line).
 */
export function approveToolCard(
  chatId: string, callId: string, a: Pick<AvailableTool, "tool" | "app">, o: { labels?: readonly string[]; to?: string } = {},
): TemplateCardValue {
  const what = a.tool.sendWhat ? clip(clean(a.tool.sendWhat), 40) : a.tool.name.startsWith("mcp.") ? `"${clip(a.tool.name.split(".").at(-1) ?? "this", 40)}"` : "this";
  const lines = [
    T.sendAsk(what, clip(clean(a.app), 60)),
    ...(o.labels?.length ? [T.sendValues(clip(o.labels.map((l) => clip(clean(l), LABEL_MAX)).join(", "), 400))] : []),
    ...(o.to ? [T.sendTo(clip(clean(o.to), 200))] : []),
  ];
  return {
    t: "text", v: 1,
    data: {
      markdown: lines.join("\n\n"),
      buttons: [
        { label: T.sendYes, action: { type: "approve_tool", chatId, callId } },
        { label: T.sendNo, action: { type: "reject_tool", chatId, callId } },
      ],
    },
  };
}

const UNIT_WORD: Record<FetchUnit, string> = { mail: "Mail", file: "File", event: "Event", contact: "Contact", item: "Item" };

/** D-fetchflow1: one read's events for the panel. Every call is safe: a sink that throws never stops the tool. */
function fetchEvents(deps: ConnectorDeps, a: AvailableTool, input: unknown) {
  const sink = a.tool.kind === "read" ? deps.fetchFlow : undefined;
  if (!sink) return null;
  const id = newFetchId();
  const now = sink.now ?? Date.now;
  const source = sourceOfProvider(a.provider);
  const send = (e: FetchEvent) => { try { sink.emit(e); } catch { /* the panel never stops a fetch */ } };
  let items = 0;
  return {
    start() {
      sink.keepRetry?.(id, { tool: a.tool.name, input, chatId: deps.chatId, sessionId: deps.sessionId, ...(deps.runId ? { runId: deps.runId } : {}) });
      send({ type: "start", id, chatId: deps.chatId || null, source, app: clip(clean(a.app), 60), at: now(), ...(sink.retryOf ? { retryOf: sink.retryOf } : {}) });
    },
    item(p: { unit: FetchUnit; title: string; place?: "sharepoint" | "onedrive" }) {
      items++;
      if (items === 1 && p.place && p.place !== source && source === "onedrive") send({ type: "source", id, source: p.place });
      const t = fetchTitle(p.title);
      // A title that looks like personal data or a secret shows as "Mail 2", like a card label (run-tool's rule).
      send({ type: "item", id, unit: p.unit, title: !t || unsafe(t) ? `${UNIT_WORD[p.unit]} ${items}` : t });
    },
    field(key: string, label: string, state: "reading" | "done") {
      send({ type: "field", id, key: clip(key, 80), label: clip(clean(label), 60) || clip(key, 60), state });
    },
    done() { send({ type: "done", id, at: now() }); },
    error(why: "connect" | "failed" | "file") { send({ type: "error", id, why, retry: !!sink.keepRetry, at: now() }); },
  };
}

async function runTool(deps: ConnectorDeps, a: AvailableTool, input: unknown): Promise<ConnectorOutcome> {
  const flow = fetchEvents(deps, a, input);
  flow?.start();
  const out = await runToolInner(deps, a, input, flow);
  if (out.ok) flow?.done();
  return out;
}

async function runToolInner(deps: ConnectorDeps, a: AvailableTool, input: unknown, flow: ReturnType<typeof fetchEvents>): Promise<ConnectorOutcome> {
  const put: { name: string; label: string; value: string }[] = [];
  const fileTexts: string[] = []; // a text file's content: the summary must not hold it either
  const stored: { name: string; label: string }[] = []; // values and files, in the order the tool saved them
  const secrets: string[] = [];
  const getToken = deps.token ?? ((p: string, failed?: string) =>
    accessTokenIn(deps.store, p, { ...(deps.env ? { env: deps.env } : {}), ...(deps.fetch ? { fetch: deps.fetch } : {}), ...(failed ? { failed } : {}) }));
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
      const go = (token: string) => {
        if (token) secrets.push(token);
        const headers = new Headers(init?.headers);
        if (token) headers.set("authorization", `${a.authScheme ?? "Bearer"} ${token}`);
        return f(url, { ...init, headers, redirect: "error" });
      };
      const token = await getToken(a.provider);
      const r = await go(token);
      if (r.status !== 401 || !token) return r;
      // D-rev13: a 401 gets one new token and one more try; a second 401 means the link ended (connect again).
      const again = await getToken(a.provider, token);
      if (again && again !== token) {
        const r2 = await go(again);
        if (r2.status !== 401) return r2;
      }
      await deps.store.setStatus(a.provider, "expired").catch(() => undefined);
      throw new ConnectionError("expired");
    },
    async putValue(name, label, value) {
      const n = sessionNameOf(name);
      if (!n || isSecretName(n)) throw new Error("bad value name");
      if (!value.trim()) return; // nothing to keep
      const l = clip(clean(label), LABEL_MAX) || n;
      flow?.field(n, unsafe(l) ? n : l, "reading");
      const saved = await deps.putValue(n, unsafe(l) ? n : l, value);
      flow?.field(n, unsafe(l) ? n : l, "done");
      const item = { name: saved, label: unsafe(l) ? saved : l, value };
      put.push(item);
      stored.push({ name: item.name, label: item.label });
    },
    async putFile(name, fileName, mime, bytes) {
      const n = sessionFileNameOf(name);
      if (!n) throw new Error("bad file name");
      if (!deps.putFile) throw new Error("files cannot be saved here");
      const { body, mime: type } = checkFileBytes(bytes, fileName, mime); // throws UploadError: empty, > 10 MB, type
      const shown = cleanFileName(fileName);
      const l = clip(clean(shown), LABEL_MAX);
      // The AI may see the file name (not the content); a name that looks like personal data is shown as `file.x`.
      const item = { name: n, label: !l || unsafe(l) ? n : l };
      flow?.field(n, item.label, "reading");
      await deps.putFile(n, shown, type, body);
      flow?.field(n, item.label, "done");
      if (type === "text/csv" || type === "text/plain") fileTexts.push(body.toString("utf8"));
      stored.push(item);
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
    // D-162: a pre-signed download link: no token, no headers the tool did not set, never a redirect followed.
    async fetchNoToken(url, init) {
      const u = new URL(url);
      if (u.protocol !== "https:") throw new Error("https only");
      const headers = new Headers(init?.headers);
      headers.delete("authorization");
      headers.delete("cookie");
      return f(url, { ...init, headers, redirect: "manual" });
    },
    ...(deps.fileOf ? {
      fileOf: async (name: string) => {
        const n = sessionFileNameOf(name);
        if (!n) return null;
        const f = await deps.fileOf!(n);
        // D-161: a text file's content must not come back in the summary either.
        if (f && (f.mime === "text/csv" || f.mime === "text/plain")) fileTexts.push(Buffer.from(f.bytes).toString("utf8"));
        return f;
      },
    } : {}),
    ...(flow ? { progress: (p: Parameters<NonNullable<ToolCtx["progress"]>>[0]) => flow.item(p) } : {}),
  };
  let r: ToolResult;
  try {
    r = await a.tool.run(ctx, input);
  } catch (e) {
    if (e instanceof ConnectionError) {
      flow?.error(e.why === "unavailable" ? "failed" : "connect");
      return { ok: false, note: note(e.why === "expired" ? `${a.app}: ${T.expired}` : e.why === "unavailable" ? T.toolFailed : T.notConnected) };
    }
    flow?.error("failed");
    return { ok: false, note: note(T.toolFailed) };
  }
  await deps.store.touch(a.provider).catch(() => undefined);
  // The names really saved (code's list), not the tool's claim.
  const summary = safeSummary(r.summary, [...put.map((p) => p.value), ...fileTexts, ...secrets], stored.length);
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

/** D-rev13: a value the call names changed (or went) after the approve card was posted. */
export function stampsChanged(saved: Readonly<Record<string, string>> | null | undefined, now: ReadonlyMap<string, { stamp: string }>): boolean {
  return Object.entries(saved ?? {}).some(([n, h]) => now.get(n)?.stamp !== h);
}

/** Why a Yes did not run: answered already, older than 30 minutes, or a value changed after the question. */
export type ClosedWhy = "closed" | "expired" | "changed";

/**
 * D-rev13: the user's Yes in three steps, so the send never runs inside a database transaction: `claim` takes the
 * call and commits (pending -> running; a server that stops after the send leaves it running, so a second Yes never
 * sends twice), `run` calls the app outside any transaction (each store call commits on its own), `finish` marks it
 * done / failed and posts the card in a new transaction.
 */
export async function approveSteps<C>(s: {
  claim(): Promise<{ call: C } | { why: ClosedWhy }>;
  run(call: C): Promise<ConnectorOutcome>;
  finish(ok: boolean, card: TemplateCardValue): Promise<void>;
}): Promise<{ card: TemplateCardValue } | { why: ClosedWhy }> {
  const c = await s.claim();
  if ("why" in c) return c;
  const r = await s.run(c.call).catch((): ConnectorOutcome => ({ ok: false, note: note(T.toolFailed) }));
  const card: TemplateCardValue = r.ok ? r.card : { t: "text", v: 1, data: { markdown: r.note } };
  await s.finish(r.ok, card);
  return { card };
}

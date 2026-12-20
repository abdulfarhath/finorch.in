/**
 * C1 connection core (D-conn1): the shapes every connector codes against. Pure (zod only): no DB, no fetch.
 *
 * A connector = one OAuth provider (`OAuthProvider`, its id is a CONNECTORS id) + its tools (`ConnectorTool`). The
 * brain calls a tool by name through `use_connector`; code checks it, runs it with a `ToolCtx` and gives the brain
 * the `ToolResult`: value NAMES and a value-blind summary, never a value (R2/R3). A "send" tool runs only after the
 * user's Yes on the approve card (D-cc2).
 *
 * The interface is fixed (other lanes code against it): add optional fields only.
 */
import { z } from "zod";
import { SESSION_FILE_RE, SESSION_VALUE_RE } from "./value-names.ts";

export interface OAuthProvider {
  /** = a CONNECTORS id (packages/shared/src/connectors.ts). */
  id: string;
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl?: string;
  scopes: readonly string[];
  /** Env var NAMES (never the values). Unset -> the provider is "not set up" (no [connect] button). */
  clientIdEnv: string;
  clientSecretEnv: string;
  pkce: boolean;
  extraAuthorizeParams?: Record<string, string>;
  /** The account the user linked ("ca@firm.in"), from the token answer. Shown on /connectors only, never to the AI. */
  accountLabel?: (tokenJson: unknown) => string | null;
  /** Optional: the hosts `authFetch` may send the token to. Set it: a tool then cannot leak the token elsewhere. */
  apiHosts?: readonly string[];
  /** Optional: the plain name on screen ("Gmail"). Default: the catalog name, else the id. */
  name?: string;
  /** Optional: how the scope list is joined in the authorize URL (default " "). */
  scopeSeparator?: string;
  /**
   * Optional (D-162): extra form fields of the refresh_token request (Microsoft wants `scope` again there). Never a
   * secret: the client id and secret are added by code from the env vars.
   */
  refreshParams?: Record<string, string>;
  /** Optional (D-172): the word before the token in the Authorization header (default "Bearer"; Zoho: "Zoho-oauthtoken"). */
  authScheme?: string;
  /** Optional (D-172): where revoke sends the token: the form body (default, RFC 7009) or the query (Zoho). */
  revokeIn?: "body" | "query";
  /**
   * Optional (D-172): `error` codes of a token answer that mean the grant is dead (connect again), at any HTTP status.
   * Zoho answers a dead refresh token with HTTP 200 + `{"error":"invalid_code"}`. Default: only a 400/401 `invalid_grant`.
   */
  deadGrantErrors?: readonly string[];
}

export type ToolKind = "read" | "prepare" | "send";

export interface ToolResult {
  /** The values the tool put in the session vault: names and plain labels only. */
  stored: { name: string; label: string }[];
  /** For the brain and the chat: value-blind (counts, lengths, kinds; never a value). Code checks it again. */
  summary: string;
}

export interface ToolCtx {
  userId: string;
  sessionId: string;
  runId?: string;
  /** fetch with `Authorization: Bearer <access token>` (refreshed when it is about to end). The token never leaves code. */
  authFetch(url: string, init?: RequestInit): Promise<Response>;
  /** Saves a value in the chat's session vault as `name` (`session.x` or `x`). The AI later sees the name only. */
  putValue(name: string, label: string, value: string): Promise<void>;
  /**
   * D-160: saves a file (a mail attachment, a report) in the chat's work session as `name` (`file.x` or `x`), the
   * same store and checks as the user's upload: at most 10 MB, an allowed type by its bytes (pdf, image, csv, txt,
   * xlsx, docx). `fileName` and `mime` are what the app said; code sniffs the type again. The content is never read
   * into an AI prompt: the AI sees the name and the file name only. Throws when the file is refused.
   * (Required, not optional: only code builds a ToolCtx, run-tool.ts; tools only call it.)
   */
  putFile(name: string, fileName: string, mime: string, bytes: Uint8Array): Promise<void>;
  /**
   * Optional: the real value of a session value the brain named in the input (`session.client_email`), for code to
   * use (like typing it on a page). null when there is none. Never put it in the summary. Secrets are never given.
   */
  getValue?(name: string): Promise<string | null>;
  /**
   * Optional (D-161, D-162): a session file the brain named in the input (`file.rows`), for code to send to the app
   * (a Drive or OneDrive upload, rows for a sheet). null when there is none. Its content never goes in the summary
   * (code checks it again) or to the AI.
   */
  fileOf?(name: string): Promise<{ fileName: string; mime: string; bytes: Uint8Array } | null>;
  /**
   * Optional (D-162): a request with NO token and no redirect followed, for a pre-signed link the app itself gave (a
   * file download). https only. The tool checks the link's host first (graph-http.ts fetchHandOff).
   */
  fetchNoToken?(url: string, init?: RequestInit): Promise<Response>;
  /**
   * Optional (D-fetchflow1): tells the user's panel that one mail / file / event came in, with the title the user may
   * see (a subject, a file name; code masks one that looks personal and cuts it to 80 characters). `place`: the item's
   * real place when it is not the tool's own app (a OneDrive tool that reads a SharePoint team site). Never to the AI.
   */
  progress?(item: { unit: "mail" | "file" | "event" | "contact" | "item"; title: string; place?: "sharepoint" | "onedrive" }): void;
}

export interface ConnectorTool<I = unknown> {
  /** "<provider>.<action>" (for MCP: "mcp.<host>.<tool>"). */
  name: string;
  /** For the brain: what the tool does, in a few plain words. */
  description: string;
  kind: ToolKind;
  input: z.ZodType<I>;
  run(ctx: ToolCtx, input: I): Promise<ToolResult>;
  /** Optional, kind "send": the words after "Send" on the approve card ("the mail"). Default "this". */
  sendWhat?: string;
  /**
   * Optional, kind "send" (D-rev13): who gets it, for the approve card only ("To: …"): a value name (`session.x`,
   * code reads the value for the user's card) or a plain address. Never put in the brain's view of the card.
   */
  recipient?(input: I): string | undefined;
}

// ── Helpers every connector and the core share ──────────────────────────────

/** A provider id: a catalog id, or "mcp:<host>" for a custom MCP server (C4). */
export const PROVIDER_RE = /^(?:[a-z0-9-]{2,40}|mcp:[a-z0-9.-]{1,253}(?::\d{1,5})?)$/;
export const zProviderId = z.string().regex(PROVIDER_RE);
/** A tool name: "<provider>.<action>" or "mcp.<host>.<tool>". */
export const TOOL_NAME_RE = /^[a-z0-9-]{2,40}\.[a-zA-Z0-9_.:-]{1,300}$/;

export const CONNECTION_STATUSES = ["connected", "expired", "revoked", "error"] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

/** What is sealed in `connections.token_ciphertext` (vault, aad = row id). */
export const zTokenSet = z.object({
  access_token: z.string(),
  refresh_token: z.string().optional(),
  /** Epoch ms. */
  expires_at: z.number().optional(),
});
export type TokenSet = z.infer<typeof zTokenSet>;

/** The token endpoint's JSON answer (RFC 6749 §5.1); extra fields pass through for `accountLabel`. */
export const zTokenAnswer = z.looseObject({
  access_token: z.string().min(1).max(8192),
  token_type: z.string().optional(),
  refresh_token: z.string().min(1).max(8192).optional(),
  expires_in: z.coerce.number().positive().optional(),
  scope: z.string().max(4000).optional(),
});

/**
 * A token answer -> the sealed set. A refresh answer without a new refresh token keeps the old one; without
 * `expires_in` it keeps the old `expires_at` (D-rev13: never "no end" just because the answer left it out).
 */
export function tokenSetOf(answer: z.infer<typeof zTokenAnswer>, now: number, old?: TokenSet): TokenSet {
  const refresh = answer.refresh_token ?? old?.refresh_token;
  const ends = answer.expires_in ? now + Math.round(answer.expires_in * 1000) : old?.expires_at;
  return {
    access_token: answer.access_token,
    ...(refresh ? { refresh_token: refresh } : {}),
    ...(ends !== undefined ? { expires_at: ends } : {}),
  };
}

/** D-rev13: every value / file NAME (`session.x`, `file.x`) in a tool input, once each, in order. Never a value. */
export function inputValueNames(input: unknown): string[] {
  const out: string[] = [];
  const walk = (x: unknown, depth: number) => {
    if (depth > 8) return;
    if (typeof x === "string") {
      if ((SESSION_VALUE_RE.test(x) || SESSION_FILE_RE.test(x)) && !out.includes(x)) out.push(x);
    } else if (Array.isArray(x)) for (const y of x) walk(y, depth + 1);
    else if (x && typeof x === "object") for (const y of Object.values(x)) walk(y, depth + 1);
  };
  walk(input, 0);
  return out.slice(0, 20);
}

/** The provider part of a tool name ("demo.list_invoices" -> "demo"; "mcp.x.y.tool" -> "mcp:x.y"). */
export function providerOfTool(tool: string): string | null {
  if (!TOOL_NAME_RE.test(tool)) return null;
  const head = tool.slice(0, tool.indexOf("."));
  return head === "mcp" ? null : head; // MCP tool names are resolved by the MCP connector (it knows the host)
}

/** D-160: "report" / "file.report" -> "file.report"; null when it is not a session file name. */
export function sessionFileNameOf(name: string): string | null {
  const n = name.startsWith("file.") ? name : `file.${name}`;
  return SESSION_FILE_RE.test(n) ? n : null;
}

/** "invoices" / "session.invoices" -> "session.invoices"; null when it is not a session value name. */
export function sessionNameOf(name: string): string | null {
  const n = name.startsWith("session.") ? name : `session.${name}`;
  return SESSION_VALUE_RE.test(n) ? n : null;
}

/**
 * The value-blind summary of a text a tool stored: its length and item count (lines or JSON array items). Never the
 * text.
 */
export function blindSummary(text: string): string {
  const t = text.trim();
  let items: number | null = null;
  try {
    const j: unknown = JSON.parse(t);
    if (Array.isArray(j)) items = j.length;
  } catch { /* not JSON */ }
  items ??= t ? t.split(/\n+/).filter((l) => l.trim()).length : 0;
  return `${t.length} characters, ${items} ${items === 1 ? "item" : "items"}`;
}

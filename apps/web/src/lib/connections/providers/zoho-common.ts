/**
 * D-163, D-172: what the Zoho connectors (Zoho Books, Zoho CRM) share. India data centre: accounts.zoho.in for OAuth,
 * www.zohoapis.in for the APIs. Hosts from zoho/dc.ts and every API call through zoho/client.ts (both copied from
 * vcfo-suite, owner's order 2026-12-07; dc.ts is the owner's MIT port, see THIRD_PARTY_NOTICES.md).
 *
 * One Zoho API console client serves both apps: the owner sets `ZOHO_CLIENT_ID` / `ZOHO_CLIENT_SECRET` once and adds
 * both redirect URIs (`/api/connect/zoho-books/callback`, `/api/connect/zoho-crm/callback`) to that client.
 * Each app is its own link (own consent, own refresh token): a user may link one and not the other.
 */
import type { OAuthProvider, ToolCtx } from "@orchesh/shared";
import { ZohoClient } from "./zoho/client";
import { accountsDomain, zohoapisDomain } from "./zoho/dc";

/** FINORCH is for Indian firms: the India data centre only (D-163). */
const DC = "in";
export const ZOHO_ACCOUNTS = accountsDomain(DC);
export const ZOHO_API = zohoapisDomain(DC);
export const ZOHO_API_HOST = new URL(ZOHO_API).host;
const RETRY_MAX_MS = 10_000;

/** The OAuth part every Zoho app shares; the app adds its id, name and scopes. */
export function zohoProvider(id: string, name: string, scopes: readonly string[]): OAuthProvider {
  return {
    id,
    name,
    authorizeUrl: `${ZOHO_ACCOUNTS}/oauth/v2/auth`,
    tokenUrl: `${ZOHO_ACCOUNTS}/oauth/v2/token`,
    // Zoho revokes with POST /oauth/v2/token/revoke?token=<refresh token> (the token in the query, D-172).
    revokeUrl: `${ZOHO_ACCOUNTS}/oauth/v2/token/revoke`,
    revokeIn: "query",
    scopes,
    // Zoho joins scopes with a comma.
    scopeSeparator: ",",
    clientIdEnv: "ZOHO_CLIENT_ID",
    clientSecretEnv: "ZOHO_CLIENT_SECRET",
    // A server-based Zoho client has a secret; the signed state + the httpOnly cookie guard the callback.
    pkce: false,
    // offline: Zoho gives a refresh token; consent: it gives one on every connect, not only the first.
    extraAuthorizeParams: { access_type: "offline", prompt: "consent" },
    apiHosts: [ZOHO_API_HOST],
    // Zoho's documented header is "Authorization: Zoho-oauthtoken <token>".
    authScheme: "Zoho-oauthtoken",
    // Zoho answers a dead or revoked refresh token with HTTP 200 + {"error":"invalid_code"}: connect again.
    deadGrantErrors: ["invalid_code", "invalid_grant"],
    // Zoho's token answer names no account; the card says "connected".
    accountLabel: () => null,
  };
}

/** Wait before the one retry after a 429 (tests set it to 0). Zoho limits calls per minute. */
export const zohoTiming = { waitMs: (retryAfter: string | null) => Math.min(RETRY_MAX_MS, Math.max(0, Number(retryAfter) || 2) * 1000) };

/**
 * D-172: the copied Zoho client on the user's link. `ctx.authFetch` adds the token (only to www.zohoapis.in) and does
 * the one refresh after a 401, so the client sends no token and does not refresh. A 429 gets one more try after
 * Retry-After (at most 10 s); a second 429 throws. The shared limiter keeps each user's calls to one organization (or to
 * CRM, which has no org id here) under 100 a minute; keyed by user too, so one user never stalls another (review fix).
 */
export function zohoClient(ctx: ToolCtx, baseUrl: string, orgId: string | null = null): ZohoClient {
  return new ZohoClient({
    baseUrl,
    orgId,
    orgParam: orgId ? "query" : null,
    getAccessToken: async () => "",
    fetchImpl: ((url: string | URL | Request, init?: RequestInit) => ctx.authFetch(String(url), { ...init, signal: AbortSignal.timeout(20_000) })) as typeof fetch,
    refreshOn401: false,
    limitScope: ctx.userId,
    maxRetries: 1,
    backoffMs: (retryAfter) => zohoTiming.waitMs(retryAfter),
  });
}

/** A cell's text: a string, a finite number, true/false, or a Zoho lookup `{name, id}` (its name). */
export const str = (v: unknown): string => {
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (v && typeof v === "object" && typeof (v as { name?: unknown }).name === "string") return (v as { name: string }).name;
  return "";
};

export const rowsOf = (j: Record<string, unknown>, key: string): Record<string, unknown>[] =>
  Array.isArray(j[key]) ? (j[key] as unknown[]).filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : [];

const NUMBER = /^-?\d+(\.\d+)?$/;
/** One CSV cell (RFC 4180); a text cell that starts with = + - @ gets a leading ' (no formula in a spreadsheet). */
export function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) && !NUMBER.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) || safe !== safe.trim() ? `"${safe.replaceAll('"', '""')}"` : safe;
}
/** UTF-8 BOM (Excel reads Indian names right), header row, CRLF line ends. */
export function toCsv(columns: readonly string[], rows: readonly Record<string, unknown>[]): string {
  return `\uFEFF${[columns, ...rows.map((r) => columns.map((c) => str(r[c])))].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
export const csvBytes = (columns: readonly string[], rows: readonly Record<string, unknown>[]) => new TextEncoder().encode(toCsv(columns, rows));

export const today = () => new Date().toISOString().slice(0, 10);

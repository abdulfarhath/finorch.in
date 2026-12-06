/**
 * D-162: what the Microsoft connectors share ("outlook", "onedrive", "microsoft-contacts", "teams"): one Entra app (env MS_CLIENT_ID /
 * MS_CLIENT_SECRET), tenant `common` (work, school and personal accounts), OAuth 2.0 code flow with PKCE, and the
 * Microsoft Graph v1.0 API. Our own fetch calls to the official endpoints; the Graph helpers in graph-http.ts, graph-files.ts and graph-mail.ts
 * are copied from the owner's firm-os and vcfo-suite code.
 *
 * Refs (R2): a list tool saves each mail / file as a session value (JSON with the Graph id and a kind tag `k`); the
 * brain passes the value NAME (`session.outlook_mail_1`) to the next tool, and code reads the id from the vault.
 * The brain never sees the id, a subject, an address or a file's content.
 */
import { UploadError } from "../../session-upload";
import { errorForStatus } from "./graph-http";
import type { OAuthProvider, ToolCtx } from "@orchesh/shared";
import { z } from "zod";

export const MS_AUTHORIZE_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
export const MS_TOKEN_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
export const GRAPH = "https://graph.microsoft.com/v1.0";
export const GRAPH_HOST = "graph.microsoft.com";
export const MS_CLIENT_ID_ENV = "MS_CLIENT_ID";
export const MS_CLIENT_SECRET_ENV = "MS_CLIENT_SECRET";

/** One Microsoft provider (the same Entra app for all four; each link has its own scopes and token). */
export function msProvider(id: string, name: string, scopes: readonly string[]): OAuthProvider {
  return {
    id,
    name,
    authorizeUrl: MS_AUTHORIZE_URL,
    tokenUrl: MS_TOKEN_URL,
    scopes,
    scopeSeparator: " ",
    // Microsoft wants the scopes again in a refresh request.
    refreshParams: { scope: scopes.join(" ") },
    clientIdEnv: MS_CLIENT_ID_ENV,
    clientSecretEnv: MS_CLIENT_SECRET_ENV,
    pkce: true,
    // The user picks the account (one Entra app for every Microsoft card: the user may link different accounts).
    extraAuthorizeParams: { prompt: "select_account" },
    apiHosts: [GRAPH_HOST],
    accountLabel: msAccountLabel,
  };
}

/**
 * The account the user linked, from the id_token in the token answer (it comes straight from Microsoft's token
 * endpoint over TLS, so it is not checked again; it is only a label on /connectors, never given to the AI).
 */
export function msAccountLabel(tokenJson: unknown): string | null {
  const idToken = (tokenJson as { id_token?: unknown } | null)?.id_token;
  if (typeof idToken !== "string") return null;
  const part = idToken.split(".")[1];
  if (!part) return null;
  try {
    const c = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { preferred_username?: unknown; email?: unknown };
    const label = typeof c.preferred_username === "string" ? c.preferred_username : typeof c.email === "string" ? c.email : null;
    return label ? label.slice(0, 200) : null;
  } catch {
    return null;
  }
}

/** A value name the brain passes as a ref. Short enough that `<ref>_reply_to` is still a valid name (60). */
export const zRef = z.string().regex(/^session\.[a-z][a-z0-9_]{0,47}$/, "a value name like session.outlook_mail_1");
/** The part after "session." ("session.outlook_mail_3" -> "outlook_mail_3"). */
export const refBase = (ref: string) => ref.slice("session.".length);
/** "outlook_mail_3" -> "outlook mail 3" (for a label). */
export const spaced = (base: string) => base.replace(/_/g, " ");

/** Graph ids: base64 / base64url (mail), "01ABC…" or "ABC!123" (drive items), "b!…" (drive ids). */
export const GRAPH_ID_RE = /^[A-Za-z0-9!+/=_.-]{1,1024}$/;
/** Teams ids: a team GUID, a channel "19:…@thread.tacv2", a chat "19:…@thread.v2" / "19:a_b@unq.gbl.spaces". */
export const TEAMS_ID_RE = /^[A-Za-z0-9:@._-]{1,400}$/;

/** The kinds of refs the Microsoft tools save. */
export type RefKind = "outlook_mail" | "outlook_reply" | "outlook_new" | "onedrive_item" | "teams_channel" | "teams_chat";

/**
 * Reads a ref the brain named: its value must be our JSON with this kind tag and an id that passes `idRe`. null
 * otherwise (a value the user typed, another kind, a bad id).
 */
export async function readRef(ctx: ToolCtx, ref: string, kind: RefKind | readonly RefKind[], idRe: RegExp = GRAPH_ID_RE): Promise<Record<string, unknown> & { id: string; k: RefKind } | null> {
  const raw = await ctx.getValue?.(ref);
  if (!raw) return null;
  const kinds: readonly string[] = typeof kind === "string" ? [kind] : kind;
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    if (typeof j.k !== "string" || !kinds.includes(j.k) || typeof j.id !== "string" || !idRe.test(j.id)) return null;
    return j as Record<string, unknown> & { id: string; k: RefKind };
  } catch {
    return null;
  }
}

/** A Graph call with the user's token; a refused call throws (run-tool says "That app did not answer"). */
export async function graph(ctx: ToolCtx, path: string, init?: RequestInit): Promise<Response> {
  const r = await ctx.authFetch(`${GRAPH}${path}`, { ...init, signal: init?.signal ?? AbortSignal.timeout(30_000) });
  const failure = errorForStatus(r.status);
  if (failure) {
    await r.body?.cancel().catch(() => undefined);
    throw failure; // run-tool: "That app did not answer" (never the reply body)
  }
  return r;
}

export const graphJson = async <T>(ctx: ToolCtx, path: string, init?: RequestInit): Promise<T> => (await (await graph(ctx, path, init)).json()) as T;

/** Path segment of an id. */
export const seg = (id: string) => encodeURIComponent(id);

/** A drive item's Graph path: in its own drive (SharePoint, shared) when the ref names one, else the user's OneDrive. */
export const itemPath = (ref: { id: string; drive?: unknown }): string =>
  typeof ref.drive === "string" && ref.drive && GRAPH_ID_RE.test(ref.drive) ? `/drives/${seg(ref.drive)}/items/${seg(ref.id)}` : `/me/drive/items/${seg(ref.id)}`;

/** ctx.putFile, but a refused file (type, size) becomes a plain line for the summary instead of "did not answer". */
export async function putFileOr(ctx: ToolCtx, name: string, fileName: string, mime: string, bytes: Uint8Array): Promise<string | null> {
  try {
    await ctx.putFile(name, fileName, mime, bytes);
    return null;
  } catch (e) {
    if (e instanceof UploadError) return `FINORCH did not keep the file. ${e.message}`;
    throw e;
  }
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

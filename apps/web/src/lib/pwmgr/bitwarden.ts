/**
 * Feature #12: Bitwarden login source.
 *
 * DECISION (cloud agent, 8 Dec 2026): option (A), the official Vault Management API served by the Bitwarden CLI
 * (`bw serve`, after `bw login --apikey` + unlock). It returns real Login items (login.uris / username / password)
 * and can filter by URL, so FINORCH needs no crypto. Option (B), Secrets Manager machine accounts, holds generic
 * secrets (key/value), not login items, and needs client-side EncString decryption with no SDK: rejected.
 * Sources (docs; could not be fetched in this session, see RESEARCH-bitwarden.md): bitwarden.com/help/vault-management-api,
 * bitwarden.com/help/cli. `bw serve` has no auth of its own: the owner binds it to loopback or puts a reverse proxy
 * with a bearer secret in front (the optional `secret`).
 *
 * R2: no console.*, no response body, secret, username or password in any error or label. Errors are PmError only.
 */
import { z } from "zod";
import { bestMatch } from "./match";
import { PmError, type PmAdapter, type PmCallOpts, type PmConn, type PmConnect, type PmConnectInput, type PmLogin } from "./types";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function parseBase(raw: string | undefined): URL {
  const s = (raw ?? "").trim();
  if (!s || s.length > 2048) throw new PmError("bad_input");
  let u: URL;
  try { u = new URL(s); } catch { throw new PmError("bad_input"); }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new PmError("bad_input");
  if (u.protocol === "http:" && !LOOPBACK.has(u.hostname.toLowerCase())) throw new PmError("bad_input");
  if (u.username || u.password || u.search || u.hash) throw new PmError("bad_input");
  return u;
}

function parseConnect(input: PmConnectInput): PmConnect {
  const u = parseBase(input.baseUrl);
  const secret: Record<string, string> = {};
  const tok = (input.secret ?? "").trim();
  if (tok.length > 4096) throw new PmError("bad_input");
  if (tok) secret.secret = tok;
  return { secret, config: { baseUrl: u.origin + u.pathname.replace(/\/+$/, "") }, label: u.host };
}

const statusShape = z.object({ success: z.boolean(), data: z.object({ template: z.object({ status: z.string() }) }) });
const itemsShape = z.object({
  success: z.boolean(),
  data: z.object({
    data: z.array(
      z.object({
        type: z.number(),
        login: z
          .object({
            uris: z.array(z.object({ uri: z.string().nullish() })).nullish(),
            username: z.string().nullish(),
            password: z.string().nullish(),
          })
          .nullish(),
      }),
    ),
  }),
});

async function call(conn: PmConn, path: string, o: PmCallOpts): Promise<unknown> {
  let base: URL;
  try { base = parseBase(conn.config.baseUrl); } catch { throw new PmError("bad_input"); }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? 8000);
  let res: Response;
  try {
    const headers: Record<string, string> = { accept: "application/json" };
    if (conn.secret.secret) headers.authorization = `Bearer ${conn.secret.secret}`;
    res = await o.fetch(base.origin + base.pathname.replace(/\/+$/, "") + path, {
      method: "GET",
      headers,
      redirect: "error", // never follow a redirect with a credential
      signal: ctl.signal,
    });
  } catch {
    throw new PmError("unreachable");
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401 || res.status === 403) throw new PmError("unauthorized");
  if (!res.ok) throw new PmError("unreachable");
  try { return await res.json(); } catch { throw new PmError("bad_answer"); }
}

export const bitwarden: PmAdapter = {
  id: "bitwarden",
  name: "Bitwarden",
  server: (config) => config.baseUrl,
  fields: [
    { key: "baseUrl", label: "Vault server address (bw serve)", secret: false, placeholder: "http://localhost:8087" },
    { key: "secret", label: "Proxy secret (only if a proxy guards it)", secret: true, optional: true },
  ],
  parseConnect,
  async test(conn, o) {
    const r = statusShape.safeParse(await call(conn, "/status", o));
    if (!r.success || !r.data.success) throw new PmError("bad_answer");
    if (r.data.data.template.status !== "unlocked") throw new PmError("unauthorized"); // locked vault
    return {};
  },
  async findLogin(conn, pageUrl, o): Promise<PmLogin | null> {
    let page: URL;
    try { page = new URL(pageUrl); } catch { throw new PmError("bad_input"); }
    const q = encodeURIComponent(page.origin + page.pathname);
    const r = itemsShape.safeParse(await call(conn, `/list/object/items?url=${q}`, o));
    if (!r.success || !r.data.success) throw new PmError("bad_answer");
    const logins = r.data.data.data.filter((i) => i.type === 1 && i.login && !!i.login.password);
    const hit = bestMatch(logins, (i) => (i.login?.uris ?? []).map((x) => x.uri ?? ""), pageUrl);
    if (!hit?.login?.password) return null;
    return { username: hit.login.username || null, password: hit.login.password };
  },
};

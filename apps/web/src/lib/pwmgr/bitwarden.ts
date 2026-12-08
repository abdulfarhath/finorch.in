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
import { PWMGR_TERMS } from "@orchesh/shared";
import { z } from "zod";
import { pmGetJson } from "./http";
import { siteMatches } from "./match";
import { PM_TIES_MAX, PmError, type PmAdapter, type PmCallOpts, type PmConn, type PmConnect, type PmConnectInput, type PmLogin } from "./types";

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
  // `bw serve` has no login of its own: off this machine it must sit behind a proxy that checks a secret.
  if (!tok && !LOOPBACK.has(u.hostname.toLowerCase())) throw new PmError("bad_input");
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
  const headers: Record<string, string> = { accept: "application/json" };
  if (conn.secret.secret) headers.authorization = `Bearer ${conn.secret.secret}`;
  return pmGetJson(base.origin + base.pathname.replace(/\/+$/, "") + path, headers, o);
}

export const bitwarden: PmAdapter = {
  id: "bitwarden",
  name: "Bitwarden",
  server: (config) => config.baseUrl,
  fields: [
    { key: "baseUrl", label: PWMGR_TERMS.fields.bwBaseUrl, secret: false, placeholder: "http://localhost:8087" },
    { key: "secret", label: PWMGR_TERMS.fields.bwSecret, secret: true, optional: true },
  ],
  parseConnect,
  async test(conn, o) {
    const r = statusShape.safeParse(await call(conn, "/status", o));
    if (!r.success || !r.data.success) throw new PmError("bad_answer");
    if (r.data.data.template.status !== "unlocked") throw new PmError("unauthorized"); // locked vault
    return {};
  },
  async findLogins(conn, pageUrl, o): Promise<PmLogin[]> {
    let page: URL;
    try { page = new URL(pageUrl); } catch { throw new PmError("bad_input"); }
    // Only the page's origin goes to the owner's server (never its path: it may hold a client id). The server's own
    // filter is not trusted: siteMatches scores every returned item again.
    const r = itemsShape.safeParse(await call(conn, `/list/object/items?url=${encodeURIComponent(page.origin)}`, o));
    if (!r.success || !r.data.success) throw new PmError("bad_answer");
    const logins = r.data.data.data.filter((i) => i.type === 1 && i.login && !!i.login.password);
    return siteMatches(logins, (i) => (i.login?.uris ?? []).map((x) => x.uri ?? ""), pageUrl, PM_TIES_MAX)
      .map((i) => ({ username: i.login!.username || null, password: i.login!.password! }));
  },
};

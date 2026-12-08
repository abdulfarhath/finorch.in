/**
 * Feature #12: 1Password login source. Decided by cloud agent, 8 Dec 2026.
 *
 * API chosen: the Connect server REST API (owner's self-hosted server URL + Connect access token as a Bearer).
 * Why: service-account tokens only work through 1Password's SDK/CLI (no REST), and we may add no npm dependency.
 * Endpoints used: GET /v1/vaults, GET /v1/vaults/{id}/items (summaries carry category + urls[]),
 * GET /v1/vaults/{id}/items/{id} (full fields with `purpose` USERNAME | PASSWORD). Ids are 26-char lowercase
 * alphanumerics. Username/password are chosen by `purpose`, never by label. No word lists.
 * Sources: developer.1password.com Connect API reference + service accounts docs (could NOT be fetched in the build
 * session: host blocked; shapes are from the published reference as known; recheck when network allows).
 *
 * R2: the token and any value never go into an Error, a label or a log (no console.* here). Errors are PmError only.
 */
import { z } from "zod";
import { PmError, type PmAdapter, type PmCallOpts, type PmConn, type PmLogin } from "./types";
import { bestMatch } from "./match";

const ID = /^[a-z0-9]{26}$/i;
const MAX_VAULTS = 20;
const MAX_ITEMS = 1000;

const Vaults = z.array(z.object({ id: z.string() }).passthrough());
const Items = z.array(
  z
    .object({
      id: z.string(),
      category: z.string().optional(),
      urls: z.array(z.object({ href: z.string().optional() }).passthrough()).optional(),
    })
    .passthrough(),
);
const Item = z
  .object({
    fields: z
      .array(z.object({ purpose: z.string().optional(), value: z.string().optional() }).passthrough())
      .optional(),
  })
  .passthrough();

function bad(): never {
  throw new PmError("bad_input");
}

/** Server base URL: http(s); http only for loopback; no credentials, query or fragment. Returns origin + path. */
function parseServer(raw: string | undefined): { base: string; host: string } {
  const s = (raw ?? "").trim();
  if (!s || s.length > 2048) bad();
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return bad();
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") bad();
  if (u.username || u.password || u.search || u.hash) bad();
  const loop = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol === "http:" && !loop) bad();
  return { base: u.origin + u.pathname.replace(/\/+$/, ""), host: u.host };
}

async function call(conn: PmConn, path: string, o: PmCallOpts): Promise<unknown> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? 8000);
  let res: Response;
  try {
    res = await o.fetch(`${conn.config.server}${path}`, {
      method: "GET",
      redirect: "error",
      signal: ctl.signal,
      headers: { Authorization: `Bearer ${conn.secret.token}`, Accept: "application/json" },
    });
  } catch {
    throw new PmError("unreachable");
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401 || res.status === 403) throw new PmError("unauthorized");
  if (res.status === 404) throw new PmError("not_found");
  if (res.status >= 500 || !res.ok) throw new PmError(res.status >= 500 ? "unreachable" : "bad_answer");
  try {
    return await res.json();
  } catch {
    throw new PmError("bad_answer");
  }
}

function parsed<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new PmError("bad_answer");
  return r.data;
}

/** A server-given id used in a URL path: checked, then encoded. */
function seg(id: string): string {
  if (!ID.test(id)) throw new PmError("bad_answer");
  return encodeURIComponent(id);
}

export const onepassword: PmAdapter = {
  id: "1password",
  name: "1Password",
  server: (config) => config.server,
  fields: [
    { key: "server", label: "Connect server URL", secret: false, placeholder: "https://connect.example.com" },
    { key: "token", label: "Connect token", secret: true },
    { key: "vault", label: "Vault id (empty = every vault)", secret: false, optional: true },
  ],

  parseConnect(input) {
    const { base, host } = parseServer(input.server);
    const token = (input.token ?? "").trim();
    if (!token || token.length > 4096 || /\s/.test(token)) bad();
    const vault = (input.vault ?? "").trim();
    if (vault && !ID.test(vault)) bad();
    const config: Record<string, string> = vault ? { server: base, vault } : { server: base };
    return { secret: { token }, config, label: host };
  },

  async test(conn, o) {
    parsed(Vaults, await call(conn, "/v1/vaults", o));
    return {};
  },

  async findLogin(conn, pageUrl, o): Promise<PmLogin | null> {
    let vaultIds: string[];
    if (conn.config.vault) vaultIds = [conn.config.vault];
    else vaultIds = parsed(Vaults, await call(conn, "/v1/vaults", o)).map((v) => v.id).slice(0, MAX_VAULTS);

    const cands: { vault: string; id: string; urls: string[] }[] = [];
    for (const v of vaultIds) {
      const vs = seg(v);
      const items = parsed(Items, await call(conn, `/v1/vaults/${vs}/items`, o)).slice(0, MAX_ITEMS);
      for (const it of items) {
        if (it.category !== "LOGIN") continue;
        cands.push({ vault: v, id: it.id, urls: (it.urls ?? []).flatMap((u) => (u.href ? [u.href] : [])) });
      }
    }
    // Only the ONE best item is fetched; with no PASSWORD-purpose value it does not count.
    const best = bestMatch(cands, (c) => c.urls, pageUrl);
    if (!best) return null;
    const item = parsed(Item, await call(conn, `/v1/vaults/${seg(best.vault)}/items/${seg(best.id)}`, o));
    const val = (p: string) => item.fields?.find((f) => f.purpose === p && f.value)?.value;
    const password = val("PASSWORD");
    return password ? { username: val("USERNAME") ?? null, password } : null;
  },
};

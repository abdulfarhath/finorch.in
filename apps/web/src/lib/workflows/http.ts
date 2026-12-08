/**
 * #14 (D-wf1) the HTTP block: a webhook call to a URL the OWNER set in the editor. Order of checks (each refuses before
 * any request is made):
 *   1. the host is on the user's allowlist (`http_allowlist`, RLS: only the user's own rows count);
 *   2. the SSRF guard (ssrf.ts): https, no credentials, every resolved address public; the checked address is pinned;
 *   3. the body keys are filled by CODE from value names (a missing one fails by NAME; a secret is never sent);
 *   4. ask once per workflow for a NEW URL (targets.ts; free mode off asks every time, D-cc2).
 * Then one request to the pinned address (TLS name = the host, 10 s, no redirect). 2xx = done; anything else = failed
 * with the status number only (the response body is never read into a note, a log or the AI's view).
 */
import { request } from "node:https";
import { and, eq, httpAllowlist, sql, uuidv7, type Tx } from "@orchesh/db";
import { EMAIL_HTTP_TERMS as T, isSecretName, type WorkflowBlock } from "@orchesh/shared";
import { checkUrl, dnsResolver, SSRF_NOTES, type Resolver } from "./ssrf";
import { gateTargets, normalizeUrl, targetHash, type GateDeps } from "./targets";
import type { BlockExecutor, BlockResult, HttpTransport, RunOpts } from "./types";

type HttpBlock = Extract<WorkflowBlock, { kind: "http" }>;
export const HTTP_TIMEOUT_MS = 10_000;

export interface HttpDeps extends GateDeps {
  transport: HttpTransport;
  resolve?: Resolver;
  /** Tests: the allowlist without a database. */
  allowed?: (tx: Tx, userId: string) => Promise<string[]>;
}

const failed = (note: string): BlockResult => ({ kind: "ended", outcome: "failed", note });

/** node:https to the PINNED address: the name is only the TLS name and the Host header; no redirect is followed. */
export const nodeHttpTransport: HttpTransport = {
  request: ({ url, ip, method, json, timeoutMs }) => new Promise((resolve, reject) => {
    const body = Buffer.from(json, "utf8");
    const req = request({
      host: ip, port: url.port ? Number(url.port) : 443, servername: url.hostname.replace(/^\[|\]$/g, ""), method, path: `${url.pathname}${url.search}`,
      headers: { host: url.host, "content-type": "application/json", "content-length": body.byteLength, "user-agent": "FINORCH-workflow" },
      timeout: timeoutMs, agent: false,
    }, (res) => {
      res.resume(); // the answer's body is ignored
      res.on("end", () => resolve({ status: res.statusCode ?? 0 }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end(body);
  }),
};

/** The user's own allowlist. RLS already narrows the rows to the user; the explicit user id keeps it right for a caller that is not under RLS. */
export async function allowedHosts(tx: Tx, userId?: string): Promise<string[]> {
  const q = tx.select({ host: httpAllowlist.host }).from(httpAllowlist);
  return (await (userId ? q.where(eq(httpAllowlist.userId, userId)) : q)).map((r) => r.host);
}

export function makeHttpExecutor(deps: HttpDeps): BlockExecutor<HttpBlock> {
  return {
    async run(tx, ctx, block, scope, opts?: RunOpts): Promise<BlockResult> {
      const hosts = await (deps.allowed ?? allowedHosts)(tx, ctx.userId);
      const checked = await checkUrl(block.url, { allowedHosts: hosts, ...(deps.resolve ? { resolve: deps.resolve } : {}) });
      if (!checked.ok) return failed(SSRF_NOTES[checked.why]);

      const body: Record<string, string> = {};
      for (const [key, name] of Object.entries(block.body)) {
        if (isSecretName(name)) return failed(T.secretName(name));
        const v = await scope.get(name);
        if (v === null) return failed(T.noValue(name));
        body[key] = v;
      }

      const gate = await gateTargets(tx, ctx, block, "http", [{ hash: targetHash(ctx.userId, "http", normalizeUrl(checked.url)), show: `${checked.url.origin}${checked.url.pathname}` }], deps);
      if (gate.kind === "stop") return failed(gate.note);
      if (gate.kind === "ask") return gate.result;

      const call = async (): Promise<{ ok: true; note?: string } | { ok: false; note: string }> => {
        try {
          const r = await deps.transport.request({ url: checked.url, ip: checked.ip, method: block.method, json: JSON.stringify(body), timeoutMs: HTTP_TIMEOUT_MS });
          return r.status >= 200 && r.status < 300 ? { ok: true, note: T.called(r.status) } : { ok: false, note: T.httpFailed(r.status) };
        } catch {
          return { ok: false, note: T.httpNoAnswer };
        }
      };
      if (opts?.deferSend) return { kind: "send", note: T.sending, perform: call }; // M2: after the engine's commit
      const r = await call();
      return r.ok ? { kind: "ended", outcome: "done", note: r.note } : failed(r.note);
    },
  };
}

/** The engine's executor: real DNS, real https. */
export const httpExecutor: BlockExecutor<HttpBlock> = makeHttpExecutor({ transport: nodeHttpTransport, resolve: dnsResolver });

// ── the user's allowlist (settings UI; all under withUser, RLS on user_id) ───────────────────────────────────

const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::[0-9]{2,5})?$/;

/** "Hooks.Example.com" -> "hooks.example.com"; an https URL is cut to its host; null when it is not a host name (IP literals are refused). */
export function normalizeAllowedHost(raw: string): string | null {
  let s = raw.trim().toLowerCase();
  if (/^https?:\/\//.test(s)) { try { s = new URL(s).host; } catch { return null; } }
  s = s.replace(/\.$/, "").replace(/:443$/, "");
  return HOST.test(s) && s.length <= 253 ? s : null;
}

export const listAllowedHosts = (tx: Tx, userId?: string) => allowedHosts(tx, userId);

export async function addAllowedHost(tx: Tx, userId: string, raw: string): Promise<{ ok: true; host: string } | { ok: false }> {
  const host = normalizeAllowedHost(raw);
  if (!host) return { ok: false };
  await tx.insert(httpAllowlist).values({ id: uuidv7(), userId, host }).onConflictDoUpdate({ target: [httpAllowlist.userId, httpAllowlist.host], set: { updatedAt: sql`now()` } });
  return { ok: true, host };
}

export async function removeAllowedHost(tx: Tx, userId: string, raw: string): Promise<boolean> {
  const host = normalizeAllowedHost(raw);
  if (!host) return false;
  const gone = await tx.delete(httpAllowlist).where(and(eq(httpAllowlist.userId, userId), eq(httpAllowlist.host, host))).returning({ id: httpAllowlist.id });
  return gone.length > 0;
}

/**
 * #15: the ONE wrapper of every /api/v1 route. Order: request id -> key (Bearer, hash lookup on the jobs pool) ->
 * under RLS as the key's owner: rate limit (per key) -> scope -> Idempotency-Key -> the handler -> after commit, the
 * handler's side effects (starting a browser, status listeners). Every response is JSON (a file download is the one
 * raw body), `cache-control: no-store`, with `x-request-id` and the rate headers. Nothing here logs a body or a key.
 *
 * Idempotency-Key: REQUIRED on writes (POST), checked for shape and accepted on reads (a read is idempotent anyway).
 */
import { randomUUID } from "node:crypto";
import { eq, publicApiKeys, withUser, type Tx } from "@orchesh/db";
import { appDb, dbFor } from "../db";
import { IDEMPOTENCY_HEADER, zIdempotencyKey, type ApiErrorBody, type ApiScope } from "./contract";
import { beginIdempotent, finishIdempotent, requestHash } from "./idempotency";
import { bearerKey, findCaller, lastUsedDue, type ApiCaller } from "./keys";
import { hitRate, rateHeaders } from "./rate";

type Code = ApiErrorBody["error"]["code"];
const STATUS: Record<Code, number> = {
  unauthorized: 401, forbidden_scope: 403, not_found: 404, bad_request: 400, conflict: 409, idempotency_key_reused: 422,
  idempotency_in_flight: 409, rate_limited: 429, workflows_not_available: 501, browser_unavailable: 503, internal: 500,
  no_credits: 402, // credits plan: the run's hold is more than the balance (only while FINORCH_CREDITS is on)
};

/** An expected refusal: becomes `{error: {code, message}}` with its status. */
export class ApiError extends Error {
  constructor(readonly code: Code, message: string) { super(message); }
  get status() { return STATUS[this.code]; }
}

export const errorBody = (code: Code, message: string): ApiErrorBody => ({ error: { code, message } });

export type ApiCtx<B> = { tx: Tx; caller: ApiCaller; body: B; params: Record<string, string>; requestId: string; now: Date; after: (fn: () => Promise<void> | void) => void };
/** A JSON answer, or (reads only) a Response made AFTER the transaction commits (a file download). */
export type ApiOut = { status: number; body: unknown } | { deferred: () => Promise<Response> };

const MAX_BODY = 64 * 1024;

/** The clock of the API (the bench fakes Date). */
const now = () => new Date();

type Lookup = Parameters<typeof findCaller>[0];
const jobsLookup: Lookup = async (hash) => {
  const [row] = await dbFor("JOBS_DATABASE_URL").select({
    id: publicApiKeys.id, userId: publicApiKeys.userId, prefix: publicApiKeys.prefix, scopes: publicApiKeys.scopes,
    ratePerMin: publicApiKeys.ratePerMin, lastUsedAt: publicApiKeys.lastUsedAt, revokedAt: publicApiKeys.revokedAt,
  }).from(publicApiKeys).where(eq(publicApiKeys.keyHash, hash)).limit(1);
  return row;
};

export function apiRoute<B = undefined>(o: {
  /** The route's name for the idempotency hash, e.g. "POST /runs". */
  route: string;
  write?: boolean;
  /** Parse the JSON body (writes). Throw ApiError("bad_request") on a bad one. */
  parse?: (raw: unknown) => B;
  scope: ApiScope | ((body: B) => ApiScope);
  handler: (ctx: ApiCtx<B>) => Promise<ApiOut>;
}) {
  return async (req: Request, ctx?: { params?: Promise<Record<string, string>> }): Promise<Response> => {
    const requestId = randomUUID();
    const base: Record<string, string> = { "cache-control": "no-store", "x-request-id": requestId };
    const fail = (code: Code, message: string, extra: Record<string, string> = {}) =>
      Response.json(errorBody(code, message), { status: STATUS[code], headers: { ...base, ...extra } });
    try {
      const key = bearerKey(req);
      if (!key) return fail("unauthorized", "Send a FINORCH API key: Authorization: Bearer fo_...", { "www-authenticate": "Bearer" });
      const caller = await findCaller(jobsLookup, key);
      if (!caller) return fail("unauthorized", "This API key is not valid or was revoked.", { "www-authenticate": "Bearer" });

      // The IETF draft sends the key as a Structured Field string ("abc"): the quotes are not part of the key.
      const idemRaw = req.headers.get(IDEMPOTENCY_HEADER)?.trim().replace(/^"(.*)"$/, "$1") ?? null;
      const idem = idemRaw === null ? null : zIdempotencyKey.safeParse(idemRaw);
      if (idem && !idem.success) return fail("bad_request", idem.error.issues[0]?.message ?? "Bad Idempotency-Key.");
      if (o.write && !idem) return fail("bad_request", "Idempotency-Key header is required on this request.");

      let body = undefined as B;
      let rawBody: unknown = null;
      if (o.write) {
        const text = await req.text();
        if (text.length > MAX_BODY) return fail("bad_request", "The body is too large.");
        try { rawBody = text ? JSON.parse(text) : {}; } catch { return fail("bad_request", "The body is not JSON."); }
      }
      if (o.parse) {
        try { body = o.parse(rawBody); } catch (e) {
          if (e instanceof ApiError) return fail(e.code, e.message);
          throw e;
        }
      }
      const params = (await ctx?.params) ?? {};
      const at = now();
      const after: (() => Promise<void> | void)[] = [];

      // Review M1: the rate hit is its own short transaction, so a slow request never holds the key's rate row (and a
      // request that fails later still counts). Scope is checked before the work transaction opens.
      const rate = await withUser(appDb(), caller.userId, async (tx) => {
        const r = await hitRate(tx, { userId: caller.userId, keyId: caller.keyId, limit: caller.ratePerMin, now: at });
        if (r.ok && lastUsedDue(caller.lastUsedAt, at)) await tx.update(publicApiKeys).set({ lastUsedAt: at }).where(eq(publicApiKeys.id, caller.keyId));
        return r;
      });
      const h = { ...base, ...rateHeaders(rate) };
      const send = (status: number, b: unknown, extra: Record<string, string> = {}) => Response.json(b, { status, headers: { ...h, ...extra } });
      if (!rate.ok) return send(429, errorBody("rate_limited", "Too many requests for this key. Wait and try again."), { "retry-after": String(rate.resetS) });
      const scope = typeof o.scope === "function" ? o.scope(body) : o.scope;
      if (!caller.scopes.includes(scope)) return send(403, errorBody("forbidden_scope", `This key does not have the ${scope} scope.`));

      let deferred: (() => Promise<Response>) | null = null;
      const out = await withUser(appDb(), caller.userId, async (tx): Promise<Response | null> => {
        const c: ApiCtx<B> = { tx, caller, body, params, requestId, now: at, after: (fn) => after.push(fn) };
        const run = async (t: Tx): Promise<ApiOut> => {
          try {
            return await o.handler({ ...c, tx: t });
          } catch (e) {
            if (e instanceof ApiError) return { status: e.status, body: errorBody(e.code, e.message) };
            throw e;
          }
        };
        if (!(o.write && idem?.success)) {
          const r = await run(tx);
          if ("deferred" in r) { deferred = r.deferred; return null; }
          return send(r.status, r.body);
        }
        const route = `${o.route} ${JSON.stringify(params)}`;
        const begun = await beginIdempotent(tx, { userId: caller.userId, keyId: caller.keyId, idemKey: idem.data, route, hash: requestHash(route, rawBody), now: at });
        if (begun.kind === "replay") return send(begun.status, begun.body, { "idempotent-replayed": "true" });
        if (begun.kind === "reused") return send(422, errorBody("idempotency_key_reused", "This Idempotency-Key was used for another request."));
        if (begun.kind === "in_flight") return send(409, errorBody("idempotency_in_flight", "A request with this Idempotency-Key is still running."));
        // The handler's writes are in a savepoint: a refusal rolls them back and the refusal itself is what is stored.
        let r: { status: number; body: unknown };
        try {
          r = await tx.transaction(async (sp) => {
            const x = await run(sp);
            if ("deferred" in x) throw new Error("a write route cannot defer its answer");
            if (x.status >= 400) throw new Refused(x);
            return x;
          });
        } catch (e) {
          if (!(e instanceof Refused)) throw e;
          r = e.out;
          after.length = 0;
        }
        await finishIdempotent(tx, begun.id, r.status, r.body);
        return send(r.status, r.body);
      });
      for (const fn of after) await Promise.resolve(fn()).catch((e) => console.error(`api ${o.route} after-commit step failed: ${(e as Error).name}`));
      if (out) return out;
      // Review M1: a file's bytes are read after the transaction closed (no connection held during the blob read).
      const later = deferred as (() => Promise<Response>) | null;
      if (!later) throw new Error("no answer");
      try {
        return withHeaders(await later(), h);
      } catch (e) {
        if (e instanceof ApiError) return send(e.status, errorBody(e.code, e.message));
        throw e;
      }
    } catch (e) {
      console.error(`api ${o.route} failed: ${(e as Error)?.name ?? "error"} (request ${requestId})`);
      return fail("internal", "Something went wrong. Try again with the same Idempotency-Key.");
    }
  };
}

class Refused extends Error {
  constructor(readonly out: { status: number; body: unknown }) { super("refused"); }
}

function withHeaders(r: Response, h: Record<string, string>): Response {
  const headers = new Headers(r.headers);
  for (const [k, v] of Object.entries(h)) headers.set(k, v);
  return new Response(r.body, { status: r.status, headers });
}

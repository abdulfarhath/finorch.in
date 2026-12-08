/**
 * @finorch/sdk: typed client for the FINORCH public REST API v1. Zero dependencies (global fetch).
 * Retries: network error, 429, 500, 502, 503, 504 only; full-jitter backoff (base 500 ms, cap 8 s); retry-after
 * is honoured on 429 and 503. One Idempotency-Key per logical POST, reused on every retry.
 * The api key and run values are never logged or put in an error.
 */
import { randomUUID } from "node:crypto";
import { FinorchApiError, FinorchNetworkError, FinorchWaitTimeoutError } from "./errors.ts";
import type { FileList, Run, RunDetail, RunFile, RunStartBody, RunStatus, SkillList, Skill } from "./types.ts";

export interface ClientOptions {
  apiKey: string;
  baseUrl: string;
  fetch?: typeof fetch;
  maxRetries?: number;
  timeoutMs?: number;
  /** Inject for tests. Default: setTimeout. */
  sleep?: (ms: number) => Promise<void>;
  /** Inject for tests (0..1). Default Math.random. */
  random?: () => number;
}

export interface StartRunInput {
  skillId?: string;
  workflowId?: string;
  values?: Record<string, string>;
}
export interface CallOptions { idempotencyKey?: string }
export interface WaitOptions {
  intervalMs?: number;
  timeoutMs?: number;
  /** Stop when the run has one of these statuses. Default: done, failed, canceled, needs_owner. */
  until?: RunStatus[];
}
export interface DownloadedFile { bytes: Uint8Array; contentType: string; fileName: string | null }

const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
const BASE_MS = 500;
const CAP_MS = 8000;
const DEFAULT_UNTIL: RunStatus[] = ["done", "failed", "canceled", "needs_owner"];

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class FinorchClient {
  readonly #apiKey: string;
  readonly #base: string;
  readonly #fetch: typeof fetch;
  readonly #maxRetries: number;
  readonly #timeoutMs: number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #random: () => number;

  constructor(o: ClientOptions) {
    if (!o.apiKey) throw new Error("apiKey is required.");
    if (!o.baseUrl) throw new Error("baseUrl is required.");
    this.#apiKey = o.apiKey;
    this.#base = o.baseUrl.replace(/\/+$/, "");
    this.#fetch = o.fetch ?? ((...a) => globalThis.fetch(...a));
    this.#maxRetries = o.maxRetries ?? 3;
    this.#timeoutMs = o.timeoutMs ?? 30000;
    this.#sleep = o.sleep ?? realSleep;
    this.#random = o.random ?? Math.random;
  }

  async listSkills(): Promise<Skill[]> {
    const r = await this.#json<SkillList>("GET", "/skills");
    return r.data;
  }

  startRun(input: StartRunInput, opts: CallOptions = {}): Promise<Run> {
    if ((input.skillId ? 1 : 0) + (input.workflowId ? 1 : 0) !== 1) throw new Error("Give exactly one of skillId or workflowId.");
    const body: RunStartBody = input.skillId
      ? { skill_id: input.skillId, ...(input.values ? { values: input.values } : {}) }
      : { workflow_id: input.workflowId as string, ...(input.values ? { values: input.values } : {}) };
    return this.#json<Run>("POST", "/runs", body, opts.idempotencyKey);
  }

  getRun(id: string): Promise<RunDetail> {
    return this.#json<RunDetail>("GET", `/runs/${encodeURIComponent(id)}`);
  }

  cancelRun(id: string, opts: CallOptions = {}): Promise<Run> {
    return this.#json<Run>("POST", `/runs/${encodeURIComponent(id)}/cancel`, undefined, opts.idempotencyKey);
  }

  async listRunFiles(id: string): Promise<RunFile[]> {
    const r = await this.#json<FileList>("GET", `/runs/${encodeURIComponent(id)}/files`);
    return r.data;
  }

  async downloadRunFile(runId: string, fileId: string): Promise<DownloadedFile> {
    // the body is read inside the timeout window: a stalled download times out (and is retried) like a stalled request
    return this.#request("GET", `/runs/${encodeURIComponent(runId)}/files/${encodeURIComponent(fileId)}`, undefined, undefined, async (res) => {
      const bytes = new Uint8Array(await res.arrayBuffer());
      const cd = res.headers.get("content-disposition");
      return { bytes, contentType: res.headers.get("content-type") ?? "application/octet-stream", fileName: parseFileName(cd) };
    });
  }

  /** Poll until the run reaches a status in `until`. needs_owner stops the wait: the owner must act in the app. */
  async waitForRun(id: string, o: WaitOptions = {}): Promise<RunDetail> {
    const interval = o.intervalMs ?? 2000;
    const limit = o.timeoutMs ?? 10 * 60_000;
    const until = new Set<RunStatus>(o.until ?? DEFAULT_UNTIL);
    let waited = 0;
    for (;;) {
      const d = await this.getRun(id);
      if (until.has(d.run.status)) return d;
      if (waited >= limit) throw new FinorchWaitTimeoutError(`Run ${id} is still ${d.run.status} after ${limit} ms.`);
      const step = Math.min(interval, limit - waited);
      await this.#sleep(step);
      waited += step;
    }
  }

  async #json<T>(method: string, path: string, body?: unknown, idemKey?: string): Promise<T> {
    return this.#request(method, path, body, idemKey, async (res) => (await res.json()) as T);
  }

  async #request<T>(method: string, path: string, body: unknown, idemKey: string | undefined, consume: (res: Response) => Promise<T>): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.#apiKey}`, accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (method === "POST") headers["idempotency-key"] = idemKey ?? randomUUID(); // one key for every retry of this call
    else if (idemKey) headers["idempotency-key"] = idemKey;
    const payload = body === undefined ? undefined : JSON.stringify(body);

    for (let attempt = 0; ; attempt++) {
      let res: Response | null = null;
      let netErr: FinorchNetworkError | null = null;
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), this.#timeoutMs);
      try {
        res = await this.#fetch(`${this.#base}/api/v1${path}`, { method, headers, body: payload, signal: ctl.signal });
        if (res.ok) return await consume(res); // timer still armed while the body is read
      } catch (e) {
        const timedOut = ctl.signal.aborted;
        netErr = new FinorchNetworkError(timedOut ? `Request timed out after ${this.#timeoutMs} ms.` : `Network error: ${(e as Error).message}`, timedOut);
      } finally {
        clearTimeout(timer);
      }

      if (netErr) {
        if (attempt >= this.#maxRetries) throw netErr;
        await this.#sleep(this.#backoff(attempt));
        continue;
      }
      const r = res as Response;
      const retryAfter = parseRetryAfter(r.headers.get("retry-after"));
      if (RETRY_STATUS.has(r.status) && attempt < this.#maxRetries) {
        const honour = (r.status === 429 || r.status === 503) && retryAfter !== null;
        void r.body?.cancel().catch(() => undefined); // free the socket; do not wait
        await this.#sleep(honour ? (retryAfter as number) * 1000 : this.#backoff(attempt));
        continue;
      }
      throw await toApiError(r, retryAfter);
    }
  }

  #backoff(attempt: number): number {
    return Math.floor(this.#random() * Math.min(CAP_MS, BASE_MS * 2 ** attempt));
  }
}

function parseRetryAfter(v: string | null): number | null {
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parseFileName(cd: string | null): string | null {
  if (!cd) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(cd);
  if (star) {
    try { return decodeURIComponent(star[1]!.trim()); } catch { /* fall through */ }
  }
  const q = /filename\s*=\s*"([^"]*)"/.exec(cd) ?? /filename\s*=\s*([^;]+)/.exec(cd);
  return q ? q[1]!.trim() : null;
}

async function toApiError(r: Response, retryAfter: number | null): Promise<FinorchApiError> {
  let code = "internal";
  let message = `HTTP ${r.status}`;
  try {
    const j = (await r.json()) as { error?: { code?: string; message?: string } };
    if (j.error?.code) code = j.error.code;
    if (j.error?.message) message = j.error.message;
  } catch { /* not JSON: keep the defaults */ }
  return new FinorchApiError({ status: r.status, code, message, requestId: r.headers.get("x-request-id"), retryAfter });
}

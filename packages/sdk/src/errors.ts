/**
 * @finorch/sdk: error classes. FinorchApiError = the API answered with an error. FinorchNetworkError = no answer (or timeout).
 * Neither ever carries the api key or a run value.
 */
import type { ApiErrorCode } from "./types.ts";

export class FinorchApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | string;
  readonly requestId: string | null;
  /** Seconds from the retry-after header, if any. */
  readonly retryAfter: number | null;
  constructor(init: { status: number; code: string; message: string; requestId?: string | null; retryAfter?: number | null }) {
    super(init.message);
    this.name = "FinorchApiError";
    this.status = init.status;
    this.code = init.code;
    this.requestId = init.requestId ?? null;
    this.retryAfter = init.retryAfter ?? null;
  }
}

export class FinorchNetworkError extends Error {
  readonly timedOut: boolean;
  constructor(message: string, timedOut = false) {
    super(message);
    this.name = "FinorchNetworkError";
    this.timedOut = timedOut;
  }
}

export class FinorchWaitTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FinorchWaitTimeoutError";
  }
}

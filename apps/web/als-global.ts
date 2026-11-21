/**
 * Must be the first import of server.ts. `next/headers` (reached through src/lib/runs.ts → session.ts) reads
 * `globalThis.AsyncLocalStorage` when it loads, and `import next from "next"` alone does not set it.
 */
import { AsyncLocalStorage } from "node:async_hooks";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

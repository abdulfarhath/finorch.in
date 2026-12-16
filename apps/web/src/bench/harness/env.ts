/**
 * CORE2-0 bench: a fixed test environment. Imported FIRST by every scenario file (before any app module reads
 * process.env). It never reads `.env` and never holds a real secret: the keys below are bench-only constants. No
 * network: the database is PGlite in this process, the model is the scripted transport (S1), the pages are jsdom.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BENCH_ENV: Record<string, string> = {
  NODE_ENV: "test",
  // db.ts puts the PGlite role views into globalThis.orcheshPools under these keys; no URL is ever dialled.
  APP_DATABASE_URL: "pglite://bench-app",
  JOBS_DATABASE_URL: "pglite://bench-jobs",
  DATABASE_URL: "pglite://bench-owner",
  APP_URL: "http://app.bench.test",
  BETTER_AUTH_URL: "http://app.bench.test",
  BETTER_AUTH_SECRET: "bench-only-better-auth-secret-0000000000",
  KEY_PROVIDER: "local",
  // 32 zero-ish bytes, base64: a bench-only key for the local vault (never a real key).
  LOCAL_MASTER_KEY: Buffer.alloc(32, 7).toString("base64"),
  BLOB_STORE: "local",
  LOCAL_BLOB_DIR: mkdtempSync(join(tmpdir(), "finorch-bench-blobs-")),
  RUN_JWT_SECRET: "bench-only-run-jwt-secret-000000000000000",
  EXTENSION_ORIGIN: "chrome-extension://benchbenchbenchbenchbenchbenchbe",
  MODEL_SMALL: "bench-small",
  MODEL_LARGE: "bench-large",
  ORCHESH_BRAIN: "1",
  // Q1: the older benches pin today's behaviour (small-first ladder, no check calls): quality mode is OFF here; quality.bench.ts turns it on.
  QUALITY_FIRST: "0",
  ORCHESH_GOV_AUTOMATION: "off",
  // D-free: the bench default is free mode OFF, so every old row keeps testing the restrictions; a free-mode row switches it ON per user.
  FINORCH_FREE_DEFAULT: "off",
  // D-stop: the test WhatsApp and portal hosts are stop sites here (FINORCH_STOP_HOSTS only adds stop sites), so the older rows keep
  // testing the approve card; a stop-list row (stop.bench.ts, whatsapp:send-*-no-pause) clears it and sees the shipped list.
  FINORCH_STOP_HOSTS: "whatsapp.test,portal.test",
  // D-research1: no web research in the older rows (their model logs and steps stay as they were); research.bench.ts turns it on per row.
  FINORCH_RESEARCH: "off",
  // fix6: how long a click with no page change waits for its download (production 3000 ms).
  FINORCH_DOWNLOAD_GRACE_MS: "600",
};

for (const [k, v] of Object.entries(BENCH_ENV)) process.env[k] = v;
// Anything that could reach a real service is cleared.
for (const k of ["ORCHESH_DEV_AUTH_BYPASS", "ORCHESH_DEMO_CONNECTOR", "ORCHESH_DEMO_CONNECTOR_URL", "AWS_REGION", "KMS_KEY_ID", "S3_BUCKET", "EVALS_LIVE"]) {
  delete process.env[k];
}

/** next/headers reads globalThis.AsyncLocalStorage when it loads (apps/web/als-global.ts does the same for server.ts). */
import "../../../als-global";

export const benchEnv = BENCH_ENV;

// The engine's one-line logs (explore counts, gate reasons) go to stdout; the bench keeps the test report readable.
// Errors (console.error) stay. BENCH_VERBOSE=1 shows them.
if (!process.env.BENCH_VERBOSE) console.log = () => undefined;

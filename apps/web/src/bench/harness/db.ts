/**
 * CORE2-0 bench database: PGlite 0.3.16 (Postgres 17 in WASM, in this process) with ALL real migrations
 * (packages/db/migrations 0000..), the real roles (`orchesh_app` under RLS, `orchesh_jobs` BYPASSRLS) and plpgsql.
 * No Docker, no network.
 *
 * PGlite is ONE session. The app opens many short transactions from independent async chains (the chat action, the
 * training loop, the brain event, the task-end listener). Two rules keep that honest:
 *   1. Every query and every transaction goes through ONE queue (`exclusive`): a plain query never runs inside
 *      another chain's open transaction (it would see or roll back that chain's writes).
 *   2. Nested-transaction detector: a chain that holds the queue (inside a transaction) and waits for a NEW
 *      top-level query or transaction deadlocks (the new one waits for the queue the chain holds). An
 *      AsyncLocalStorage mark tells the queue which transaction a request comes from; a request that waits on its
 *      own holder for more than NESTED_MS fails with "nested transaction would deadlock (PGlite single session)" and
 *      its stack. A fire-and-forget job started inside a transaction is not a deadlock: it waits and runs after.
 * Out of scope (one session): races, FOR UPDATE contention, advisory locks between sessions. Those need a real
 * Postgres (`BENCH_PG_URL`, not built) or the Playwright e2e.
 *
 * Template: the migrated data dir is built once (cached on disk by the migrations' hash) and loaded once per process;
 * scenarios in one file share that database and stay apart by user (RLS). Role views: `globalThis.orcheshPools` gets the app view and the jobs view, so `appDb()` and
 * `dbFor("JOBS_DATABASE_URL")` in the app use them unchanged (S6: no seam in lib/db.ts).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Db } from "@orchesh/db";
// The same schema module createDb uses (relational queries `tx.query.*` need it).
import * as schema from "../../../../../packages/db/src/schema";
import { realSetTimeout } from "./clock";

const MIGRATIONS = resolve(import.meta.dirname, "../../../../../packages/db/migrations");
const NESTED_MS = 4_000;

type Role = "owner" | "orchesh_app" | "orchesh_jobs";
type Mark = { id: number; open: boolean };
type Raw = { query: PGlite["query"] };

/** One PGlite + the queue every role view shares. */
export class BenchPg {
  readonly pg: PGlite;
  private chain: Promise<unknown> = Promise.resolve();
  private holder: Mark | null = null;
  private seq = 0;
  /** Queued + running requests (world.idle waits for 0). */
  busy = 0;
  readonly tx = new AsyncLocalStorage<Mark>();

  constructor(pg: PGlite) {
    this.pg = pg;
  }

  /** Runs `fn` alone on the session (FIFO). See the header for the deadlock detector. */
  exclusive<T>(what: string, fn: () => Promise<T>): Promise<T> {
    const from = this.tx.getStore();
    const stack = new Error(`nested ${what} would deadlock (PGlite single session): a transaction awaited a new top-level query or transaction`).stack;
    this.busy++;
    let started = false;
    const run = this.chain.then(async () => {
      started = true;
      return fn();
    });
    this.chain = run.then(() => undefined, () => undefined);
    const watch = from?.open
      ? new Promise<never>((_, reject) => {
        const t = realSetTimeout(() => {
          if (!started && this.holder === from && from.open) reject(Object.assign(new Error(stack), { name: "BenchDeadlock" }));
        }, NESTED_MS);
        void run.finally(() => clearTimeout(t)).catch(() => undefined);
      })
      : null;
    const out = watch ? Promise.race([run, watch]) : run;
    return out.finally(() => { this.busy--; });
  }

  /** A transaction as `role` (SET LOCAL ROLE); `fn` gets a client whose queries run inside it. */
  transaction<T>(role: Role, fn: (c: Raw & { transaction: Raw["query"] }) => Promise<T>): Promise<T> {
    return this.exclusive("transaction", () => {
      const mark: Mark = { id: ++this.seq, open: true };
      this.holder = mark;
      return this.tx.run(mark, () => this.pg.transaction(async (t) => {
        if (role !== "owner") await t.query(`set local role ${role}`);
        return fn(t as unknown as Raw & { transaction: Raw["query"] });
      })).finally(() => {
        mark.open = false;
        this.holder = null;
      });
    });
  }

  /** One query as `role`, in its own short transaction. */
  query(role: Role, sql: string, params?: unknown[], cfg?: unknown) {
    return this.transaction(role, (t) => t.query(sql, params as never, cfg as never));
  }
}

/** A drizzle db over one role of the bench session, shaped as the app's node-postgres `Db` (cast at the edge). */
function roleDb(b: BenchPg, role: Role): Db {
  const client = {
    query: (sql: string, params?: unknown[], cfg?: unknown) => b.query(role, sql, params, cfg),
    transaction: <T>(fn: (c: unknown) => Promise<T>) => b.transaction(role, (t) => fn(t)),
    // lib/ws/gateway.ts lockConn() is never reached: the bench attaches sockets after admit (S4).
    connect: () => Promise.reject(new Error("bench: no pooled connections (advisory locks are out of scope)")),
  };
  return drizzle(client as never, { schema }) as unknown as Db;
}

let template: Blob | null = null;

/** Hash of every migration file (name + content): the template cache key. */
function migrationsHash(): string {
  const h = createHash("sha256");
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith(".sql")).sort()) h.update(f).update(readFileSync(join(MIGRATIONS, f)));
  h.update(readFileSync(join(MIGRATIONS, "meta", "_journal.json")));
  return h.digest("hex").slice(0, 16);
}

/**
 * The migrated data dir, once per process: from the on-disk cache (node_modules/.cache, keyed by the migrations'
 * hash, so a new migration builds a new template) or migrated now and cached. Scenario files run in parallel
 * processes; a cache write is atomic (rename), so a half-written file is never read.
 */
async function migratedTemplate(): Promise<Blob> {
  if (template) return template;
  const dir = resolve(import.meta.dirname, "../../../../../node_modules/.cache/finorch-bench");
  const file = join(dir, `template-${migrationsHash()}.tar`);
  if (existsSync(file)) return (template = new Blob([readFileSync(file)]));
  const pg = await PGlite.create();
  await migrate(drizzle(pg), { migrationsFolder: MIGRATIONS });
  template = await pg.dumpDataDir("none");
  await pg.close();
  mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, Buffer.from(await template.arrayBuffer()));
  renameSync(tmp, file);
  return template;
}

export interface BenchDb {
  pg: BenchPg;
  /** RLS role view (what `appDb()` returns in the app). */
  app: Db;
  /** BYPASSRLS jobs role view. */
  jobs: Db;
  /** Owner (superuser): seed and checks only. */
  owner: Db;
  close(): Promise<void>;
}

let shared: Promise<BenchDb> | null = null;

/**
 * The migrated database of this process (one scenario file = one process), wired into the app's pool map
 * (`globalThis.orcheshPools`). Scenarios share it and stay apart by user: each world seeds its own user and RLS keeps
 * every app query to that user (the bench's own owner-role reads filter by user too). One PGlite per process keeps
 * the bench light (a PGlite holds ~100+ MB).
 */
export function benchDb(): Promise<BenchDb> {
  return (shared ??= (async () => {
    const pg = await PGlite.create({ loadDataDir: await migratedTemplate() });
    const b = new BenchPg(pg);
    const app = roleDb(b, "orchesh_app");
    const jobs = roleDb(b, "orchesh_jobs");
    const owner = roleDb(b, "owner");
    (globalThis as unknown as { orcheshPools?: Record<string, Db> }).orcheshPools = {
      APP_DATABASE_URL: app,
      JOBS_DATABASE_URL: jobs,
    };
    return { pg: b, app, jobs, owner, close: () => pg.close() };
  })());
}

/**
 * Background jobs (B9.1, A-13): one small worker inside the app service. Each job runs on an interval timer and
 * first takes a Postgres session advisory lock on the jobs pool (JOBS_DATABASE_URL, BYPASSRLS, A-16); if another
 * process holds it, this tick is skipped. Started by one import in server.ts; `next build` never loads this file.
 *
 * Env (minutes, 0 = job off): JOB_RETENTION_MINUTES (1440), JOB_STALE_RUNS_MINUTES (60; D-103, also once at start),
 * JOB_WORKFLOWS_MINUTES (1; #5 scheduled workflows and waits).
 */
import { z } from "zod";
import type { Db } from "@orchesh/db";
import { dbFor } from "../db";
import { retentionJob } from "./retention";
import { staleRunsJob } from "./stale-runs";
import { workflowsJob } from "./workflows";

/** setTimeout/setInterval hold at most 2^31-1 ms (about 24.8 days). */
const zMinutes = (d: number) => z.coerce.number().int().min(0).max(35_000).default(d);
const zJobsEnv = z.object({
  JOB_RETENTION_MINUTES: zMinutes(1440),
  JOB_STALE_RUNS_MINUTES: zMinutes(60),
  JOB_WORKFLOWS_MINUTES: zMinutes(1),
});

/** First run this long after boot, so startup and migrations settle first. */
const FIRST_RUN_MS = 60_000;
const MIN_MS = 60_000;

interface Job {
  name: string;
  minutes: number;
  /** Returns a one-line summary for the log (counts only, never row content). */
  run: (jobs: Db, intervalMs: number) => Promise<string>;
}

const running = new Set<string>();

/** Runs `job` while holding its advisory lock on one dedicated jobs-pool connection. */
async function tick(job: Job) {
  if (running.has(job.name)) return; // the previous run in this process is still going
  running.add(job.name);
  try {
    const db = dbFor("JOBS_DATABASE_URL");
    const conn = await db.$client.connect();
    const key = `orchesh:job:${job.name}`;
    try {
      const { rows } = await conn.query<{ ok: boolean }>("select pg_try_advisory_lock(hashtextextended($1, 0)) as ok", [key]);
      if (!rows[0]?.ok) return console.log(`jobs: ${job.name} skipped (lock held by another process)`);
      try {
        console.log(`jobs: ${job.name} ${await job.run(db, job.minutes * MIN_MS)}`);
      } finally {
        await conn.query("select pg_advisory_unlock(hashtextextended($1, 0))", [key]);
      }
    } finally {
      conn.release();
    }
  } catch (e) {
    console.error(`jobs: ${job.name} failed: ${e instanceof Error ? e.name : "error"}`); // name only: messages may quote SQL or row data
  } finally {
    running.delete(job.name);
  }
}

function startJobs() {
  const env = zJobsEnv.parse(process.env);
  const jobs: Job[] = [
    { name: "retention", minutes: env.JOB_RETENTION_MINUTES, run: retentionJob },
    // First tick FIRST_RUN_MS after boot: the extensions reconnect their live runs before it looks.
    { name: "stale-runs", minutes: env.JOB_STALE_RUNS_MINUTES, run: staleRunsJob },
    // #5: due scheduled workflows start, finished waits go on (cron read in Asia/Kolkata).
    { name: "workflows", minutes: env.JOB_WORKFLOWS_MINUTES, run: (jobs, ms) => workflowsJob(jobs, ms) },
  ];
  for (const job of jobs) {
    if (job.minutes === 0) continue;
    setTimeout(() => {
      void tick(job);
      setInterval(() => void tick(job), job.minutes * MIN_MS).unref();
    }, FIRST_RUN_MS).unref();
  }
  console.log(`jobs: ${jobs.map((j) => `${j.name} ${j.minutes ? `every ${j.minutes} min` : "off"}`).join(", ")}`);
}

// Once per process, even if tsx and a bundle both load this module.
const g = globalThis as unknown as { orcheshJobsStarted?: boolean };
if (!g.orcheshJobsStarted) {
  g.orcheshJobsStarted = true;
  startJobs();
}

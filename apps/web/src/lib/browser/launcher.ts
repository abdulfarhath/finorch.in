/**
 * D-cloudrun3: how a live-browser task is started and stopped. One task = one browser-host process in "one run" mode
 * (apps/browser-host one-run.ts) that dials home with a 60 s single-use ticket.
 *  - `local`: spawns the host on this machine (dev and tests).
 *  - `ecs`: one Fargate task per run (RunTask / StopTask). The ECS client is injected: tests use a mock, and nothing in this
 *    file calls AWS by itself.
 * The ticket goes to the task only in its environment (never in a URL, a log or the database: only its hash is stored).
 */
import { type ChildProcess, spawn as nodeSpawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

type Env = Record<string, string | undefined>;

export interface LaunchInput { runId: string; taskId: string; ticket: string; dialUrl: string }
export interface Launcher {
  readonly kind: "local" | "ecs";
  /** Start the task. Returns its reference (local: the pid; ecs: the task ARN). Throws when it could not be started. */
  start(o: LaunchInput): Promise<{ ref: string }>;
  /** Stop it (idempotent: a task that already ended is fine). */
  stop(ref: string, why: string): Promise<void>;
}

/** wss://<app>/api/browser/host from the app's own URL (ws:// only for a loopback app, dev). */
export function dialUrlOf(env: Env = process.env): string | null {
  const base = env.BROWSER_DIAL_URL ?? env.APP_URL ?? env.BETTER_AUTH_URL;
  if (!base) return null;
  try {
    const u = new URL(base);
    if (env.BROWSER_DIAL_URL) return u.toString();
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !local) return null;
    return `${u.protocol === "https:" ? "wss:" : "ws:"}//${u.host}/api/browser/host`;
  } catch {
    return null;
  }
}

// ── local ────────────────────────────────────────────────────────────────────

/** The few variables a local host needs (nothing else of the app's environment: no database URL, no keys). */
const LOCAL_PASS = ["PATH", "HOME", "TMPDIR", "EXT_DIST", "EXTENSION_ORIGIN", "APP_URL", "ENGINE_URL", "CHROME_BIN", "CHROME_NO_SANDBOX", "BROWSER_ALLOW_PRIVATE", "EGRESS_EXTRA_PORTS", "HOST_MAX_MIN"] as const;

export function localHostEnv(o: LaunchInput, env: Env = process.env): Env {
  const out: Env = {};
  for (const k of LOCAL_PASS) if (env[k] !== undefined) out[k] = env[k];
  return { ...out, HOST_MODE: "one_run", RUN_ID: o.runId, DIAL_URL: o.dialUrl, START_TICKET: o.ticket };
}

/** apps/browser-host/src/main.ts, from the repo root or from apps/web (BROWSER_HOST_MAIN overrides). */
export function hostMainPath(cwd = process.cwd(), env: Env = process.env): string {
  if (env.BROWSER_HOST_MAIN) return resolve(env.BROWSER_HOST_MAIN);
  const fromRoot = resolve(cwd, "apps/browser-host/src/main.ts");
  return existsSync(fromRoot) ? fromRoot : resolve(cwd, "../browser-host/src/main.ts");
}

export interface LocalDeps {
  spawn?: (cmd: string, args: string[], o: { env: Env; stdio: "inherit" | "ignore"; detached: boolean }) => Pick<ChildProcess, "pid" | "once" | "unref">;
  kill?: (pid: number, signal: NodeJS.Signals) => void;
  main?: string;
  env?: Env;
}

export function localLauncher(d: LocalDeps = {}): Launcher {
  const spawn = d.spawn ?? ((cmd, args, o) => nodeSpawn(cmd, args, { ...o, env: o.env as NodeJS.ProcessEnv }));
  const kill = d.kill ?? ((pid, sig) => process.kill(pid, sig));
  return {
    kind: "local",
    async start(o) {
      const child = spawn(process.execPath, ["--import", "tsx", d.main ?? hostMainPath()], { env: localHostEnv(o, d.env), stdio: "inherit", detached: false });
      if (!child.pid) throw new Error("the local browser host did not start");
      child.once("error", () => undefined);
      child.unref();
      return { ref: String(child.pid) };
    },
    async stop(ref) {
      const pid = Number(ref);
      if (!Number.isInteger(pid) || pid <= 1) return;
      try {
        kill(pid, "SIGTERM");
      } catch {
        /* already gone */
      }
    },
  };
}

// ── ecs ──────────────────────────────────────────────────────────────────────

/** The two ECS calls used, in the AWS SDK v3 input/output shapes (RunTaskCommandInput / StopTaskCommandInput). */
export interface EcsLike {
  runTask(input: {
    cluster: string;
    taskDefinition: string;
    count: 1;
    launchType?: "FARGATE";
    capacityProviderStrategy?: { capacityProvider: string; weight: number }[];
    networkConfiguration: { awsvpcConfiguration: { subnets: string[]; securityGroups: string[]; assignPublicIp: "DISABLED" } };
    overrides: { containerOverrides: { name: string; environment: { name: string; value: string }[] }[] };
    startedBy: string;
    tags: { key: string; value: string }[];
    propagateTags?: "TASK_DEFINITION";
  }): Promise<{ tasks?: { taskArn?: string }[]; failures?: { reason?: string }[] }>;
  stopTask(input: { cluster: string; task: string; reason: string }): Promise<unknown>;
}

export interface EcsConfig { cluster: string; taskDefinition: string; container: string; subnets: string[]; securityGroups: string[]; capacityProvider?: string }

export function ecsConfig(env: Env = process.env): EcsConfig | null {
  const list = (v: string | undefined) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const c = {
    cluster: env.BROWSER_ECS_CLUSTER ?? "",
    taskDefinition: env.BROWSER_ECS_TASK_DEF ?? "",
    container: env.BROWSER_ECS_CONTAINER ?? "browser-host",
    subnets: list(env.BROWSER_ECS_SUBNETS),
    securityGroups: list(env.BROWSER_ECS_SECURITY_GROUPS),
    ...(env.BROWSER_ECS_CAPACITY_PROVIDER ? { capacityProvider: env.BROWSER_ECS_CAPACITY_PROVIDER } : {}),
  };
  return c.cluster && c.taskDefinition && c.subnets.length && c.securityGroups.length ? c : null;
}

export function ecsLauncher(client: EcsLike, cfg: EcsConfig): Launcher {
  return {
    kind: "ecs",
    async start(o) {
      const r = await client.runTask({
        cluster: cfg.cluster,
        taskDefinition: cfg.taskDefinition,
        count: 1,
        ...(cfg.capacityProvider ? { capacityProviderStrategy: [{ capacityProvider: cfg.capacityProvider, weight: 1 }] } : { launchType: "FARGATE" as const }),
        networkConfiguration: { awsvpcConfiguration: { subnets: cfg.subnets, securityGroups: cfg.securityGroups, assignPublicIp: "DISABLED" } },
        // The ticket rides in the task's environment only: single use, 60 s, hashed in the database.
        overrides: { containerOverrides: [{ name: cfg.container, environment: [
          { name: "HOST_MODE", value: "one_run" }, { name: "RUN_ID", value: o.runId }, { name: "DIAL_URL", value: o.dialUrl }, { name: "START_TICKET", value: o.ticket },
        ] }] },
        startedBy: "finorch-live",
        tags: [{ key: "finorch:task", value: o.taskId }], // the task id, not the user's
        propagateTags: "TASK_DEFINITION",
      });
      const arn = r.tasks?.[0]?.taskArn;
      if (!arn) throw new Error(`RunTask placed no task${r.failures?.[0]?.reason ? ` (${r.failures[0].reason})` : ""}`);
      return { ref: arn };
    },
    async stop(ref, why) {
      try {
        await client.stopTask({ cluster: cfg.cluster, task: ref, reason: why.slice(0, 255) });
      } catch {
        /* already stopped */
      }
    },
  };
}

/**
 * The real ECS client, loaded only when BROWSER_LAUNCHER=ecs. The SDK is not a dependency yet.
 */
// shortcut: @aws-sdk/client-ecs is loaded by name at run time (not in package.json; this build had no registry) — upgrade: add it to apps/web dependencies and import it statically.
export async function awsEcsClient(region: string | undefined): Promise<EcsLike> {
  const name = "@aws-sdk/client-ecs";
  const sdk = (await import(/* webpackIgnore: true */ name)) as {
    ECSClient: new (o: { region?: string }) => { send(c: unknown): Promise<unknown> };
    RunTaskCommand: new (i: unknown) => unknown;
    StopTaskCommand: new (i: unknown) => unknown;
  };
  const c = new sdk.ECSClient(region ? { region } : {});
  return {
    runTask: async (i) => (await c.send(new sdk.RunTaskCommand(i))) as Awaited<ReturnType<EcsLike["runTask"]>>,
    stopTask: (i) => c.send(new sdk.StopTaskCommand(i)),
  };
}

/** The launcher this server is set up for (BROWSER_LAUNCHER), or null. */
export async function launcherFromEnv(env: Env = process.env): Promise<Launcher | null> {
  if (env.BROWSER_LAUNCHER === "local") return localLauncher({ env });
  if (env.BROWSER_LAUNCHER === "ecs") {
    const cfg = ecsConfig(env);
    return cfg ? ecsLauncher(await awsEcsClient(env.AWS_REGION), cfg) : null;
  }
  return null;
}

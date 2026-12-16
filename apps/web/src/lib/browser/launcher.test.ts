// D-cloudrun3: the two launchers. The ecs one is tested ONLY with a mocked client: nothing here calls AWS.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type EcsLike, dialUrlOf, ecsConfig, ecsLauncher, localHostEnv, localLauncher } from "./launcher";

const RUN = "77777777-7777-4777-8777-777777777777";
const TICKET = "s".repeat(43);
const input = { runId: RUN, taskId: "task-1", ticket: TICKET, dialUrl: "wss://app.example.in/api/browser/host" };

test("dial URL: wss from an https app; ws only for a loopback dev app; an explicit override wins", () => {
  assert.equal(dialUrlOf({ APP_URL: "https://app.example.in/x" }), "wss://app.example.in/api/browser/host");
  assert.equal(dialUrlOf({ APP_URL: "http://localhost:3100" }), "ws://localhost:3100/api/browser/host");
  assert.equal(dialUrlOf({ APP_URL: "http://app.example.in" }), null, "plain http to the internet: no");
  assert.equal(dialUrlOf({}), null);
  assert.equal(dialUrlOf({ APP_URL: "https://a.example", BROWSER_DIAL_URL: "ws://host.docker.internal:3100/api/browser/host" }), "ws://host.docker.internal:3100/api/browser/host");
});

test("local launcher: spawns the one-run host with the ticket in its env only, and passes nothing else of the app's env", async () => {
  const calls: { cmd: string; args: string[]; env: Record<string, string | undefined> }[] = [];
  const kills: [number, string][] = [];
  const env = { PATH: "/bin", APP_URL: "http://localhost:3100", EXTENSION_ORIGIN: "chrome-extension://x", APP_DATABASE_URL: "postgres://secret", BETTER_AUTH_SECRET: "nope", ANTHROPIC_API_KEY: "nope" };
  const l = localLauncher({
    env,
    main: "/repo/apps/browser-host/src/main.ts",
    spawn: (cmd, args, o) => (calls.push({ cmd, args, env: o.env }), { pid: 4242, once: () => undefined, unref: () => undefined }) as never,
    kill: (pid, sig) => void kills.push([pid, sig]),
  });
  assert.deepEqual(await l.start(input), { ref: "4242" });
  assert.equal(calls[0]!.args.at(-1), "/repo/apps/browser-host/src/main.ts");
  assert.deepEqual(calls[0]!.env, { PATH: "/bin", APP_URL: "http://localhost:3100", EXTENSION_ORIGIN: "chrome-extension://x", HOST_MODE: "one_run", RUN_ID: RUN, DIAL_URL: input.dialUrl, START_TICKET: TICKET });
  assert.ok(!calls[0]!.args.join(" ").includes(TICKET), "the ticket is never an argument (ps would show it)");
  await l.stop("4242", "ended");
  await l.stop("1", "ended");
  await l.stop("x", "ended");
  assert.deepEqual(kills, [[4242, "SIGTERM"]], "only a real child pid is signalled");
  assert.deepEqual(Object.keys(localHostEnv(input, {})).sort(), ["DIAL_URL", "HOST_MODE", "RUN_ID", "START_TICKET"]);
});

// ecs-launcher-mocked
test("ecs launcher: RunTask with the run's env override on private subnets, the ARN is the ref; StopTask stops it (mocked client)", async () => {
  const cfg = ecsConfig({ BROWSER_ECS_CLUSTER: "c1", BROWSER_ECS_TASK_DEF: "finorch-run:3", BROWSER_ECS_SUBNETS: "subnet-a, subnet-b", BROWSER_ECS_SECURITY_GROUPS: "sg-1" });
  assert.ok(cfg);
  const ran: Parameters<EcsLike["runTask"]>[0][] = [];
  const stopped: Parameters<EcsLike["stopTask"]>[0][] = [];
  const client: EcsLike = {
    runTask: async (i) => (ran.push(i), { tasks: [{ taskArn: "arn:aws:ecs:ap-south-1:000000000000:task/c1/abc" }] }),
    stopTask: async (i) => (stopped.push(i), {}),
  };
  const l = ecsLauncher(client, cfg);
  assert.deepEqual(await l.start(input), { ref: "arn:aws:ecs:ap-south-1:000000000000:task/c1/abc" });
  const r = ran[0]!;
  assert.equal(r.cluster, "c1");
  assert.equal(r.taskDefinition, "finorch-run:3");
  assert.equal(r.launchType, "FARGATE");
  assert.deepEqual(r.networkConfiguration.awsvpcConfiguration, { subnets: ["subnet-a", "subnet-b"], securityGroups: ["sg-1"], assignPublicIp: "DISABLED" });
  assert.deepEqual(r.overrides.containerOverrides[0]!.environment, [
    { name: "HOST_MODE", value: "one_run" }, { name: "RUN_ID", value: RUN }, { name: "DIAL_URL", value: input.dialUrl }, { name: "START_TICKET", value: TICKET },
  ]);
  assert.deepEqual(r.tags, [{ key: "finorch:task", value: "task-1" }], "tags carry the task id, never the user");
  await l.stop("arn:x", "idle_no_viewer");
  assert.deepEqual(stopped, [{ cluster: "c1", task: "arn:x", reason: "idle_no_viewer" }]);
  // No placement: start throws (the supervisor fails the start and offers the extension).
  const none = ecsLauncher({ runTask: async () => ({ failures: [{ reason: "RESOURCE:CPU" }] }), stopTask: async () => ({}) }, cfg);
  await assert.rejects(none.start(input), /RESOURCE:CPU/);
  // A stop of a task that is already gone is fine.
  await ecsLauncher({ runTask: client.runTask, stopTask: async () => { throw new Error("gone"); } }, cfg).stop("arn:y", "ended");
  // A capacity provider (Fargate Spot / the ARM pool) replaces the launch type.
  const cp = ecsLauncher(client, { ...cfg, capacityProvider: "FARGATE_SPOT" });
  await cp.start(input);
  assert.equal(ran[1]!.launchType, undefined);
  assert.deepEqual(ran[1]!.capacityProviderStrategy, [{ capacityProvider: "FARGATE_SPOT", weight: 1 }]);
});

test("ecs config: every part is needed", () => {
  assert.equal(ecsConfig({ BROWSER_ECS_CLUSTER: "c1", BROWSER_ECS_TASK_DEF: "t", BROWSER_ECS_SUBNETS: "s" }), null);
  assert.equal(ecsConfig({}), null);
});

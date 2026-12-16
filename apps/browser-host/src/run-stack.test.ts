// D-cloudrun8: the per-run task's infrastructure, synthesized in memory (offline: no account, no lookup, no image build, no deploy).
import assert from "node:assert/strict";
import { test } from "node:test";

type Res = { Type: string; Properties?: Record<string, unknown> };

test("run stack: ARM64 task for RunTask only (no service), no EFS or volume, no ingress, private ranges denied before web ports", { timeout: 120_000 }, async () => {
  const infra = (await import("../../../infra/src/browser-run-stack.ts")) as unknown as {
    synthRunStack: (p: { appUrl: string; extensionOrigin: string; image: unknown }) => { Resources: Record<string, Res> };
    DENIED_RANGES: readonly string[];
    WARM_POOL: { idle: number; from: string; to: string; timeZone: string; enabled: boolean };
  };
  const { ContainerImage } = (await import("../../../infra/node_modules/aws-cdk-lib/aws-ecs/index.js")) as { ContainerImage: { fromRegistry(n: string): unknown } };
  const t = infra.synthRunStack({ appUrl: "https://app.example.in", extensionOrigin: "chrome-extension://abc", image: ContainerImage.fromRegistry("example.invalid/browser-host:test") });
  const all = Object.values(t.Resources);
  const of = (type: string) => all.filter((r) => r.Type === type);

  assert.equal(of("AWS::ECS::Service").length, 0, "no service: nothing runs until RunTask");
  assert.equal(of("AWS::EFS::FileSystem").length, 0, "no EFS");
  const [td] = of("AWS::ECS::TaskDefinition");
  const p = td!.Properties!;
  assert.deepEqual(p.RuntimePlatform, { CpuArchitecture: "ARM64", OperatingSystemFamily: "LINUX" });
  assert.deepEqual(p.RequiresCompatibilities, ["FARGATE"]);
  assert.equal(p.Volumes, undefined, "no volume: the profile is a temp dir in the task's ephemeral storage");
  const c = (p.ContainerDefinitions as Record<string, unknown>[])[0]!;
  assert.equal(c.PortMappings, undefined, "no port: the host dials home");
  assert.equal(c.Secrets, undefined, "no long-lived secret: the start ticket comes per run");
  const env = Object.fromEntries((c.Environment as { Name: string; Value: string }[]).map((e) => [e.Name, e.Value]));
  assert.equal(env.HOST_MODE, "one_run");
  assert.equal(env.START_TICKET, undefined);

  const [sg] = of("AWS::EC2::SecurityGroup");
  assert.equal(sg!.Properties!.SecurityGroupIngress, undefined, "no ingress rule");
  const egress = (sg!.Properties!.SecurityGroupEgress as { IpProtocol: string; FromPort: number; CidrIp: string }[]).map((e) => `${e.IpProtocol}:${e.FromPort}:${e.CidrIp}`).sort();
  assert.deepEqual(egress, ["tcp:443:0.0.0.0/0", "tcp:53:10.90.0.2/32", "tcp:80:0.0.0.0/0", "udp:53:10.90.0.2/32"]);

  const entries = of("AWS::EC2::NetworkAclEntry").map((e) => e.Properties as { RuleNumber: number; RuleAction: string; CidrBlock: string; Egress?: boolean; Protocol: number; PortRange?: { From: number } });
  for (const cidr of infra.DENIED_RANGES) {
    for (const out of [true, false]) {
      const deny = entries.find((e) => e.CidrBlock === cidr && e.RuleAction === "deny" && !!e.Egress === out);
      assert.ok(deny, `${cidr} denied ${out ? "out" : "in"}`);
      const firstAllow = Math.min(...entries.filter((e) => e.RuleAction === "allow" && e.CidrBlock === "0.0.0.0/0" && !!e.Egress === out).map((e) => e.RuleNumber));
      assert.ok(deny!.RuleNumber < firstAllow, `${cidr}: the deny is checked before any allow to the internet`);
    }
  }
  assert.deepEqual(infra.WARM_POOL, { idle: 1, from: "09:00", to: "21:00", timeZone: "Asia/Kolkata", enabled: false });
});

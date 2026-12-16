/**
 * D-cloudrun8: the FINORCH live browser as ONE short-lived Fargate task per run (apps/browser-host "one run" mode). WRITTEN, NEVER
 * DEPLOYED: do not run `cdk deploy` until the owner says so (it costs money). The older shared host (browser-host-stack.ts) stays
 * for dev until this path is proven.
 *
 * - A task definition for RunTask only: no ECS service, nothing runs until the app starts a task for a run (desired count 0).
 *   ARM64 (Graviton), 1 vCPU / 2 GB, the default 20 GiB ephemeral storage (the profile is a temp dir, deleted at the end of the
 *   run: G7). No EFS, no volume, no secret: the task gets a 60 s single-use start ticket in its environment from RunTask and
 *   dials home over WSS (no inbound port, no ingress rule at all).
 * - Its own small VPC, so a task has no route to the app's databases or any other private address: private subnets behind a NAT
 *   gateway, and a network ACL that DENIES the private and link-local ranges (10/8, 172.16/12, 192.168/16, 100.64/10, 169.254/16)
 *   both ways before it allows web ports out (the VPC's own DNS resolver is allowed first). A security group cannot deny, so the
 *   NACL is the deny; the security group allows only 443 and 80 out. Chrome's own request filter (ssrf.ts) stays as well.
 * - The warm pool (one idle task 09:00 to 21:00 IST) is CONFIG only (WARM_POOL): a warm task cannot take a run before it has a
 *   ticket, so it is not wired yet.
 */
import * as cdk from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecrAssets from "aws-cdk-lib/aws-ecr-assets";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as iam from "aws-cdk-lib/aws-iam";
import * as logs from "aws-cdk-lib/aws-logs";
import type { Construct } from "constructs";
import { fileURLToPath } from "node:url";

/** The run VPC's range: its DNS resolver is the base + 2 (10.90.0.2), the only private address a task may reach. */
export const RUN_VPC_CIDR = "10.90.0.0/16";
export const RUN_VPC_DNS = "10.90.0.2/32";
/** Denied both ways in the run subnets' network ACL (before any allow). */
export const DENIED_RANGES = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "169.254.0.0/16"] as const;

/**
 * Warm pool (config only, not wired: a warm task needs its ticket before it can take a run). One idle task from 09:00 to 21:00 India
 * time on every day; none at night.
 */
// shortcut: warm pool is config only — upgrade: a warm task dials home with a pool ticket, waits for a run to be assigned over the link, and an ECS service with scheduled scaling (min 1 09:00-21:00 Asia/Kolkata) keeps one idle.
export const WARM_POOL = { idle: 1, from: "09:00", to: "21:00", timeZone: "Asia/Kolkata", enabled: false } as const;

export interface BrowserRunStackProps extends cdk.StackProps {
  /** Public app URL (https): the task dials wss://<host>/api/browser/host. */
  appUrl: string;
  extensionOrigin: string;
  /** Tests give an image from a registry (no Docker build at synth); by default the repo's browser-host Dockerfile, built for ARM64. */
  image?: ecs.ContainerImage;
}

export class BrowserRunStack extends cdk.Stack {
  readonly cluster: ecs.Cluster;
  readonly task: ecs.FargateTaskDefinition;
  readonly securityGroup: ec2.SecurityGroup;
  readonly vpc: ec2.Vpc;

  constructor(scope: Construct, id: string, props: BrowserRunStackProps) {
    super(scope, id, props);
    if (!props.appUrl.startsWith("https://")) throw new Error("appUrl must be https");

    this.vpc = new ec2.Vpc(this, "RunVpc", {
      ipAddresses: ec2.IpAddresses.cidr(RUN_VPC_CIDR),
      maxAzs: 2,
      natGateways: 1,
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: "runs", subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 20 },
      ],
    });
    const runSubnets = this.vpc.selectSubnets({ subnetGroupName: "runs" });

    // The deny: private and link-local ranges, both ways, before any allow (rule numbers are checked from the lowest up).
    const acl = new ec2.NetworkAcl(this, "RunAcl", { vpc: this.vpc, subnetSelection: { subnetGroupName: "runs" } });
    let n = 100;
    const dns = ec2.AclCidr.ipv4(RUN_VPC_DNS);
    for (const dir of [ec2.TrafficDirection.EGRESS, ec2.TrafficDirection.INGRESS]) {
      acl.addEntry(`Dns${dir}Udp`, { ruleNumber: 10, cidr: dns, traffic: ec2.AclTraffic.udpPort(53), direction: dir, ruleAction: ec2.Action.ALLOW });
      acl.addEntry(`Dns${dir}Tcp`, { ruleNumber: 11, cidr: dns, traffic: ec2.AclTraffic.tcpPort(53), direction: dir, ruleAction: ec2.Action.ALLOW });
    }
    // Replies from the resolver come back to an ephemeral port of the task.
    acl.addEntry("DnsReplyUdp", { ruleNumber: 12, cidr: dns, traffic: ec2.AclTraffic.udpPortRange(1024, 65535), direction: ec2.TrafficDirection.INGRESS, ruleAction: ec2.Action.ALLOW });
    acl.addEntry("DnsReplyTcp", { ruleNumber: 13, cidr: dns, traffic: ec2.AclTraffic.tcpPortRange(1024, 65535), direction: ec2.TrafficDirection.INGRESS, ruleAction: ec2.Action.ALLOW });
    for (const cidr of DENIED_RANGES) {
      for (const dir of [ec2.TrafficDirection.EGRESS, ec2.TrafficDirection.INGRESS]) {
        acl.addEntry(`Deny${dir}${n}`, { ruleNumber: n, cidr: ec2.AclCidr.ipv4(cidr), traffic: ec2.AclTraffic.allTraffic(), direction: dir, ruleAction: ec2.Action.DENY });
      }
      n++;
    }
    acl.addEntry("WebOut443", { ruleNumber: 200, cidr: ec2.AclCidr.anyIpv4(), traffic: ec2.AclTraffic.tcpPort(443), direction: ec2.TrafficDirection.EGRESS, ruleAction: ec2.Action.ALLOW });
    acl.addEntry("WebOut80", { ruleNumber: 201, cidr: ec2.AclCidr.anyIpv4(), traffic: ec2.AclTraffic.tcpPort(80), direction: ec2.TrafficDirection.EGRESS, ruleAction: ec2.Action.ALLOW });
    // Replies to the task's own connections (the NACL keeps no state); nothing can open a connection TO a task (no listener, no SG ingress).
    acl.addEntry("RepliesIn", { ruleNumber: 210, cidr: ec2.AclCidr.anyIpv4(), traffic: ec2.AclTraffic.tcpPortRange(1024, 65535), direction: ec2.TrafficDirection.INGRESS, ruleAction: ec2.Action.ALLOW });

    this.securityGroup = new ec2.SecurityGroup(this, "RunSg", { vpc: this.vpc, description: "FINORCH live browser (one run per task)", allowAllOutbound: false });
    this.securityGroup.addEgressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), "https: sites, the app's dial-home link, ECR, logs");
    this.securityGroup.addEgressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), "http: sites");
    this.securityGroup.addEgressRule(ec2.Peer.ipv4(RUN_VPC_DNS), ec2.Port.udp(53), "the VPC resolver");
    this.securityGroup.addEgressRule(ec2.Peer.ipv4(RUN_VPC_DNS), ec2.Port.tcp(53), "the VPC resolver");

    this.cluster = new ecs.Cluster(this, "RunCluster", { vpc: this.vpc, enableFargateCapacityProviders: true, containerInsightsV2: ecs.ContainerInsights.DISABLED });

    this.task = new ecs.FargateTaskDefinition(this, "RunTask", {
      cpu: 1024,
      memoryLimitMiB: 2048,
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.ARM64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
      // ephemeralStorageGiB left out: the Fargate default (20 GiB, encrypted by AWS) holds the temp profile and the downloads.
    });
    const image = props.image ?? ecs.ContainerImage.fromDockerImageAsset(new ecrAssets.DockerImageAsset(this, "Image", {
      directory: fileURLToPath(new URL("../..", import.meta.url)),
      file: "apps/browser-host/Dockerfile",
      platform: ecrAssets.Platform.LINUX_ARM64,
      buildArgs: { APP_URL: props.appUrl },
    }));
    const linux = new ecs.LinuxParameters(this, "Linux", { initProcessEnabled: true }); // a reaper as pid 1 (orphaned Chrome helpers)
    // One run per task: the host starts as root only to drop to HOST_UID before it makes or runs anything (setuid, setgid); every
    // other capability goes.
    for (const c of [ecs.Capability.CHOWN, ecs.Capability.DAC_OVERRIDE, ecs.Capability.FOWNER, ecs.Capability.FSETID, ecs.Capability.KILL, ecs.Capability.MKNOD, ecs.Capability.NET_RAW, ecs.Capability.NET_BIND_SERVICE, ecs.Capability.SETFCAP, ecs.Capability.SETPCAP, ecs.Capability.SYS_CHROOT, ecs.Capability.AUDIT_WRITE]) linux.dropCapabilities(c);
    this.task.addContainer("host", {
      containerName: "browser-host",
      image,
      essential: true,
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "browser-run", logRetention: logs.RetentionDays.ONE_MONTH }),
      // RUN_ID, DIAL_URL and START_TICKET come from RunTask's container override (apps/web lib/browser/launcher.ts), per run.
      environment: {
        HOST_MODE: "one_run",
        APP_URL: props.appUrl,
        EXTENSION_ORIGIN: props.extensionOrigin,
        // shortcut: Chrome runs with --no-sandbox in the task, as in the shared host (Fargate gives no SYS_ADMIN / seccomp profile) — upgrade: ECS on EC2 with the sandbox on; here one run per task and its own VPC limit what a renderer escape could reach.
        CHROME_NO_SANDBOX: "1",
        HOST_UID: "1000",
        HOST_GID: "1000",
        // The host's own backstop; the app's wall clock (45 min) stops it first.
        HOST_MAX_MIN: "50",
      },
      linuxParameters: linux,
      ulimits: [{ name: ecs.UlimitName.NPROC, softLimit: 2048, hardLimit: 2048 }],
      stopTimeout: cdk.Duration.seconds(20),
    });

    new cdk.CfnOutput(this, "RunClusterName", { value: this.cluster.clusterName });
    new cdk.CfnOutput(this, "RunTaskDefinition", { value: this.task.taskDefinitionArn });
    new cdk.CfnOutput(this, "RunSubnets", { value: runSubnets.subnetIds.join(",") });
    new cdk.CfnOutput(this, "RunSecurityGroup", { value: this.securityGroup.securityGroupId });
  }

  /** The app's role may start and stop THIS task definition's tasks on THIS cluster, and pass only its two roles. */
  grantLaunch(grantee: iam.IGrantable): void {
    grantee.grantPrincipal.addToPrincipalPolicy(new iam.PolicyStatement({
      actions: ["ecs:RunTask"],
      resources: [this.task.taskDefinitionArn],
      conditions: { ArnEquals: { "ecs:cluster": this.cluster.clusterArn } },
    }));
    grantee.grantPrincipal.addToPrincipalPolicy(new iam.PolicyStatement({
      actions: ["ecs:StopTask"],
      resources: ["*"],
      conditions: { ArnEquals: { "ecs:cluster": this.cluster.clusterArn } },
    }));
    grantee.grantPrincipal.addToPrincipalPolicy(new iam.PolicyStatement({
      actions: ["iam:PassRole"],
      resources: [this.task.taskRole.roleArn, this.task.obtainExecutionRole().roleArn],
    }));
  }
}

/** Synthesize the stack in memory (offline: no account, no lookup, no image build): its CloudFormation template. Tests only. */
export function synthRunStack(props: Omit<BrowserRunStackProps, "env">): Record<string, unknown> {
  const app = new cdk.App();
  const stack = new BrowserRunStack(app, "BrowserRun", props);
  return app.synth().getStackByName(stack.stackName).template as Record<string, unknown>;
}

/**
 * D-srv: the FINORCH browser (server Chrome) on AWS ap-south-1. WRITTEN, NEVER DEPLOYED: do not run `cdk deploy` until the
 * owner says so (it costs money). See infra/README-browser-host.md for the shape and the cost estimate.
 *
 * - ECS Fargate, 1 vCPU / 2 GB task (X86_64), in PRIVATE subnets with no public IP.
 * - An EFS file system for the Chrome profiles (logins persist), encrypted with its own KMS key, one access point per user
 *   is made at run time by the host's directory name (`/profiles/<user>`); here: one access point `/profiles` (root-owned, 711; each profile dir is given to that user's own uid by the launcher).
 * - Egress: ONLY tcp 443 and 80 to the internet (a page may load sites, nothing else). Not deployed: this is the written rule.
 *   Metadata: the task metadata endpoint (169.254.170.2) and the VPC DNS are link-local and not governed by a security group, and
 *   0.0.0.0/0 on 80/443 also covers private addresses INSIDE the VPC. So the real block of private ranges is in Chrome
 *   (apps/browser-host/src/ssrf.ts, every request is checked). Upgrade: AWS Network Firewall or a NAT-side NACL that denies
 *   10/8, 172.16/12, 192.168/16, 169.254/16 on 80/443, and an egress proxy that checks the connected IP.
 * - The control + viewer port (4300) is open only to the app's security group. Chrome's DevTools port is 127.0.0.1 inside the
 *   task and has no listener on the network: there is no rule for it, and no public route.
 */
import * as cdk from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecrAssets from "aws-cdk-lib/aws-ecr-assets";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as efs from "aws-cdk-lib/aws-efs";
import * as kms from "aws-cdk-lib/aws-kms";
import * as logs from "aws-cdk-lib/aws-logs";
import type * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import type { Construct } from "constructs";
import { fileURLToPath } from "node:url";

export const HOST_PORT = 4300;

export interface BrowserHostStackProps extends cdk.StackProps {
  /** The app's VPC (OrcheshStack) and the security group of the app service: the only caller of port 4300. */
  vpc: ec2.IVpc;
  appSecurityGroup: ec2.ISecurityGroup;
  /** Public app URL (https): baked into the extension bundle and used as APP_URL. */
  appUrl: string;
  extensionOrigin: string;
  /** Holds BROWSER_HOST_SECRET (16+ characters), shared with the app service. */
  hostSecret: secretsmanager.ISecret;
}

export class BrowserHostStack extends cdk.Stack {
  readonly hostSecurityGroup: ec2.SecurityGroup;
  readonly serviceName: string;

  constructor(scope: Construct, id: string, props: BrowserHostStackProps) {
    super(scope, id, props);
    if (!props.appUrl.startsWith("https://")) throw new Error("appUrl must be https");

    const key = new kms.Key(this, "ProfileKey", { enableKeyRotation: true, description: "FINORCH browser profiles (EFS)", removalPolicy: cdk.RemovalPolicy.RETAIN });
    this.hostSecurityGroup = new ec2.SecurityGroup(this, "HostSg", { vpc: props.vpc, description: "FINORCH browser host", allowAllOutbound: false });
    // Egress: web ports only. (The EFS mount rule below adds its own port 2049 egress to the file system.)
    this.hostSecurityGroup.addEgressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), "https: sites, ECR, logs, secrets");
    this.hostSecurityGroup.addEgressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), "http: sites");
    this.hostSecurityGroup.addIngressRule(props.appSecurityGroup, ec2.Port.tcp(HOST_PORT), "control and viewer relay from the app only");

    const fs = new efs.FileSystem(this, "Profiles", {
      vpc: props.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      encrypted: true,
      kmsKey: key,
      securityGroup: new ec2.SecurityGroup(this, "EfsSg", { vpc: props.vpc, description: "profiles", allowAllOutbound: false }),
      lifecyclePolicy: efs.LifecyclePolicy.AFTER_30_DAYS,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    fs.connections.allowDefaultPortFrom(this.hostSecurityGroup, "the host task mounts the profiles");
    const ap = fs.addAccessPoint("Profiles", {
      path: "/profiles",
      // No forced POSIX user on the access point: one that forces one uid would make every user's profile dir the same uid (and the launcher's chown fail).
      // The root launcher gives each profile dir to that user's own uid; /profiles itself is root's, mode 711 (traverse only).
      createAcl: { ownerUid: "0", ownerGid: "0", permissions: "711" },
    });

    const cluster = new ecs.Cluster(this, "Cluster", { vpc: props.vpc });
    const task = new ecs.FargateTaskDefinition(this, "Task", { cpu: 1024, memoryLimitMiB: 2048, runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.X86_64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX } });
    task.addVolume({ name: "profiles", efsVolumeConfiguration: { fileSystemId: fs.fileSystemId, transitEncryption: "ENABLED", authorizationConfig: { accessPointId: ap.accessPointId, iam: "ENABLED" } } });
    fs.grantReadWrite(task.taskRole);
    fs.grantRootAccess(task.taskRole); // the launcher runs as root and chowns profile dirs to each user's uid (an access point without a forced POSIX user needs ClientRootAccess)
    key.grantEncryptDecrypt(task.taskRole);

    const image = new ecrAssets.DockerImageAsset(this, "Image", {
      directory: fileURLToPath(new URL("../..", import.meta.url)),
      file: "apps/browser-host/Dockerfile",
      platform: ecrAssets.Platform.LINUX_AMD64,
      buildArgs: { APP_URL: props.appUrl },
    });
    const linux = new ecs.LinuxParameters(this, "Linux", { sharedMemorySize: 512, initProcessEnabled: true }); // a reaper as pid 1 (orphaned Chrome helpers)
    // The root LAUNCHER (src/launcher.ts) starts each user's Chrome under that user's own uid and owns their profile dirs; the host
    // process itself drops to the `node` user (HOST_UID) after start-up and keeps no capability. The task keeps just what the launcher
    // needs and drops the rest of Docker's default set: SETUID, SETGID (start Chrome as the user's uid), CHOWN, DAC_OVERRIDE (open and
    // remove files in a profile / download dir that belongs to that uid), KILL (stop Chrome). FOWNER is not needed (chown to root, chmod,
    // chown to the user). Chrome has none. Upgrade for the launcher's own root: SHORTCUTS 324.
    for (const c of [ecs.Capability.FOWNER, ecs.Capability.FSETID, ecs.Capability.MKNOD, ecs.Capability.NET_RAW, ecs.Capability.NET_BIND_SERVICE, ecs.Capability.SETFCAP, ecs.Capability.SETPCAP, ecs.Capability.SYS_CHROOT, ecs.Capability.AUDIT_WRITE]) linux.dropCapabilities(c);
    const container = task.addContainer("host", {
      image: ecs.ContainerImage.fromDockerImageAsset(image),
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "browser-host", logRetention: logs.RetentionDays.SIX_MONTHS }),
      environment: {
        APP_URL: props.appUrl,
        EXTENSION_ORIGIN: props.extensionOrigin,
        HOST_BIND: "0.0.0.0",
        HOST_PORT: String(HOST_PORT),
        PROFILE_ROOT: "/data/profiles",
        // shortcut: Chrome runs with --no-sandbox here, on purpose — Fargate cannot give the container SYS_ADMIN or a custom seccomp profile, and Chrome's sandbox needs user namespaces. Mitigations: Chrome runs under a uid of its own per user (CHROME_UID_BASE..) without capabilities (only the small root launcher holds SETUID, SETGID, CHOWN, DAC_OVERRIDE, KILL; the host runs as `node`), private subnet, web-only egress, request filter in Chrome. Upgrade: ECS on EC2 with the SYS_ADMIN capability (Docker's default seccomp profile) and the sandbox ON, or one task per user.
        CHROME_NO_SANDBOX: "1",
        HOST_UID: "1000",
        HOST_GID: "1000",
      },
      portMappings: [{ containerPort: HOST_PORT }],
      linuxParameters: linux,
      // RLIMIT_NPROC counts per uid: a fork bomb in one user's Chrome cannot starve the other users' Chromes or the host.
      ulimits: [{ name: ecs.UlimitName.NPROC, softLimit: 2048, hardLimit: 2048 }],
    });
    container.addMountPoints({ containerPath: "/data/profiles", sourceVolume: "profiles", readOnly: false });

    // The secret is a FILE, not an env var of the host container (an env var stays in /proc/<pid>/environ for the life of the
    // process, and the Chrome renderer runs with --no-sandbox here). A short-lived init container gets it from Secrets
    // Manager (its own env, gone when it exits), writes it to an ephemeral volume as root, mode 0400; the host container
    // mounts that volume read-only at /run/secrets and reads BROWSER_HOST_SECRET_FILE (the image's default path).
    // Not deployed: nothing here has been synthesized against a real account.
    task.addVolume({ name: "secret" });
    const init = task.addContainer("secret-init", {
      // TODO(owner): pin this image by digest (busybox@sha256:...). The digest cannot be determined offline (needs the registry); look it up with `docker buildx imagetools inspect` and paste it.
      image: ecs.ContainerImage.fromRegistry("public.ecr.aws/docker/library/busybox:1.37"),
      essential: false,
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "browser-host-secret-init" }),
      secrets: { BROWSER_HOST_SECRET: ecs.Secret.fromSecretsManager(props.hostSecret) },
      command: ["sh", "-c", 'umask 277 && printf %s "$BROWSER_HOST_SECRET" > /secret/browser_host_secret'],
    });
    init.addMountPoints({ containerPath: "/secret", sourceVolume: "secret", readOnly: false });
    container.addMountPoints({ containerPath: "/run/secrets", sourceVolume: "secret", readOnly: true });
    container.addContainerDependencies({ container: init, condition: ecs.ContainerDependencyCondition.SUCCESS });

    const service = new ecs.FargateService(this, "Service", {
      cluster,
      taskDefinition: task,
      desiredCount: 1,
      assignPublicIp: false,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [this.hostSecurityGroup],
      enableExecuteCommand: false,
      circuitBreaker: { rollback: true },
    });
    this.serviceName = service.serviceName;
    new cdk.CfnOutput(this, "HostSecurityGroupId", { value: this.hostSecurityGroup.securityGroupId });
    new cdk.CfnOutput(this, "HostServiceName", { value: service.serviceName });
  }
}

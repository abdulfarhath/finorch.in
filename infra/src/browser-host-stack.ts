/**
 * D-srv: the FINORCH browser (server Chrome) on AWS ap-south-1. WRITTEN, NEVER DEPLOYED: do not run `cdk deploy` until the
 * owner says so (it costs money). See infra/README-browser-host.md for the shape and the cost estimate.
 *
 * - ECS Fargate, 1 vCPU / 2 GB task (X86_64), in PRIVATE subnets with no public IP.
 * - An EFS file system for the Chrome profiles (logins persist), encrypted with its own KMS key, one access point per user
 *   is made at run time by the host's directory name (`/profiles/<user>`); here: one access point `/profiles`, POSIX uid 1000.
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
    this.hostSecurityGroup = new ec2.SecurityGroup(this, "HostSg", { vpc: props.vpc, description: "FINORCH browser host", allowAllOutbound: true });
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
      createAcl: { ownerUid: "1000", ownerGid: "1000", permissions: "700" },
      posixUser: { uid: "1000", gid: "1000" },
    });

    const cluster = new ecs.Cluster(this, "Cluster", { vpc: props.vpc });
    const task = new ecs.FargateTaskDefinition(this, "Task", { cpu: 1024, memoryLimitMiB: 2048, runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.X86_64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX } });
    task.addVolume({ name: "profiles", efsVolumeConfiguration: { fileSystemId: fs.fileSystemId, transitEncryption: "ENABLED", authorizationConfig: { accessPointId: ap.accessPointId, iam: "ENABLED" } } });
    fs.grantReadWrite(task.taskRole);
    key.grantEncryptDecrypt(task.taskRole);

    const image = new ecrAssets.DockerImageAsset(this, "Image", {
      directory: fileURLToPath(new URL("../..", import.meta.url)),
      file: "apps/browser-host/Dockerfile",
      platform: ecrAssets.Platform.LINUX_AMD64,
      buildArgs: { APP_URL: props.appUrl },
    });
    const container = task.addContainer("host", {
      image: ecs.ContainerImage.fromDockerImageAsset(image),
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "browser-host", logRetention: logs.RetentionDays.SIX_MONTHS }),
      environment: { APP_URL: props.appUrl, EXTENSION_ORIGIN: props.extensionOrigin, HOST_BIND: "0.0.0.0", HOST_PORT: String(HOST_PORT), PROFILE_ROOT: "/data/profiles" },
      secrets: { BROWSER_HOST_SECRET: ecs.Secret.fromSecretsManager(props.hostSecret) },
      portMappings: [{ containerPort: HOST_PORT }],
      linuxParameters: new ecs.LinuxParameters(this, "Linux", { sharedMemorySize: 512 }),
    });
    container.addMountPoints({ containerPath: "/data/profiles", sourceVolume: "profiles", readOnly: false });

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

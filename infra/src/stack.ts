/**
 * Orchesh v1 on AWS ap-south-1 (R10: real values stay in India). Written, never deployed by the build (A-04).
 *
 * Shape (docs/02 §1): ALB (HTTPS) -> one Fargate app service (Next.js + WebSocket gateway + jobs, A-13, A-42)
 * -> RDS Postgres 17 (RLS, A-16) + S3 (SSE-KMS) + KMS (data key, signing key) + Secrets Manager + CloudWatch.
 *
 * Network: two AZs. Public subnets hold the ALB and one NAT gateway. The app runs in private subnets with
 * egress: the NAT is there for api.anthropic.com (the AI proxy, user's own key) and the SES API in ap-south-1
 * (auth mails, a few a day). AWS traffic (S3, KMS, Secrets Manager, ECR, CloudWatch Logs) stays on VPC
 * endpoints, so the NAT carries little (docs/13 §1).
 * RDS sits in isolated subnets with no route out.
 *
 * Context values (no lookups, so `cdk synth` needs no AWS calls):
 *   certificateArn   ACM certificate in ap-south-1 for the app domain
 *   appUrl           public app URL, e.g. https://app.example.in (APP_URL and BETTER_AUTH_URL)
 *   extensionOrigin  chrome-extension://<id> of the published extension (EXTENSION_ORIGIN)
 *   mailFrom         optional: plain sender address, e.g. no-reply@example.in (MAIL_FROM). Its SES identity (the
 *                    address or its domain) must be verified by hand in ap-south-1. Empty = no mail is sent.
 *   minExtensionVersion  optional: oldest extension version accepted, e.g. 0.2.0 (MIN_EXTENSION_VERSION). Empty = no check.
 * DNS: point the app domain (CNAME / alias) at the `LoadBalancerDNS` output by hand.
 *
 * First deploy, then once per schema change: run the `MigrateTaskArn` task (`pnpm db:migrate`) in the
 * private subnets with the `ServiceSecurityGroupId` group. It applies migrations as the owner role and sets the
 * orchesh_app and orchesh_jobs passwords from APP_DATABASE_URL / JOBS_DATABASE_URL (generated below).
 */
import { fileURLToPath } from "node:url";
import * as cdk from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecrAssets from "aws-cdk-lib/aws-ecr-assets";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as patterns from "aws-cdk-lib/aws-ecs-patterns";
import * as elbv2 from "aws-cdk-lib/aws-elasticloadbalancingv2";
import * as iam from "aws-cdk-lib/aws-iam";
import * as kms from "aws-cdk-lib/aws-kms";
import * as logs from "aws-cdk-lib/aws-logs";
import * as rds from "aws-cdk-lib/aws-rds";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import type { Construct } from "constructs";

export interface OrcheshStackProps extends cdk.StackProps {
  certificateArn: string;
  appUrl: string;
  extensionOrigin: string;
  mailFrom?: string;
  minExtensionVersion?: string;
}

const PORT = 3000;
const DB_NAME = "orchesh";
const DB_OWNER = "orchesh";
/** CERT-In 2022: ICT logs kept 180 days in India (docs/11 §6, L3). */
const LOG_RETENTION = logs.RetentionDays.SIX_MONTHS;
/** Passwords go into postgres:// URLs, so they are letters and digits only. */
const URL_UNSAFE = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~ ";

export class OrcheshStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: OrcheshStackProps) {
    super(scope, id, props);

    // ---- Network ----
    const vpc = new ec2.Vpc(this, "Vpc", {
      // Fixed AZ names: `maxAzs` would need an AZ lookup against the account at synth time.
      availabilityZones: ["ap-south-1a", "ap-south-1b"],
      natGateways: 1, // only for api.anthropic.com; one NAT keeps cost down (docs/13)
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: "app", subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 24 },
        { name: "db", subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
      gatewayEndpoints: { S3: { service: ec2.GatewayVpcEndpointAwsService.S3 } },
    });
    vpc.addFlowLog("FlowLog", {
      destination: ec2.FlowLogDestination.toCloudWatchLogs(
        new logs.LogGroup(this, "FlowLogs", { retention: LOG_RETENTION, removalPolicy: cdk.RemovalPolicy.RETAIN }),
      ),
    });
    const appSubnets = { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS };
    for (const [name, service] of [
      ["Kms", ec2.InterfaceVpcEndpointAwsService.KMS],
      ["SecretsManager", ec2.InterfaceVpcEndpointAwsService.SECRETS_MANAGER],
      ["EcrApi", ec2.InterfaceVpcEndpointAwsService.ECR],
      ["EcrDocker", ec2.InterfaceVpcEndpointAwsService.ECR_DOCKER],
      ["Logs", ec2.InterfaceVpcEndpointAwsService.CLOUDWATCH_LOGS],
    ] as const) {
      vpc.addInterfaceEndpoint(name, { service, subnets: appSubnets });
    }

    // ---- Keys (A-04, A-11) ----
    // Data key: vault envelope keys (KeyProvider.generateDataKey) and SSE-KMS for S3 and RDS.
    const dataKey = new kms.Key(this, "DataKey", {
      alias: "alias/orchesh-data",
      enableKeyRotation: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    // Skill signatures (R8): ECDSA_SHA_256 in packages/vault KmsKeyProvider. Asymmetric keys cannot auto-rotate.
    const signingKey = new kms.Key(this, "SigningKey", {
      alias: "alias/orchesh-skill-signing",
      keySpec: kms.KeySpec.ECC_NIST_P256,
      keyUsage: kms.KeyUsage.SIGN_VERIFY,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // ---- Blob store (documents, evidence) ----
    const bucket = new s3.Bucket(this, "Blobs", {
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: dataKey,
      bucketKeyEnabled: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      versioned: true,
      // Erasure (DPDP) must not live on in old versions forever; 30 days is the undo window.
      lifecycleRules: [{ noncurrentVersionExpiration: cdk.Duration.days(30) }],
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    // ALB access logs: ALB can only write to SSE-S3 buckets, so this one is separate.
    const accessLogs = new s3.Bucket(this, "AccessLogs", {
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      lifecycleRules: [{ expiration: cdk.Duration.days(180) }],
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // ---- Database ----
    const db = new rds.DatabaseInstance(this, "Db", {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_17_9 }),
      // shortcut: single-AZ t4g.small RDS — upgrade: multiAz: true and a bigger class before the pilot has real clients (docs/13 §1)
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.SMALL),
      multiAz: false,
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      publiclyAccessible: false,
      databaseName: DB_NAME,
      credentials: rds.Credentials.fromGeneratedSecret(DB_OWNER, { excludeCharacters: URL_UNSAFE }),
      storageType: rds.StorageType.GP3,
      allocatedStorage: 20,
      maxAllocatedStorage: 100,
      storageEncrypted: true,
      storageEncryptionKey: dataKey,
      parameterGroup: new rds.ParameterGroup(this, "DbParams", {
        engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_17_9 }),
        parameters: { "rds.force_ssl": "1" },
      }),
      backupRetention: cdk.Duration.days(7),
      copyTagsToSnapshot: true,
      deletionProtection: true,
      removalPolicy: cdk.RemovalPolicy.SNAPSHOT,
      autoMinorVersionUpgrade: true,
      cloudwatchLogsExports: ["postgresql"],
      cloudwatchLogsRetention: LOG_RETENTION,
    });

    // ---- Secrets ----
    const generated = (id: string, length: number) =>
      new secretsmanager.Secret(this, id, {
        generateSecretString: { passwordLength: length, excludePunctuation: true, includeSpace: false },
      });
    const authSecret = generated("BetterAuthSecret", 48);
    const runJwtSecret = generated("RunJwtSecret", 64);
    // Role passwords for orchesh_app / orchesh_jobs; `pnpm db:migrate` sets them on the roles (A-16).
    const appPassword = generated("AppDbPassword", 32);
    const jobsPassword = generated("JobsDbPassword", 32);

    // Full postgres:// URLs, as the app reads them. CloudFormation resolves the password references at deploy
    // time; the template only holds `{{resolve:secretsmanager:...}}`. TLS is verified against the RDS CA bundle
    // baked into the image (NODE_EXTRA_CA_CERTS in the Dockerfile).
    // shortcut: URL secrets are composed once at deploy and not rotated — upgrade: rotation Lambda that rewrites the URL secret and the role password together
    const dbUrl = (id: string, user: string, password: cdk.SecretValue) =>
      new secretsmanager.Secret(this, id, {
        secretStringValue: cdk.SecretValue.unsafePlainText(
          cdk.Fn.join("", [
            `postgres://${user}:`, password.unsafeUnwrap(),
            "@", db.dbInstanceEndpointAddress, ":", db.dbInstanceEndpointPort, `/${DB_NAME}?sslmode=verify-full`,
          ]),
        ),
      });
    const ownerUrl = dbUrl("DatabaseUrl", DB_OWNER, db.secret!.secretValueFromJson("password"));
    const appUrlSecret = dbUrl("AppDatabaseUrl", "orchesh_app", appPassword.secretValue);
    const jobsUrlSecret = dbUrl("JobsDatabaseUrl", "orchesh_jobs", jobsPassword.secretValue);

    // ---- App service ----
    const image = ecs.ContainerImage.fromDockerImageAsset(
      new ecrAssets.DockerImageAsset(this, "Image", {
        directory: fileURLToPath(new URL("../..", import.meta.url)), // repo root Dockerfile
        platform: ecrAssets.Platform.LINUX_AMD64,
      }),
    );
    const runtimePlatform = {
      cpuArchitecture: ecs.CpuArchitecture.X86_64,
      operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
    };
    const appLogs = new logs.LogGroup(this, "AppLogs", { retention: LOG_RETENTION, removalPolicy: cdk.RemovalPolicy.RETAIN });
    const logging = (streamPrefix: string) => ecs.LogDrivers.awsLogs({ logGroup: appLogs, streamPrefix });

    const service = new patterns.ApplicationLoadBalancedFargateService(this, "App", {
      cluster: new ecs.Cluster(this, "Cluster", { vpc }),
      taskSubnets: appSubnets,
      runtimePlatform,
      cpu: 512,
      memoryLimitMiB: 1024,
      // shortcut: one task — the WebSocket socket map is in process memory (A-42), so a second task could not reach a run's socket — upgrade: fan out sendToRun/closeRun over Postgres LISTEN/NOTIFY, then desiredCount: 2 (docs/02 §1)
      desiredCount: 1,
      minHealthyPercent: 100,
      circuitBreaker: { rollback: true },
      healthCheckGracePeriod: cdk.Duration.seconds(120),
      publicLoadBalancer: true,
      protocol: elbv2.ApplicationProtocol.HTTPS,
      certificate: acm.Certificate.fromCertificateArn(this, "Cert", props.certificateArn),
      sslPolicy: elbv2.SslPolicy.RECOMMENDED_TLS,
      redirectHTTP: true,
      // WebSockets sit idle while a human does a gate (OTP, captcha, DSC); ALB closes idle connections.
      idleTimeout: cdk.Duration.seconds(3600),
      enableExecuteCommand: false, // no human shell into prod (docs/11 T12)
      taskImageOptions: {
        image,
        containerName: "web",
        containerPort: PORT,
        logDriver: logging("web"),
        environment: {
          PORT: String(PORT),
          APP_URL: props.appUrl,
          BETTER_AUTH_URL: props.appUrl,
          EXTENSION_ORIGIN: props.extensionOrigin,
          MAIL_FROM: props.mailFrom ?? "",
          MIN_EXTENSION_VERSION: props.minExtensionVersion ?? "",
          SESSION_IDLE_MINUTES: "30",
          KEY_PROVIDER: "kms",
          BLOB_STORE: "s3",
          AWS_REGION: this.region,
          KMS_KEY_ID: dataKey.keyArn,
          KMS_SIGNING_KEY_ID: signingKey.keyArn,
          S3_BUCKET: bucket.bucketName,
          MODEL_SMALL: "claude-haiku-5-5",
          MODEL_LARGE: "claude-sonnet-5-5",
          ORCHESH_GOV_AUTOMATION: "off", // R12: off | fill (lib/gov.ts)
        },
        // Injected by the execution role at start; the task role gets no secrets access.
        // The owner DATABASE_URL is not given to the service: only the migrate task gets it.
        secrets: {
          APP_DATABASE_URL: ecs.Secret.fromSecretsManager(appUrlSecret),
          JOBS_DATABASE_URL: ecs.Secret.fromSecretsManager(jobsUrlSecret),
          BETTER_AUTH_SECRET: ecs.Secret.fromSecretsManager(authSecret),
          RUN_JWT_SECRET: ecs.Secret.fromSecretsManager(runJwtSecret),
        },
      },
    });
    // /login is public, renders without a session and proves Next is up; every other page redirects.
    service.targetGroup.configureHealthCheck({ path: "/login", healthyHttpCodes: "200", interval: cdk.Duration.seconds(30) });
    service.loadBalancer.logAccessLogs(accessLogs);
    service.loadBalancer.setAttribute("routing.http.drop_invalid_header_fields.enabled", "true");

    // Task role, least privilege: vault envelope keys, skill signatures, blob objects, auth mails.
    const taskRole = service.taskDefinition.taskRole;
    dataKey.grantEncryptDecrypt(taskRole);
    signingKey.grant(taskRole, "kms:Sign", "kms:Verify");
    bucket.grantRead(taskRole); // includes s3:List* on the bucket: the retention orphan sweep lists keys (A-58)
    bucket.grantPut(taskRole);
    bucket.grantDelete(taskRole);
    if (props.mailFrom) {
      // SES checks the identity that owns the From address: the address itself or its domain, whichever is verified.
      const identity = (name: string) => this.formatArn({ service: "ses", resource: "identity", resourceName: name });
      taskRole.addToPrincipalPolicy(
        // shortcut: SES API calls leave through the NAT, not a VPC endpoint — upgrade: add the SES interface endpoint in the app subnets
        new iam.PolicyStatement({
          actions: ["ses:SendEmail"],
          resources: [identity(props.mailFrom), identity(props.mailFrom.slice(props.mailFrom.lastIndexOf("@") + 1))],
          conditions: { StringEquals: { "ses:FromAddress": props.mailFrom } },
        }),
      );
    }
    db.connections.allowDefaultPortFrom(service.service, "app service to Postgres");

    // ---- Migrate task (run by hand, see header) ----
    const migrate = new ecs.FargateTaskDefinition(this, "MigrateTask", { cpu: 256, memoryLimitMiB: 512, runtimePlatform });
    migrate.addContainer("migrate", {
      image,
      command: ["pnpm", "db:migrate"],
      logging: logging("migrate"),
      secrets: {
        DATABASE_URL: ecs.Secret.fromSecretsManager(ownerUrl),
        APP_DATABASE_URL: ecs.Secret.fromSecretsManager(appUrlSecret),
        JOBS_DATABASE_URL: ecs.Secret.fromSecretsManager(jobsUrlSecret),
      },
    });

    new cdk.CfnOutput(this, "MigrateTaskArn", { value: migrate.taskDefinitionArn });
    new cdk.CfnOutput(this, "ServiceSecurityGroupId", { value: service.service.connections.securityGroups[0]!.securityGroupId });
    new cdk.CfnOutput(this, "AppSubnetIds", { value: vpc.privateSubnets.map((s) => s.subnetId).join(",") });
  }
}

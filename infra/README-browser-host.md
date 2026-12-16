# FINORCH browser host on AWS (written, not deployed)

`src/browser-host-stack.ts` describes where the server Chrome runs. **Nothing here has been deployed or synthesized against
AWS. Do not run `cdk deploy` until the owner says so.**

```
 user's browser tab (HTTPS)                                  AWS ap-south-1 (Mumbai)
 ┌───────────────┐   wss /api/browser/stream   ┌────────┐   private network, shared secret   ┌─────────────────────────┐
 │ canvas + chat │ ───────────────────────────►│  app   │ ──────────────────────────────────► │ ECS Fargate task        │
 └───────────────┘   (cookie + 60 s token)     │ :3100  │   :4300 (only the app's SG)         │ 1 vCPU / 2 GB, private  │
                                               └────────┘                                     │ browser-host + Chrome   │
                                                                                              │ DevTools: 127.0.0.1 only│
                                                                                              │ /data/profiles ── EFS   │
                                                                                              │   (KMS-encrypted)       │
                                                                                              └─────────────────────────┘
```

| Part | Setting |
|---|---|
| Compute | Fargate, X86_64, 1 vCPU, 2 GB, private subnets, no public IP |
| Profiles | EFS, encrypted with a customer KMS key (rotation on), mounted at `/data/profiles`, TLS to EFS, IAM auth; kept on stack delete |
| Network | Port 4300 open only to the app's security group. Chrome's DevTools port is random and on 127.0.0.1 inside the task: no rule, no listener on the network |
| Secrets | `BROWSER_HOST_SECRET` from Secrets Manager (same value in the app service) |
| Logs | CloudWatch, 6 months (CERT-In, same as the app) |
| Wiring | `app.ts` does not create this stack yet: it needs the app stack's VPC and service security group as props |

## Cost estimate (ESTIMATE ONLY: list prices as remembered for ap-south-1 in 2026, not checked against the AWS price list; verify before relying on it)

| Item | Estimate |
|---|---|
| Fargate 1 vCPU + 2 GB | about US$0.052 per task-hour (about Rs 4.4) |
| Data transfer and logs per active hour | about US$0.003 |
| EFS profile, 1 GB per user | about US$0.30 per user-month |
| **One user, one task, active** | **about US$0.055 per active user-hour (about Rs 4.6)** |
| Two users on one task (the host runs one Chrome per user, about 1 GB each) | about US$0.03 per user-hour |

The stack as written keeps ONE task running all the time (desiredCount 1): about US$38 per month (1 vCPU + 2 GB, 730 h)
even with nobody using it. The cheap version is "start on demand, stop after 15 idle minutes": the host already closes a
user's Chrome after 15 idle minutes, but stopping the task itself needs the app to call ECS `RunTask` / `StopTask`
(set desiredCount 0 and start from the app). That is the next step, not done here.

## One task per run (D-cloudrun8, written, not deployed)

`src/browser-run-stack.ts` is the newer shape: one short-lived Fargate task per run, started by the app with `RunTask` and
stopped with `StopTask` (apps/web `lib/browser/launcher.ts`, `BROWSER_LAUNCHER=ecs`). Nothing in it has been deployed; it was
synthesized only in memory by `apps/browser-host/src/run-stack.test.ts` (no account, no lookup, no image build).

| Part | Setting |
|---|---|
| Compute | Fargate, ARM64 (Graviton), 1 vCPU, 2 GB, the default 20 GiB ephemeral storage; no service (desired count 0) |
| Profile | a temp dir in the task, deleted at the end of the run; no EFS, no volume |
| Start | a 60 s single-use ticket in the task's environment (RunTask override); the host dials `wss://<app>/api/browser/host` |
| Network | its own VPC (10.90.0.0/16) behind one NAT gateway; no ingress at all; the run subnets' NACL denies 10/8, 172.16/12, 192.168/16, 100.64/10, 169.254/16 both ways before web ports 443 and 80 out (the VPC resolver is allowed first) |
| Stop | the app's wall clock (45 min, `BROWSER_RUN_MAX_MIN`), 5 min unwatched while waiting, the run's end; the host's own backstop 50 min |
| Warm pool | config only (`WARM_POOL`: 1 idle task 09:00 to 21:00 Asia/Kolkata), not wired |
| App env | `BROWSER_LAUNCHER=ecs`, `BROWSER_ECS_CLUSTER`, `BROWSER_ECS_TASK_DEF`, `BROWSER_ECS_SUBNETS`, `BROWSER_ECS_SECURITY_GROUPS` (the stack's outputs); the app role needs `grantLaunch`. More than one web process: optional `FINORCH_PROCESS_ID` (stable per process, letters, digits, `.`, `_`, `-`; default a random id per boot), and the processes share one Postgres for LISTEN/NOTIFY (D-cloudrun11) |

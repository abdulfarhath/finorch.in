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

# 13 — Cost model, risks, pilot targets

## 1. Cost model (fill prices from AWS ap-south-1 pricing pages — all CHECK)

| Item | Driver | Formula |
|---|---|---|
| Fargate app | 2 tasks always on | vCPU-h × 730 × 2 + GB-h × 730 × 2 |
| RDS Postgres | Instance + storage (Multi-AZ for pilot?) | instance-h × 730 + GB-month |
| S3 | Evidence + documents GB, requests | GB-month + per-1k requests |
| KMS | Keys + requests (decrypt per field) | key-month × n + per-10k requests |
| Secrets Manager | Secrets | per secret-month |
| CloudWatch | Log GB, 180 days | ingest GB + stored GB-month |
| NAT gateway | Hours + GB | Hidden large item — use VPC endpoints for S3/KMS/Secrets |
| ALB + WAF | Hours + rules + requests | — |
| SES | Emails | per 1k |
| Claude tokens | User pays (BYOK) | Recorded only (R14) |
| Cloud browser | — | Removed in v1 |
| One-time | Legal opinion, pen test, code-signing / store fees | Quotes needed |
| Build | Autonomous Claude Code loop | Claude Code usage for up to 80 sessions |
| People | Owner test + refactor time after the build | — |

| Users | Shape (estimate) |
|---|---|
| 10 | Fixed base dominates (RDS, NAT/endpoints, ALB, Fargate) |
| 100 | Base + small growth in logs and S3 |
| 1,000 | More Fargate tasks; bigger RDS; logs become a top item |

## 2. Risks

| # | Risk | Impact | Action |
|---|---|---|---|
| K1 | Legal opinion negative | High | Flag stays off; Prepare + check; non-govt task |
| K0 | Untested autonomous build has hidden defects | High | `SHORTCUTS.md`, `BUILD_REPORT.md` risks, owner checks in doc 08 §5 |
| K2 | Firm IT blocks extensions | Medium | Enterprise install guide; cloud browser v2 |
| K3 | Static text set lets PII through | High | Value-regex exclusion; ≥ 2 clients; canary in echo text; weekly audit |
| K4 | Portal release breaks steps | Medium | Page signature watch mode; resolver; slider auto-down |
| K5 | Low repeat value of REG-01 | Medium | Measure; pick monthly task next (Q-102) |
| K6 | User trust low | Medium | Review screen, diffs, slider |
| K7 | Solo-maintainer libraries | Medium | Copy small code; R12 |
| K8 | MV3 worker limits | Medium | Server-side state; reconnect (CHECK MV3 limits) |
| K9 | DSC/emSigner conflicts with extension | Medium | Owner check S-F on a real PC |

## 3. Pilot targets

| Measure | Target |
|---|---|
| Cases to ARN (or ready to submit) | 10 |
| Non-gate steps done without human | ≥ 90 % |
| Active human time vs manual baseline (owner measures) | < 50 % |
| Canary hits | 0 |
| Wrong value typed | 0 |
| Gate missed | 0 |
| User trust (1–5) | ≥ 4 |
| Tokens per case | Record; trend down |

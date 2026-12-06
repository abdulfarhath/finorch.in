# 02 — Architecture (v2.0, extension first)

## 1. System

```
 USER'S PC (India)
 +--------------------------------------------------------------+
 | Chrome / Edge                                                 |
 |  +----------------+        +-------------------------------+  |
 |  | Orchesh app    |<------>| Orchesh extension (MV3)       |  |
 |  | chat, queue,   |        |  side panel: steps, gates     |  |
 |  | review, skills |        |  snapshotter: value-blind     |  |
 |  +----------------+        |  executor: fill/click/upload  |  |
 |                            |  gate detector                |  |
 |  portal tab <--------------+  recorder (teach by demo)     |  |
 |  (real login, DSC/emSigner,|  evidence capture (masked)    |  |
 |   user's own IP)           +---------------+---------------+  |
 +--------------------------------------------|------------------+
                                              | WSS, per-run JWT (short)
 ============== AWS ap-south-1 (Mumbai) =======|==================
                                              v
 +--------------------------------------------------------------+
 | ONE APP SERVICE (TypeScript, ECS Fargate, 2 tasks)            |
 |  api | run state machine | resolver | AI proxy | vault (KMS)  |
 |  skills (hash, sign) | legality | evals runner | jobs         |
 +-----------+--------------------------+-----------------------+
             v                          v
      RDS Postgres (RLS)          S3 (SSE-KMS): documents,
      state, cache, vault          evidence, fixtures, eval data
      (ciphertext), audit          KMS · Secrets Manager · CloudWatch
             |
             v  structure + labels + bind names only (R3)
      Claude API (user's own key, via AI proxy)
```

## 2. Parts

| Part | Job | Notes |
|---|---|---|
| App (Next.js) | Chat, queue, review, skills, usage, settings | Same service as API |
| Run state machine | Steps, gates, waits, resume | Postgres rows; waits = `waiting_human` + `resume_at` |
| Resolver | Map step intent → element (cache → rules → AI) | `docs/04` |
| AI proxy | Only path to Claude; key decrypt; caps; canary scan; `ai_usage` | Fail closed |
| Vault | Profile values as KMS ciphertext; decrypt one field at typing time | One module only (D12) |
| Extension | Snapshot, execute, detect gates, record, evidence | Host permissions = allowlisted portal domains only |
| Legality | Site rules, terms watch (weekly hash) | R9 |
| Evals runner | `pnpm evals`: runs the eval sets against the simulator. Built, not run, in the autonomous build. | R15 |

## 3. Typing a value (swap-in)

```
 resolver -> act {op: TYPE, target_id: 13, bind: "client.pan"}
   -> server: check bind allowed by skill fieldmap
   -> vault: decrypt client.pan (KMS) -> send to extension over WSS
      (single message, not logged, TTL 30 s)
   -> extension types into element 13 -> drops value from memory
   -> snapshot: element 13 state = filled, no field error (expect)
```

## 4. Human gate

```
 gate detector (page signature / labels: captcha, OTP, DSC, submit...)
   -> run status waiting_human -> side panel highlights the field
   -> user acts in the real tab -> presses [Continue] in side panel
   -> code verifies page (expected signature) -> next step
 OTP timeout / session expired -> LOGIN gate -> resume at last confirmed step
```

## 5. v1 vs v2

| Part | v1 | v2 |
|---|---|---|
| Extension | ✅ | — |
| Cloud browser via `BrowserProvider` (Steel Mumbai / Cloudflare Browser Run) | ❌ | ✅ unattended, bulk, extension blocked |
| Live view link rules (D-047) | ❌ | ✅ with cloud browser |
| Tier 0 api-anything | ❌ | ✅ |
| Bedrock adapter | ❌ | ✅ |
| Connectors, local runner (Tally) | ❌ | ✅ |
| DSC | ✅ (user's USB + emSigner in own browser) | — |

## 6. Repository layout (pnpm monorepo)

```
 apps/web            Next.js app + API routes
 apps/extension      MV3 extension (side panel, content scripts, worker)
 apps/simulator      Portal simulator (saved page copies + drift scripts)
 packages/shared     enums.ts, zod schemas, message contracts (ext <-> server)
 packages/resolver   resolver + cache + rule matcher (pure TS, unit-tested)
 packages/ai-proxy   Claude client, caps, canary scan, usage
 packages/vault      KeyProvider (local AES / AWS KMS), BlobStore (local / S3)
 packages/snapshot   value-blind snapshotter (runs in extension + tests)
 packages/db         Drizzle schema, migrations, RLS
 prompts/            system prompts + JSON schemas (eval-gated)
 evals/              eval cases + runner config
 infra/              AWS CDK app (written, not deployed)
```

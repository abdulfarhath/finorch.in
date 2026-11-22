# 02 — Architecture

Product name: **Orchesh** (placeholder). Region: AWS **ap-south-1 (Mumbai)**.
Style: tables first, simple English (ASD-STE100). "check" = not verified yet.

Names used everywhere:

| Word | Meaning |
|---|---|
| Orchestrator | The main chat. Talks to the user, routes tasks, runs teach mode, places new sub-agents. |
| Agent | An area of work (e.g. "GST Agent"). A folder of sub-agents. |
| Sub-agent | One task (e.g. "GST › Registration"). At run time it is an isolated AI context that loads ONE signed skill. |
| Skill | The signed package on disk behind a sub-agent (SKILL.md + JSON files). |
| Run | One execution of a sub-agent (or of the orchestrator in teach mode). |
| Checkpoint / Your turn | A step that only the human does (login, captcha, OTP, Aadhaar, GSK, DSC, EVC, pay, submit). |
| Teach mode | The orchestrator learns a new task with the user and builds a new sub-agent. |
| Template | A pre-built UI card. AI returns JSON `{t, data}`; the app renders it. |

---

## 1. Logical architecture (8 parts)

```
 USER'S PC
 ┌──────────────────────────────────────────────────────────────────┐
 │ BROWSER: Side nav (Agents ▾ sub-agents) · ORCHESTRATOR chat ·     │
 │          Right panel (Your turn, Running, Recent) · Run screen    │
 │ LOCAL RUNNER (v2, optional): Tally (XML :9000) · DSC + emSigner   │
 └───────────────┬──────────────────────────────────┬───────────────┘
                 │ HTTPS + MFA                      │ outbound-only WSS
════════════════╪══════════ AWS MUMBAI (ap-south-1) ╪══════════════════
                 ▼                                  │
 ┌──────────────────────────────────────────────┐   │
 │ 1. WEB APP (Next.js)                          │   │
 │  login (1 role) · RLS by user_id              │   │
 │  TEMPLATE RENDERER ◄── JSON {t:"…", data}     │   │
 │  Settings: API keys · limits · connections    │   │
 └───────────────┬──────────────────────────────┘   │
                 ▼                                  │
 ┌──────────────────────────────────────────────┐   │
 │ 2. ORCHESTRATOR                               │   │
 │  ├ Router: keywords/examples → small AI       │   │
 │  ├ Teach mode: learn → build sub-agent        │   │
 │  ├ Placement: suggest agent for new sub-agent │   │
 │  └ Replies = template JSON only               │   │
 └───────────────┬──────────────────────────────┘   │
                 ▼  starts a RUN (own context)      │
 ┌──────────────────────────────────────────────┐   │
 │ 3. RUN ENGINE                                 │   │
 │  Agent ──► Sub-agent (loads 1 signed skill)   │   │
 │  ├ Rule check: allow / your turn / stop       │   │
 │  ├ Step router: API → replay → AI → you       │   │
 │  ├ Durable waits (DBOS): OTP, review, GSK     │   │
 │  └ Logs: run_steps · ai_usage · audit chain   │   │
 └──┬──────────┬───────────┬──────────┬─────────┘   │
    ▼          ▼           ▼          ▼             │
 ┌───────┐ ┌────────┐ ┌──────────┐ ┌──────────┐     │
 │4.DATA │ │5.BROWSER│ │6.CONNECT-│ │7.AI PROXY│     │
 │ HUB   │ │ Steel   │ │ ORS (MCP │ │ user key │     │
 │normal-│ │ pool    │ │ gateway) │ │ or       │     │
 │ise ·  │ │Playwright│ │ ├ M365/SP│ │ Bedrock  │     │
 │token- │ │ swap    │ │ ├ Zoho   │ │ tokens   │     │
 │ise ·  │ │ back at │ │ ├ Drive  │ │ only     │     │
 │vault  │ │ typing  │ │ └ Tally ◄┼─┼──────────┼─────┘
 │       │ │ mask    │ └──────────┘ └────┬─────┘
 └───┬───┘ └───┬─────┘                   │
     ▼         ▼                         │
 ┌──────────────────────────────────────────────┐
 │ 8. STORAGE (encrypted · per user · dated)     │
 │  Postgres: agents · sub-agents · skills ·     │
 │   runs · ai_usage · rules · client profiles · │
 │   token vault (KMS) · audit (hash + S3 lock)  │
 │  S3: documents · masked screenshots · traces  │
 │  Secrets Manager: API keys · OAuth tokens     │
 └──────────────────────────────────────────────┘
═════════════════════════════════════════╪════════════════════════════
                                          ▼
                     ANTHROPIC API (user's key)  |  BEDROCK in. profile
                     sees «tokens» and field names only
```

### 1.1 Component responsibilities

| # | Part | Owns | Does NOT do |
|---|---|---|---|
| 1 | Web app | Screens, template rendering, settings, auth, RLS session | Business logic of runs |
| 2 | Orchestrator | User conversation, routing, teach mode, sub-agent placement, run summaries | Portal work (it starts runs) |
| 3 | Run engine | Executes sub-agents, rule check, step router, durable waits, logs | Storing real PII in AI context |
| 4 | Data hub | Client profiles, normalisation, validation, conflicts, tokenisation, vault | Talking to AI |
| 5 | Browser | Steel sessions, Playwright actions, recipe replay, swap-back, masking, evidence | Deciding legality |
| 6 | Connectors | MCP gateway to SharePoint/Outlook, Zoho, Drive, Tally (read-only in v1 of connectors) | Writing to source systems |
| 7 | AI proxy | Picks user's key or Bedrock, sends tokens-only prompts, logs `ai_usage`, spend limits | Holding keys outside KMS |
| 8 | Storage | Postgres, S3, KMS, Secrets Manager, retention jobs | — |

---

## 2. Technical architecture (with open-source usage)

Labels: **[L]** pinned library · **[C]** copied code · **[S]** self-hosted service · **[B]** our own build (repo used only as reference) · **[M]** managed AWS service.

```
 USER'S PC
 ┌──────────────────────────────────────────────────────────────────┐
 │ Browser                                                          │
 │  Next.js 16 / React 19 [L]  ·  assistant-ui [L] (chat)            │
 │  Template renderer [B] ◄─ JSON schemas (zod) [L]                  │
 │  Live view: Steel viewer (iframe) [S]                             │
 │ Local runner (v2) [B ref: chrome-devtools-mcp, Tauri]             │
 │  ├ Tally MCP [C ref: dhananjay1405/tally-mcp-server]              │
 │  └ DSC hand-off (emSigner, human)                                 │
 └──────────┬───────────────────────────────────────┬────────────────┘
            │ HTTPS · WAF [M]                        │ WSS outbound
════════════╪═════════ AWS ap-south-1 (VPC) ════════╪════════════════
            ▼                                        │
 ┌──────────────────────────────────────────────┐    │
 │ APP SERVICE  (ECS Fargate [M], TypeScript)   │    │
 │  ┌──────────────────────────────────────┐    │    │
 │  │ Auth: better-auth [L] + MFA          │    │    │
 │  │ API routes · RLS via Drizzle [L]     │    │    │
 │  │ ORCHESTRATOR [B]                      │    │    │
 │  │  router: keyword + pgvector(v2) + AI │    │    │
 │  │  teach mode [B ref: skill-creator,   │    │    │
 │  │             Paperclip]               │    │    │
 │  │ RUN ENGINE [B]                        │    │    │
 │  │  durable steps: DBOS Transact [L]    │    │    │
 │  │  agent loop: Anthropic TS SDK [L]    │    │    │
 │  │   (+ Bedrock adapter [L])            │    │    │
 │  │  skills: SKILL.md format [C]         │    │    │
 │  │  rule check: JSON rules [B]          │    │    │
 │  │  signing: AWS KMS [M]                │    │    │
 │  │ DATA HUB [B]                          │    │    │
 │  │  validators: stdnum-js [L] + own [C] │    │    │
 │  │  token vault: Postgres + KMS [B]     │    │    │
 │  │ AI PROXY [B] → logs ai_usage         │    │    │
 │  └──────────────────────────────────────┘    │    │
 └───┬───────────────┬──────────────┬───────────┘    │
     ▼               ▼              ▼                │
 ┌─────────────┐ ┌────────────┐ ┌──────────────────┐ │
 │ BROWSER POOL│ │ PII SIDECAR│ │ MCP GATEWAY (v2) │ │
 │ Steel [S]   │ │ Presidio[S]│ │ mcphub [S]       │ │
 │ (ECS/EC2)   │ │ + India    │ │  ├ M365/SharePoint│ │
 │ Playwright  │ │ rules [B]  │ │  │ Softeria ms-365│ │
 │  [L]        │ │ (Python)   │ │  │ -mcp-server [L]│ │
 │ recipe      │ └────────────┘ │  ├ Zoho [L/C]     │ │
 │ player [B   │                │  ├ Drive [L]      │ │
 │ ref:Stage-  │                │  └ Tally ◄────────┼─┘
 │ hand v3]    │                │ MCP TS SDK [L]   │
 │ egress      │                └──────────────────┘
 │ allowlist   │
 └──────┬──────┘
        ▼
 ┌──────────────────────────────────────────────────┐
 │ DATA (all [M])                                    │
 │  RDS Postgres (+pgvector v2) · S3 + Object Lock · │
 │  KMS · Secrets Manager · CloudWatch (OTel [L]) ·  │
 │  SES (email) · EventBridge (retention jobs)       │
 └──────────────────────────────────────────────────┘
═══════════════════════════════╪════════════════════════════════════
                               ▼
               Anthropic API (user key)  |  Bedrock in. profile

 CI (GitHub Actions): promptfoo [L] · OSV-Scanner · gitleaks ·
 Semgrep · Trivy (pinned digest) · Checkov · licence scan · canary PII test
```

### 2.1 One request through the system

```
 browser ─► Next.js API ─► orchestrator ─► router (DB match → AI if needed)
   ▲                                          │
   │ template JSON                            ▼
   │                                    run engine (DBOS workflow)
   │                                          │
   │        ┌──────────────┬──────────────────┼──────────────┐
   │        ▼              ▼                  ▼              ▼
   │   data hub        MCP gateway       AI proxy        Steel pool
   │   (profile,       (Zoho, SP,        (Anthropic      (Playwright
   │    tokens)         Tally)            or Bedrock)     fills portal)
   │        └──────────────┴──────────────────┴──────────────┘
   │                                          │
   └──────────── run_steps · ai_usage · audit · S3 evidence
```

---

## 3. Orchestrator

### 3.1 Routing

```
 user message
     │
     ▼
 1. KEYWORD + EXAMPLE MATCH  (Postgres, 0 tokens)
    subagents.keywords[], subagents.examples[] , trigram/ILIKE
    v2: pgvector similarity on examples
     │ confident (score ≥ threshold)?
     ├── yes ─► candidate list
     └── no  ─► 2. SMALL AI CALL (Haiku-class model, short prompt:
                   message + list of sub-agent names/descriptions)
                   returns JSON {match: id|null, confidence}
     ▼
 3. DECIDE
    match found + sub-agent signed      → template agent_suggest   [Run here][Open agent]
    agent found, no sub-agent           → template teach
    nothing found                       → template agent_create / teach
    several fit                         → template subagent_pick
```

| Rule | Detail |
|---|---|
| Cheap first | Most routing must cost 0 tokens. Log `ai_usage.purpose = 'route'` when AI is used. |
| No guessing | Below threshold, ask with `subagent_pick` instead of choosing. |
| Facts from DB | Last run, average tokens, status come from DB, not AI. |

### 3.2 Run context isolation

```
 ORCHESTRATOR CHAT (long-lived)                 RUN (short-lived, own context)
 ┌──────────────────────────────┐               ┌─────────────────────────────┐
 │ messages: user + template    │  start run    │ sub-agent context:          │
 │ cards only                   │ ────────────► │  - 1 skill (SKILL.md + JSON)│
 │                              │               │  - field names + «tokens»   │
 │ keeps per run:               │ ◄──────────── │  - filtered page snapshots  │
 │  {run_id, status, summary,   │  result card  │  - tool + domain allowlist  │
 │   tokens, links}             │               │ ends → context discarded    │
 └──────────────────────────────┘               └─────────────────────────────┘
```

| Rule | Detail |
|---|---|
| Orchestrator never holds page content | Only run summary cards. Keeps chat tokens low. |
| Parallel runs | Each run is its own card, own live view, own checkpoints. |
| Context reset | A run context is never reused across runs. |

### 3.3 Teach mode and placement

```
 no sub-agent ─► [teach card] "Tell steps · Show me · Upload guide"
     ▼
 orchestrator runs a TEACH RUN with the user (live view, checkpoints)
 every action recorded: selector, a11y name, field, value-binding, method
     ▼
 success? ── no ─► [error card] [Try again] [Edit steps]
     ▼ yes
 SKILL WRITER (AI, tokens only) drafts SKILL.md + recipe + fieldmap + gates + rules + tests
     ▼
 PLACEMENT: score existing agents by (domains, keywords, step names)
     ▼
 [save_subagent card]  Put under: ◉ best agent ○ other ○ new agent
     ▼ user approves
 manifest → KMS sign → subagent row status = 'active'
```

---

## 4. Run engine

### 4.1 Sub-agent execution model

| Property | Value |
|---|---|
| Context | New, isolated AI context per sub-agent per run |
| Loads | Exactly ONE skill version (manifest signature verified before load) |
| Tools | Only tools listed in the skill (`SKILL.md` front matter `tools:`) |
| Domains | Only domains listed in `rules.json.domains`. Browser egress allowlist enforces it. |
| Data | Field names + «tokens». Never real PII, passwords, OTPs. |
| Ends | When the last step is done, on stop, or on fatal error. Context is discarded. |

### 4.2 Per-step loop

```
 for each step in recipe:
   ┌─────────────────────────────────────────────────────────────┐
   │ RULE CHECK                                                  │
   │  saved rule (domain, action) exists → use verdict           │
   │  no rule → AI proposes verdict + reason + source            │
   │     allow  → ask user ONCE [rule_confirm] → save rule       │
   │     human  → checkpoint (no confirm needed)                 │
   │     stop   → end run                                        │
   │  hard list (always human): LOGIN CAPTCHA OTP AADHAAR GSK    │
   │                            DSC EVC PAYMENT SUBMIT           │
   │  unsure → human                                             │
   ├─────────────────────────────────────────────────────────────┤
   │ STEP ROUTER                                                 │
   │  1 API/MCP available?            → call API                 │
   │  2 recorded action + page matches → REPLAY (0 tokens)       │
   │  3 needs judgement / page changed → AI (filtered snapshot)  │
   │  4 checkpoint                     → YOUR TURN (DBOS wait)    │
   ├─────────────────────────────────────────────────────────────┤
   │ LOG: run_steps(method, verdict, reason, result),            │
   │      ai_usage (if AI), gate_events (if checkpoint), audit   │
   └─────────────────────────────────────────────────────────────┘
```

### 4.3 Replay engine + AI repair

```
 REPLAY step N
   locate element by: 1 data-testid/id  2 a11y role+name  3 recorded CSS
   assert expected page signature (url pattern + title + key labels)
        │ ok                         │ not found / signature mismatch
        ▼                            ▼
   do action                   AI REPAIR
                               input: filtered a11y snapshot + step intent
                               output: new locator (JSON)
                               verify: element exists + label matches intent
                                   │ ok                 │ fail
                                   ▼                    ▼
                          continue this run       YOUR TURN (do it by hand)
                          store PROPOSED skill    record the human action
                          version (draft)               │
                                   └─────────┬──────────┘
                                             ▼
                          after run: [save_subagent / approve new version]
                          new version = new manifest = new KMS signature
                          un-approved version is NEVER used for replay
```

### 4.4 Durable waits (DBOS)

| Wait | Started by | Ends when | Timeout / reminders |
|---|---|---|---|
| Login / captcha / OTP | Checkpoint | User clicks "Continue" in live view | 15 min (portal session); then run pauses |
| Review before submit | `field_review` card | User confirms | No timeout; reminder after 24 h |
| Rule confirm | `rule_confirm` card | Yes / No | Run waits; reminder after 24 h |
| Aadhaar OTP link | Portal after Part B | User confirms done | Within 15-day clock |
| GSK biometric visit | Portal after Part B | User marks visited | **15-day clock**; reminders day 1, 7, 12, 14 (EventBridge → SES/in-app) |
| DSC / EVC sign | Checkpoint | User uploads ARN or confirms | 15-day clock |

```
 DBOS workflow (Postgres-backed)
   step A ──► step B ──► recv("gate:<run>:<gate>", timeout) ──► step C
                              ▲
   web app POST /runs/:id/gates/:gate/continue ── DBOS.send(...)
   worker crash → DBOS resumes at the same step (spike S4)
```

---

## 5. AI proxy

```
 caller (orchestrator / sub-agent / skill writer)
     │  {purpose, model_hint, messages(tokens only), tools}
     ▼
 AI PROXY
  1 load user settings: adapter, default model, monthly limit
  2 check spend: month tokens/$ ≥ limit? → block + [error card]
  3 PRE-SEND SCAN: canary + regex (PAN, Aadhaar, GSTIN, IFSC, phone, email)
       hit → block request, alert, log incident (fail closed)
  4 adapter:
     a) Anthropic: decrypt user key (KMS envelope) in memory → call
     b) Bedrock: IAM role → in.<model> inference profile (Mumbai/Hyderabad)
  5 log ai_usage: input, output, cache_read, cache_write, model, adapter,
     purpose, user_id, run_id, step_no, latency
     ▼
 response → caller
```

| Rule | Detail |
|---|---|
| Key never leaves proxy | Decrypted only in proxy memory; never logged, never sent to browser. |
| Two adapters | User's Anthropic key (default), Bedrock `in.` profile (option; only some models — check spike S5). |
| Spend limit | Per user per month; alert at 80 %. |
| Spare key | If main key fails (401/429), use spare key if user saved one. |
| No gateway library | No LiteLLM etc. Own small proxy. |

---

## 6. Skill package format

```
 skills/<agent-slug>/<subagent-slug>/v<N>/
 ├── SKILL.md          instructions (agentskills format) + front matter
 ├── recipe.json       ordered steps with locators and expected page signature
 ├── fieldmap.json     portal field ◄── profile field / document
 ├── bindings.json     where profile fields come from (connectors)
 ├── gates.json        checkpoints and who acts
 ├── rules.json        domains, allowed actions, legal notes + sources
 ├── tests.json        dry-run checks on saved page copies
 └── manifest.json     sha256 of every file + KMS signature
```

### 6.1 SKILL.md (example)

```markdown
---
name: gst-registration
agent: gst
version: 3
description: Fill GST REG-01 Part A and Part B for a new taxpayer. Stops before submit.
tools: [browser.replay, browser.fill, browser.upload, datahub.read, ui.card]
domains: [reg.gst.gov.in, services.gst.gov.in]
checkpoints: [LOGIN, CAPTCHA, OTP, SUBMIT, AADHAAR, GSK, DSC, EVC]
---
# GST Registration (REG-01)
1. Open the new registration page. User solves captcha and OTP (Part A).
2. Fill Part B tabs from the client profile using fieldmap.json.
3. Upload documents listed in fieldmap.json.
4. Show field_review card. Never press Submit.
5. After user submits, track Aadhaar / GSK within 15 days.
Never: solve captcha, enter OTP, sign, pay, submit, store passwords.
```

### 6.2 recipe.json (excerpt)

```json
{
  "skill": "gst-registration", "version": 3,
  "steps": [
    { "n": 1, "intent": "open new registration", "action": "goto",
      "url": "https://reg.gst.gov.in/registration/", "expect": { "title": "Registration" } },
    { "n": 2, "intent": "select taxpayer type", "action": "select",
      "locator": { "role": "combobox", "name": "I am a" }, "value": "Taxpayer" },
    { "n": 3, "intent": "type legal name", "action": "fill",
      "locator": { "role": "textbox", "name": "Legal Name of the Business" },
      "bind": "client.legal_name" },
    { "n": 4, "intent": "type PAN", "action": "fill",
      "locator": { "role": "textbox", "name": "Permanent Account Number (PAN)" },
      "bind": "client.pan" },
    { "n": 5, "intent": "captcha + OTP", "action": "checkpoint", "gate": "CAPTCHA" }
  ]
}
```

### 6.3 fieldmap.json (excerpt)

```json
{
  "fields": [
    { "portal": "Legal Name of the Business", "from": "client.legal_name", "pii": false },
    { "portal": "Permanent Account Number (PAN)", "from": "client.pan", "pii": "PAN" },
    { "portal": "Principal Place of Business", "from": "client.address.principal", "pii": "ADDRESS" },
    { "portal": "Upload PAN card", "from": "docs.pan_card", "type": "file" }
  ]
}
```

### 6.4 bindings.json (excerpt)

```json
{
  "client.legal_name": ["zoho_books.contact.company_name", "tally.ledger.name"],
  "client.pan":        ["zoho_books.contact.pan", "manual"],
  "docs.pan_card":     ["sharepoint:/Clients/{client}/KYC/PAN*.pdf", "upload"]
}
```

### 6.5 gates.json, rules.json, tests.json, manifest.json (excerpts)

```json
{ "gates": [
  { "id": "LOGIN",   "who": "human", "trace": "off" },
  { "id": "CAPTCHA", "who": "human", "trace": "off" },
  { "id": "OTP",     "who": "human", "trace": "off" },
  { "id": "SUBMIT",  "who": "human", "before": "field_review" },
  { "id": "GSK",     "who": "human", "deadline_days": 15 }
]}
```

```json
{ "domains": ["reg.gst.gov.in", "services.gst.gov.in"],
  "actions": { "fill": "allow", "upload": "allow", "submit": "human", "pay": "human" },
  "legal": [{ "note": "Scraping prohibited by GST portal terms", "source": "gst.gov.in terms", "checked": "2026-11-17" }],
  "replay_on_live_portal": "blocked_until_legal_opinion" }
```

```json
{ "tests": [
  { "name": "fills Part B page 1", "page_copy": "tests/pages/partb-1.html",
    "profile": "tests/fixtures/canary-client.json",
    "expect": { "filled": ["Legal Name of the Business"], "ai_calls": 0, "canary_in_ai": 0 } }
]}
```

```json
{ "skill": "gst-registration", "version": 3,
  "files": { "SKILL.md": "sha256:…", "recipe.json": "sha256:…", "fieldmap.json": "sha256:…" },
  "signed_by": "kms:alias/appname-skill-signing", "algo": "ECDSA_SHA_256",
  "signature": "base64…", "approved_by": "user_id", "approved_at": "2026-11-20T10:00:00Z" }
```

| Rule | Detail |
|---|---|
| Verify before load | Run engine recomputes hashes and verifies KMS signature. Fail → STOP. |
| Any change = new version | Repairs, edits and user uploads all create a new draft version. |
| User-written skills | Same scan (secrets, banned actions, domains) and same signing as AI-written skills. |

---

## 7. Deployment topology (AWS ap-south-1)

```
 Internet
    │
    ▼
 Route 53 ─► CloudFront + WAF ─► ALB (public subnets)
                                   │
 ┌──────────────────────── VPC (2 AZ) ───────────────────────────┐
 │ PRIVATE APP SUBNETS                                            │
 │  ECS Fargate: web+api (Next.js) · workers (DBOS runs)          │
 │  ECS Fargate: presidio sidecar (Python)                        │
 │  ECS (Fargate or EC2): steel-browser pool, 1 task per run      │
 │     egress → NAT (fixed Elastic IPs) → allowlist (portal, proxy)│
 │  ECS: mcphub gateway (v2)                                      │
 │ PRIVATE DATA SUBNETS                                           │
 │  RDS Postgres (Multi-AZ, encrypted, KMS CMK)                   │
 │ VPC ENDPOINTS: S3, KMS, Secrets Manager, CloudWatch, Bedrock   │
 └────────────────────────────────────────────────────────────────┘
 S3: documents · evidence (Object Lock for audit heads) · traces
 KMS: data key, vault key, skill-signing key (asymmetric), secrets key
 Secrets Manager: OAuth tokens (per user) · service secrets
 CloudWatch Logs (180 days, Mumbai) · OTel traces · alarms
 SES (email) · EventBridge Scheduler (reminders, retention jobs)
 NTP: sync with NIC/ time source (CERT-In) — check config
```

| Item | Choice |
|---|---|
| IaC | AWS CDK (TypeScript) or Terraform — pick in Phase 0 |
| CI/CD | GitHub Actions → ECR → ECS; OIDC to AWS, no long-lived keys |
| Environments | dev, staging, prod (separate AWS accounts preferred) |
| Fixed egress IPs | Small pool of Elastic IPs for portal sessions (rate-limited) |

---

## 8. Repository layout (pnpm monorepo)

```
 appname/
 ├── apps/
 │   └── web/                 Next.js app: UI, API routes, template renderer
 ├── packages/
 │   ├── orchestrator/        routing, teach mode, placement, run summaries
 │   ├── run-engine/          DBOS workflows, step router, rule check, gates
 │   ├── recipe-player/       Playwright replay, locator strategy, AI repair
 │   ├── data-hub/            profiles, normalise, validate, conflicts, vault
 │   ├── ai-proxy/            adapters (anthropic, bedrock), usage, limits, pre-send scan
 │   ├── skills-sdk/          skill package schema, loader, verify, sign, scan
 │   ├── templates/           zod schemas + React components for 17 cards
 │   ├── connectors/          MCP clients + bindings (v2)
 │   ├── db/                  Drizzle schema, migrations, RLS SQL
 │   └── shared/              types, logger (OTel), errors, config
 ├── services/
 │   ├── presidio/            Python sidecar + India recognizers
 │   └── steel/               steel-browser image config, egress rules
 ├── skills/                  built-in example skills (signed in CI)
 ├── tests/
 │   ├── pages/               saved portal page copies (no real PII)
 │   ├── fixtures/            canary clients
 │   └── e2e/                 Playwright end-to-end
 ├── infra/                   CDK or Terraform
 └── .github/workflows/       CI security pipeline
```

---

## 8b. Execution tiers

Tier 0 API call (v2) → Tier 1 recipe replay → Tier 2 AI repair (jev pattern) → H human checkpoint. Full detail: `docs/15-execution-tiers.md`.

---

## 9. v1 vs v2

| Part | v1 (pilot: GST REG-01) | v2 |
|---|---|---|
| Web app, orchestrator, templates | ✅ | — |
| Run engine, DBOS waits, rule check | ✅ | Cedar rules engine (option) |
| Recipe player + AI repair | ✅ | — |
| Data hub: manual entry + uploads | ✅ | Connectors fill profiles |
| Steel pool + live view | ✅ | — |
| Browser adapter (`BrowserProvider`) | ✅ Steel | Cloudflare Browser Run option |
| AI step loop (jev pattern, `BLOCKED` op) | ✅ | — |
| Tier 0 api-anything (read-only) | ❌ | ✅ |
| Presidio sidecar | ✅ | — |
| AI proxy (both adapters) | ✅ (Bedrock after spike S5) | — |
| MCP gateway + SharePoint/Zoho/Drive | ❌ | ✅ |
| Local runner (Tally, DSC hand-off) | ❌ (manual DSC/EVC) | ✅ |
| pgvector routing | ❌ (keywords) | ✅ |
| Langfuse tracing UI | ❌ (CloudWatch + run_steps) | option |
| Teams (`org_id` used) | ❌ (column exists) | ✅ |

---

## 10. Gates before features go live

| Gate | Blocks |
|---|---|
| Legal opinion received (Phase 0 exit gate) | Live-portal replay on GST (R11). If late, pilot measures "ready to submit". |
| Spikes S1–S6 pass | Phase 1 start |
| Canary PII test = 0 hits | Any real client data |
| Skill signature valid | Any replay |
| Spike S5 (Bedrock `in.` models) | Offering Bedrock adapter |

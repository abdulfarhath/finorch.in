# 03 — Data Flow

Style: tables first, simple English (ASD-STE100). "check" = not verified yet.
Connectors (SharePoint, Zoho, Drive, Tally) are **v2**. In v1 the profile is filled by manual entry and uploads, and the rest of the flow is the same.

---

## 1. Sources → data hub → sub-agent → portal

```
 SOURCES                   CONNECTORS              DATA HUB (Mumbai)
 ───────                   ──────────              ─────────────────
 SharePoint ─ OAuth ──► M365 MCP ──┐
  (PAN card, deed,       read-only │
   photos, MOA)                    │
                                   │
 Zoho Books ─ OAuth ──► Zoho MCP ──┼──► ┌──────────────────────────┐
  (name, address,       read-only  │    │ 1 FETCH  (per client)     │
   bank, contacts)                 │    │ 2 NORMALISE → one schema  │
                                   │    │   client.legal_name       │
 Tally ── tunnel ──► Tally MCP ────┘    │   client.pan              │
  (on user PC)       read-only          │   client.address{...}     │
  (ledgers,                             │   client.bank{...}        │
   promoters)                           │   docs.pan_card (S3 key)  │
                                        │ 3 VALIDATE  PAN/GSTIN/IFSC│
 Manual entry / upload (v1) ──────────► │ 4 CONFLICT CHECK          │
                                        │   Zoho ≠ Tally? → ask you │
                                        │ 5 TOKENISE                │
                                        │   ABCDE1234F → «PAN_1»    │
                                        │ 6 STORE client profile    │
                                        │   (KMS, dated, source)    │
                                        └────────────┬─────────────┘
                                                     ▼
 ┌───────────────────────────────────────────────────────────────────┐
 │ SUB-AGENT: GST › Registration (skill v3, signed)                   │
 │  fieldmap.json:  portal field        ◄── profile field             │
 │                  "Legal Name"        ◄── client.legal_name         │
 │                  "PAN"               ◄── client.pan  «PAN_1»       │
 │                  "Principal Place"   ◄── client.address            │
 │                  "Upload PAN card"   ◄── docs.pan_card             │
 │  missing field? ──► [missing_data card] → you fill → saved          │
 │  AI (if needed) sees: field names + «tokens» only                   │
 └───────────────────────────────┬───────────────────────────────────┘
                                 ▼
 ┌───────────────────────────────────────────────────────────────────┐
 │ BROWSER WORKER (Steel, Mumbai)                                     │
 │  «PAN_1» ─► vault ─► ABCDE1234F  (swap only at the typing moment)   │
 │  types into the portal · uploads file from S3                      │
 │  screenshot with PII fields masked ─► S3 evidence                  │
 └───────────────────────────────┬───────────────────────────────────┘
                                 ▼
          [field_review card] → YOU check every field → YOU submit
                                 ▼
          Aadhaar OTP / GSK (15-day clock) → DSC or EVC (you) → ARN
                                 ▼
          evidence (masked) → S3 · audit chain · run summary card
```

### 1.1 Data hub steps

| Step | What happens | Output |
|---|---|---|
| 1 Fetch | Call connector tools (read-only) for one client. v1: form + uploads. | Raw records, raw files |
| 2 Normalise | Map each source to the one profile schema (`client.*`, `docs.*`) | `client_profile_fields` rows with `source`, `fetched_at` |
| 3 Validate | PAN, GSTIN (checksum), TAN, CIN, DIN, IFSC, pincode format | Valid / invalid flag per field |
| 4 Conflict check | Same field, different values from two sources | `missing_data`/conflict card: user picks. AI never picks. |
| 5 Tokenise | PII value → token (`«PAN_1»`), ciphertext in `pii_vault` | Profile shows tokens only |
| 6 Store | Encrypted (KMS), `retention_class`, `delete_after` | Ready for sub-agents |

| PII type | Token form | Stored |
|---|---|---|
| PAN | `«PAN_n»` | Ciphertext in vault |
| GSTIN (contains PAN) | `«GSTIN_n»` | Ciphertext in vault |
| Aadhaar | `«AADHAAR_n»` | Last 4 only if needed. Never the full number (check with lawyer). |
| Bank account / IFSC | `«BANK_n»` / IFSC plain | Account ciphertext |
| Phone, email | `«PHONE_n»`, `«EMAIL_n»` | Ciphertext |
| Names, addresses | `«NAME_n»`, `«ADDR_n»` | Ciphertext (variables-first, Presidio as second net) |

---

## 2. Privacy flow (what the AI can see)

```
 Client data (PAN ABCDE1234F)
   │
   ▼ variables-first: sub-agent works with field NAMES (client.pan)
 Token vault: ABCDE1234F → «PAN_1»  (ciphertext, KMS Mumbai, run-scoped)
   │
   ▼
 AI request contains: "type client.pan («PAN_1») into field 'PAN'"
   │
   ▼  AI PROXY pre-send scan (regex + canary) → any real PII? BLOCK
 Anthropic / Bedrock
   │
   ▼  response: {"action":"fill","field":"PAN","value":"«PAN_1»"}
 Browser worker: «PAN_1» → vault decrypt → types ABCDE1234F
   │
   ▼
 Screenshot: PII fields masked (Playwright mask) → S3
```

| Rule | Detail |
|---|---|
| Variables first | Sub-agent receives profile field names and tokens. It never needs real values. |
| Swap back in code | Only the browser worker decrypts, at typing time. |
| Fail closed | Pre-send scan hit → request blocked, incident logged. |
| Run-scoped tokens | Token map for a run is deleted when the run ends (or retention date). |

---

## 3. Page filter before the AI

The AI reads pages only in AI steps (repair, judgement). Every snapshot is filtered first.

```
 page ─► capture ─┬─► A11Y TREE / TEXT (preferred)
                  │     1 replace every vault value found → token
                  │     2 Presidio on free text (second net)
                  │     3 drop password/OTP inputs and their values
                  │     4 truncate to the region of the step
                  │
                  └─► SCREENSHOT (only if text is not enough)
                        1 Playwright mask on known PII fields + inputs
                        2 OCR + Presidio boxes → blur (v2)
                  ▼
           pre-send scan in AI proxy → send
```

| Snapshot type | Use | Filter |
|---|---|---|
| Accessibility tree | Default for AI steps | Value replace + Presidio + drop secrets |
| Visible text | Fallback | Same |
| Screenshot | Last resort (visual layout) | Mask PII fields before capture |
| Raw DOM / network | Never sent to AI | — |

---

AI steps use the jev pattern (doc 15 §3): the filtered a11y tree becomes a numbered element table; the AI returns one `act` call (op + target ID). No free selectors or JS.

---

## 4. Checkpoints and tracing

```
 step: CHECKPOINT (LOGIN / CAPTCHA / OTP / AADHAAR / DSC / EVC / SUBMIT / PAY)
   │
   ├─ 1 STOP Playwright tracing (no DOM, no network bodies, no screenshots)
   ├─ 2 hide AI: no snapshots sent during the checkpoint
   ├─ 3 [your_turn card] + live view focus
   ├─ 4 user acts in live view (types password/OTP)
   ├─ 5 user clicks Continue → DBOS receives event
   ├─ 6 verify page moved on (url/title signature), else ask again
   └─ 7 RESTART tracing with password fields masked
```

| Rule | Detail |
|---|---|
| No keystroke logging | Live-view input is never recorded. |
| No cookies saved | Session cookies die with the container. |
| Container wiped | One Steel task per run; destroyed after run or idle timeout. |
| Spike S6 | Trace a fake login; unzip; search for password/OTP → must be 0 hits. |

---

Evidence screenshot moments (D-048): after each filled form page, before final submit, result page. Never during a checkpoint.

---

## 5. Token usage flow

```
 every AI call ─► AI PROXY ─► response.usage
                               { input_tokens, output_tokens,
                                 cache_read_input_tokens,
                                 cache_creation_input_tokens }
                     │
                     ▼
               INSERT ai_usage (user_id, run_id, step_no, purpose,
                                model, adapter, tokens…, at)
                     │
        ┌────────────┼──────────────┬───────────────────┐
        ▼            ▼              ▼                   ▼
   run screen    usage page     sub-agent page     spend limit check
   per step      per day/month  avg first vs       (block at 100 %,
                                replay runs         alert at 80 %)

 also recorded: browser_usage (seconds per run) · storage bytes per user
```

| Purpose values | Meaning |
|---|---|
| `route` | Orchestrator routing call |
| `chat` | Orchestrator reply (template JSON) |
| `plan` | Sub-agent planning a step |
| `repair` | AI repair on drift |
| `skill_writer` | Teach mode drafting a skill |
| `legal_check` | AI proposing a verdict for a new rule |

Raw counts only. No money is stored. Billing is out of scope.

---

## 6. Evidence and retention flow

```
 run step done
    ▼
 evidence: masked screenshot · trace (filtered) · receipts (ARN PDF) · downloads
    ▼
 S3 put (SSE-KMS) key: user/<uid>/runs/<run>/<n>.<ext>
    ▼
 evidence row (run_id, s3_key, kind, masked=true, retention_class, delete_after)
    ▼
 audit_log row (hash chain) ──► hourly: chain head copied to S3 Object Lock
    ▼
 EventBridge daily job: delete rows + S3 objects where delete_after < now()
                         unless legal hold
```

| Retention class | Example data | Period |
|---|---|---|
| `run_temp` | Token map, live session data | End of run |
| `ops_short` | Browser traces | 30 days (check) |
| `logs_certin` | Security / ICT logs | 180 days in India (CERT-In) |
| `evidence_tax` | ARN, filing receipts, masked screenshots | GST record period — check with CA/lawyer (CGST s.36) |
| `profile` | Client profile, documents | Until client erasure request, unless legal retention applies |
| `audit` | Audit chain | Same as longest related class |

Legal retention wins over DPDP erasure. Each erasure request is logged in `data_requests`.

---

## 7. Rules table (data flow)

| # | Rule |
|---|---|
| D1 | All data is stored in AWS ap-south-1, encrypted with KMS. |
| D2 | Only tokens and field names may leave India (to the Anthropic API), with client notice. |
| D3 | Connectors are read-only. Nothing is written back to SharePoint, Zoho or Tally. |
| D4 | Each user connects their own accounts (per-user OAuth). Tokens live in Secrets Manager. |
| D5 | Tally is read through an outbound-only tunnel from the user's PC. No inbound port. |
| D6 | All sources map to one profile schema. Sub-agents never read source formats. |
| D7 | Source conflicts are resolved by the user, never by AI. |
| D8 | Each profile field records `source` and `fetched_at`. |
| D9 | Real values appear only in the browser worker at the moment of typing. |
| D10 | Tracing is off during checkpoints. Passwords, OTPs and cookies are never stored. |
| D11 | Files go source → S3 → portal upload. AI reads a raw file only if the user allows it. |
| D12 | Every row and object has `retention_class` and `delete_after`. |
| D13 | Notifications (email/WhatsApp) never contain client data. |
| D14 | Canary PII test runs in CI and before pilot. Any hit blocks release. |

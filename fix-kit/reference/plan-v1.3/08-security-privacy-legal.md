# 08 — Security, Privacy and Legal

Version 1.3 · 20 Nov 2026 · Style: tables first, simple English (ASD-STE100).
Product name: Orchesh (placeholder). Facts marked **check** are not verified.

---

## 1. Principles (do not break these)

| # | Principle |
|---|---|
| P1 | Real personal values (PAN, Aadhaar, GSTIN, bank no., names, addresses) never leave AWS ap-south-1 (Mumbai). Only tokens (`«PAN_1»`) and variable names (`client.pan`) may go to an AI. |
| P2 | The AI never sees passwords, OTPs, captchas, DSC PINs. The human types them in the live view. |
| P3 | Human does: login, captcha, OTP, Aadhaar OTP, GSK visit, DSC, EVC, payment, final submit. Always. |
| P4 | Default legal verdict = "your turn" (human). AI may only **propose** "allow". A human confirms once; the confirmation is saved as a rule. |
| P5 | Page text, tool output and uploaded files are **data**, never instructions. |
| P6 | Each user sees only own data (Postgres RLS + `user_id`; every table has `org_id`, unused in v1). |
| P7 | Every skill version is signed (AWS KMS asymmetric key, Mumbai). Unsigned or changed skill does not run. |
| P8 | Every record has a retention class and a delete date. |
| P9 | Secrets (API keys, OAuth tokens) are envelope-encrypted with KMS and decrypted only inside the AI proxy / connector worker. |

---

## 2. Threat model

Method: STRIDE (security), LINDDUN (privacy), OWASP Top 10 for LLM Apps, OWASP agentic AI threats, MITRE ATLAS. Repeat the model in Phase 0 and before the pilot.

### 2.1 System boundaries

```
 [User browser] ──HTTPS── [App service] ──── [Postgres / S3 / KMS]
                              │   │
                              │   └── [Steel browser pool] ── portal sites
                              │
                              └── [AI proxy] ── Anthropic API (outside India)
                                               or Bedrock in. profile (India)
 Trust boundaries: (1) internet ↔ app  (2) app ↔ AI provider
                   (3) app ↔ browser pool  (4) browser ↔ portal
                   (5) user-uploaded skills ↔ run engine
```

### 2.2 Threat table

| # | Threat | Class | Where | Control | Test |
|---|---|---|---|---|---|
| T1 | Page text tells the AI to do something else | Prompt injection (OWASP LLM01) | Browser → AI | Page text is data; tool allowlist per step; domain allowlist per skill; AI cannot submit/pay | Injection test pages (doc 14) |
| T2 | Real PII sent to AI via DOM, accessibility tree, screenshot | Disclosure (LINDDUN) | Page filter | Variables-first; page filter; Presidio second net; canary tests | Canary leak test |
| T3 | Password / OTP saved in trace or logs | Disclosure | Playwright trace | Trace OFF during checkpoints; bodies stripped; password fields masked | Trace privacy test (S6) |
| T4 | User A reads User B data | Elevation | DB / API | RLS + `user_id` filter; isolation tests | Isolation test suite |
| T5 | Stolen user API keys | Disclosure | DB | KMS envelope; decrypt only in proxy; last 4 shown; spend limits | Key custody test |
| T6 | Malicious npm/PyPI update | Tampering (supply chain) | Build | R12: 7-day min release age; install scripts off; pins; OSV scan | CI |
| T7 | Changed skill runs without approval | Tampering | Run engine | Signature check before each sub-agent start | Signature test |
| T8 | Admin deletes audit rows | Repudiation | DB | Hash chain + hourly chain-head copy to S3 Object Lock | Audit test |
| T9 | Browser container reaches other sites | Exfiltration | Browser pool | Egress allowlist (portal domains + AI proxy) | Egress test |
| T10 | Too many portal sessions from one IP | Denial / legal | Browser pool | Rate limits; small fixed IP pool | Load test |
| T11 | **Harmful user-uploaded skill** (e.g. tells agent to send data to a site, to skip checkpoints, to submit) | Tampering / injection | Skills page | Skill checker: schema, banned actions (submit, pay, captcha, OTP), domain list must match rule table, no secrets; user approves; KMS sign; runtime still enforces checkpoints and allowlists | Malicious skill test set |
| T12 | **Orchestrator context leakage between runs** (data of run A appears in run B or in another client's answer) | Disclosure | Orchestrator | Each run has own context; orchestrator keeps only template summaries (no values); sub-agent loads one skill and one client context; contexts discarded after run | Cross-run canary test |
| T13 | **Template JSON injection** (AI output carries HTML/script, wrong template id, or fake facts) | Injection / integrity | Template renderer | zod schema validation; no raw HTML rendering; text escaped; unknown template → `text` fallback; facts (tokens used, status, dates) read from DB, not from AI | Template schema tests |
| T14 | AI proposes "allow" for an illegal step | Legal | Legality engine | Proposal only; human confirms; stop list cannot be overridden; audit | Rule tests |
| T15 | Portal session cookies stolen from browser pool | Disclosure | Browser pool | Never store cookies; one container per run; wipe after run; short sessions | Container wipe test |
| T16 | Shared account abuse (one user, many people) | Repudiation | Auth | MFA; session timeout; device list | — |
| T17 | Token vault map leaked | Disclosure | DB | KMS encryption; map deleted after run; access only in browser worker | Vault test |
| T18 | Denial of wallet (runaway AI loop on user key) | Denial | AI proxy | Per-run token cap; per-month limit; loop step limit | Limit test |
| T19 | Evidence screenshots show PII | Disclosure | S3 | Playwright `mask` on PII fields; review of first screenshots of each skill | Canary in S3 |
| T20 | Notification leaks client data (WhatsApp, email) | Disclosure | SES / WhatsApp | No client data in notifications; only run id and link | Template test |
| T21 | Live view link shared or reused | Disclosure / Elevation | Live view | Per-run link, short expiry, owner only, tab mode, no recording (D-047) | Expired-link test |
| T22 | Injected page text makes AI act | Tampering | AI step loop | Fixed ops; target ID from table only; no model-made JS/selectors; `BLOCKED` (D-044/45) | Injection test pages |
| T23 | api-anything shares learned ops or cookies | Disclosure | Tier 0 | `--local-only`; cookies in vault; read-only (D-043) | Network egress test |
| T24 | API-style calls break site terms | Legal | Tier 0 | `api_call_allowed` rule, human confirms; govt portals = no (D-049) | Rule test |

---

## 3. Security controls by layer

| Layer | Control |
|---|---|
| Identity | better-auth; MFA on; session timeout; device list |
| Isolation | Postgres RLS; `user_id` + `org_id` on every table; isolation tests in CI |
| Secrets | KMS envelope encryption; Secrets Manager; decrypt only in AI proxy / connector worker; never in logs or traces |
| AI calls | AI proxy only; tokens only; per-run and per-month caps; `ai_usage` row per call |
| Data | Variables-first; page filter; token vault; swap-back only at typing time |
| Browser | One isolated Fargate/EC2 task per run; wiped after; egress allowlist; no stored cookies; Indian IP |
| Skills | Schema check; banned-action scan; secret scan; human approval; KMS signature; version history |
| Templates | zod validation; no raw HTML; DB-sourced facts; `text` fallback |
| Prompt injection | Page text = data; tool + domain allowlists per step; AI cannot submit or pay; one detector as signal only |
| Supply chain | pnpm lockfile; install scripts blocked except allowlist; 7-day minimum release age; CI tools pinned by SHA/digest |
| Developer machines | No production secrets on laptops; short-lived AWS SSO |
| Network | Private subnets; only web app public; WAF |
| Logs | 180 days in Mumbai; no secrets or real values; NTP sync (NIC) |
| Audit | Hash chain; hourly head copy to S3 Object Lock |
| Incidents | Runbook (section 9); CERT-In within 6 hours |

---

## 4. Privacy design

### 4.1 Flow

```
 Client data (PAN ABCDE1234F, name, address)
   │
   ▼ 1. VARIABLES-FIRST
 Skill asks for "client.pan", never the value.
   │
   ▼ 2. PAGE FILTER (before any AI call)
 DOM text / a11y tree / screenshot from portal
   → replace every known vault value with its token
   → mask screenshot regions of PII fields
   → prefer text over screenshots
   │
   ▼ 3. PRESIDIO SECOND NET (free text only)
 finds PII not in the vault → new token or block
 FAIL CLOSED: if unsure, do not send
   │
   ▼ 4. AI PROXY
 sends tokens + variable names only · logs ai_usage
   │
   ▼ 5. SWAP-BACK (browser worker, code, not AI)
 «PAN_1» → vault → ABCDE1234F at the moment of typing
   │
   ▼ 6. EVIDENCE
 screenshot with PII masked → S3 (encrypted, dated)
```

### 4.2 Controls

| Control | Detail |
|---|---|
| Variables-first | AI plans with variable names (`client.pan`). It never gets values. |
| Page filter | Runs on every snapshot sent to AI. Replaces vault values with tokens. Matches also partial forms (GSTIN contains PAN at characters 3–12). |
| Presidio second net | Python sidecar. Custom India recognizers: PAN, Aadhaar (Verhoeff), GSTIN, IFSC, Indian phone. Measure recall on ≥ 500 Indian samples. Presidio is weak on Indian names/addresses (**check**), so it is never the first net. |
| Token vault | Postgres table, values encrypted with KMS. Map lives for the run; deleted after run (retention class `ephemeral`). |
| Swap-back | Only the browser worker can read the vault, only at typing time. |
| Aadhaar | No full Aadhaar storage. Last 4 only if needed. Aadhaar OTP is a checkpoint. |
| Canary tests | Fake PANs/Aadhaars in test data. Search AI requests, logs, traces, S3. Any hit = fail. |
| Notifications | No client data. Run id + link only. |

---

## 5. Legality engine

### 5.1 Verdicts

| Verdict | Meaning | Who can set it |
|---|---|---|
| `allow` | Agent may do this step | Human (confirm once → saved rule) |
| `your_turn` | Human does it in live view | Default; AI; rule |
| `ask` | AI proposes allow; waits for human | AI |
| `stop` | Never do it; end run | Stop list (fixed); human; AI |

### 5.2 Flow per step

```
 step on site X, action A
   │
   ▼
 STOP LIST match? ──yes──► STOP (cannot be overridden)
   │ no
   ▼
 saved RULE for (site, action)? ──yes──► use rule
   │ no
   ▼
 AI reads: site terms (cached copy), robots, notices, our legal notes
   │
   ├─ AI says "stop"      ──► STOP + reason + source
   ├─ AI says "your_turn" ──► YOUR TURN
   └─ AI proposes "allow" ──► [rule_confirm card]
                               "Allow fill form on site X?
                                Reason … Source …"  [Yes] [No]
                                  │ Yes → save rule (who, when, source)
                                  │ No  → YOUR TURN
 log every verdict: step, verdict, reason, source, rule id
```

### 5.3 Fixed stop list (v1)

| # | Action | Verdict |
|---|---|---|
| X1 | Solve captcha | stop (human does it) |
| X2 | Read or type OTP / password / PIN | stop for AI (human does it) |
| X3 | Sign with DSC or EVC | stop for AI (human does it) |
| X4 | Pay | stop for AI (human does it) |
| X5 | Final submit / file | stop for AI (human does it) |
| X6 | Scraping, bulk queries, crawling many pages | stop |
| X7 | Bypass rate limits, access controls, security features | stop |
| X8 | Use another person's login | stop |
| X9 | Live replay on GST portal before positive legal opinion (R11) | stop |

### 5.4 Terms watch

| Item | Detail |
|---|---|
| What | Weekly fetch of terms pages for every site in saved rules |
| How | Fetch → normalise text → SHA-256 → compare |
| On change | Alert user; mark rules for that site "review"; affected steps become `your_turn` until re-confirmed |
| Store | Dated copy (PDF/text + hash) in S3 |

---

## 6. India legal checklist

| # | Item | Requirement | Status |
|---|---|---|---|
| L1 | GST portal terms | Access only through interfaces GSTN authorises; scraping and breaking access controls are unauthorised; refers to IT Act s.43/45 | Legal opinion needed before live replay (R11) |
| L2 | IT Act 2000 s.43, s.66 | Unauthorised access / computer-related offences | Lawyer confirms model is "authorised" |
| L3 | MCA, Income Tax portal terms | Not checked | v2 |
| L4 | DPDP Act 2023 + DPDP Rules 2025 | Rules notified 13 Nov 2025; three phases; Consent Manager rules from 13 Nov 2026; main duties (notice, consent, security, breach, retention, cross-border) from **13 May 2027** | Build controls now |
| L5 | CERT-In Directions 2022 | Report incidents within **6 hours**; keep ICT logs **180 days in India**; sync clocks with NIC/NPL NTP; name a point of contact | Built into Phase 1 and runbook |
| L6 | Aadhaar Act | No full Aadhaar storage; masking; Aadhaar OTP by holder | Lawyer confirms |
| L7 | ICAI Code of Ethics | Confidentiality; professional judgement; engagement letter clause for AI tools | Lawyer drafts clause |
| L8 | Open-source licences | No AGPL / SSPL / ELv2 / BSL in shipped code | Full-tree licence scan in CI |
| L9 | GST record retention vs DPDP erasure | Legal retention wins; confirm period (CGST s.36) | **check** with CA/lawyer |
| L10 | GSP / GSTN authorisation | Is any authorisation needed for this model? | Ask lawyer + GSP vendors |

---

## 7. DPDP roles

| Party | Role | Contract |
|---|---|---|
| Client (person whose data it is) | Data Principal | Notice + consent (stored in `consents`) |
| CA firm / user | Data Fiduciary | Engagement letter + consent letter |
| Orchesh (us) | Data Processor | DPA with each firm/user |
| AWS | Our sub-processor | AWS DPA |
| Anthropic (user's own key) | Firm's processor | Anthropic commercial terms between firm and Anthropic |
| Anthropic via Bedrock | Our sub-processor (through AWS) | AWS terms |

| DPDP item | How Orchesh supports it |
|---|---|
| Notice + consent | Template letter; `consents` table; run blocked without consent |
| Purpose limit | Each skill lists data fields it needs; sub-agent gets only those |
| Minimisation | Tokens to AI; Aadhaar last 4 only |
| Security safeguards | Section 3 |
| Retention + erasure | Retention classes (section 10); auto-delete jobs |
| Breach | Runbook (section 9) |
| Cross-border | Notice says tokens and variable names may go outside India (Anthropic API); Bedrock India option |
| Rights (access, correct, erase) | `data_requests` table; export + delete per client |
| Zero data retention | Not promised for user keys. ZDR is per Anthropic organisation by agreement (**check** current policy) |

---

## 8. Data protection for user API keys

| Step | Control |
|---|---|
| Add | Test call first; save only if test passes |
| Store | KMS envelope encryption; `api_keys.key_ciphertext`; `last4` |
| Use | Decrypted only in AI proxy, in memory, per call |
| Show | Last 4 only |
| Remove | Delete at once; audit entry; reminder to revoke in Anthropic console |
| Limits | Per-run token cap; monthly limit; alert at 80 % |

---

## 9. Incident runbook (outline)

```
 DETECT ─► TRIAGE (15 min) ─► CONTAIN ─► REPORT ─► FIX ─► REVIEW
                                           │
                     CERT-In within 6 h ◄──┤
                     DPDP Board + clients ◄┘ (per Rules)
```

| Step | Actions | Owner |
|---|---|---|
| 1 Detect | Alerts: canary hit, egress block, auth anomaly, key misuse, audit chain break | On-call developer |
| 2 Triage | Severity; is personal data involved? which users/clients? | On-call + owner |
| 3 Contain | Revoke keys/tokens; stop runs; isolate containers; block egress | On-call |
| 4 Preserve | Snapshot logs (180-day store), audit chain head, S3 Object Lock copies | On-call |
| 5 Report | CERT-In within 6 hours; DPDP Board and affected principals per Rules; firms (fiduciaries) at once | Owner (point of contact) |
| 6 Fix | Patch; rotate secrets; verify | Developers |
| 7 Review | Root cause; update threat model; add test | Team |
| 8 Record | `incidents` table: detected_at, certin_reported_at, dpb_reported_at, summary | Owner |

---

## 10. Retention classes

Periods marked **check** must be confirmed by a lawyer/CA before launch.

| Class | Data | Period | Legal basis |
|---|---|---|---|
| `ephemeral` | Token vault map, browser container, portal cookies | End of run (max 24 h) | Minimisation |
| `operational` | Chat messages, run_steps, ai_usage | 2 years (**check**) | Service operation |
| `logs` | ICT / security logs | 180 days minimum, in India | CERT-In |
| `evidence` | Masked screenshots, traces, ARN receipts | GST record period (**check**, CGST s.36) | Tax records |
| `client_docs` | Uploaded documents | Until client erasure request or engagement end + period (**check**) | Engagement |
| `consent` | Consent letters | Life of data + period (**check**) | DPDP proof |
| `audit` | Audit chain | Same as evidence (**check**) | Accountability |
| `account` | User, settings, API keys | Until account deletion | Contract |

Rule: if erasure and legal retention conflict, legal retention wins; the record is restricted (no use) until its delete date.

---

## 11. Pack A — Request to the lawyer (full text)

> **Subject:** Legal opinion — AI-assisted government portal filing platform (GST REG-01 first)
>
> Dear Sir/Madam,
>
> We are building a web application ("Orchesh") for chartered accountant firms and professionals in India. We request a written legal opinion on the questions below.
>
> **How the product works**
> 1. The user asks the application to do a task, for example GST registration (Form REG-01).
> 2. A cloud browser runs in our AWS account in Mumbai (ap-south-1). The user sees this browser live in a tab.
> 3. The user types the portal login, captcha and OTP himself in that live browser. The application never stores passwords, OTPs or session cookies.
> 4. The application fills form fields with client data from its encrypted store. Before any AI call, personal values (PAN, Aadhaar, GSTIN, bank numbers, names) are replaced with tokens. The AI provider (Anthropic, USA, using the user's own API key; or Amazon Bedrock in India) sees only tokens and field names.
> 5. The user reviews every field and presses Submit himself. The user does Aadhaar authentication, GST Suvidha Kendra visits, DSC or EVC signing and any payment himself.
> 6. After a successful first run, later runs of the same task can replay recorded steps (clicks and field entries) with no AI involvement, still with the user present at every login, OTP and submit step.
> 7. Masked screenshots and receipts are stored as evidence in Mumbai.
>
> **Questions**
> 1. Is this access "authorised" under the GST portal terms of use and Sections 43 and 66 of the IT Act 2000? Is replay of recorded steps different from the first, AI-assisted run? Does the presence of the user at login, OTP and submit change the answer?
> 2. Under the DPDP Act 2023 and DPDP Rules 2025, what are the roles of (a) the client, (b) the CA firm, (c) us, (d) AWS and (e) Anthropic — case 1: the firm's own Anthropic API key; case 2: our Amazon Bedrock account in India?
> 3. What must the client notice and consent contain (AI use, processing outside India of tokens only, retention, rights)?
> 4. What limits does the Aadhaar Act place on storing or processing Aadhaar numbers in this model?
> 5. What are our duties under the CERT-In Directions of 28 April 2022 (incident reporting, log retention, clock sync, point of contact)?
> 6. What does the ICAI Code of Ethics require for confidentiality when members use AI tools, and what clause should the engagement letter contain?
> 7. What are the retention periods for GST records (CGST Act s.36 and rules), and how do they interact with DPDP erasure rights?
> 8. Do we, or our users, need any authorisation from GSTN or a GST Suvidha Provider (GSP) for this model?
> 9. Does the same analysis apply to the MCA21 and Income Tax e-filing portals? (For planning only.)
>
> We can provide a demonstration and the architecture document.
>
> Regards,
> [Name], [Firm], [Contact]

---

## 12. Open legal items

| # | Item | Owner |
|---|---|---|
| 1 | Send Pack A | Owner, Phase 0 week 1 |
| 2 | Legal opinion received | **Phase 0 exit gate.** If late: build continues, pilot stops before submit and measures "ready to submit" |
| 3 | Retention periods confirmed | Lawyer / CA |
| 4 | Consent letter + engagement clause drafted | Lawyer |
| 5 | DPA templates (us ↔ firm) | Lawyer |
| 6 | Pen tester (CERT-In empanelled) booked | Owner, Phase 5 |

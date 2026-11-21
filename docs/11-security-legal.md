# 11 — Security, privacy and legal (v2.0)

## 1. Threats

| # | Threat | Control | Test |
|---|---|---|---|
| T1 | Unknown PII reaches the AI | Value-blind snapshots (R3); proxy regex + canary scan; fail closed | Canary in echo text |
| T2 | Prompt injection via portal text | `<page>` data wrapping; fixed ops; target IDs only; binds from fieldmap; no JS/URLs | Simulator `inject_text` = 0 actions |
| T3 | Extension message spoofing | Per-run short JWT; origin check; schema check (`ext-messages.schema.json`); `seq` replay guard | Contract + fuzz tests |
| T4 | Malicious or tampered skill | Content hash + approval + KMS signature checked before each run | Changed file fails |
| T5 | Value leaks on the user's PC | Value sent per field, TTL 30 s, never logged, never in extension storage | Extension log scan |
| T6 | Shared office PC | 30 min idle logout on app + extension; no local values; device list with revoke | Session test |
| T7 | Extension supply chain | R12; reproducible build; hash published per release; enterprise/unlisted install | CI build compare |
| T8 | Over-broad host permissions | Host permissions = allowlisted portal domains; no `<all_urls>`; strict CSP | Manifest lint |
| T9 | BYOK key misuse | KMS envelope; decrypt in proxy only; per-run + monthly caps; usage anomaly alert | Limit test |
| T10 | Runaway AI loop | 3 turns per step; run token cap | Loop test |
| T11 | Evidence shows PII | Masked by field role in extension; encrypted upload | OCR canary on S3 |
| T12 | Insider / ops access | No human prod DB access by default; break-glass logged | Access review |
| T13 | Notification leaks | Only run id + link in email/WhatsApp | Template test |
| T14 | Wrong value typed | Bind validated; validators (PAN, GSTIN, IFSC, PIN); review screen; `expect` | Eval "wrong value" = 0 |
| T15 | Site terms broken | R9 rules; govt portals `human` until opinion (R11); Prepare + check | Rule tests |

## 2. Extension security checklist

| Item | Rule |
|---|---|
| Manifest | MV3; minimum permissions: `sidePanel`, `scripting`, `storage` (session only, no values), host permissions for allowlisted domains |
| Content scripts | Only on allowlisted domains; read DOM, act only on server `do` messages |
| Worker sleep | All state server-side; reconnect on wake; resume at last confirmed step |
| Updates | Version pin per firm; server rejects old versions |
| Logging | Never log `do.value`; redact by schema |

## 3. Legal gate (owner task; the build does not wait)

The code ships with `ORCHESH_GOV_AUTOMATION=off` (A-01). The owner turns it on only after a positive written opinion.

```
 owner sends Pack A (§5) + asks 3 GSPs about a REG-01 API
   opinion OK        -> owner sets ORCHESH_GOV_AUTOMATION=on (autonomy slider applies)
   opinion NO / none -> flag stays off: Prepare + check on GST;
                        automation only on non-government sites with an `allow` rule
   GSP API exists    -> v2: API tier for data; human-only portal steps
```

| Owner action | Detail |
|---|---|
| Send Pack A (§5); ask 3 GSPs | See `OWNER_TODO.md` |

## 4. Legality engine (kept, D-028)

| Step | Detail |
|---|---|
| New domain in a skill | Fetch terms/robots/API policy → hash → `legality` prompt → `rule_confirm` card |
| Human confirms | Rule saved with excerpts + terms hash |
| Weekly terms watch | Hash change → rule `review_needed` → runs on that domain go to `human` |
| Govt portals | `human` until written opinion; `api_call_allowed = false` always |

## 5. Pack A — request to the lawyer (rewritten for v2.0)

> **Subject:** Legal opinion — AI-assisted form filling in the user's own browser (GST REG-01 first)
>
> We are building "Orchesh", a web application and browser extension for CA firms in India.
>
> **How it works**
> 1. The CA firm staff member installs our browser extension and logs in to the GST portal **in their
>    own browser, on their own PC, from their own network**.
> 2. The staff member types the login, captcha and OTP. The extension never stores passwords, OTPs or
>    cookies.
> 3. The extension fills form fields with client data from our encrypted store (AWS Mumbai), one field
>    at a time, while the staff member watches the page. The staff member can stop at any time.
> 4. The AI provider (Anthropic, using the firm's own API key) sees only page structure — field labels
>    and states — never the values.
> 5. The staff member reviews every field and presses Submit. Aadhaar authentication, GSK visits,
>    DSC/EVC signing and payments are done by the staff member.
> 6. Fallback mode "Prepare + check": no automation; the extension only shows copy buttons and reads
>    whether fields are filled.
>
> **Questions**
> 1. Is assisted form filling in the user's own browser session, with the user present and pressing
>    every submit, "authorised" access under the GST portal terms and IT Act ss. 43 and 66?
> 2. Is filling from a local extension in the user's session legally different from a cloud browser?
> 3. Is "Prepare + check" mode (no automation) free of these concerns?
> 4. DPDP Act 2023 / Rules 2025: roles of the client, the CA firm, us, AWS and Anthropic (firm's own key).
> 5. Contents of client notice and consent (AI use, structure-only processing outside India, retention).
> 6. Aadhaar Act limits on storing/processing Aadhaar data in this model.
> 7. CERT-In Directions 2022 duties for us.
> 8. ICAI Code of Ethics: confidentiality and engagement-letter clause for AI tools.
> 9. GST record retention (CGST s.36) vs DPDP erasure.
> 10. Is any GSTN / GSP authorisation needed?
> 11. Does the analysis apply to MCA21 and Income Tax e-filing (planning only)?

## 6. Retention classes (CHECK periods with CA/lawyer)

| Class | Data | Period |
|---|---|---|
| account | User, settings, keys | Until account deletion |
| client_profile | Client fields + vault | Engagement + period (CHECK) |
| documents | Uploads | Engagement + period (CHECK) |
| evidence_tax | Masked screenshots, receipts, field sheets | GST record period (CHECK, CGST s.36) |
| run_logs | run_steps, gate_events, messages | 2 years (CHECK) |
| ai_usage | Token rows | 2 years (CHECK) |
| audit | Audit chain | Same as evidence_tax |
| security_logs | ICT logs | ≥ 180 days in India (CERT-In) |
| eval_data | Structure-only traces, eval cases | Until deleted by owner (no PII) |

Erasure vs legal retention: legal retention wins; the record is restricted until its delete date.

## 7. India legal checklist (all CHECK with the lawyer)

| # | Item | Requirement | Build effect |
|---|---|---|---|
| L1 | GST portal terms; IT Act ss. 43, 66 | Access must be authorised | Flag off; Prepare + check (R11) |
| L2 | DPDP Act 2023 + Rules 2025 | Notice, consent, security, breach, retention, rights | `consents`, retention classes, export + delete per client |
| L3 | CERT-In Directions 2022 | Report incidents in 6 hours; logs 180 days in India; NTP sync; point of contact | `incidents` table, log retention, runbook |
| L4 | Aadhaar Act | No full Aadhaar storage; holder does Aadhaar OTP | Aadhaar field stores last 4 only; Aadhaar step is a gate |
| L5 | ICAI Code of Ethics | Confidentiality; engagement-letter clause for AI tools | Consent record per client |
| L6 | Open-source licences | No AGPL / SSPL / ELv2 / BSL | R12 |
| L7 | GST record retention vs DPDP erasure | Legal retention wins | Restricted flag until `delete_after` |

## 8. DPDP roles

| Party | Role |
|---|---|
| Client (person whose data it is) | Data Principal |
| CA firm / user | Data Fiduciary |
| Orchesh | Data Processor |
| AWS | Our sub-processor |
| Anthropic (user's own key) | The firm's processor; sees structure only, no values |

## 9. API key protection (build this)

| Step | Control |
|---|---|
| Add | Test call first; save only if it passes |
| Store | Envelope encryption via `KeyProvider`; `key_ciphertext` + `key_last4` |
| Use | Decrypted only inside `ai-proxy`, in memory, per call |
| Show | Last 4 only |
| Remove | Delete at once; audit entry; remind the user to revoke it in the Anthropic console |
| Limits | Per-run token cap; monthly limit; alert at 80 % |

## 10. Incident runbook (owner process; build the `incidents` table and a Settings page to record them)

```
 DETECT -> TRIAGE (15 min) -> CONTAIN -> REPORT -> FIX -> REVIEW
                                           |
                     CERT-In within 6 h <--+--> DPDP Board + affected clients
```

| Step | Action |
|---|---|
| Detect | Canary hit, auth anomaly, key misuse, audit chain break |
| Contain | Revoke keys and extension sessions; stop runs |
| Preserve | Logs, audit chain head |
| Report | CERT-In within 6 hours; DPDP Board and clients per Rules; firms at once |
| Record | `incidents`: detected_at, certin_reported_at, dpb_reported_at, summary |

# 04 — Execution: semantic recipes + resolver

## 1. Tiers (R6)

```
 step ─► T0 official API / api-anything (v2, read-only, api_call_allowed)
        │ n/a or fail
        ▼
        T1 resolver CACHE (page_sig + intent → element fingerprint)  0 tokens
        │ miss / stale
        ▼
        T2 RULE resolve: exact label → fuzzy label → nearby text     0 tokens
        │ no unique match
        ▼
        T3 AI resolve (small model, value-blind table, max 3 turns)  low tokens
        │ 3 fails / BLOCKED
        ▼
        H  HUMAN does the step → recorder learns fix → cache + eval case
 success at T2/T3/H → write cache entry
```

## 2. Stored step (semantic recipe)

```json
{
  "id": "partB.pan",
  "intent": "fill PAN",
  "page": "sig:partB_business",
  "target": { "role": "textbox", "label": ["PAN", "Permanent Account Number"] },
  "op": "TYPE",
  "bind": "client.pan",
  "expect": { "state": "filled", "no_field_error": true },
  "gate": null,
  "idempotent": true
}
```

| Field | Meaning |
|---|---|
| intent | Plain words; used by AI resolve and logs |
| page | Page signature this step belongs to |
| target | Role + label variants (no CSS, no XPath) |
| bind / file | Profile field or document key; never a value |
| expect | Code check after the action (R5) |
| gate | Gate kind if the step is human-only |
| idempotent | Re-read state before acting; never re-type a filled valid field |

## 3. Page signature

| Item | Detail |
|---|---|
| Hash of | Sorted static label set + form shape (roles count) + URL path pattern |
| Use | Pick recipe page; detect portal releases; key for cache and static text set |
| New signature on a known path | Portal release → "watch" mode: pause before each changed page; slider −1 |

## 4. Failure modes

| Failure | Detect | Response |
|---|---|---|
| Label renamed | T2 exact fails, fuzzy passes | Act; log `resolved_fuzzy`; update cache |
| New required field | Field error after save | `missing_data` card; propose skill change (diff) |
| Fields reordered | — | No effect (label-based) |
| Portal slow / down | Signature timeout | Back off; gate `PORTAL_DOWN`; never re-type |
| Session expired | Login signature mid-run | `LOGIN` gate; resume at last confirmed step |
| Partial save | `expect` not met | Re-read state; idempotent retry once; else human |
| Pop-up / modal | Occlusion check | Resolve modal first (rules); else human |
| Unexpected captcha | Gate detector | `CAPTCHA` gate |
| Portal release | New signature | Watch mode; slider −1 |

## 5. Skill versions vs cache

| Change | New skill version? | Approval? |
|---|---|---|
| Cache entry for same intent/bind/gates | No | No |
| New field, new bind, new gate, new domain, removed step | Yes | Yes (diff view) |
| Rule change (legality) | Rule row | `rule_confirm` |

## 6. GST REG-01 outline (kept from v1.4 D-041)

```
 LOGIN? (new applicant: TRN path) -> Part A (PAN, mobile, email) -> OTP gates
 -> TRN -> Part B pages (business, promoters, auth signatory, principal place,
    goods/services, bank, verification) with uploads
 -> field_review -> SUBMIT gate (human)
 -> Aadhaar OTP link OR GSK biometric appointment (15-day clock, reminders)
 -> DSC (company/LLP, user's USB) or EVC (others) gate -> ARN -> result
```

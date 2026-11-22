# 03 — Privacy: value-blind snapshots

v1.4 filtered values it knew. Portals echo PII it does not know (TRN, names from the PAN database,
addresses). v2.0 rule: **send no values** (R3).

## 1. Snapshot format

```
 PORTAL DOM -> snapshotter (extension, deterministic code)
 +-----------------------------------------------------------------+
 | page_sig: 7f3a…   url_path: /registration/partB/business          |
 | [12] textbox  "Legal Name of the Business"      state=filled     |
 | [13] textbox  "PAN"                              state=filled     |
 | [14] combobox "Constitution of Business" opts:7  state=empty      |
 | [15] error    "Enter valid PIN code"             (static)         |
 | [16] button   "Save & Continue"                                  |
 | [17] text     <para len=214 digits=yes>          (not static)     |
 +-----------------------------------------------------------------+
   -> AI proxy: regex + canary scan (fail closed) -> Claude
```

## 2. Rules

| # | Rule |
|---|---|
| V1 | Inputs: role + label + state (`filled`/`empty`/`error`/`disabled`). Never the value. |
| V2 | Free text is kept only if **static**: seen identically on pages of ≥ 2 different clients (stored in `page_signatures.static_text_set`). Else replaced by a shape `<para len digits>`. |
| V3 | Validation errors and labels are kept (static text). |
| V4 | Combobox option lists kept (static). The selected option shown only if it is in the static set. |
| V5 | Screenshots to AI: OFF in v1. |
| V6 | Password, OTP, captcha inputs: role + label only, never state details. |
| V7 | Before the static set has 2 clients for a page: only labels from `<label>`, `aria-label`, `placeholder`, headings. |
| V8 | AI proxy scans every request: PAN/GSTIN/Aadhaar/IFSC/mobile/email regexes + canaries. Hit → block + incident. |
| V9 | Presidio: not on the path. Optional offline audit of saved snapshots. |

## 3. What leaves where

| Data | User's PC | AWS Mumbai | Claude API |
|---|---|---|---|
| Real values | Typed into portal; in memory ≤ 30 s | Vault ciphertext; decrypt per field | **Never** |
| Labels, roles, states, static text | Yes | Yes (snapshots for evals) | Yes |
| Bind names (`client.pan`) | Yes | Yes | Yes |
| Documents (PAN card PDF…) | Uploaded from S3 via extension | S3 SSE-KMS | Never |
| Evidence screenshots | Captured masked | S3 | Never |

## 4. Static text set

```
 client A page P -> text t  ┐
 client B page P -> text t  ┴-> t is static for page signature P
 any text not in set -> shape only
```

| Risk | Control |
|---|---|
| A value equal across 2 clients (e.g. same city) becomes "static" | Text matching a value regex or a profile value of either client never enters the set |
| Set poisoned by a bad page | Set is per page signature; reset on new signature |

## 5. Evidence (kept from D-048)

| Moment | Screenshot (masked by field role, in extension) |
|---|---|
| After each form page is filled | 1 |
| Before final submit | 1 |
| Result page (ARN / receipt) | 1 + receipt PDF |
| During any gate | Never |

## 6. Canary tests

| Where searched | When |
|---|---|
| Every AI request (proxy test hook), app logs, CloudWatch, extension logs, S3 evidence (OCR), eval data, notifications | Every PR (fast set), nightly (full) |
| New: canary inside portal echo text on simulator pages | Every PR |
| Target | 0 hits |

# 10 — Data model (v2.0)

Postgres (RDS ap-south-1) + Drizzle. Enums come from `packages/shared/src/enums.ts` only.

## 0. Common columns and rules

| Rule | Detail |
|---|---|
| `id` | UUID v7 |
| `org_id` | On every table; unused in v1 (teams v2) |
| `user_id` | Owner; RLS filters on it (`app.user_id` set per request) |
| `retention_class` | Enum; **default set per table** in the migration helper |
| `delete_after` | Daily job deletes when passed (unless legal hold) |
| `created_at`, `updated_at` | UTC |
| `approved_by`, `approved_at` | On tables that need approval (no separate `approvals` table) |
| PII | Only in `pii_vault` as KMS ciphertext. App role reads ciphertext only; decrypt in one module (vault). |

## 1. ER diagram

```
 users ─┬─< api_keys
        ├─< extension_sessions
        ├─< clients ─┬─< client_fields ─> pii_vault (ciphertext)
        │            ├─< documents
        │            └─< consents
        ├─< agents ─< subagents ─< skills (versions) ─< skill_files
        │                               │
        │                               └─< rules (domain × action)
        ├─< tasks (client × subagent × due) ─< runs ─┬─< run_steps ─< ai_usage
        │                                            ├─< gate_events
        │                                            ├─< evidence
        │                                            └─< deadlines
        ├─< chats ─< messages (card JSON)
        ├─< audit_log (seq, hash chain)
        └── audit_anchors (one row: where the chain starts after retention)
 global: page_signatures · resolver_cache · eval_cases · ai_models · incidents
 jobs only: blob_deletes
```

## 2. Tables

| Table | Key columns | Notes |
|---|---|---|
| users | email, name, mfa_enabled, settings jsonb (monthly token limit, alert %, default autonomy) | Spend limit lives here (not on keys) |
| api_keys | provider (`anthropic`), label, key_ciphertext, key_last4, status, last_tested_at | KMS envelope |
| extension_sessions | device_label, ext_version, last_seen, status | Revocable; JWT per run |
| clients | display_name, kind (proprietor/partnership/company/llp/other), notes | Non-PII display only |
| client_fields | client_id, field (`client.pan`), vault_token, plain_value (non-PII only), source, valid, updated_at | One row per field |
| pii_vault | token, client_id, pii_type, ciphertext, data_key_id | No run scoping in v1 |
| documents | client_id, key (`docs.pan_card`), s3_key, sha256, mime | SSE-KMS |
| consents | client_id, version, s3_key, signed_at | Run blocked without consent |
| agents | name, slug, colour, icon, keywords[] | |
| subagents | agent_id, name, slug, keywords[], examples[] | Routing data |
| skills | subagent_id, version, content_hash, kms_signature, autonomy_level, clean_run_count, status, approved_by/at | R8, R16 |
| skill_files | skill_id, path (recipe.json, fieldmap.json, gates.json, tests.json), sha256 | |
| rules | domain, action, verdict, api_call_allowed, excerpts jsonb, terms_hash, approved_by/at, review_needed | R9 |
| tasks | client_id, subagent_id, due_at, status | Queue |
| runs | task_id, skill_id, status, autonomy_level, started_at, ended_at, tokens_total, active_human_s | |
| run_steps | run_id, step_id, page_sig, tier, method, ok, failure_class, ms, ai_turns | |
| gate_events | run_id, step_id, kind, opened_at, closed_at | Human time |
| evidence | run_id, step_id, kind, s3_key, sha256, masked | D-048 |
| deadlines | run_id, kind (`gsk_15d`…), due_at, reminded_at | |
| ai_usage | run_id, purpose, model, input_t, output_t, cache_read_t, cache_write_t, ms | R14 |
| chats, messages | user_id; message card JSON | |
| page_signatures | sig, url_pattern, static_text_set jsonb, first_seen, last_seen, client_count | `docs/03` |
| resolver_cache | user_id, page_sig, intent, fingerprint jsonb (role, label, near text), hits, last_ok, last_fail | `docs/04` |
| eval_cases | source_run_id, page_sig, step jsonb, snapshot jsonb, expected jsonb | Structure only |
| ai_models | purpose, model_id, pinned_at, eval_score | Defaults from env `MODEL_SMALL` / `MODEL_LARGE` |
| audit_log | seq bigint (sequence), at, actor, action, target, prev_hash, hash | Order by `seq`. No detail column: `target` = id, then ` · <detail>`. `run.evidence.missing`: target = `<run id> · <kind> <reason> <step_id?>`, read by the run evidence page |
| audit_anchors | user_id (unique), seq, hash | One row per user: seq + hash of the last audit row retention deleted; the chain is verified from it. Written by the retention job only (migration 0006, A-58) |
| blob_deletes | key (unique) | Outbox of blob keys to delete; no `user_id`; written in the retention delete transaction, drained after commit (migration 0006, A-58) |
| incidents | detected_at, certin_reported_at, dpb_reported_at, summary | CERT-In |

## 3. RLS

| Table group | Policy |
|---|---|
| All user tables | `user_id = current_setting('app.user_id')::uuid`, FORCE RLS |
| `pii_vault` | App role: SELECT ciphertext only; no UPDATE of ciphertext except via vault function |
| Global tables | Read for app role; write by jobs role |
| `audit_log` | App role: SELECT + INSERT only (own rows); no UPDATE, no DELETE |
| `audit_anchors` | App role: SELECT only (own row); written by jobs role |
| `blob_deletes` | Jobs role only; no grant and no policy for app role |

## 4. Changes from v1.4

| Change | Reason |
|---|---|
| + tasks, resolver_cache, page_signatures, eval_cases, extension_sessions, ai_models | Queue, resolver, evals, extension |
| + skills.autonomy_level, clean_run_count | Slider |
| − approvals (merged), browser_usage, mcp_connections (v2), templates_registry | Simpler |
| pii_vault.run_id removed | Just-in-time swap from profile tokens |
| audit_log.seq | Stable order |

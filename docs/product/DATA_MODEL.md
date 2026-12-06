# DATA_MODEL.md — changes to the database

Postgres + Drizzle + RLS. Enums only from `packages/shared/src/enums.ts`.

## 1. Remove (with their code, pages, routes, seed rows)

| Table / column | Why |
|---|---|
| `clients`, `client_fields`, `consents` | F-05: no client segregation |
| `tasks`, `deadlines` | F-05, F-10: no queue, no deadline tracking |
| `incidents` | F-17 |
| `audit_log.prev_hash`, `audit_log.hash` | F-17: plain audit log (keep `seq`, `at`, `actor`, `action`, `target`) |
| `retention_class` columns + 9-class enum | F-17: one setting `users.settings.session_retention_days` (default 90) |
| `skills.autonomy_level`, `skills.clean_run_count` | F-09 |
| `extension_sessions` page in settings | F-17 (keep the table for auth; no page) |
| `runs.task_id` | replaced by `runs.session_id` |

## 2. Add

| Table | Columns | Notes |
|---|---|---|
| `sessions` | id, user_id, org_id, title, chat_id, created_at, updated_at, delete_after | One per piece of work. Title from the first order. |
| `session_values` | id, session_id, name (`session.pan`), label, vault_token, source (`upload`/`you`/`ai_ask`), valid, created_at | Values the AI may name. Real value only in `pii_vault`. |
| `session_files` | id, session_id, name (`pan_card`), file_name, s3_key, sha256, size, mime | Files the AI may name for UPLOAD. |
| `run_steps.saved_step_id` | nullable | Link from a training step to the saved skill step |
| `runs.mode` | enum `training` / `replay` / `demo` / `prepare` | §1 of TRAINING_LOOP |
| `runs.session_id` | FK sessions | Every run belongs to a session |

## 3. Change

| Table | Change |
|---|---|
| `pii_vault` | Key by `session_id` (not client). Decrypt one value at typing time only. |
| `chats` / `messages` | A chat has one or more sessions; cards stored as `{t, v, data}` |
| `ai_usage` | Add `session_id`; purposes: `route`, `explore`, `repair`, `tidy`, `legality`, `summary`, `chat` |
| `skills` files | `recipe.json` steps use the format in TRAINING_LOOP §3 (`value: "session.x"`) |

## 4. Value names

| Rule | Example |
|---|---|
| Prefix `session.` + snake_case | `session.pan`, `session.legal_name`, `session.bank_ifsc` |
| Files: `file.` + name | `file.pan_card`, `file.lut_declaration` |
| Extracted from an upload | Text PDFs only: code reads the text on the server and pulls known patterns (PAN, GSTIN, IFSC, PIN, email, mobile) with regex + validators → `session.pan` etc., source `upload`. No AI. Scanned images: no extraction in v1 (the AI ASKs, the user types). |
| Asked by the AI | `ASK` op → `missing_data` card → stored with `source = ai_ask` |

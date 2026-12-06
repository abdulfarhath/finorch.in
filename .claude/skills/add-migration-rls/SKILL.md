---
name: add-migration-rls
description: Add a table or column with Drizzle including RLS, retention default and generated enums. Use when building B1 or any later schema change.
---

# Add a migration with RLS

| Step | Action |
|---|---|
| 1 | Table in `packages/db/schema/<table>.ts` with the common columns (`pre-cleanup-2026-12-06:archive/history/plan-v2.1/10-data-model.md` §0): `id` uuid v7, `org_id`, `user_id`, `retention_class` with a per-table default, `delete_after`, timestamps. |
| 2 | Enums come from the generated pg enums (`pnpm gen:enums`). No hand-written enum literals. |
| 3 | Generate the migration; add `ENABLE` + `FORCE ROW LEVEL SECURITY` and the policy `user_id = current_setting('app.user_id')::uuid`. |
| 4 | PII goes only in `pii_vault` as ciphertext. Other tables hold `vault_token`. |
| 5 | A schema change that is not in `docs/product/DATA_MODEL.md` is a major decision → `log-decision`. |

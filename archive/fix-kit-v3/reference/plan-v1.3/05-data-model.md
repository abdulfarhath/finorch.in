# 05 — Data Model

Database: Postgres (RDS, ap-south-1). ORM: Drizzle. Style: tables first, simple English.

## 0. Rules for every table

| Rule | Detail |
|---|---|
| `id` | UUID v7 (time-ordered) |
| `org_id` | On every table. Not used in v1 (one role, each user = own org). Ready for teams in v2. |
| `user_id` | Owner. RLS filters on it. |
| `retention_class` | Text key into `retention_policies` |
| `delete_after` | Timestamp. Daily job deletes when passed (unless legal hold). |
| `created_at`, `updated_at` | Timestamps (UTC) |
| RLS | Enabled and forced on every table. App sets `app.user_id` per request. |
| PII | Never stored in plain text outside `pii_vault` (ciphertext). Other tables hold tokens. |

---

## 1. ER diagram

```
 users ─┬─< api_keys
        ├─< contexts (clients) ─┬─< client_profile_fields
        │                       ├─< documents
        │                       ├─< consents
        │                       └─< data_requests
        ├─< agents ─< subagents ─< skills (versions) ─< skill_files
        │                 │
        │                 └─< rules (per domain/action)
        ├─< chats ─< messages (template JSON)
        ├─< runs ─┬─< run_steps ─< ai_usage
        │         ├─< gate_events
        │         ├─< approvals
        │         ├─< deadlines
        │         ├─< evidence
        │         ├─< browser_usage
        │         └─< pii_vault (run-scoped tokens)
        ├─< mcp_connections
        └─< audit_log (hash chain)

 global: retention_policies · templates_registry · incidents
 links:  runs.subagent_id → subagents · runs.skill_id → skills
         runs.context_id → contexts · runs.chat_id → chats
         pii_vault.context_id → contexts (profile tokens)
```

---

## 2. Table list

| Table | Key columns (plus the common columns from §0) | Notes |
|---|---|---|
| users | email, name, mfa_enabled, settings (jsonb: default model, adapter, limits) | One role |
| api_keys | provider (`anthropic`/`bedrock`), label, key_ciphertext, key_last4, status (`active`/`spare`/`revoked`), monthly_limit_tokens, alert_pct, last_tested_at | KMS envelope; never returned to client |
| contexts | kind (`client`/`project`/`none`), display_name_token, gstin_token, pan_token, notes | "Clients" in UI; tokens only |
| client_profile_fields | context_id, field (`client.pan`), value_token, value_plain (non-PII only), source (`manual`/`zoho_books`/`tally`/`sharepoint`), source_ref, fetched_at, valid, conflict_group | One row per field per source |
| pii_vault | token (`«PAN_1»`), context_id, run_id (nullable), pii_type, ciphertext, data_key_id | Run-scoped rows deleted at run end |
| documents | context_id, kind (`pan_card`…), s3_key, sha256, mime, size, source | SSE-KMS |
| agents | name, slug, description, icon, keywords[] | Folder of sub-agents |
| subagents | agent_id, name, slug, description, keywords[], examples[], status (`draft`/`active`/`disabled`), current_skill_id, run_count, avg_tokens | One task |
| skills | subagent_id, version, status (`draft`/`approved`/`revoked`), manifest_sha256, signature, kms_key_arn, approved_by, approved_at, created_from (`teach`/`repair`/`upload`/`edit`) | Immutable after approve |
| skill_files | skill_id, path, sha256, content (text) or s3_key | SKILL.md, recipe.json… |
| rules | domain, action, verdict (`allow`/`human`/`stop`), reason, source_url, proposed_by (`ai`/`user`/`system`), confirmed_by, confirmed_at, hard (bool) | Hard list cannot be changed by user |
| chats | title, kind (`orchestrator`) | Orchestrator threads |
| messages | chat_id, role (`user`/`assistant`), template (`agent_suggest`…), data (jsonb), text | Template JSON, not free text |
| runs | chat_id, subagent_id, skill_id, context_id, mode (`run`/`teach`), status (`queued`/`running`/`waiting`/`done`/`stopped`/`failed`), summary, started_at, ended_at, dbos_workflow_id | One execution |
| run_steps | run_id, step_no, intent, method (`api`/`replay`/`ai`/`human`/`code`), verdict, verdict_reason, verdict_source, result (`ok`/`repaired`/`failed`/`skipped`), error, started_at, ended_at | |
| ai_usage | run_id, step_no, chat_id, purpose, model, adapter, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, latency_ms | Raw counts only |
| browser_usage | run_id, steel_session_id, seconds, egress_ip | Cost driver |
| gate_events | run_id, gate (`LOGIN`/`CAPTCHA`/`OTP`/`AADHAAR`/`GSK`/`DSC`/`EVC`/`PAYMENT`/`SUBMIT`/`REVIEW`), opened_at, closed_at, outcome | |
| approvals | target_kind (`skill`/`rule`/`run_submit`), target_id, decision, decided_at | One role: user decides |
| deadlines | run_id, kind (`GSK_15_DAY`), due_at, reminders_sent (int[] days), done_at | EventBridge reminders |
| evidence | run_id, step_no, kind (`screenshot`/`trace`/`receipt`/`download`), s3_key, sha256, masked | |
| audit_log | actor_id, action, target_kind, target_id, meta (jsonb), at, prev_hash, hash | Hash chain + S3 Object Lock heads |
| mcp_connections | app (`m365`/`zoho_books`/`gdrive`/`tally`), scopes[], secret_arn, status, connected_at | Tokens in Secrets Manager (v2) |
| consents | context_id, notice_version, signed_at, s3_key, scope, withdrawn_at | Required before a run |
| data_requests | context_id, type (`access`/`correct`/`erase`), received_at, closed_at, result | DPDP rights |
| retention_policies | retention_class (PK), period, legal_basis, reviewed_by, reviewed_at | Global |
| incidents | detected_at, kind, severity, certin_reported_at, dpb_reported_at, summary | CERT-In 6 h |
| templates_registry | name (`agent_suggest`…), version, json_schema, enabled | Global; 17 templates |

---

## 3. Drizzle schema (core tables)

```ts
// packages/db/src/schema.ts
import {
  pgTable, uuid, text, timestamp, integer, boolean, jsonb, pgEnum, index, uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const common = {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`), // check: extension or app-side uuidv7
  orgId: uuid("org_id").notNull(),
  retentionClass: text("retention_class").notNull(),
  deleteAfter: timestamp("delete_after", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

export const users = pgTable("users", {
  ...common,
  email: text("email").notNull(),
  name: text("name"),
  mfaEnabled: boolean("mfa_enabled").notNull().default(false),
  settings: jsonb("settings").$type<{ adapter: "anthropic" | "bedrock"; model: string }>(),
}, (t) => [uniqueIndex("users_email_uq").on(t.email)]);

export const providerEnum = pgEnum("provider", ["anthropic", "bedrock"]);
export const keyStatusEnum = pgEnum("key_status", ["active", "spare", "revoked"]);

export const apiKeys = pgTable("api_keys", {
  ...common,
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: providerEnum("provider").notNull(),
  label: text("label").notNull(),
  keyCiphertext: text("key_ciphertext").notNull(),   // KMS envelope (base64)
  keyLast4: text("key_last4").notNull(),
  status: keyStatusEnum("status").notNull().default("active"),
  monthlyLimitTokens: integer("monthly_limit_tokens"),
  alertPct: integer("alert_pct").notNull().default(80),
  lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
}, (t) => [index("api_keys_user_idx").on(t.userId)]);

export const contexts = pgTable("contexts", {
  ...common,
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"client" | "project" | "none">().notNull(),
  displayNameToken: text("display_name_token").notNull(),
  panToken: text("pan_token"),
  gstinToken: text("gstin_token"),
});

export const piiVault = pgTable("pii_vault", {
  ...common,
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull(),                 // «PAN_1»
  contextId: uuid("context_id").references(() => contexts.id, { onDelete: "cascade" }),
  runId: uuid("run_id"),                          // set = run-scoped, deleted at run end
  piiType: text("pii_type").notNull(),            // PAN, GSTIN, AADHAAR_LAST4, BANK, NAME, ADDR…
  ciphertext: text("ciphertext").notNull(),
  dataKeyId: text("data_key_id").notNull(),
}, (t) => [uniqueIndex("pii_vault_user_token_uq").on(t.userId, t.token)]);

export const agents = pgTable("agents", {
  ...common,
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  description: text("description"),
  keywords: text("keywords").array().notNull().default(sql`'{}'::text[]`),
}, (t) => [uniqueIndex("agents_user_slug_uq").on(t.userId, t.slug)]);

export const subagentStatus = pgEnum("subagent_status", ["draft", "active", "disabled"]);

export const subagents = pgTable("subagents", {
  ...common,
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  description: text("description"),
  keywords: text("keywords").array().notNull().default(sql`'{}'::text[]`),
  examples: text("examples").array().notNull().default(sql`'{}'::text[]`),
  status: subagentStatus("status").notNull().default("draft"),
  currentSkillId: uuid("current_skill_id"),
  runCount: integer("run_count").notNull().default(0),
  avgTokens: integer("avg_tokens"),
}, (t) => [uniqueIndex("subagents_agent_slug_uq").on(t.agentId, t.slug)]);

export const skillStatus = pgEnum("skill_status", ["draft", "approved", "revoked"]);

export const skills = pgTable("skills", {
  ...common,
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  subagentId: uuid("subagent_id").notNull().references(() => subagents.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  status: skillStatus("status").notNull().default("draft"),
  manifestSha256: text("manifest_sha256").notNull(),
  signature: text("signature"),                   // null until approved
  kmsKeyArn: text("kms_key_arn"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  createdFrom: text("created_from").$type<"teach" | "repair" | "upload" | "edit">().notNull(),
}, (t) => [uniqueIndex("skills_subagent_version_uq").on(t.subagentId, t.version)]);

export const skillFiles = pgTable("skill_files", {
  ...common,
  userId: uuid("user_id").notNull(),
  skillId: uuid("skill_id").notNull().references(() => skills.id, { onDelete: "cascade" }),
  path: text("path").notNull(),
  sha256: text("sha256").notNull(),
  content: text("content").notNull(),
});

export const verdictEnum = pgEnum("verdict", ["allow", "human", "stop"]);

export const rules = pgTable("rules", {
  ...common,
  userId: uuid("user_id").notNull(),
  domain: text("domain").notNull(),
  action: text("action").notNull(),
  verdict: verdictEnum("verdict").notNull(),
  reason: text("reason").notNull(),
  sourceUrl: text("source_url"),
  proposedBy: text("proposed_by").$type<"ai" | "user" | "system">().notNull(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }), // AI "allow" needs this
  hard: boolean("hard").notNull().default(false),                 // system hard list
}, (t) => [uniqueIndex("rules_user_domain_action_uq").on(t.userId, t.domain, t.action)]);

export const runStatus = pgEnum("run_status",
  ["queued", "running", "waiting", "done", "stopped", "failed"]);

export const runs = pgTable("runs", {
  ...common,
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatId: uuid("chat_id"),
  subagentId: uuid("subagent_id").references(() => subagents.id),
  skillId: uuid("skill_id").references(() => skills.id),
  contextId: uuid("context_id").references(() => contexts.id),
  mode: text("mode").$type<"run" | "teach">().notNull(),
  status: runStatus("status").notNull().default("queued"),
  summary: text("summary"),
  dbosWorkflowId: text("dbos_workflow_id"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  endedAt: timestamp("ended_at", { withTimezone: true }),
}, (t) => [index("runs_user_status_idx").on(t.userId, t.status)]);

export const methodEnum = pgEnum("step_method", ["api", "replay", "ai", "human", "code"]);

export const runSteps = pgTable("run_steps", {
  ...common,
  userId: uuid("user_id").notNull(),
  runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  stepNo: integer("step_no").notNull(),
  intent: text("intent").notNull(),
  method: methodEnum("method").notNull(),
  verdict: verdictEnum("verdict").notNull(),
  verdictReason: text("verdict_reason"),
  verdictSource: text("verdict_source"),
  result: text("result").$type<"ok" | "repaired" | "failed" | "skipped">(),
  error: text("error"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  endedAt: timestamp("ended_at", { withTimezone: true }),
}, (t) => [uniqueIndex("run_steps_run_step_uq").on(t.runId, t.stepNo)]);

export const aiUsage = pgTable("ai_usage", {
  ...common,
  userId: uuid("user_id").notNull(),
  runId: uuid("run_id"),
  stepNo: integer("step_no"),
  chatId: uuid("chat_id"),
  purpose: text("purpose").$type<
    "route" | "chat" | "plan" | "repair" | "skill_writer" | "legal_check">().notNull(),
  model: text("model").notNull(),
  adapter: providerEnum("adapter").notNull(),
  inputTokens: integer("input_tokens").notNull(),
  outputTokens: integer("output_tokens").notNull(),
  cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
  cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
  latencyMs: integer("latency_ms"),
}, (t) => [index("ai_usage_user_created_idx").on(t.userId, t.createdAt)]);

export const gateEvents = pgTable("gate_events", {
  ...common,
  userId: uuid("user_id").notNull(),
  runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  gate: text("gate").$type<
    "LOGIN" | "CAPTCHA" | "OTP" | "AADHAAR" | "GSK" | "DSC" | "EVC" | "PAYMENT" | "SUBMIT" | "REVIEW">().notNull(),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  outcome: text("outcome"),
});

export const evidence = pgTable("evidence", {
  ...common,
  userId: uuid("user_id").notNull(),
  runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  stepNo: integer("step_no"),
  kind: text("kind").$type<"screenshot" | "trace" | "receipt" | "download">().notNull(),
  s3Key: text("s3_key").notNull(),
  sha256: text("sha256").notNull(),
  masked: boolean("masked").notNull().default(true),
});

export const messages = pgTable("messages", {
  ...common,
  userId: uuid("user_id").notNull(),
  chatId: uuid("chat_id").notNull(),
  role: text("role").$type<"user" | "assistant">().notNull(),
  template: text("template"),        // e.g. "agent_suggest"; null for user text
  data: jsonb("data"),               // validated against templates_registry.json_schema
  text: text("text"),
});

export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  orgId: uuid("org_id").notNull(),
  actorId: uuid("actor_id").notNull(),
  action: text("action").notNull(),          // "api_key.add", "skill.approve", "run.start"…
  targetKind: text("target_kind").notNull(),
  targetId: uuid("target_id"),
  meta: jsonb("meta"),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  prevHash: text("prev_hash").notNull(),
  hash: text("hash").notNull(),
  retentionClass: text("retention_class").notNull().default("audit"),
  deleteAfter: timestamp("delete_after", { withTimezone: true }),
});
```

Other tables (`client_profile_fields`, `documents`, `browser_usage`, `approvals`, `deadlines`, `mcp_connections`, `consents`, `data_requests`, `retention_policies`, `incidents`, `templates_registry`, `chats`) follow the same pattern with the columns in §2.

---

## 4. RLS policy (example)

```sql
-- run once per table (generated by a migration helper)
ALTER TABLE runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE runs FORCE ROW LEVEL SECURITY;

CREATE POLICY runs_owner_select ON runs
  FOR SELECT USING (user_id = current_setting('app.user_id')::uuid);
CREATE POLICY runs_owner_modify ON runs
  FOR ALL USING (user_id = current_setting('app.user_id')::uuid)
  WITH CHECK (user_id = current_setting('app.user_id')::uuid);

-- app role has no BYPASSRLS; migrations use a separate owner role
-- per request (inside a transaction):
--   SELECT set_config('app.user_id', $1, true);
```

```ts
// packages/db/src/withUser.ts
export async function withUser<T>(db: Db, userId: string, fn: (tx: Tx) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
    return fn(tx);
  });
}
```

Isolation test (CI): create user A and user B; as A, select B's runs, skills, vault rows → must return 0 rows; insert with B's user_id → must fail.

---

## 5. Audit hash chain (example)

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION audit_chain() RETURNS trigger AS $$
DECLARE last_hash text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('audit_log_chain'));
  SELECT hash INTO last_hash FROM audit_log ORDER BY at DESC, id DESC LIMIT 1;
  NEW.prev_hash := COALESCE(last_hash, repeat('0', 64));
  NEW.hash := encode(digest(
      NEW.prev_hash || '|' || NEW.actor_id || '|' || NEW.action || '|' ||
      NEW.target_kind || '|' || COALESCE(NEW.target_id::text, '') || '|' ||
      COALESCE(NEW.meta::text, '') || '|' || NEW.at::text, 'sha256'), 'hex');
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER audit_chain_bi BEFORE INSERT ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_chain();

-- no UPDATE/DELETE for the app role
REVOKE UPDATE, DELETE ON audit_log FROM app_role;
```

| Control | Detail |
|---|---|
| Chain head export | Hourly job writes latest `hash` + `id` to S3 with Object Lock (compliance mode) |
| Verify job | Daily: recompute chain; compare with S3 heads; mismatch → incident |
| What is logged | API key add/remove/test, skill draft/approve/revoke, rule confirm, run start/stop, checkpoint open/close, data request, export, delete |

---

## 6. Retention policies (seed)

| retention_class | Period | Legal basis |
|---|---|---|
| run_temp | End of run | Data minimisation (DPDP) |
| ops_short | 30 days (check) | Operations |
| logs_certin | 180 days | CERT-In Directions 2022 |
| evidence_tax | GST record period (check: CGST s.36) | Tax law |
| profile | Until erasure request (unless legal hold) | Consent |
| audit | Longest related class | Accountability |
| account | Until account deletion | Contract |

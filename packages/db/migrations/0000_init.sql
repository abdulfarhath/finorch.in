CREATE TYPE "public"."act_op" AS ENUM('CLICK', 'TYPE', 'SELECT', 'UPLOAD', 'SCROLL', 'WAIT', 'DONE', 'BLOCKED');--> statement-breakpoint
CREATE TYPE "public"."ai_purpose" AS ENUM('resolve', 'recipe_write', 'legality_proposal', 'orchestrator', 'change_summary', 'eval');--> statement-breakpoint
CREATE TYPE "public"."autonomy" AS ENUM('suggest', 'fill_pause_page', 'fill_all_review');--> statement-breakpoint
CREATE TYPE "public"."card" AS ENUM('your_turn', 'field_review', 'missing_data', 'result', 'error', 'rule_confirm', 'agent_suggest', 'text');--> statement-breakpoint
CREATE TYPE "public"."evidence_kind" AS ENUM('screenshot', 'receipt', 'download', 'field_sheet');--> statement-breakpoint
CREATE TYPE "public"."extension_session_status" AS ENUM('active', 'revoked', 'expired');--> statement-breakpoint
CREATE TYPE "public"."field_state" AS ENUM('filled', 'empty', 'error', 'disabled');--> statement-breakpoint
CREATE TYPE "public"."gate_kind" AS ENUM('LOGIN', 'CAPTCHA', 'OTP', 'AADHAAR', 'GSK', 'DSC', 'EVC', 'PAYMENT', 'SUBMIT', 'BLOCKED', 'MISSING_DATA', 'PORTAL_DOWN');--> statement-breakpoint
CREATE TYPE "public"."retention_class" AS ENUM('account', 'client_profile', 'documents', 'evidence_tax', 'run_logs', 'ai_usage', 'audit', 'security_logs', 'eval_data');--> statement-breakpoint
CREATE TYPE "public"."rule_verdict" AS ENUM('allow', 'human', 'stop');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('queued', 'running', 'waiting_human', 'paused', 'ready_to_submit', 'done', 'failed', 'stopped');--> statement-breakpoint
CREATE TYPE "public"."step_method" AS ENUM('api', 'replay', 'cache', 'rule', 'ai', 'human');--> statement-breakpoint
CREATE TYPE "public"."task_status" AS ENUM('todo', 'needs_you', 'running', 'done', 'blocked');--> statement-breakpoint
CREATE TYPE "public"."tier" AS ENUM('T0_api', 'T1_cache', 'T2_rule', 'T3_ai', 'H_human');--> statement-breakpoint
CREATE TYPE "public"."value_source" AS ENUM('manual', 'upload', 'you');--> statement-breakpoint
CREATE TABLE "agents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'account' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"colour" text NOT NULL,
	"icon" text NOT NULL,
	"keywords" text[] DEFAULT '{}' NOT NULL,
	CONSTRAINT "agents_user_id_slug_unique" UNIQUE("user_id","slug")
);
--> statement-breakpoint
CREATE TABLE "ai_models" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'account' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"purpose" "ai_purpose" NOT NULL,
	"model_id" text NOT NULL,
	"pinned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"eval_score" real,
	CONSTRAINT "ai_models_purpose_unique" UNIQUE("purpose")
);
--> statement-breakpoint
CREATE TABLE "ai_usage" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'ai_usage' NOT NULL,
	"delete_after" timestamp with time zone DEFAULT now() + interval '2 years',
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"run_id" uuid,
	"purpose" "ai_purpose" NOT NULL,
	"model" text NOT NULL,
	"input_t" integer DEFAULT 0 NOT NULL,
	"output_t" integer DEFAULT 0 NOT NULL,
	"cache_read_t" integer DEFAULT 0 NOT NULL,
	"cache_write_t" integer DEFAULT 0 NOT NULL,
	"ms" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'account' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text DEFAULT 'anthropic' NOT NULL,
	"label" text NOT NULL,
	"key_ciphertext" text NOT NULL,
	"key_last4" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"last_tested_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'audit' NOT NULL,
	"delete_after" timestamp with time zone DEFAULT now() + interval '8 years',
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "audit_log_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"target" text,
	"prev_hash" text,
	"hash" text NOT NULL,
	CONSTRAINT "audit_log_seq_unique" UNIQUE("seq")
);
--> statement-breakpoint
CREATE TABLE "chats" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'run_logs' NOT NULL,
	"delete_after" timestamp with time zone DEFAULT now() + interval '2 years',
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text
);
--> statement-breakpoint
CREATE TABLE "client_fields" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'client_profile' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"field" text NOT NULL,
	"vault_token" uuid,
	"plain_value" text,
	"source" "value_source" DEFAULT 'manual' NOT NULL,
	"valid" boolean DEFAULT false NOT NULL,
	CONSTRAINT "client_fields_client_id_field_unique" UNIQUE("client_id","field")
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'client_profile' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"display_name" text NOT NULL,
	"kind" text DEFAULT 'other' NOT NULL,
	"notes" text,
	"restricted" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "consents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'client_profile' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"version" text NOT NULL,
	"s3_key" text,
	"signed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deadlines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'run_logs' NOT NULL,
	"delete_after" timestamp with time zone DEFAULT now() + interval '2 years',
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"reminded_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'documents' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"key" text NOT NULL,
	"s3_key" text NOT NULL,
	"sha256" text NOT NULL,
	"mime" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "eval_cases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'eval_data' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source_run_id" uuid,
	"page_sig" text NOT NULL,
	"step" jsonb NOT NULL,
	"snapshot" jsonb NOT NULL,
	"expected" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evidence" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'evidence_tax' NOT NULL,
	"delete_after" timestamp with time zone DEFAULT now() + interval '8 years',
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"step_id" text,
	"kind" "evidence_kind" NOT NULL,
	"s3_key" text NOT NULL,
	"sha256" text NOT NULL,
	"masked" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extension_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'account' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"device_label" text NOT NULL,
	"ext_version" text NOT NULL,
	"last_seen" timestamp with time zone,
	"status" "extension_session_status" DEFAULT 'active' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gate_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'run_logs' NOT NULL,
	"delete_after" timestamp with time zone DEFAULT now() + interval '2 years',
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"step_id" text,
	"kind" "gate_kind" NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'security_logs' NOT NULL,
	"delete_after" timestamp with time zone DEFAULT now() + interval '2 years',
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"detected_at" timestamp with time zone NOT NULL,
	"certin_reported_at" timestamp with time zone,
	"dpb_reported_at" timestamp with time zone,
	"summary" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'run_logs' NOT NULL,
	"delete_after" timestamp with time zone DEFAULT now() + interval '2 years',
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"chat_id" uuid NOT NULL,
	"role" text NOT NULL,
	"card" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "page_signatures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'eval_data' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sig" text NOT NULL,
	"url_pattern" text NOT NULL,
	"static_text_set" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"first_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"client_count" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "page_signatures_sig_unique" UNIQUE("sig")
);
--> statement-breakpoint
CREATE TABLE "pii_vault" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'client_profile' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"token" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"pii_type" text NOT NULL,
	"ciphertext" text NOT NULL,
	"data_key_id" text NOT NULL,
	CONSTRAINT "pii_vault_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "resolver_cache" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'eval_data' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"page_sig" text NOT NULL,
	"intent" text NOT NULL,
	"fingerprint" jsonb NOT NULL,
	"hits" integer DEFAULT 0 NOT NULL,
	"last_ok" timestamp with time zone,
	"last_fail" timestamp with time zone,
	CONSTRAINT "resolver_cache_user_id_page_sig_intent_unique" UNIQUE("user_id","page_sig","intent")
);
--> statement-breakpoint
CREATE TABLE "rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'account' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"domain" text NOT NULL,
	"action" text NOT NULL,
	"verdict" "rule_verdict" NOT NULL,
	"api_call_allowed" boolean DEFAULT false NOT NULL,
	"excerpts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"terms_hash" text,
	"review_needed" boolean DEFAULT false NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	CONSTRAINT "rules_user_id_domain_action_unique" UNIQUE("user_id","domain","action")
);
--> statement-breakpoint
CREATE TABLE "run_steps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'run_logs' NOT NULL,
	"delete_after" timestamp with time zone DEFAULT now() + interval '2 years',
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"step_id" text NOT NULL,
	"page_sig" text,
	"tier" "tier",
	"method" "step_method",
	"ok" boolean,
	"failure_class" text,
	"ms" integer,
	"ai_turns" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'run_logs' NOT NULL,
	"delete_after" timestamp with time zone DEFAULT now() + interval '2 years',
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"status" "run_status" DEFAULT 'queued' NOT NULL,
	"autonomy_level" "autonomy" NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"tokens_total" integer DEFAULT 0 NOT NULL,
	"active_human_s" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skill_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'account' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"path" text NOT NULL,
	"sha256" text NOT NULL,
	CONSTRAINT "skill_files_skill_id_path_unique" UNIQUE("skill_id","path")
);
--> statement-breakpoint
CREATE TABLE "skills" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'account' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"subagent_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content_hash" text NOT NULL,
	"kms_signature" text,
	"autonomy_level" "autonomy" DEFAULT 'suggest' NOT NULL,
	"clean_run_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	CONSTRAINT "skills_subagent_id_version_unique" UNIQUE("subagent_id","version")
);
--> statement-breakpoint
CREATE TABLE "subagents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'account' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"keywords" text[] DEFAULT '{}' NOT NULL,
	"examples" text[] DEFAULT '{}' NOT NULL,
	CONSTRAINT "subagents_agent_id_slug_unique" UNIQUE("agent_id","slug")
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'run_logs' NOT NULL,
	"delete_after" timestamp with time zone DEFAULT now() + interval '2 years',
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"subagent_id" uuid NOT NULL,
	"due_at" timestamp with time zone,
	"status" "task_status" DEFAULT 'todo' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'account' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"mfa_enabled" boolean DEFAULT false NOT NULL,
	"settings" jsonb DEFAULT '{"monthlyTokenLimit":2000000,"alertPct":80,"defaultAutonomy":"suggest"}'::jsonb NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_fields" ADD CONSTRAINT "client_fields_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_fields" ADD CONSTRAINT "client_fields_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_fields" ADD CONSTRAINT "client_fields_vault_token_pii_vault_token_fk" FOREIGN KEY ("vault_token") REFERENCES "public"."pii_vault"("token") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deadlines" ADD CONSTRAINT "deadlines_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deadlines" ADD CONSTRAINT "deadlines_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_sessions" ADD CONSTRAINT "extension_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gate_events" ADD CONSTRAINT "gate_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gate_events" ADD CONSTRAINT "gate_events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_chat_id_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chats"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pii_vault" ADD CONSTRAINT "pii_vault_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pii_vault" ADD CONSTRAINT "pii_vault_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resolver_cache" ADD CONSTRAINT "resolver_cache_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rules" ADD CONSTRAINT "rules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rules" ADD CONSTRAINT "rules_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_steps" ADD CONSTRAINT "run_steps_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_steps" ADD CONSTRAINT "run_steps_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_files" ADD CONSTRAINT "skill_files_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_files" ADD CONSTRAINT "skill_files_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skills" ADD CONSTRAINT "skills_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skills" ADD CONSTRAINT "skills_subagent_id_subagents_id_fk" FOREIGN KEY ("subagent_id") REFERENCES "public"."subagents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skills" ADD CONSTRAINT "skills_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subagents" ADD CONSTRAINT "subagents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subagents" ADD CONSTRAINT "subagents_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_subagent_id_subagents_id_fk" FOREIGN KEY ("subagent_id") REFERENCES "public"."subagents"("id") ON DELETE no action ON UPDATE no action;
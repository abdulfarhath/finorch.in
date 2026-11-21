CREATE TABLE "teach_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'eval_data' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"agent_id" uuid,
	"subagent_id" uuid,
	"status" text DEFAULT 'recording' NOT NULL,
	"trace_key" text,
	"draft" jsonb,
	"skill_id" uuid
);
--> statement-breakpoint
ALTER TABLE "teach_sessions" ADD CONSTRAINT "teach_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teach_sessions" ADD CONSTRAINT "teach_sessions_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teach_sessions" ADD CONSTRAINT "teach_sessions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teach_sessions" ADD CONSTRAINT "teach_sessions_subagent_id_subagents_id_fk" FOREIGN KEY ("subagent_id") REFERENCES "public"."subagents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teach_sessions" ADD CONSTRAINT "teach_sessions_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- RLS + grants for the new table (owner_only on user_id; A-16).
SELECT orchesh_secure_tables();

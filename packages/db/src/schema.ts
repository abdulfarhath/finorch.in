/**
 * Orchesh schema — every table in docs/10 §2 with the common columns (docs/10 §0).
 * Enums come from ./gen/enums.ts only. PII lives only in pii_vault as ciphertext.
 * RLS (enable + force + policy) is added in the migrations, not here.
 */
import { sql } from "drizzle-orm";
import {
  bigint, boolean, integer, jsonb, pgTable, real, text, timestamp, unique, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";
import type { Autonomy, HandoverKind, RetentionClass } from "@orchesh/shared";
import type { TeachDraft } from "./teach.ts";
import {
  aiPurposeEnum, evidenceKindEnum, gateKindEnum, ruleVerdictEnum, runModeEnum, runStatusEnum, stepMethodEnum,
} from "./gen/enums.ts";
import {
  autonomyEnum, extensionSessionStatusEnum, retentionClassEnum, taskStatusEnum, tierEnum, valueSourceEnum,
} from "./legacy-enums.ts";
import { uuidv7 } from "./uuidv7.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** Default retention period per class (docs/14 Q-109 — CHECK with CA/lawyer). null = kept until deleted. */
const RETENTION_YEARS: Record<RetentionClass, number | null> = {
  account: null,
  client_profile: null,
  documents: null,
  evidence_tax: 8,
  run_logs: 2,
  ai_usage: 2,
  audit: 8,
  security_logs: 2,
  eval_data: null,
};

/** Common columns for every table. The retention class and delete date default per table. */
const base = (rc: RetentionClass) => {
  const years = RETENTION_YEARS[rc];
  const deleteAfter = ts("delete_after");
  return {
    id: uuid("id").primaryKey().$defaultFn(uuidv7),
    orgId: uuid("org_id"), // unused in v1 (teams are v2)
    retentionClass: retentionClassEnum("retention_class").notNull().default(rc),
    deleteAfter: years === null ? deleteAfter : deleteAfter.default(sql.raw(`now() + interval '${years} years'`)),
    legalHold: boolean("legal_hold").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
  };
};

/** Common columns + owner. RLS filters on user_id. */
const owned = (rc: RetentionClass) => ({
  ...base(rc),
  userId: uuid("user_id").notNull().references(() => users.id),
});

const approval = () => ({
  approvedBy: uuid("approved_by").references(() => users.id),
  approvedAt: ts("approved_at"),
});

/**
 * Outer-loop memory that must survive an app restart (engine/loop.ts): pauses already taken, the step the loop
 * looked at last, the off-page wait count. Step ids and page signatures only, never values.
 */
export interface RunLoopState {
  /** fill_all_review: SUBMIT steps whose review stop was taken. */
  reviewed?: string[];
  /** fill_pause_page: steps whose end-of-page pause was taken. */
  pagePaused?: string[];
  /** New page signatures already paused on (portal release, docs/04 §3). */
  watched?: string[];
  /** Step the loop looked at last. */
  current?: string;
  /** Autofill: polls spent waiting for this step's page. */
  offPage?: { stepId: string; polls: number };
  /** Step whose act was sent and has no step row yet: after a restart the act may have run, so it is never sent again. */
  inFlight?: string;
  /** Model requests the step has used (R4: the cap of 3 holds across pauses, reconnects and restarts). */
  turns?: { stepId: string; n: number };
}

export interface UserSettings {
  monthlyTokenLimit: number;
  alertPct: number;
  defaultAutonomy: Autonomy;
}

// ── Account ────────────────────────────────────────────────────────────────

export const users = pgTable("users", {
  ...base("account"),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  emailVerified: boolean("email_verified").notNull().default(false), // better-auth
  image: text("image"), // better-auth core field, unused
  mfaEnabled: boolean("mfa_enabled").notNull().default(false), // better-auth twoFactorEnabled
  settings: jsonb("settings").$type<UserSettings>().notNull()
    .default({ monthlyTokenLimit: 2_000_000, alertPct: 80, defaultAutonomy: "suggest" }),
});

export const apiKeys = pgTable("api_keys", {
  ...owned("account"),
  provider: text("provider").notNull().default("anthropic"),
  label: text("label").notNull(),
  keyCiphertext: text("key_ciphertext").notNull(),
  keyLast4: text("key_last4").notNull(),
  status: text("status").notNull().default("active"),
  lastTestedAt: ts("last_tested_at"),
});

export const extensionSessions = pgTable("extension_sessions", {
  ...owned("account"),
  deviceLabel: text("device_label").notNull(),
  extVersion: text("ext_version").notNull(),
  lastSeen: ts("last_seen"),
  status: extensionSessionStatusEnum("status").notNull().default("active"),
  tokenHash: text("token_hash").notNull().unique(), // sha256 hex of the opaque device token; the token itself is never stored
});

/** One-time pairing codes (Settings → Devices → Pair). Only the sha256 of the code is stored. */
export const extensionPairCodes = pgTable("extension_pair_codes", {
  ...owned("security_logs"),
  codeHash: text("code_hash").notNull().unique(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
});

// ── Auth (better-auth tables; read and written only by better-auth on the jobs role) ──
// user_id on sessions / accounts / two_factors -> owner_only RLS. verifications has no owner;
// migration 0002 keeps it closed to the app role.

export const sessions = pgTable("sessions", {
  ...owned("security_logs"),
  token: text("token").notNull().unique(),
  expiresAt: ts("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
});

export const accounts = pgTable("accounts", {
  ...owned("account"),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(), // "credential" = email + password
  password: text("password"), // scrypt hash
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: ts("access_token_expires_at"),
  refreshTokenExpiresAt: ts("refresh_token_expires_at"),
  scope: text("scope"),
});

export const verifications = pgTable("verifications", {
  ...base("security_logs"),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: ts("expires_at").notNull(),
});

export const twoFactors = pgTable("two_factors", {
  ...owned("account"),
  secret: text("secret").notNull(), // encrypted by better-auth with BETTER_AUTH_SECRET
  backupCodes: text("backup_codes").notNull(), // encrypted
  verified: boolean("verified").notNull().default(true),
  failedVerificationCount: integer("failed_verification_count").notNull().default(0),
  lockedUntil: ts("locked_until"),
});

// ── Clients ────────────────────────────────────────────────────────────────

export const clients = pgTable("clients", {
  ...owned("client_profile"),
  displayName: text("display_name").notNull(), // non-PII display only
  kind: text("kind").notNull().default("other"), // proprietor | partnership | company | llp | other
  notes: text("notes"),
  restricted: boolean("restricted").notNull().default(false), // erasure asked, legal retention still runs (docs/11 L7)
});

export const piiVault = pgTable("pii_vault", {
  ...owned("client_profile"),
  token: uuid("token").notNull().unique().$defaultFn(uuidv7),
  clientId: uuid("client_id").notNull().references(() => clients.id),
  piiType: text("pii_type").notNull(),
  ciphertext: text("ciphertext").notNull(),
  dataKeyId: text("data_key_id").notNull(),
});

export const clientFields = pgTable("client_fields", {
  ...owned("client_profile"),
  clientId: uuid("client_id").notNull().references(() => clients.id),
  field: text("field").notNull(), // bind name, e.g. client.pan
  vaultToken: uuid("vault_token").references(() => piiVault.token),
  plainValue: text("plain_value"), // non-PII only
  source: valueSourceEnum("source").notNull().default("manual"),
  valid: boolean("valid").notNull().default(false),
}, (t) => [unique().on(t.clientId, t.field)]);

export const documents = pgTable("documents", {
  ...owned("documents"),
  clientId: uuid("client_id").notNull().references(() => clients.id),
  key: text("key").notNull(), // e.g. docs.pan_card
  s3Key: text("s3_key").notNull(),
  sha256: text("sha256").notNull(),
  mime: text("mime").notNull(),
});

export const consents = pgTable("consents", {
  ...owned("client_profile"),
  clientId: uuid("client_id").notNull().references(() => clients.id),
  version: text("version").notNull(),
  s3Key: text("s3_key"),
  signedAt: ts("signed_at").notNull(),
});

// ── Agents and skills ──────────────────────────────────────────────────────

export const agents = pgTable("agents", {
  ...owned("account"),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  colour: text("colour").notNull(),
  icon: text("icon").notNull(),
  keywords: text("keywords").array().notNull().default([]),
}, (t) => [unique().on(t.userId, t.slug)]);

export const subagents = pgTable("subagents", {
  ...owned("account"),
  agentId: uuid("agent_id").notNull().references(() => agents.id),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  keywords: text("keywords").array().notNull().default([]),
  examples: text("examples").array().notNull().default([]),
}, (t) => [unique().on(t.agentId, t.slug)]);

export const skills = pgTable("skills", {
  ...owned("account"),
  subagentId: uuid("subagent_id").notNull().references(() => subagents.id),
  version: integer("version").notNull(),
  contentHash: text("content_hash").notNull(),
  kmsSignature: text("kms_signature"),
  autonomyLevel: autonomyEnum("autonomy_level").notNull().default("suggest"),
  cleanRunCount: integer("clean_run_count").notNull().default(0),
  status: text("status").notNull().default("draft"), // draft | approved | retired
  ...approval(),
}, (t) => [unique().on(t.subagentId, t.version)]);

export const skillFiles = pgTable("skill_files", {
  ...owned("account"),
  skillId: uuid("skill_id").notNull().references(() => skills.id),
  path: text("path").notNull(), // recipe.json, fieldmap.json, gates.json, tests.json
  sha256: text("sha256").notNull(),
}, (t) => [unique().on(t.skillId, t.path)]);

export const rules = pgTable("rules", {
  ...owned("account"),
  domain: text("domain").notNull(),
  action: text("action").notNull(),
  verdict: ruleVerdictEnum("verdict").notNull(),
  apiCallAllowed: boolean("api_call_allowed").notNull().default(false),
  excerpts: jsonb("excerpts").$type<string[]>().notNull().default([]),
  termsHash: text("terms_hash"),
  reviewNeeded: boolean("review_needed").notNull().default(false),
  ...approval(),
}, (t) => [unique().on(t.userId, t.domain, t.action)]);

// ── Teach sessions (B6.2, docs/05) ──────────────────────────────────────────
// One demonstration: who records, whose profile values are hashed for the local bind match, where the skill may go.
// Structure only: the trace blob and the draft hold roles, labels, bind names and page signatures, never a value.

export const teachSessions = pgTable("teach_sessions", {
  ...owned("eval_data"),
  clientId: uuid("client_id").notNull().references(() => clients.id),
  agentId: uuid("agent_id").references(() => agents.id), // optional placement target
  subagentId: uuid("subagent_id").references(() => subagents.id), // optional: new version of this sub-agent
  status: text("status").notNull().default("recording"), // TEACH_STATUSES (teach.ts)
  traceKey: text("trace_key"), // BlobStore key of the uploaded trace
  draft: jsonb("draft").$type<TeachDraft>(), // checker + dry run + placement; recipe only when the checker passed
  skillId: uuid("skill_id").references(() => skills.id), // set on approve
});

// ── Tasks and runs ─────────────────────────────────────────────────────────

export const tasks = pgTable("tasks", {
  ...owned("run_logs"),
  clientId: uuid("client_id").notNull().references(() => clients.id),
  subagentId: uuid("subagent_id").notNull().references(() => subagents.id),
  dueAt: ts("due_at"),
  status: taskStatusEnum("status").notNull().default("todo"),
});

export const runs = pgTable("runs", {
  ...owned("run_logs"),
  taskId: uuid("task_id").notNull().references(() => tasks.id),
  skillId: uuid("skill_id").notNull().references(() => skills.id),
  status: runStatusEnum("status").notNull().default("queued"), // legal moves: RUN_TRANSITIONS (runs.ts) + trigger (0004)
  // Fail closed (R11): B4.6 sets replay (AI fills) only where automation is allowed.
  mode: runModeEnum("mode").notNull().default("prepare"),
  autonomyLevel: autonomyEnum("autonomy_level").notNull(),
  confirmedStepId: text("confirmed_step_id"), // last recipe step whose expect passed and was confirmed; resume after it
  startedAt: ts("started_at"),
  endedAt: ts("ended_at"),
  tokensTotal: integer("tokens_total").notNull().default(0),
  activeHumanS: integer("active_human_s").notNull().default(0),
  loopState: jsonb("loop_state").$type<RunLoopState>().notNull().default({}), // engine/loop.ts, written with each pause
}, (t) => [
  // One active run per task: a double start cannot create two runs on one portal session.
  uniqueIndex("runs_one_active_per_task").on(t.taskId)
    .where(sql`${t.status} not in ('done', 'failed', 'stopped')`),
]);

export const runSteps = pgTable("run_steps", {
  ...owned("run_logs"),
  runId: uuid("run_id").notNull().references(() => runs.id),
  stepId: text("step_id").notNull(),
  pageSig: text("page_sig"),
  tier: tierEnum("tier"),
  method: stepMethodEnum("method"),
  ok: boolean("ok"),
  failureClass: text("failure_class"),
  ms: integer("ms"),
  aiTurns: integer("ai_turns").notNull().default(0),
  position: integer("position"), // index of step_id in the run's recipe: the run page lists steps in recipe order
}, (t) => [unique().on(t.runId, t.stepId)]); // recordStep is idempotent on (run_id, step_id)

export const gateEvents = pgTable("gate_events", {
  ...owned("run_logs"),
  runId: uuid("run_id").notNull().references(() => runs.id),
  stepId: text("step_id"),
  // shortcut: kind also holds the v2.1 hand-over kinds (BLOCKED, MISSING_DATA, PORTAL_DOWN; AUDIT.md X4) — upgrade: FX1 migration keeps them in gate_kind or makes this column text; FX7.1 stores real gates only
  kind: gateKindEnum("kind").$type<HandoverKind>().notNull(),
  openedAt: ts("opened_at").notNull().defaultNow(),
  closedAt: ts("closed_at"),
}, (t) => [
  // At most one open gate per run.
  uniqueIndex("gate_events_one_open_per_run").on(t.runId).where(sql`${t.closedAt} is null`),
]);

export const evidence = pgTable("evidence", {
  ...owned("evidence_tax"),
  runId: uuid("run_id").notNull().references(() => runs.id),
  stepId: text("step_id"),
  kind: evidenceKindEnum("kind").notNull(),
  s3Key: text("s3_key").notNull(),
  sha256: text("sha256").notNull(),
  masked: boolean("masked").notNull().default(true),
});

export const deadlines = pgTable("deadlines", {
  ...owned("run_logs"),
  runId: uuid("run_id").notNull().references(() => runs.id),
  kind: text("kind").notNull(), // e.g. gsk_15d
  dueAt: ts("due_at").notNull(),
  remindedAt: ts("reminded_at"),
});

export const aiUsage = pgTable("ai_usage", {
  ...owned("ai_usage"),
  runId: uuid("run_id").references(() => runs.id), // null for calls outside a run (chat, legality)
  purpose: aiPurposeEnum("purpose").notNull(),
  model: text("model").notNull(),
  inputT: integer("input_t").notNull().default(0),
  outputT: integer("output_t").notNull().default(0),
  cacheReadT: integer("cache_read_t").notNull().default(0),
  cacheWriteT: integer("cache_write_t").notNull().default(0),
  ms: integer("ms").notNull().default(0),
});

// ── Chat ───────────────────────────────────────────────────────────────────

export const chats = pgTable("chats", {
  ...owned("run_logs"),
  title: text("title"),
});

export const messages = pgTable("messages", {
  ...owned("run_logs"),
  chatId: uuid("chat_id").notNull().references(() => chats.id),
  role: text("role").notNull(), // user | assistant
  card: jsonb("card").notNull(), // card JSON, validated by the card schemas in @orchesh/shared
});

// ── Audit ──────────────────────────────────────────────────────────────────

export const auditLog = pgTable("audit_log", {
  ...owned("audit"),
  seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull().unique(),
  at: ts("at").notNull().defaultNow(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  target: text("target"),
  prevHash: text("prev_hash"),
  hash: text("hash").notNull(),
});

/** Where a user's chain starts after retention deleted its oldest rows: seq and hash of the last deleted row.
 * One row per user, written only by the retention job (app role: SELECT only, migration 0006). */
export const auditAnchors = pgTable("audit_anchors", {
  ...owned("account"),
  seq: bigint("seq", { mode: "number" }).notNull(),
  hash: text("hash").notNull(),
}, (t) => [unique().on(t.userId)]);

/** Blobs whose row the retention job deleted; a key stays here until its blob delete succeeds (jobs role only). */
export const blobDeletes = pgTable("blob_deletes", {
  ...base("account"),
  key: text("key").notNull().unique(),
});

/**
 * Run WebSocket JWTs already used (docs/11 T3: one use). delete_after = the token's exp + 60 s (clock skew); rows are removed on the
 * next insert and by the retention job. Jobs role only (migration 0007).
 */
export const runJwtUses = pgTable("run_jwt_uses", {
  ...base("security_logs"),
  jti: uuid("jti").notNull().unique(),
});

// ── Resolver cache (per user, structure only) ──────────────────────────────

export const resolverCache = pgTable("resolver_cache", {
  ...owned("eval_data"),
  pageSig: text("page_sig").notNull(),
  intent: text("intent").notNull(),
  fingerprint: jsonb("fingerprint").notNull(), // role, label, near text — no values
  hits: integer("hits").notNull().default(0),
  lastOk: ts("last_ok"),
  lastFail: ts("last_fail"),
}, (t) => [unique().on(t.userId, t.pageSig, t.intent)]);

// ── Global tables (no owner; app role reads, jobs role writes) ─────────────

export const pageSignatures = pgTable("page_signatures", {
  ...base("eval_data"),
  sig: text("sig").notNull().unique(),
  urlPattern: text("url_pattern").notNull(),
  staticTextSet: jsonb("static_text_set").$type<string[]>().notNull().default([]),
  firstSeen: ts("first_seen").notNull().defaultNow(),
  lastSeen: ts("last_seen").notNull().defaultNow(),
  clientCount: integer("client_count").notNull().default(1),
});

/** Clients seen per page signature (page_signatures.client_count counts each once). Jobs role only (0007). */
export const pageClients = pgTable("page_clients", {
  ...base("eval_data"),
  sig: text("sig").notNull(),
  clientId: uuid("client_id").notNull(), // no FK: a counter, not client data
}, (t) => [unique().on(t.sig, t.clientId)]);

/**
 * Free-text hashes not static yet, per page signature and client (docs/03 V2: static once 2 clients saw it).
 * `hash` is an HMAC of the snapshot's text hash (engine/pages.ts), so a stored row cannot be matched against a guessed
 * value without the server key. Jobs role only (0007); expires after 90 days unless promoted first.
 */
export const pageTextHashes = pgTable("page_text_hashes", {
  ...base("eval_data"),
  sig: text("sig").notNull(),
  hash: text("hash").notNull(),
  clientId: uuid("client_id").notNull(),
}, (t) => [unique().on(t.sig, t.hash, t.clientId)]);

export const evalCases = pgTable("eval_cases", {
  ...base("eval_data"),
  sourceRunId: uuid("source_run_id"),
  pageSig: text("page_sig").notNull(),
  step: jsonb("step").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  expected: jsonb("expected").notNull(),
});

export const aiModels = pgTable("ai_models", {
  ...base("account"),
  purpose: aiPurposeEnum("purpose").notNull().unique(),
  modelId: text("model_id").notNull(),
  pinnedAt: ts("pinned_at").notNull().defaultNow(),
  evalScore: real("eval_score"),
});

export const incidents = pgTable("incidents", {
  ...base("security_logs"),
  detectedAt: ts("detected_at").notNull(),
  certinReportedAt: ts("certin_reported_at"),
  dpbReportedAt: ts("dpb_reported_at"),
  summary: text("summary").notNull(),
});

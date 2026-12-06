# AUDIT.md — repo vs fix kit v3 (FX0.1, 2026-11-23)

What the first build (plan v2.1) left in the repo, and what each fix item does with it.
Kit paths are relative to `fix-kit/`. Keep = works and is in the plan (F-20); change = keep the code, adapt it;
delete = remove with its imports, routes and seed rows.

## 0. Cross-cutting facts the next sessions must know

| # | Fact | Consequence |
|---|---|---|
| X1 | The table name `sessions` is already taken by better-auth (`packages/db/src/schema.ts` `sessions`, login sessions). | FX1.2: the work session table cannot be called `sessions` in SQL without renaming better-auth's table. Decision taken in FX1.2 (see `FIX_DECISIONS_TAKEN.md`). Recommended: SQL table `work_sessions` (Drizzle export `workSessions`), UI word stays "session". |
| X2 | Every table carries `retention_class`, `delete_after`, `legal_hold` through `base()` in `schema.ts`. | FX1.1 drops `retention_class` (+ enum) everywhere; keep `delete_after` only on `work_sessions` (F-17 one setting). `legal_hold` goes with clients. |
| X3 | FX0.2 replaced `enums.ts`. Enums the DB still uses but the new file dropped (`autonomy`, `taskStatus`, `retentionClass`, `valueSource`, `tier`, `extensionSessionStatus`, `card`) live in `packages/shared/src/legacy-enums.ts` + `packages/db/src/legacy-enums.ts`, marked `// shortcut:`. | FX1.1 / FX2 / FX4.1 delete their uses; the last one deletes the legacy files. `extensionSessionStatus` stays needed (extension_sessions table is kept for auth): move it into `enums.ts` or make the column text in FX1.1. |
| X4 | Changed enum values (code now uses the new ones; the DB pg enum types still hold the old ones until a migration): `run_mode` (autofill/prepare_check -> training/replay/demo/prepare), `ai_purpose` (resolve/recipe_write/legality_proposal/orchestrator/change_summary/eval -> route/explore/repair/tidy/legality/summary/chat), `step_method` (`api` gone, `repair` new), `gate_kind` (BLOCKED/MISSING_DATA/PORTAL_DOWN gone), `evidence_kind` (`field_sheet` gone). | FX1.1/FX1.2 migration must recreate these enum types and map old rows (old test data may be dropped, CARRY_OVER §1). |
| X4b | The kit `act.schema.json` (sent to the API as the resolver tool schema) now requires `bind` = `session.x` and `file` = `file.x`; the zod mirror in `shared/src/schemas.ts` and the seeded REG-01 recipe still use `client.x` / `docs.x`. Replay of the old seed skill would fail with `bad_bind` until fixed. | FX1.3 / FX1.4: switch the zod mirror and reseed REG-01 in the v3 format with `session.x` names. |
| X5 | Large-model prompts must use `tool_choice: auto` (A-87). FX0.2 switched `call.ts` on `modelClass === "large"` (explorer has no `extended_thinking`). | Keep for every new large prompt. |
| X6 | `prompts/system/commander.md` front matter `schema:` is not a file path ("union of the 17 template schemas"). `loadPrompt("commander")` would throw. | FX4.2/FX4.4: build the `show_card` tool schema in code (from the 17 zod schemas) and teach `loadPrompt` to take a code schema for commander. Until then `orchestrator.md` + `card.schema.json` (old, not in the kit) stay and are used. |
| X7 | Dev login bypass, A-87 tool choice, `logFailure`, extension allow-list refresh, site check (A-88), token limit 2,000,000 must survive (CARRY_OVER §2). | Check on every item that touches session.ts / proxy.ts / server.ts, call.ts, background.ts, site-check.ts, seed.ts. |
| X8 | FX1.1 drops tables that live code still imports (`clients`, `clientFields`, `consents`, `tasks`, `deadlines`, `documents`, autonomy columns): the queue, clients, consent, autonomy and reminder code (FX2.1 scope) stops compiling the moment the Drizzle exports go. | FX1.1 must delete or stub those callers in the same commit (pull the FX2.1 deletions forward as needed; FX2.1 then removes what is left). Use the table in §2/§7 as the list. Migrations are hand-written SQL in `packages/db/migrations/` with a `meta/_journal.json` entry; `pnpm db:migrate` may be run on the local dev DB (CARRY_OVER §1). |

## 1. Data model (`packages/db`)

| Thing | File(s) | Keep / change / delete | FX item |
|---|---|---|---|
| `users`, `api_keys`, `accounts`, `verifications`, `two_factors`, better-auth `sessions` | `src/schema.ts`, `migrations/0002_auth.sql` | keep (drop `retention_class`; `users.settings`: drop `defaultAutonomy`, add `session_retention_days` 90) | FX1.1 |
| `extension_sessions`, `extension_pair_codes` | `schema.ts`, `0003` | keep table (auth); no settings page | FX1.1 (column cleanup), FX2.1 (page) |
| `clients`, `client_fields`, `consents` | `schema.ts`, `lib/clients*.ts`, `lib/consent.ts` | delete | FX1.1 |
| `documents` (per client) | `schema.ts` | delete; replaced by `session_files` | FX1.1 / FX1.2 |
| `pii_vault` (`client_id`) | `schema.ts`, `vaultSetCiphertext` | change: key by session | FX1.3 |
| `tasks`, `deadlines` | `schema.ts`, `src/deadlines.ts`, `createTask` in `src/runs.ts` | delete | FX1.1 |
| `incidents` | `schema.ts` | delete | FX1.1 |
| `audit_log.prev_hash/hash`, `audit_anchors`, `verifyAuditChain`, `moveAuditAnchor` | `schema.ts`, `src/audit.ts`, `0006` | delete hash chain; keep plain `audit()` (seq, at, actor, action, target) | FX1.1, FX9.1 |
| `skills.autonomy_level`, `skills.clean_run_count`, `src/autonomy.ts` | `schema.ts`, `autonomy.ts` | delete | FX1.1, FX2.1 |
| `runs.task_id`, `runs.autonomy_level`, unique index one-active-per-task | `schema.ts`, `0004`, `0007` | delete; add `runs.session_id`, new `runs.mode` values; unique active run per session | FX1.1, FX1.2 |
| `runs.loop_state` (`RunLoopState`) | `schema.ts` | change: drop autonomy fields (`reviewed`, `pagePaused`); keep `inFlight`, `turns`, `current` | FX1.1, FX5.2 |
| `run_steps.tier` (+ `tier` enum) | `schema.ts` | delete column (method is enough); add `saved_step_id` | FX1.1, FX1.2 |
| `gate_events`, `evidence`, `ai_usage`, `chats`, `messages`, `resolver_cache`, `rules` | `schema.ts` | keep; `ai_usage.session_id` add; messages store `{t, v, data}` | FX1.2, FX4.2 |
| `teach_sessions` (`client_id`) | `schema.ts`, `src/teach.ts`, `0005` | change: demo mode only; `client_id` -> `session_id` | FX1.1/1.2, FX5.7 |
| `page_clients`, `page_text_hashes.client_id`, `page_signatures.client_count` | `schema.ts`, `lib/engine/pages.ts` | change: count per session (or per user) instead of client | FX1.1 |
| `blob_deletes`, `run_jwt_uses`, `eval_cases`, `ai_models`, `page_signatures` | `schema.ts` | keep | — |
| New `sessions` (see X1), `session_values`, `session_files` + RLS | — | add | FX1.2 |
| Run state machine `RUN_TRANSITIONS`, `transition`, `recordStep`, `confirmStep`, gates | `src/runs.ts`, `0004` trigger | keep; drop `createTask`; `createRun` takes session + mode | FX1.1, FX5.2 |
| Skill save / sign / verify (`loadVerifiedSkill`, `saveSkillVersion`) | `src/skills.ts` | keep; recipe steps in v3 format | FX5.4, FX5.6 |
| Seed (demo user, GST REG-01 skill with client fields, demo client) | `src/seed.ts`, `seed/reg01/*`, `src/reseed-skill.ts` | change: officers gst/shopping/reports/hr, soldiers as Officers.html, REG-01 in v3 format, demo session, rules (myntra kept, GST human gates), token limit 2,000,000 | FX1.4 |
| Enum generation | `scripts/gen-enums.ts`, `src/gen/enums.ts` | keep | FX0.2 |

## 2. Pages and routes (`apps/web/src/app`)

| Thing | File(s) | Keep / change / delete | FX item |
|---|---|---|---|
| Home = chat thread | `(app)/page.tsx`, `(app)/chat/*` | change: command deck + commander chat | FX4.3, FX4.4 |
| Queue | `(app)/queue/*`, `lib/queue.ts`, `api/tasks`, `(app)/tasks/[id]` | delete | FX2.1 |
| Clients, client profile, consent, documents, legal hold | `(app)/clients/*`, `api/clients/*`, `lib/clients*.ts`, `lib/consent.ts` | delete | FX2.1 |
| Teach (recorder) | `(app)/teach/*`, `lib/teach.ts`, `lib/teach-check.ts`, `api/extension/teach/*` | change: becomes `demo` mode fallback ("i will show you") | FX5.7 |
| Agents list / page | `(app)/agents/*` | change: Officers page + Soldier page, no slider | FX8.2 |
| Skills list / soldier page / change editor | `(app)/skills/*`, `AutonomyControl.tsx`, `lib/skill-pages.ts`, `lib/skill-change.ts`, `SkillDiff.tsx` | change: remove autonomy; keep change diff for new versions | FX2.1, FX8.2, FX6.1 |
| Run page, review, evidence, controls | `(app)/runs/[id]/*`, `lib/review.ts` | change: training / your turn / field review / result screens | FX5.8, FX6.2, FX7.4 |
| Runs list | — | add `(app)/runs/page.tsx` | FX8.1 |
| Usage (by-day charts, tier breakdown) | `(app)/usage/page.tsx`, `lib/usage.ts` | change: tokens per session / run / soldier only | FX8.3 |
| Settings: keys, limits (3 limits), devices + pair, security, rules | `(app)/settings/*` | keys keep + spare key + 1 limit; devices page delete (pairing flow itself keep, reached from extension install); rules keep -> `SettingsRules.html`; security keep | FX2.1, FX7.3, FX8.4 |
| Auth pages | `(auth)/*` | keep logic, restyle as `SignIn.html` | FX8.6 |
| Files, Session, Templates, Welcome, States | — | add | FX4.5, FX8.5, FX8.6 |
| `api/site-check`, `lib/site-check.ts` | — | keep (A-88), reuse for training start | FX7.3 |
| `api/extension/*` (pair, allowlist, logout, runs token/pause/stop/evidence/sheet/files) | `app/api/extension/*` | keep; `files/[docKey]` -> session files; `sheet/*` = prepare mode copy buttons, read session values | FX1.3, FX7.2 |
| `api/runs/*`, `api/panel`, `api/evidence/[id]` | `app/api/*` | keep; `api/runs` POST takes session + mode | FX5.2 |
| Shell: SideNav, TopBar, RightPanel, nav.ts, ThemeToggle | `components/*`, `lib/nav.ts`, `lib/panel.ts` | change: Hallmark shell (`Main.html`), terms.ts words | FX3.3, FX3.4 |
| Look: `globals.css` (purple shadcn tokens), `components/ui/*` | `app/globals.css` | change: Hallmark tokens + fonts | FX3.1 |
| `AgentAvatar.tsx` (coloured tiles) | `components/AgentAvatar.tsx` | delete -> `<Avatar role who state size>` | FX3.2 |
| Cards: 8 renderers + `cards/schema.ts` | `components/cards/*` | change: 17 templates `{t, v, data}` | FX4.1, FX4.2 |
| Dev login bypass | `lib/dev-auth.ts`, `lib/session.ts`, `proxy.ts`, `server.ts` | keep (CARRY_OVER §2) | — |

## 3. Extension (`apps/extension`)

| Thing | File(s) | Keep / change / delete | FX item |
|---|---|---|---|
| Pairing, device token, socket transport, reconnect | `device.ts`, `socket.ts`, `background.ts` | keep (F-20) | — |
| Allow-list read fresh at each start + `permissions.onAdded` | `allowlist.ts`, `background.ts` | keep (CARRY_OVER §2) | FX5.3 |
| App -> extension messages `run`, `teach`, `teach_stop` | `messages.ts`, `lib/tell-extension.ts` | change: one `start` message with mode (training / replay / demo / prepare); keep start errors `no_hosts`, `no_tab`, `no_recorder`, `binds_failed` | FX5.3 |
| Value-blind snapshot, masking | `page/snapshot.ts`, `page/mask.ts`, `packages/snapshot` | keep | — |
| Executor (CLICK/TYPE/SELECT/UPLOAD/SCROLL/WAIT) | `page/execute.ts` | change: add OPEN, SELECT by `option`; before/after snapshot; expect result to server | FX5.3 |
| Gate detector + gate UI | `page/gates.ts`, `gate-ui.ts`, `packages/snapshot/src/gates.ts` | keep | FX7.1 |
| Recorder (full demo) | `page/recorder.ts`, `teach-ui.ts` | keep as `demo` mode; add one-action record for the human step | FX5.5, FX5.7 |
| Prepare + check sheet (copy buttons) | `prepare.ts`, `api/extension/runs/[runId]/sheet` | keep = `prepare` mode for gov portals with `ORCHESH_GOV_AUTOMATION=off` | FX7.2 |
| Evidence capture | `evidence-ui.ts` | change: masked screenshot before submit + receipt only | FX7.4 |
| Side panel (plain) | `sidepanel.ts`, `static/sidepanel.html/css` | change: training / your turn / stuck / replay panels in Hallmark look | FX5.5, FX5.8, FX6.2 |

## 4. Run engine (`apps/web/src/lib/engine`, `lib/gov.ts`, `lib/ws`)

| Thing | File(s) | Keep / change / delete | FX item |
|---|---|---|---|
| Outer loop for saved recipes (resolve -> do -> expect -> confirm, data-loss rules, inFlight) | `engine/loop.ts` | keep as replay; remove autonomy pauses (`effectiveAutonomy`, `autoDown`, `recordCleanRun`), GSK deadline, task status | FX2.1, FX6.1 |
| Training loop (explorer, 60 steps, ASK/GATE/DONE/STUCK) | — | add (new module next to loop.ts) | FX5.2 |
| Step saver | — | add | FX5.4 |
| Value swap-in (decrypt at typing time) | `engine/swapin.ts` | change: values by `session.x` from `session_values`; `clientValueHashes` -> session | FX1.3 |
| Frames, page signatures | `engine/frames.ts`, `engine/pages.ts` | keep; page counts per session not client | FX1.1 |
| Gov mode (`autofill` / `prepare_check`, autonomy) | `lib/gov.ts` | change: `ORCHESH_GOV_AUTOMATION` off/fill, modes `prepare` / `training` / `replay` | FX7.2 |
| WebSocket gateway + run JWT | `ws/gateway.ts`, `ws/jwt.ts`, `server.ts` | keep | — |
| Resolver (cache -> label rules -> AI, max 3) | `packages/resolver` | keep; drop `tier`, `FAILURE_GATE` must not use removed gate kinds | FX0.2, FX6.1 |

## 5. AI proxy (`packages/ai-proxy`)

| Thing | File(s) | Keep / change / delete | FX item |
|---|---|---|---|
| `call()`: caps, PII + canary scan, tool use, zod check + retry, ai_usage row | `src/call.ts` | keep; add `session_id` on ai_usage; purposes new set | FX0.2, FX1.2 |
| Large-model tool choice auto (A-87) | `src/call.ts` | keep; switched by model class (X5) | FX0.2 |
| `logFailure()` | `src/call.ts` | keep | — |
| Prompt loader + cache split | `src/prompts.ts` | keep; new prompt names explorer, recipe-tidy, commander | FX0.2, FX4.2, FX5.1 |
| `show_card` tool | — | add | FX4.2 |
| Key seal / test | `src/keys.ts` | keep; spare key | FX8.4 |

## 6. Prompts (`prompts/`)

| Thing | File(s) | Keep / change / delete | FX item |
|---|---|---|---|
| resolver, legality, recipe-writer, change-summary + schemas | `prompts/system`, `prompts/schemas` | replaced by kit copies (value names `session.x`, `file.x`) | FX0.2 |
| explorer.md + explore-act.schema.json | kit | add (copied) | FX0.2, FX5.1 |
| recipe-tidy.md + tidy.schema.json | kit | add (copied) | FX0.2, FX5.6 |
| commander.md | kit | add (copied); see X6 | FX4.4 |
| orchestrator.md + card.schema.json (old) | `prompts/` | delete when commander.md is wired | FX4.4 |
| zod mirrors (`zAct`, `zRecipe`, bind pattern `client.x` / `docs.x`) | `packages/shared/src/schemas.ts` | change to `session.x` / `file.x`; add explore act + tidy mirrors | FX1.3, FX5.1, FX5.6 |
| Canary values (client profile) | `packages/shared/src/canary.ts`, `client-fields.ts` | change: canary session values; `client-fields.ts` delete | FX1.4, FX2.2 |

## 7. Jobs (`apps/web/src/lib/jobs`)

| Thing | File(s) | Keep / change / delete | FX item |
|---|---|---|---|
| Job runner (advisory lock, interval) | `jobs/index.ts` | keep | — |
| Retention by 9 classes, legal hold, audit anchor | `jobs/retention.ts` | change: one job, delete session data after `session_retention_days` (90) | FX2.1, FX9.1 |
| Terms watch (weekly) | `jobs/terms-watch.ts` | delete | FX2.1 |
| Deadline reminders | `jobs/reminders.ts`, `lib/reminders.ts`, `lib/mail.ts` (mail only used here) | delete | FX2.1 |

## 8. Other

| Thing | File(s) | Keep / change / delete | FX item |
|---|---|---|---|
| Simulator + evals | `apps/simulator`, `evals/` | not run (B3); must still typecheck: fix imports when enums / tables go | FX2.2 |
| Infra (CDK) | `infra/` | keep | — |
| Old docs | `docs/`, `BUILD_REPORT.md`, `DECISIONS_TAKEN.md` | keep as history; README run guide updated | FX9.2 |

## 9. Interfaces after FX1/FX2 (commits 3313146, 67362dc, b5b447f, 17cdc68, f855762)

Migrations `0008_fix_drop_v21.sql` (drops) and `0009_fix_work_sessions.sql` (adds) are applied to the local DB, and the seed has been rerun.

### New tables and columns (`packages/db/src/schema.ts`)

| SQL | Drizzle export | Columns / notes |
|---|---|---|
| `work_sessions` | `workSessions` | id, org_id, user_id, title, chat_id (FK chats, nullable), bind_salt (per-session salt of the teach bind hashes), delete_after (NOT NULL, default now()+90 d), created_at, updated_at |
| `session_values` | `sessionValues` | session_id, name (`session.x`, SQL check), label, vault_token (FK pii_vault.token), source (`session_value_source`: upload / you / ai_ask), valid, text_hash, bind_hash; unique(session_id, name) |
| `session_files` | `sessionFiles` | session_id, name (`file.x`, SQL check), file_name, s3_key (`u/<user>/s/<session>/<id>`), sha256, size, mime; unique(session_id, name) |
| `runs.session_id` | `runs.sessionId` | NOT NULL FK; partial unique index `runs_one_active_per_session` (status not done/failed/stopped) |
| `runs.goal` | `runs.goal` | text: the order of a training run. `runs.skill_id` is nullable (training run has no skill yet) |
| `run_steps.saved_step_id` | `runSteps.savedStepId` | text, nullable |
| `ai_usage.session_id`, `pii_vault.session_id` (NOT NULL), `teach_sessions.session_id` | `.sessionId` | FK work_sessions |
| `page_sessions` (was page_clients), `page_signatures.session_count`, `page_text_hashes.session_id` | `pageSessions`, `pageSignatures.sessionCount` | the page counters are per session |
| `gate_events.kind` | `gateEvents.kind` | text typed `HandoverKind` (D-13) |
| `extension_sessions.status` | | text `"active" \| "revoked" \| "expired"` |
| `users.settings` | `UserSettings` | `{monthlyTokenLimit, alertPct, sessionRetentionDays?}`; `SESSION_RETENTION_DAYS = 90` |

`delete_after` remains only on `work_sessions`, `run_jwt_uses` and `page_text_hashes`. These pg enum types were recreated with the kit values: run_mode, ai_purpose, step_method, evidence_kind and gate_kind (gate_kind is not used by any column).

### Session helpers (`packages/db/src/work-sessions.ts`, exported from `@orchesh/db`)

- `createWorkSession(tx, {userId, title, chatId?})`, `chatWorkSession(tx, {userId, chatId, title})` (latest of the chat, or new), `getWorkSession(tx, id)` (throws `SessionError`), `touchWorkSession(tx, id)` (resets delete_after).
- `putSessionValue(tx, {userId, sessionId, name, value, source, label?})` encrypts the value (aad = vault token), takes `text_hash` + `bind_hash`, and sets `valid` from `validatorOfName(name)`. It replaces an existing value in place with `vault_set_ciphertext`.
- **`readValueForTyping(tx, sessionId, name) -> {value, valid} | null` is THE one decrypt of a session value.** It is used by `apps/web/src/lib/engine/swapin.ts` (re-exported there) and the prepare-mode copy route. The only other `decryptField` call is the API key in `ai-proxy/keys.ts`.
- These return no values: `sessionValueMeta(tx, sessionId)` (name, label, source, valid, updatedAt), `sessionNames(tx, sessionId)` ({values, files}), `sessionValueHashes(tx, sessionId)` (Set of text_hash), `sessionBindHashes(tx, sessionId)` ({salt, binds}).
- `putSessionFile(tx, {...})` returns `{replacedKey}`. `sessionFile(tx, sessionId, name)` and `sessionFileKey(userId, sessionId, fileId)`. Nothing uploads a session file yet; that is FX4 or later.
- `apps/web/src/lib/orchestrator-chat.ts` `runSession(tx, userId, {sessionId?, subagentId?})` returns the session a new run goes into.

### Runs

- `createRun(tx, {userId, sessionId, mode, subagentId?, goal?})` (`packages/db/src/runs.ts`). With `subagentId` it uses the latest signed skill (`latestSignedSkill`); without one it is allowed only for `mode: "training"`, which has `skillId` null and sets `goal`. It locks the session row and refuses a second active run with `RunError("conflict")`.
- `mode` is the `run_mode` enum: training / replay / demo / prepare (default prepare). `applyRunMode` (lib/gov.ts) still picks replay or prepare for skill runs.
- There are no tasks and no autonomy. The replay loop stops for field review before every SUBMIT (`loopState.reviewed`). `loop.ts load()` skips runs that have no skill (training is FX5.2).

### What replaced `clientId`

- Chat action `start_run` is now `{subagentId, sessionId?}` (`components/cards/actions.ts`). `POST /api/runs` takes `{subagentId, sessionId?}`.
- Without a `sessionId`, the run goes into the current chat's latest work session, or into a new session titled after the soldier.
- `DoContext.sessionId`, `RunState.sessionId`, `RunSheet.sessionId` and `runFacts().sessionId` all come from `runs.session_id`.
- Teach binds come from `teach_sessions.session_id`. Null means a demo session with no binds.
- Card fields `client_name` / `task_name` were renamed to `session_title` / `soldier_name`.

### Saved step format (v3, `zRecipeStep`)

- `value` (`session.x` or `UNBOUND`) replaces `bind`. New fields: `by` (ai / you / gate) and `option`.
- `file` must be `file.x`.
- `when` conditions use `session.x`.
- The act sent to the extension still carries `bind` (act.schema.json).
- `zBindName` is `^session\.[a-z0-9_]+$`.

### Deleted

- **Pages:** `/clients`, `/clients/[id]`, `/queue`, `/tasks/[id]`. The Settings devices list and the revoke button were removed; `/settings/devices/pair` stays. The Usage "per day" table was removed.
- **API routes:** `/api/clients/[id]/consent`, `/api/clients/[id]/documents`, `/api/clients/[id]/documents/[docId]`, `/api/tasks`.
- **Components and actions:** `AutonomyControl`, `RevealValue` (review is value-blind), `hold-actions`, `RevokeButton`, `revokeDevice`, `autonomyAction`, `revealReviewField`.
- **Libraries:** `lib/clients*.ts`, `lib/consent.ts`, `lib/queue.ts`, `lib/reminders.ts`, `lib/jobs/reminders.ts`, `lib/jobs/terms-watch.ts`.
- **Database package:** `packages/db/src/{autonomy,deadlines,legacy-enums}.ts`.
- **Nav:** the Queue and Clients entries. The top-bar chips link to `/`.
- **Database:** tables clients, client_fields, documents, consents, tasks, deadlines, incidents and audit_anchors. Also the retention_class and legal_hold columns, the hash chain, and the skill autonomy / clean-run columns.

### New web files

- `lib/run-words.ts`: status, mode, method and gate words.
- `lib/run-page.ts`: `runPage(tx, runId)`.
- `lib/session-values.ts`: re-exports `sessionValueMeta`.

### Still stubbed or open

- The training loop and training runs, including how they get created, are not built yet. There is no UI to create a session or add values and files.
- The retention job deletes only unreferenced expired rows. Work sessions are always referenced, so deleting a session with everything under it is FX9.1.
- Account deletion is a full delete (D-10).
- `packages/shared/src/legacy-enums.ts` still holds `card` / `HandoverKind` / `FieldState` for the old cards (FX4).
- `client-fields.ts` / `CANARY_CLIENTS` stay as canary data for the seed and the simulator.
- The simulator e2e scripts still query dropped columns and the old names. They only typecheck, which B3 allows.

## 10. Interfaces after the extension + shell merge (commits e365196, 463501f)

### v3 frame validator

- Lives in `packages/shared/src/ext-protocol.ts`, exported from `@orchesh/shared` (moved from `apps/extension/src/protocol.ts`, D-35). The extension imports it from there. The server does not use it yet.
- Exported names:
  - Frames: `zServerFrame` / `ServerFrame` (server → extension), `zClientFrame` / `ClientFrame` (extension → server), and `OutFrame` (a client frame without `run_id` / `seq`).
  - Acts: `zRunAct` / `RunAct` (the executable `do.act`), `zDoExtra` / `DoExtra` (the top-level `do` extras: epoch, value, wait_ms, static_set, page_sig, step_id).
  - Frame parts: `zCheck` / `Check` (`result.check`), `zManualStep` / `ManualStep`, `zControlAction` / `ControlAction`, `zProgressStep`.
  - Names: `zValueName`, `zFileName`, `zStepGate` (9 gate kinds). `zRunMode` is the generated enum from `gen/enums.zod.ts`.
- `prompts/schemas/ext-messages.schema.json` is the documented contract. It holds the kit schema plus X1–X11 (`apps/extension/CONTRACT.md` §11), generated from these zod schemas with `z.toJSONSchema`. Refinements the JSON Schema cannot express are written in the `description` fields.
- The v2.1 `zExtMessage` / `ExtMessage` (`packages/shared/src/schemas.ts`) stays because `apps/web/src/lib/ws/gateway.ts` still validates with it. The server stream must move the gateway and `lib/engine/frames.ts` to `zClientFrame` / `zServerFrame` and then delete `zExtMessage`.

### HTTP routes the extension calls (new in v3)

| Route | Expects | Exists on the server today? |
|---|---|---|
| `GET /api/extension/runs/:runId/binds` | 200 `{ salt: 16–64 lowercase hex, binds: [{ bind: "session.x", hash: 16-hex }] }` (≤ 1000), `no-store`. Bearer device token. Only the device's active run. Fresh salt per run. | **No.** Only `GET /api/extension/teach/:sessionId/binds` exists. `sessionBindHashes(tx, sessionId)` in `@orchesh/db` gives the data. |
| `POST /api/extension/runs/:runId/trace` | body `{ events }` = `zTrace`. 2xx. demo mode only, sent once at stop. | **No.** Only `POST /api/extension/teach/:sessionId/trace` exists. |

`/runs/:runId/{token,files,evidence,sheet,stop}` exist. `/runs/:runId/pause` exists but the extension no longer calls it.

### Engine-stream checklist: frames the server must send / handle (from CONTRACT.md §4–§8)

Today the gateway sends only `do` and `gate`, and it handles `snapshot`, `result`, `gate` and `continue` in the v2.1 shapes.

- [ ] Validate every inbound frame with `zClientFrame`. Keep the `seq` checks (X1 adds `seq` to `gate`, `continue` and `focus_tab` too).
- [ ] Send `start {mode, start_url?, who?, title?}` as the first frame after every (re)connect (X2).
- [ ] `do`: send `act` as an explore-act (training: `value`, `option`, `url`, `file.x`, op `OPEN`) or an act (replay: `bind`). Send the extras at the top level, and `epoch` from the last `snapshot.epoch` (X3–X5).
- [ ] Handle `result.check` (`before_epoch`, `page_changed`, `url_changed`, `target_after`, `state_*`, `errors_*`, `new_error`) in `expectCheck` (X6).
- [ ] Handle the new failure codes: `open_bad_url`, `open_not_allowed` (→ `rule_confirm`), `open_not_granted`, `human_step`, `paused`, `taken_over` (X6).
- [ ] Optionally send `gate.step_id` (X7). `gate` still carries the 12 hand-over kinds (X10).
- [ ] Send `stuck {intent, step_id?, tries?}` after 3 failed tries or explorer `STUCK`, then stop sending `do` (X8).
- [ ] Send `progress {saved, total?, tokens?, steps[≤12]}` after every saved / done step and after each reconnect (X8).
- [ ] Handle `manual_step {step}`: save it `by: "you"`. On `unmatched: true`, show `missing_data` / ask the user to name the value. A fresh `snapshot` follows (X9).
- [ ] Handle `control {pause | resume | take_over | skip | stop}`. Each is idempotent and may arrive late from the outbox. Hold `do` while paused or taken over. `skip` skips the stuck step. `stop` = the same as `POST /stop` (X8).
- [ ] On reconnect: send `start`, then `progress`, then `stuck` again if a human step is open, nothing while a gate is open, else `do WAIT {wait_ms: 0}`.
- [ ] Add the routes `GET /runs/:id/binds` and `POST /runs/:id/trace` (X11).

### Shell data (`apps/web/src/lib/shell-data.ts`)

- Exported functions:
  - `loadShell()`: everything below in one RLS transaction. `GET /api/shell` returns it.
  - `loadOfficers(tx)`, `loadYourTurn(tx, officers)`, `loadPendingRules(tx)`, `loadOnMission(tx, officers)`.
  - `loadTokensThisMonth(tx)`, `loadKeyLimit(tx, userId, used)`.
  - `loadWelcome()`: the 3 steps (mfa, key, extension) plus the officers.
  - `initialsOf(name)`.
- Exported types: `ShellData`, `ShellOfficer`, `YourTurnItem`, `OnMissionItem`, `PendingRule`, `KeyLimit`, `WelcomeStep`.
- `YourTurnItem` and `OnMissionItem` now carry `mode` (`runs.mode`) and `sessionTitle` (the work session title). Training runs (no skill) are listed with the soldier name "training".
- `OnMissionItem.stepsTotal` = `runs.loop_state.stepsTotal`. The replay loop writes it when it loads the skill, so it is undefined for training runs and before the first load (D-29).
- Shell actions are in `components/shell/actions.ts`. Deny on a pending rule confirms the rule with verdict `stop` (D-26).

### States components (`apps/web/src/components/states.tsx`)

| Component | Props |
|---|---|
| `ListLoading` | `{ columns: string[]; rows?: number (3); label?: string }` |
| `ListEmpty` | `{ text: string; action?: StateAction; who?: AvatarWho ("hr") }` |
| `ListError` | `{ what: string; text?: string; action?: StateAction; onRetry?: () => void; who?: AvatarWho ("gst") }` |
| `ListOffline` | `{ text?: string; action?: StateAction; onRetry?: () => void; who?: AvatarWho ("gst") }` |
| `ListNoKey` | `{ href?: string ("/settings"); text?: string }` |

`StateAction = { label: string; href: string }`.

### Auth form components (`apps/web/src/app/(auth)/ui.tsx`)

- `Button`: `React.ComponentProps<"button"> & { variant?: "primary" | "secondary" | "ghost" ("secondary"); size?: "sm" | "md" ("md") }`.
- `Field`: `React.ComponentProps<"input"> & { id: string; label: string; hint?: string; error?: string }`.
- Re-exported from `@/components/ui/field`: `FormMessage({ error? })` and `fieldErrors(issues)`, which returns a `Record<path, message>`.

### Deleted in the integration

`lib/panel.ts`, `app/api/panel`, `components/usePanel.tsx`, the old `components/SideNav.tsx`, `TopBar.tsx`, `RightPanel.tsx`, `ThemeToggle.tsx`, `SignOutButton.tsx`, `lib/nav.ts` and `apps/extension/src/kit.ts`. The app is dark only (D-25).

## 11. Interfaces after the commander / sessions / pages merge

Branches merged into `fix-kit-v3`: settings + usage (FX8.3, FX8.4, FX7.3), sessions (FX4.5), commander (FX4.2, FX4.3, FX4.4), runs + officers + files pages (FX8.1, FX8.2, FX8.5).

### Engine interface (`apps/web/src/lib/engine/api.ts`, stubs that throw `EngineNotBuiltError(what)`; the engine stream fills the bodies, signatures fixed)

```ts
export class EngineNotBuiltError extends Error {}
export type EngineUser = { id: string };
export type StartTrainingInput = { sessionId: string; goal: string; agentId?: string; startUrl?: string; guideText?: string };
startTrainingRun(tx: Tx, user: EngineUser, input: StartTrainingInput): Promise<{ runId: string }>
takeOverRun(tx: Tx, user: EngineUser, runId: string): Promise<void>
saveGateInput(tx: Tx, user: EngineUser, input: { runId: string; stepNo: number; value: string }): Promise<void>
retryRun(tx: Tx, user: EngineUser, input: { runId: string; fromStep?: number }): Promise<{ runId: string }>
focusRunTab(tx: Tx, user: EngineUser, runId: string): Promise<void>
valuesProvided(tx: Tx, user: EngineUser, input: { runId: string; names: string[] }): Promise<void>
```

`startTrainingRun` must create the run with `createRun(tx, {mode: "training", goal, sessionId})`; the chat then sends the extension `start` (below). The chat catches `EngineNotBuiltError` and shows the error / a text card.

### Sessions functions the engine uses (`apps/web/src/lib/sessions.ts`)

| Function | Use |
|---|---|
| `sessionValueNames(tx, sessionId) -> {name, label, filled}[]` | What the AI may see of the session (names only). A value stored as "" with `text_hash = ASKED_HASH ("asked")` is `filled: false`: the engine treats "" as missing. |
| `addAskedValue(tx, user, {sessionId, name, label?}) -> {name, created}` | Explorer `ASK`: register a new `session.x` name before the `missing_data` card. |
| `saveMissingData(tx, user, {sessionId, runId?, values, fileKeys}) -> {filled, errors}` | The `missing_data` card (chat via `lib/sessions-api.ts` `submitMissingData`, Session page via the `missingDataSubmit` action). Values checked per name validator, encrypted, source `you`; file keys must be attached already. |
| `filesOfSession(tx, sessionId)`, `runsOfSession`, `readSession`, `sessionValueRows` | Session page reads (no values). |
| `readValueForTyping(tx, sessionId, name)` (`@orchesh/db`) | Still THE one decrypt (typing time, and the audited per-value "show" on the Session page). |

Uploads: `POST /api/sessions/:id/files` (multipart `name` = `file.x`, `file`; ≤ 10 MB; pdf / png / jpg; text-PDF values extracted with regex + validators, no AI). View: `GET /api/sessions/:id/files/:fileId` (owner + audit, inline). `lib/sessions-api.ts`: `SESSION_UPLOAD_ROUTE = "/api/sessions/:id/files"`, `submitMissingData` (= `saveMissingData`), `putSessionText` (guide stored as `file.guide`). The chat gets the target session with the server action `uploadSession({sessionId?, runId?})` and posts with `components/deck/upload-client.ts` `uploadToSession`.

### Starting the extension from the client (`apps/web/src/lib/tell-extension.ts`)

`startInExtension(extensionId, s: ExtStart): Promise<string>` sends `chrome.runtime.sendMessage(extensionId, {t: "start", run_id, mode, start_url?, title?, who?})` with `ExtStart = {run_id, mode: "training"|"replay"|"demo"|"prepare", start_url? (≤ 500), title? (≤ 80, soldier / task name, never a value), who? (officer palette)}` and returns the words to show (`EXT_START_TERMS`). An extension that does not answer `start` gets the v2.1 `{t: "run", run_id}` for non-training runs. Server actions return `ChatResult.start: ExtStart`; `Chat.tsx` `after()` calls it.

### Save new soldier (`/skills/save/[draftSkillId]`, `lib/save-soldier.ts` `loadDraft`)

- The path segment is the **`skills.id` of the draft**: a `skills` row with `status = 'draft'` (no `approved_at`, no signature), written with `writeSkillVersion` under a `subagents` row the training engine created. Its saved steps are the stored `recipe.json` (v3 `zRecipeStep`), read back with `versionFiles` (byte + hash checks). A row whose status is not `draft` shows "not a draft".
- The training run is found by `runs.skill_id = <draft id>` (newest): the engine must set `runs.skill_id` to the draft when it creates it.
- It is a new version (placement fixed) when the same sub-agent has another `approved` or `retired` version; else placement is ranked by `rankPlacement(recipe)` (keywords + site overlap) with a "new officer" option.
- The chat's `subagent_save` redirects to `/skills/save/<id>?name=…&agent=…|newAgent=…`; the page ignores the query today (the form defaults to the soldier name and the best placement).
- Discard = `skills.status = "retired"` (shortcut 148).

### Card storage

`messages.card` jsonb = `{t, v, data, by: "code"|"ai", tok, enriched_at}`. `appendCard(tx, userId, role, {t, v, data}, {by?, tok?, chatId?})` checks the card with `parseTemplate` and, for assistant cards, fills `data.facts` with `enrichCard` (lib/cards/enrich.ts). The AI produces cards only through the `show_card` tool (`lib/cards/show-card.ts`; `{t, v, data}`, one retry with the zod error, else `text`). `site-check.ts` / `legality.ts` write `rule_confirm` cards in this format. Old v2.1 cards render through the `text` fallback. Components: `components/templates` (`TemplateCard`, `parseTemplate`, `zTemplateAction`); `components/cards/*` is gone.

### Chat actions → functions (`app/(app)/chat/actions.ts` `runAction`)

| Action | Calls |
|---|---|
| `teach_start {mode: "training"}` | `startTraining` → site check (government host refused while `govMode() = off`; new site → `rule_confirm`) → `startTrainingRun` → `run_progress` card + `start` |
| `teach_start {mode: "demo"}` (i will show you), `teach` | redirect `/teach?agent=` (the B5.8 recorder) |
| `teach_upload_guide` | client opens the guide form |
| guide form | `uploadGuide` → `putSessionText(file.guide)` → `startTraining` with `guideText` |
| `start_run` / `run_start` / `run_again` | `startSoldierRun` → `createRun` + `applyRunMode` → `start` |
| `continue` | `closeGate` |
| `run_pause` / `run_stop` | `controlRun` |
| `field_review_confirm` | `loadReview` + `controlRun(resume)` |
| `take_over`, `gate_input_save`, `focus_tab`, `run_retry` | `takeOverRun`, `saveGateInput`, `focusRunTab`, `retryRun` (engine) |
| `confirm_rule`, `rule_save` | `confirmRule` (verdict `stop` also stops the run) |
| `field_edit` | a `missing_data` card for that name |
| `missing_data_submit` | files uploaded first (client) → `submitMissingData` → `valuesProvided` when a run waits (`EngineNotBuiltError` → text card) |
| `agent_create` | insert officer → teach card |
| `pick_another` | `pickAnother` |
| `subagent_save`, `open_draft`, `draft_discard` | redirect `/skills/save/<draftSkillId>` |
| `vault_reveal` | refused in chat (use the Session page "show") |
| `open_officer` | `/agents/<id>` → redirects to `/skills?officer=<slug>` |
| `open_settings` | `keys` → `/settings`, `rules` → `/settings/rules` |
| `file_open` / `file_download` | `/files?file=<id>` |

### Government switch

`lib/gov.ts` `govMode(): "off" | "fill"` is the only reader of `ORCHESH_GOV_AUTOMATION` (`on` = `fill`); `govAutomationOn()` = fill. The rules page (`settings/rules/gov-flag.ts`) and the chat use it. The run-time half (what `fill` lets the loop do) is the engine stream's.

### Deleted in this integration

`components/Placeholder.tsx`, `components/AgentAvatar.tsx`, `components/ui/tabs.tsx`, `components/ui/kbd.tsx` (no importers). The old v2.1 `/agents` and `/agents/[id]` pages are now redirects to the Officers page. The upload branch of `/api/files/:source/:id` (session files open through the sessions route; the route serves `evidence` only).

## §12 After the run screens + replay merge (2026-11-23)

Merged: run screens (`/runs/[id]`, `lib/run-view.ts`, `lib/run-controls.ts`, `GET /api/runs/:id/view`) and the replay
stream (FX6.1 replay of v3 saved steps, missing_data hold, repair drafts, template cards; FX7.2 run-time half; FX7.4).

### Wired at this integration

- `engine/replay-cards.ts` `writeReplayCard` writes through the shared `appendCard` / `chatOf` (lib/orchestrator-chat.ts).
- `lib/cards/enrich.ts`: `result` -> `resultFacts`, `field_review` -> `fieldReviewFacts` (session of the run),
  `save_subagent` -> `saveSubagentFacts` with the draft's recipe (`loadDraft`; the run = `runs.skill_id` = draft, else
  the run whose `loop_state.drafted` = draft id). Stub kept when the draft does not resolve.
- `missing_data_submit` (chat) and `missingDataSubmit` (sessions page): after saving, `missingDataSaved(userId, runId)`
  (closes a replay MISSING_DATA hold; no-op otherwise), then `valuesProvided` (stub; `EngineNotBuiltError` caught).
- `run-controls.ts`: `takeOverRun` / `retryRun` call engine/api.ts first; on `EngineNotBuiltError` fall back to pause +
  audit row / new run in the same session. Pause / resume / stop stay on `controlRun`.
- `RunLoopState` (packages/db schema.ts) now types `draftSkillId`, `stepsExpected`, `site`, `receiptRef`, `valuesUsed`,
  `stepInfo`; run-view.ts zod-checks them and has a compile-time check that its keys match. Replay `saveState` fills
  `site`, `valuesUsed`, `draftSkillId`.
- `POST /api/extension/runs/:runId/evidence`: run row locked, `evidenceSlotFree(tx, runId, kind)`, 409 `evidence_taken`.
- `lib/gov.ts`: one reader `govMode()`; `modeForHosts(hosts, wanted)` decides replay and training.
- Links: chat `open_review` and the activity panel go to `/runs/[id]`; `/skills/save/[id]` reads `?name=&agent=|newAgent=`
  as initial form values (zod); `/sessions/[id]?value=session.x` scrolls to and marks that value row.

### The training branch must still connect at ITS merge

1. `engine/api.ts`: real bodies replace the stubs (`startTrainingRun`, `takeOverRun`, `saveGateInput`, `retryRun`,
   `focusRunTab`, `valuesProvided`); keep the signatures.
2. `run-controls.ts`: remove the `EngineNotBuiltError` fallbacks in `takeOverRun` / `retryRun` (shortcut 184).
3. `valuesProvided` (training ASK resume) vs `missingDataSaved` (replay MISSING_DATA hold): both are called after a
   save; `valuesProvided` must be a no-op (not a throw) for a replay run, `missingDataSaved` already is for training.
   Then drop the chat's "cannot go on by itself" text card.
4. Loop-state keys: the training loop writes `draftSkillId`, `stepsExpected`, `site`, `valuesUsed`, `stepInfo`,
   `receiptRef` into `runs.loop_state` with the `RunLoopState` type (do not drop the replay keys in its own saveState).
5. Evidence route rule: one screenshot + one receipt per run (`evidenceSlotFree`, 409); the extension's worker-memory
   flags (shortcut 177) stay; do not re-open the route to more uploads.
6. Snapshot `host`: add the host to the snapshot frame so replay can detect a new site (D-62 "new-site detection is
   not built") and `site` can come from the page, not the recipe's first domain.
7. Side panel "waiting for data" state for a run on a MISSING_DATA hold (the hold is not sent to the extension today).
8. Cards: every engine card goes through `appendCard` (or `writeReplayCard`), format `{t, v, data, by: "code"}`.
9. Drafts: training writes `skills.status = 'draft'` and sets `runs.skill_id` = the draft skill id (save-soldier
   `loadDraft` and the save_subagent enricher read that link).

## §13 After the training merge (final, 2026-11-23)

The §12 "must still connect" list is done: real `engine/api.ts` bodies (no `EngineNotBuiltError`; refusals are
`TrainingRefusedError`, a `RunError`); `run-controls.ts` fallbacks gone; `valuesProvided` resumes a training ASK and is a
no-op otherwise; training writes the run page keys; evidence route keeps `evidenceSlotFree` + 409; snapshot `host`
(X12) feeds replay new-site detection and `loop_state.site`; replay MISSING_DATA side panel state NOT built (D-91);
all engine cards go through `appendCard` (`replay-cards.ts` `appendRunCard` / `writeReplayCard`); drafts are
`skills.status = 'draft'` with `runs.skill_id`. Engine ports deleted (`session-port.ts`, `card-port.ts`); `zExtMessage`
deleted. Start pages: `lib/start-url.ts`. Decisions D-75…D-91, shortcuts 186–196. Report: `FIX_REPORT.md`.

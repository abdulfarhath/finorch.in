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

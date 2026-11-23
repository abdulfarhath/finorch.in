# FIX_PROGRESS.md — fix checklist (tick one box at a time, top to bottom)

"Done" = the code for the item exists, is wired in, and `pnpm typecheck && pnpm build` pass.
Read the files named on the item before you change code. Kit paths are relative to `fix-kit/`.

## FX0 — Audit and setup
- [x] FX0.1 Read `CLAUDE.md`, `DECISIONS.md`, `WHAT_WENT_WRONG.md`, `plan/*`, `design/DESIGN.md`. Then read the repo. Write `AUDIT.md` at the repo root: one table per area (data model, pages, extension, run engine, AI proxy, prompts, jobs) with columns: thing · file(s) · keep / change / delete · FX item. Commit.
- [x] FX0.2 Copy `fix-kit/design/` to the repo as `design/`, `prompts/` over the repo's `prompts/`, and `packages/shared/src/enums.ts` + `terms.ts` over the repo's files. Run `pnpm gen:enums`. Fix type errors that follow by the FX items below (stub with `// shortcut:` only if a later item replaces it).

## FX1 — Data model (plan/DATA_MODEL.md)
- [x] FX1.1 Migration: drop `clients`, `client_fields`, `consents`, `tasks`, `deadlines`, `incidents`, retention-class columns, `skills.autonomy_level`, `skills.clean_run_count`, `audit_log.prev_hash/hash`, `runs.task_id`.
- [x] FX1.2 Migration: add `sessions`, `session_values`, `session_files`, `runs.session_id`, `runs.mode`, `run_steps.saved_step_id`, `ai_usage.session_id`; RLS (enable + force + user policy) on new tables.
- [x] FX1.3 Vault keyed by session; one function decrypts ONE value at typing time; nothing else decrypts.
- [x] FX1.4 Seed: demo user; officers gst, shopping, reports, hr; soldiers as in `design/screens/Officers.html`; a GST Registration soldier with saved steps in the v3 format; one demo session with canary values; site rules (GST = human for gates).

## FX2 — Remove what was not asked for (DECISIONS F-05, F-09, F-10, F-17)
- [x] FX2.1 Delete pages, routes, components and jobs for: clients, client profile, consent, queue, deadlines + reminders, autonomy slider (UI + logic + unlock counts), devices settings page, usage-by-day, 3-limit page, retention-class jobs, incidents, terms watch, hash chain.
- [x] FX2.2 Remove dead imports, enum values and seed rows left by FX2.1. Typecheck + build.

## FX3 — Look (plan/UI.md, design/)
- [x] FX3.1 Port `design/css/hallmark.css` + `design/css/screens.css` into the app (global CSS, or map Tailwind/shadcn tokens to the same variables). Load Instrument Serif, Geist, Geist Mono.
- [x] FX3.2 `<Avatar role who state size>`: port `design/avatars/avatar.py` to TypeScript (same SVG output) or serve `design/avatars/svg/*.svg`. State map per `plan/UI.md` §3.
- [x] FX3.3 App shell: side nav (brand, new session, command deck, runs, skills, files, usage, settings, officers with marks + counts, user), right panel (your turn, on mission, tokens this month) as in `design/screens/Main.html`.
- [x] FX3.4 All UI words from `packages/shared/src/terms.ts` (commander / officer / soldier).

## FX4 — Commander, templates, sessions
- [x] FX4.1 Template registry: 17 zod schemas (`plan/TEMPLATES.md`) + 17 renderers in the Hallmark style.
- [x] FX4.2 AI proxy tool `show_card(t, v, data)`; validate; one retry with the error; else `text`; enricher fills facts from the DB; cards stored as `{t, v, data}`.
- [x] FX4.3 Command deck page (`Main.html`): commander greeting + counts, order box, route of last order, officer cards; right panel live.
- [x] FX4.4 Commander chat (`Commander.html`): router (keywords + saved examples, 0 tokens) → `prompts/system/commander.md` only if unsure → `agent_suggest` / `subagent_pick` / `teach`.
- [x] FX4.5 Sessions: "new session"; attach files (S3); text-PDF value extraction (regex + validators, no AI); `missing_data` card saves to the session; Session page (`Session.html`).

## FX5 — Training: the AI does the new task and saves steps (plan/TRAINING_LOOP.md) — CORE
- [ ] FX5.1 Explorer call: `prompts/system/explorer.md`, tool schema `prompts/schemas/explore-act.schema.json`, purpose `explore`, prompt-cache order as in the prompt header.
- [ ] FX5.2 Run mode `training` in the run state machine: loop of TRAINING_LOOP §2 (60-step cap, token cap, 3 tries per step, OPEN only on allowed sites, ASK, GATE, DONE, STUCK).
- [x] FX5.3 Extension: `start` message with mode; executor supports OPEN, SELECT by `option`; before/after snapshot; expect check result back to the server.
- [ ] FX5.4 Step saver: build each saved step (TRAINING_LOOP §3) from the act + snapshots; append to a draft skill; run step shows "done, saved".
- [x] FX5.5 Human step: side panel "I am stuck" (`ExtStuck.html`); record ONE user action; `manual_step` message; saved with `by: "you"`; AI goes on.
- [ ] FX5.6 Finish: `recipe-tidy` call → `save_subagent` card (placement by keyword + site overlap, best match first, new officer option) → save and sign → soldier v1 under the chosen officer.
- [ ] FX5.7 `teach` card buttons: start training (primary) · upload a guide (text passed to the explorer as hints) · i will show you (existing recorder = `demo` mode, fallback).
  - chat half done (teach card: start training / upload a guide / i will show you); engine half open
- [ ] FX5.8 Screens: training run page (`RunTraining.html`), extension training panel (`ExtTraining.html`), train offer in chat (`Train.html`).
  - extension part done (commit 9a5cfee); server/page part open

## FX6 — Replay and repair
- [ ] FX6.1 Replay reads v3 saved steps (`value: "session.x"`); resolver cache → label rules → AI repair (`resolver.md`, max 3); small fix → cache; new field / gate / site → draft version → `save_subagent` with change summary.
- [ ] FX6.2 Screens: your turn (`RunYourTurn.html`), field review with session sources (`FieldReview.html`), result with tokens + evidence (`RunResult.html`), extension replay panel (`ExtReplay.html`), extension your turn (`ExtYourTurn.html`).
  - extension part done (commit 9a5cfee); server/page part open

## FX7 — Gates, rules, government flag, evidence
- [ ] FX7.1 Gate flow (TRAINING_LOOP §4) in training and replay: AI off, no snapshot or screenshot, `your_turn` in chat + right panel + side panel, "i entered it, continue", page check.
  - extension part done (commit 72592a2); server/page part open
- [ ] FX7.2 `ORCHESH_GOV_AUTOMATION` = `off` (prepare mode: copy buttons only) | `fill` (AI fills; user does every gate and submit). Default `off`. Add to `.env.example` with a comment.
  - config half done; run-time half open
- [x] FX7.3 Site rules: `rule_confirm` card + Settings › site rules (`SettingsRules.html`).
- [ ] FX7.4 Evidence: masked screenshot before submit + receipt only.

## FX8 — Other pages
- [x] FX8.1 Runs page (`Runs.html`).
- [x] FX8.2 Officers page + Soldier page, no slider (`Officers.html`, `Soldier.html`); save new soldier page (`SaveSoldier.html`).
- [x] FX8.3 Usage: tokens per session / run / soldier (`Usage.html`).
- [x] FX8.4 Settings › API keys: add, test, remove, spare key, one monthly limit + warn % (`SettingsKeys.html`).
- [x] FX8.5 Files (`Files.html`), Templates gallery under skills (`Templates.html`).
- [x] FX8.6 Sign in (`SignIn.html`), Welcome with 3 steps (`Welcome.html`), list states (`States.html`).

## FX9 — Finish
- [ ] FX9.1 One retention job (delete session data after `session_retention_days`, default 90); plain audit log.
- [ ] FX9.2 Update `README.md` run guide; reseed; `pnpm typecheck && pnpm build` on every package.
- [ ] FX9.3 Write `FIX_REPORT.md` (what changed per FX item, how to run, the owner's test list A1–A8 from `plan/TRAINING_LOOP.md` §8, top 10 risks). Complete `FIX_DECISIONS_TAKEN.md` and `SHORTCUTS.md`. Create `.fix-done`.

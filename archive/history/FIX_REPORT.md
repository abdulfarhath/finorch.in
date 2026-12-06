# FIX_REPORT.md — Orchesh fix kit v3, final report

Branch `fix-kit-v3`. All 40 boxes in `fix-kit/FIX_PROGRESS.md` are ticked.

**Be clear about this:** nothing was run. No tests, no evals, no simulator, no app start, no AI call, no extension
load. The only checks were `pnpm typecheck`, `pnpm lint`, `pnpm build` (every package) and the extension build. Your
first run on the laptop is the first real test. Read the test list (section 3) and the risks (section 5) before it.

## 1. What changed, per FX item

| Item | What changed (one line) |
|---|---|
| FX0.1 | `AUDIT.md`: keep / change / delete table per area. Later sections §9–§12 list the interfaces after each merge. |
| FX0.2 | Kit `design/`, `prompts/`, `enums.ts`, `terms.ts` copied in; code adapted to the v3 enums; large-model prompts use `tool_choice: auto` (D-04). |
| FX1.1 | Migration drops clients, client fields, consents, tasks, deadlines, incidents, retention classes, autonomy, hash chain, `runs.task_id`. |
| FX1.2 | Migration adds `work_sessions`, `session_values`, `session_files`, `runs.session_id` / `mode` / `goal`, `run_steps.saved_step_id`, `ai_usage.session_id`, with RLS. |
| FX1.3 | Vault keyed by session; `readValueForTyping` is the one decrypt of a session value. |
| FX1.4 | Re-runnable seed: demo user, 4 officers, 8 soldiers, signed GST Registration (v3 steps), demo session with canary values, rules (gst = human, myntra = allow). |
| FX2.1 | Pages, routes, components and jobs for clients, consent, queue, deadlines, autonomy, devices list, usage per day, incidents, terms watch, hash chain deleted. |
| FX2.2 | Dead imports, enum values and seed rows from FX2.1 removed. |
| FX3.1 | Hallmark CSS (`hallmark.css`, `screens.css`) and the three fonts in the app. |
| FX3.2 | `<Avatar>` serves the prebuilt SVGs from `design/avatars/` (shortcut 132). |
| FX3.3 | App shell: side nav, right panel (your turn, on mission, tokens this month). Dark only (D-25). |
| FX3.4 | UI words come from `packages/shared/src/terms.ts`. |
| FX4.1 | 17 answer templates: zod schemas + Hallmark renderers (`components/templates`). |
| FX4.2 | `show_card` tool, zod check, one retry, `text` fallback, enricher fills facts from the DB; cards stored as `{t, v, data}`. |
| FX4.3 | Command deck page `/` (greeting, counts, order box, last route, officer cards). |
| FX4.4 | Commander chat `/chat`: keyword router (0 tokens) then `commander.md`; `agent_suggest` / `subagent_pick` / `teach`. |
| FX4.5 | Sessions: new session, uploads, text-PDF value extraction (no AI), `missing_data` saves to the session, Session page. |
| FX5.1 | Explorer call (`engine/explorer.ts`): `explorer.md`, `explore-act` zod mirror, purpose `explore`, names only, run token cap. |
| FX5.2 | Training run mode (`engine/training.ts`): code-owned loop, 60 acts, token cap, 3 tries, OPEN only on allowed sites, ASK, GATE, DONE, STUCK; state in `runs.loop_state`. |
| FX5.3 | Extension `start` with mode, OPEN, SELECT by option, before/after snapshot, expect-check data. |
| FX5.4 | Step saver (`engine/step-saver.ts`): v3 saved step (intent, page sig, role + labels, value name, expect, by), saved at once with `saved_step_id`. |
| FX5.5 | Human step: side panel "I am stuck", one recorded action, `manual_step`, saved `by: "you"`. |
| FX5.6 | Finish (`engine/finish.ts`): tidy call, draft skill (`status = draft`, `runs.skill_id`), `save_subagent` card with placement, save and sign page. |
| FX5.7 | Teach card: start training (primary), upload a guide (hints to the explorer), i will show you = `demo` run keyed by run id (`engine/demo.ts`). |
| FX5.8 | Training run page `/runs/[id]`, extension training panel, train offer in chat. |
| FX6.1 | Replay of v3 saved steps; resolver cache, label rules, AI repair; real changes become one draft version; missing-data hold. |
| FX6.2 | Your turn, field review (value-blind), result screens; extension replay and your-turn panels. |
| FX7.1 | Gate flow in training and replay: AI off, no snapshot, `your_turn` in chat + right panel + side panel, continue, page check, gate step saved. |
| FX7.2 | `ORCHESH_GOV_AUTOMATION` = `off` (default) / `fill`, read only in `lib/gov.ts`; run-time half in replay and training. |
| FX7.3 | `rule_confirm` card and Settings › site rules; automatic terms check for a new site. |
| FX7.4 | Evidence = one masked screenshot before submit + one receipt per run (409 on a second). |
| FX8.1 | Runs page. |
| FX8.2 | Officers page, Soldier page (no slider), save new soldier page `/skills/save/[id]`. |
| FX8.3 | Usage: tokens per session / run / soldier. |
| FX8.4 | Settings › API keys: add, test, remove, spare key, monthly limit + warn %. |
| FX8.5 | Files page and Templates gallery. |
| FX8.6 | Sign in, Welcome (3 steps), list states. |
| FX9.1 | One retention job: whole session deleted after `sessionRetentionDays` (default 90); plain audit log (D-75). |
| FX9.2 | README run guide checked against the final build; local DB migrated and reseeded; all builds pass. |
| FX9.3 | This report; logs finished; `.fix-done`. |

## 2. How to run

Follow `README.md` (first run, dev login bypass, API key, extension build and pairing, first training test).
Short form: `docker compose up -d` → `pnpm install` → `pnpm db:migrate` → `pnpm db:seed` → `pnpm dev` →
`APP_URL=http://localhost:3100 pnpm --filter @orchesh/extension build` → reload the unpacked extension from
`apps/extension/dist` and pair again → in the side panel click Allow for `www.myntra.com`.

The local dev database was migrated (`migrations applied`) and reseeded (demo user reset; 4 officers, 8 soldiers;
rules gst.gov.in = human, myntra = allow; demo session with 52 canary values) at the end of this fix.

## 3. Owner's test list (TRAINING_LOOP §8)

Nothing below was run. Each row says where it lives and what was not verified.

| # | Check | Where in the code | Not verified |
|---|---|---|---|
| A1 | Unknown order shows the teach card, start training first | `lib/orchestrator.ts` `route` (signed soldiers first, then any) → `teachCard`; renderer `components/templates/renderers/orchestrator.tsx` | That the router (or the commander AI when unsure) picks `teach` for "order on myntra a pant": the seed has an unsigned "Price check" soldier with a similar example, so the card may be offered with the shopping officer as the placement hint. |
| A2 | AI opens the site in your tab and acts | chat `teach_start` → `startTraining` (start page `https://www.myntra.com/` guessed from the confirmed rule, `lib/start-url.ts`) → `engine/api.ts startTrainingRun` → client `startInExtension` → extension `startV3` opens the tab → WebSocket `start` → `engine/training.ts` `advance` → `explorer.ts` → `do` | The explorer on a real, JS-heavy page; the Anthropic call itself (no AI call was made); the extension start on Brave. |
| A3 | Each step shows "done, saved" at once | `training.ts settleAct` → `saveStep` (`recordSavedStep` with `saved_step_id`, loop state) → `progress` frame; run page `lib/run-view.ts` | Polling page timing (2.5 s); expect check on SPA navigation. |
| A4 | Login / OTP / submit stop the AI, "your turn" | detector `scanGates` in `advance`, explorer `GATE`, extension `gate` frame → `openTrainingGate` (your_turn card, `gate` + `focus_tab` frames; SUBMIT after field review) | Gate detection on myntra's login / OTP / payment pages. Continue pressed in the CHAT closes the server gate but the extension keeps its own gate until the side panel's continue (risk 6). |
| A5 | Stuck 3 times → you do one step → saved → AI goes on | `failTry` / `humanStep` → `stuck` frame → side panel recorder → `manual_step` → `onManualStep` → `manualChecked` (saved `by: "you"`) | The one-action recorder on real pages; a typed value with no session match becomes an asked value + `missing_data`. |
| A6 | End → save card with placement → save and sign → soldier under the officer | explorer `DONE` (code check) → `finish` → tidy → `writeDraft` (`skills.status = 'draft'`, `runs.skill_id`) → `save_subagent` card → `/skills/save/[id]` → `approveAndSign` | Tidy output quality; placement score; the save page with a real draft. |
| A7 | Same order again → replay, 0 AI calls on unchanged pages | router: signed soldier matched first, the order is the soldier's first example (`finish.ts`) → `agent_suggest` → `startSoldierRun` (start page from the training run, `soldierStartUrl`) → `engine/loop.ts` replay | Resolver cache / label rules on the saved myntra steps; positional labels of unlabeled links (shortcut 188) may need AI repair, so "0 AI calls" is likely NOT true on a site with many unlabeled links. |
| A8 | No real value in any AI request | `explorer.ts` (names, labels, `toTable` of a value-blind snapshot; page text equal to a session value dropped), `frames.ts` value guard, `ai-proxy` PII scan + canaries | No canary run was made. A session value inside a longer page label ("Results for pant") is not filtered (shortcut 195). |

How free text from the goal reaches the page: `explore-act.schema.json` lets the AI type only a NAME
(`value: session.x`); a literal is never typed. The words of the order ("pant") are in the goal the AI reads, so it
asks for them: op `ASK` (or a TYPE of a name the session lacks) → `addAskedValue` + a `missing_data` card in the chat
→ you type "pant" → `saveMissingData` → `valuesProvided` resumes the run → the explorer sends `TYPE session.<name>` →
code reads the value at send time (`valueToType`, the one decrypt) and puts it in the `do` frame's `value` extra
once. The AI never gets the value back. The other route with no value at all: the AI clicks a category or a
suggestion link, or uses `SELECT` with a visible `option` text.

## 4. What is stubbed or partial

High first (from `SHORTCUTS.md`):

| # | What | Severity |
|---|---|---|
| 125 | Dev login bypass (`ORCHESH_DEV_AUTH_BYPASS=1`): every request is the demo user. Must be removed before any deployment. | high |
| 188 | An element with no label is saved with a positional label ("button 3"); replay on such steps is fragile. | high |
| 186 | Run token cap read from `users.settings.runTokenCap` (default 120,000); no Settings field. | medium |
| 189 | A lost `do` reply (45 s) re-syncs by closing the socket (4001). | medium |
| 191 | Binds use the session's salt, not a fresh salt per run. | medium |
| 192 | Take over from the app = pause; no server → extension take_over frame. | medium |
| 193 | `retryRun` ignores `fromStep` (a finished run restarts from the beginning). | medium |
| 194 | A soldier's start page comes from its training run, not from the signed recipe. | medium |
| 195 | Session text filter in the explorer table is exact-match only. | medium |
| 177 | Evidence flags are worker memory (the route refuses a second upload). | medium |
| 180 | "Extension connected" on the run page = any device seen in the last 90 s. | medium |

Not built (decisions): rule confirm does not continue a pending training start (D-56 / D-90); replay MISSING_DATA
hold has no side panel state (D-91); old `/teach` pages kept (D-83). 50 medium and the low rows are in `SHORTCUTS.md`.

## 5. Top 10 risks to test first

| # | Risk |
|---|---|
| 1 | The v3 WebSocket transport (gateway on `zClientFrame` / `zServerFrame`, `start` / `progress` / `stuck` / `do` extras / `seq`) was never exercised end to end. Watch the `pnpm dev` log for "training: ... failed" lines. |
| 2 | The explorer on a JS-heavy shopping site: myntra's search box, autocomplete, product grid and lazy loading; snapshots taken before the page settles (300 ms settle + 15 s limit). |
| 3 | Unlabeled links and icons (product tiles, the search icon): the AI sees `button` / `link` with no label and saved steps get positional labels (188), so replay may need AI repair. |
| 4 | SPA navigation: myntra changes pages without a full load; `page_changed` / `url_changed` and the page signature decide the expect check; a wrong verdict costs tries and leads to a human step. |
| 5 | Service-worker restarts mid-run (MV3): the run tab, evidence flags and teach state are partly in memory (22/196, 28/177, 43); the server clears an in-flight act on reconnect and the AI looks again. |
| 6 | Gate continue: pressing continue in the chat closes the server gate, but the extension holds its own gate until the side panel's "i entered it, continue". Use the side panel button. |
| 7 | Token use per training run: about 200–600 tokens per step plus the cached prompt; cap 120,000 per run and the 2,000,000 monthly limit of the demo user. A run that loops on retries spends fast. |
| 8 | Recipe hashing and signing of drafts written by training (`writeSkillVersion` → `approveAndSign`): positional labels, `option` SELECTs and asked values must pass `parseFiles` (a TYPE whose value is not in the fieldmap fails the check). |
| 9 | Brave differences: shields can block the site's scripts or the extension's injection; `chrome.permissions` grants per host (press Allow for `www.myntra.com` AND `myntra.com` if the site redirects). |
| 10 | Dev login bypass is still ON in `.env` (`ORCHESH_DEV_AUTH_BYPASS=1`): fine on this laptop, never on a server. |

## 6. Commits by stream

| Stream | Commits |
|---|---|
| Setup and audit | 75f837c (before fix), c6d486c, 6976b4c, 7f3b252 (FX0.1), f37a66d, 77d8b60 (FX0.2) |
| Data model and removals | 3313146 (FX1.1 + FX2.1), 67362dc (FX1.2), b5b447f (FX1.3), 17cdc68 (FX1.4), f855762 (FX2.2), f9be5c8 (AUDIT §9) |
| Look and shell | efd9b13 (FX3.1), b78f0d7 (FX3.2), 76dde9c (FX4.1), 2bdc3ed, d46463c (FX3.3), bee1436 (FX3.4), 463501f, 3044dcf |
| Extension | 8357907 (FX5.3), 736f80b (FX5.5), 72592a2 (FX7.1 ext), 9a5cfee (FX5.8 / FX6.2 panels) |
| Settings, usage, pages | 12ebe49 (FX8.3), 24cd5e5 (FX8.4), b923767 (FX8.1), 4608188 (FX7.3), 68b2a79 (FX8.2), 4c914bf (FX8.6), e45b15f (FX8.5) |
| Commander and sessions | 8f22679, e786368 (FX4.5), df3bce6 (FX4.2), ccb05bc (FX4.4), aef1909 (FX4.3), dd68824 (integration) |
| Run screens and replay | 31a0e55 (FX5.8 page), e7dafe3 (FX6.2 pages), 5712a5a (FX6.1), f604ca4 (FX7.4), d87c047 (FX7.2), 30638f1 (integration) |
| Retention and README | 3bff342 (FX9.1), ccbba11 (FX9.2 README), ef4ad76 (merge) |
| Training loop | 6b6c4d9 (FX5.1), 98f2886 (transport), ed93172 (FX5.4), 2d8f7e9 (FX5.6), 2b5e5cd (FX5.2), 01e3620 (FX7.1 server), 6d8cceb (FX5.7 engine), d59ad60 (merge), dd1f53c (connect) |
| Finish | the FX9.3 commit that adds this file |

## 7. Dev login bypass state

ON: `.env` has `ORCHESH_DEV_AUTH_BYPASS=1`. Every request is the seeded demo user (`demo@example.invalid`); there is
no sign-in page. The server refuses to start with it in production. To turn it off: remove the line and restart
`pnpm dev`. Before any deployment delete `apps/web/src/lib/dev-auth.ts` and its callers (`session.ts`, `proxy.ts`,
`server.ts`). Shortcut 125.

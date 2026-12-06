# BUILD_REPORT.md — Orchesh v1 build

> This report describes the state at the end of the build. The app has been run and tested since then.
> Read "After the build: testing rounds 1–3" near the end for the state today.

## Summary

All items B0.1–B9.4 in `PROGRESS.md` are built. "Built" means the code exists, it is wired in, and
`pnpm typecheck && pnpm build && pnpm lint` pass (CLAUDE.md B4). Nothing was tested or run: the app,
the extension, the simulator, the eval runner and the seed were never started (A-03, R15).
Expect defects at runtime. The first job is to start the app and test the risks below.

| Ledger | Content |
|---|---|
| `DECISIONS_TAKEN.md` | 56 decisions (A-01–A-13 by the planner, A-14–A-56 during the build), each with an undo |
| `SHORTCUTS.md` | 97 rows, one per `// shortcut:` comment: 1 high, 41 medium, 55 low |
| `OWNER_TODO.md` | What only the owner can do (legal opinion, AWS, pen test, avatars) |

## What was built

| Phase | What | Main paths |
|---|---|---|
| B0 Repo | pnpm monorepo, TS strict, ESLint, Postgres compose, `.env.example`, canary values, `gen:enums` | `package.json`, `docker-compose.yml`, `packages/shared/src/{enums,canary}.ts`, `scripts/gen-enums.ts` |
| B1 Database | Drizzle schema for every docs/10 table; migrations with RLS enable + force + policy via `orchesh_secure_tables()`; three roles (owner, `orchesh_app`, `orchesh_jobs`); seed | `packages/db/src/schema.ts`, `packages/db/migrations/`, `packages/db/src/seed.ts` |
| B2 Core | zod schemas + validators; vault (`KeyProvider` local/KMS, `BlobStore` local/S3); ai-proxy (user key, prompt loader, caching order, forced tool + zod, caps, PII/canary scan fail closed, `ai_usage`); value-blind snapshot + page signature; resolver (cache, rules, 3 AI turns, `expect`) | `packages/{shared,vault,ai-proxy,snapshot,resolver}/src` |
| B3 Web base | Next.js shell, tokens, dark default; better-auth email + password + TOTP, 30 min sliding idle, RLS per request; Settings; Clients (vault-backed, masked, consent); audit hash chain | `apps/web/src/app`, `apps/web/src/lib/{auth,clients,device}.ts`, `packages/db/src/audit.ts` |
| B4 Run engine | Tasks/runs/steps/gates APIs, state machine as a Postgres trigger; WebSocket gateway in a custom server with per-run single-use JWT; outer loop; value swap-in; evidence + GSK deadlines; gov switch (Prepare + check) | `apps/web/server.ts`, `apps/web/src/lib/{runs,gov}.ts`, `apps/web/src/lib/ws/`, `apps/web/src/lib/engine/` |
| B5 Extension | MV3 scaffold, pairing + device token, WS client, in-page snapshot, executor, gate detector + "Your turn", masked evidence (activeTab), Prepare + check sheet, Teach recorder | `apps/extension/src`, contract in `apps/extension/CONTRACT.md` |
| B6 Skills | Skill files + content hash + signature + verify before run; Teach (trace → writer → checker → dry run → diff → approve + sign); skill change flow; autonomy slider | `packages/db/src/{skills,teach,autonomy}.ts`, `apps/web/src/lib/teach*.ts`, `apps/web/src/lib/skill-change.ts` |
| B7 Orchestrator + pages | Home chat (keyword routing, then AI), cards, Queue, run detail, Review, Agents/Skill pages, Usage, Legality (terms fetch + `rule_confirm`), live right panel | `apps/web/src/lib/{orchestrator,legality,review,usage}.ts`, `apps/web/src/components/cards/` |
| B8 Simulator + evals + seed skill | REG-01-like simulator with gates and drift; eval runner (dry by default); seed skill GST › Registration (REG-01) at `suggest` | `apps/simulator/src`, `evals/cases`, `packages/db/seed/reg01/` |
| B9 Ship shape | Jobs worker (retention, terms watch, reminders); AWS CDK for ap-south-1 + Dockerfile (not deployed); README + extension IT install guide | `apps/web/src/lib/jobs/`, `infra/src/stack.ts`, `Dockerfile`, `README.md`, `apps/extension/INSTALL.md` |

## How to run

Follow `README.md` steps 1–11. Do not copy them here. First-run gotchas:

| # | Gotcha | Detail |
|---|---|---|
| 1 | One root `.env` | Every script (`dev`, `db:migrate`, `db:seed`, `sim`, extension build) reads the repo-root `.env`. No per-app `.env`. |
| 2 | Order: migrate, then seed | `pnpm db:migrate` (owner role, also enables login for the app and jobs roles) must run before `pnpm db:seed`. |
| 3 | Secrets | `LOCAL_MASTER_KEY` must decode to 32 bytes. `RUN_JWT_SECRET` must be ≥ 32 characters when `NODE_ENV=production` (`apps/web/src/lib/ws/jwt.ts`), or token signing throws. |
| 4 | `EXTENSION_ORIGIN` | Set it only after loading `apps/extension/dist` unpacked (the ID depends on the folder path, no manifest `key`, A-21). Restart `pnpm dev` after. Every extension request from another origin is refused. |
| 5 | `localhost`, not `127.0.0.1` | Open the simulator at `http://localhost:4000`. The extension allows only the host name `localhost` over http (A-47). Click **Allow** for `localhost` in the side panel. |
| 6 | Demo login | `demo@example.invalid` / `orchesh-demo-dev`, no MFA. Sign-up verify links print to the server log. |
| 7 | Seed skill is `suggest` | The REG-01 skill starts at autonomy `suggest`, so a run is watch mode + Prepare + check (field sheet with Copy, the loop watches and ticks steps). No automated typing until the slider is raised after clean runs (A-43, A-45). |
| 8 | API key | Add it in Settings (tested, then stored encrypted). Models come from `MODEL_SMALL` / `MODEL_LARGE` in `.env` (A-08). |
| 9 | Gov automation | Keep `ORCHESH_GOV_AUTOMATION=off` (A-01, R11). |

## What is not built / out of scope

v2 by plan (`docs/01` §3): cloud browser (unattended / bulk), Tier 0 API calls, connectors (SharePoint,
Zoho, Tally) and a local runner, Teams, mobile layout, teach by chat / guide PDF, placement scoring,
Bedrock adapter, billing.

Partly built or left out in v1:

| Gap | Where |
|---|---|
| No mail sender: sign-up verification links only reach the server log, so a production sign-up cannot finish | SHORTCUTS 17, A-09 |
| No forgot / reset-password pages | SHORTCUTS 18 |
| No TOTP QR code (setup key shown as text) | SHORTCUTS 19 |
| Extension version is stored, not enforced | SHORTCUTS 88 |
| Government automation is off; gov hosts get Prepare + check only | A-01, A-41 |
| Dockerfile filtered frozen install never tried | A-48 |
| Nothing deployed; CDK is single-AZ RDS and one Fargate task | A-04, SHORTCUTS 69, 70 |
| No email / WhatsApp reminders (in-app only) | A-12 |
| Seed skill: Promoter 1 only, per-person binds missing, many fields left to the human, DSC/EVC branches not honoured, no Aadhaar / GSK step | SHORTCUTS 82–86 |
| Simulator: 5 canary clients (not 20), 10 states, uploads keep the file name only | SHORTCUTS 64–66 |
| Eval runner does not measure the 0-token keyword router | SHORTCUTS 89 |
| ARIA comboboxes not supported by SELECT; iframes not snapshotted | SHORTCUTS 21, 15 |
| No document download; `tests.json` not accepted in skills | A-34, A-37 |
| Orphan blobs not swept; failed blob deletes not retried | SHORTCUTS 99, 100 |

## Top 10 risks to test first

| # | Risk | Why it hurts | Test | Source |
|---|---|---|---|---|
| 1 | A value reaches the AI | Privacy breach, R2/R3/R10 | Run Teach and a resolve on the simulator with canary clients; confirm the PII + canary scan blocks, the snapshot value guard (`looksLikeValue`, static-text hashes) drops values, and the value is swapped in only as the top-level `do.value` extra, never in `act`, logs or `run_steps` | A-18, A-20, A-31, A-45, SHORTCUTS 26 |
| 2 | A gate is not blocked | R1 broken: code could click submit, pay or sign | On every simulator gate (login, captcha, OTP, DSC, EVC, submit), check the extension refuses `do` while the gate is open and the server (`vetAct`, `assertActAllowed`, gate steps) never sends a CLICK on it. Gate words are keyword rules only | A-32, A-45, SHORTCUTS 10, 20, 24, A-53 |
| 3 | The app does not start | Nothing works | `pnpm dev` runs `apps/web/server.ts` with tsx: it loads Next, the WebSocket gateway, the jobs worker and the engine run handler in one process. Never started; check boot, `/ws` upgrade, HMR and `pnpm start` | A-42, A-56 |
| 4 | better-auth on the jobs pool | The auth library uses a BYPASSRLS pool; a bug there can read across users | Two users: confirm sessions, sign-in and device look-ups never leak the other user's rows | A-29, A-36 |
| 5 | Second drizzle-orm copy | Type or runtime clash (wrong `sql`/operators, instanceof checks fail) | Check `pnpm why drizzle-orm`; run queries from resolver and web that use operators re-exported from `@orchesh/db` | A-25, A-36, SHORTCUTS 11 |
| 6 | Evidence capture without `activeTab` | Moments with no grant have no screenshot; no evidence of what was submitted | Run a fill to the submit gate without a toolbar click, and after a cross-origin navigation; check what is captured | SHORTCUTS 29 (high), A-33 |
| 7 | In-memory state in one process | A restart loses loop state, single-use JWT `jti`s and socket map; a second process breaks runs and allows a token replay | Restart `pnpm dev` mid-run; confirm resume at the last confirmed step and that the run asks the human (fail closed). Keep one task in prod | SHORTCUTS 49, 50, 55, 58, 70, A-50 |
| 8 | Seed skill page signatures computed by hand | If wrong, watch mode never ticks that page and every page looks new (autonomy drops) | Walk the simulator with the seed skill; compare each `snap.page_sig` with `step.page` | A-52, A-19 |
| 9 | RLS + FORCE with the owner role | Migrations and seed run as owner; a table created without `orchesh_secure_tables()` ships open, or FORCE blocks the owner's seed | After migrate + seed, check every table has RLS enabled and forced, and that `orchesh_app` sees only its user's rows | A-16, A-17, A-30 |
| 10 | Retention breaks the audit chain | Deleting expired `audit_log` rows makes `verifyAuditChain` fail; legal hold is not inherited, so a held client's runs and evidence can be deleted | Run the retention job on aged rows; verify the chain and holds | SHORTCUTS 97, 98, A-26, A-56 |

## Known findings

| Finding | Source |
|---|---|
| On eval case `resolve-otp-is-gate`, the rule tier would click "Proceed": gate detection must run before resolve | A-53 |
| A gov domain in an autofill skill is caught from `recipe.domains`, not the page host (the snapshot has no host) | A-41, A-45 |
| After a server restart the loop asks for review again (fail closed) | A-50, SHORTCUTS 55 |
| The extension refuses every non-WAIT `do` if the sheet route fails, so `GET /api/extension/runs/:runId/sheet` is needed for every run | A-38 |
| The ai-proxy PII scan fails closed on the whole request, so legality strips contact lines from terms text first | A-20, A-55 |
| Moment 3 evidence (receipt) fires only if the server sends at least one `do` after Continue on a final gate | A-33 |

## After the build: testing rounds 1–3

Updated 2026-11-21. The owner allowed running and testing after the build. Everything above this section is the
build-time record and is kept as written.

| Round | What was done | Evidence |
|---|---|---|
| First run + round 1 | App, simulator and extension started on the laptop. Boot crash fixed (A-60). Password reset, TOTP QR, retention rework, seed signature check, evidence grant tracking. 10 scripted runs found 13 defects | `docs/progress.json`, A-57–A-60 |
| Round 2 | Engine gate and page rules, one shared gate rule set, legal hold, document download, account deletion, mail sender, extension version check, 20 simulator clients. Then a real-browser test (Playwright, real extension): 6 flows passed | A-61–A-75, `docs/e2e-log.txt` 17:50–18:42 |
| Round 3 | Run state in Postgres (A-77, migration 0007), recipe conditions per client (A-83), "Skill needs repair" pause (A-76), Teach section in the side panel (A-78), custom dropdowns (A-79), same-origin iframes (A-80), seed skill for every required field and 3 promoters with Aadhaar and GSK gate pages (A-81), `reseed-skill` tool (A-82). A code review of this work fixed 7 defects | A-76–A-83, `docs/progress.json`, `docs/e2e-log.txt` from 19:18 |

Checks that pass on the round 3 tree: `pnpm typecheck`, `pnpm lint`, `pnpm evals` (dry),
`pnpm --filter @orchesh/simulator run sigs` (146 steps, 13 gates, 25 page states).
Round 3 browser test, all scenarios: 13 scenario runs on 6 throwaway test users (Prepare + check for clients 1–3; autofill for clients 1–3, review stop, portal drift, missing documents; restart; pairing; evidence; Teach; Raise; documents). On the final code every check passes except one expected one: a test user without uploaded documents gets 5 "Missing data" hand-overs. The tests found 9 defects in the round 3 work; all are fixed and re-run (A-83–A-85).

Ledgers now: 85 decisions (A-01–A-85). 91 shortcuts: 0 high, 32 medium, 59 low.

### The top 10 risks, after testing

All tests used the simulator and synthetic (canary) clients. No test made a paid AI call.

| # | Risk | Tested? | How, and what is left |
|---|---|---|---|
| 1 | A value reaches the AI | Partly | Each browser run checks: no client value in any socket frame outside `do.value`, none in `run_steps`, `gate_events`, `audit_log` or evidence rows, none in the server log, none in a stored Teach trace (`docs/e2e-log.txt`). The request scan blocked a Teach request on a false alarm; fixed (A-75). Round 3: every leak check passed in every run (a full Prepare + check run: 411 frames scanned, 0 carried a value; no value in run rows, audit rows, evidence rows, the server log or the Teach trace). Left: no real AI call was made, so the scan was never tried on a live request |
| 2 | A gate is not blocked | Yes, on the simulator | One gate rule set for the extension and the server (A-67). Browser runs check "no act ran on a gate control" and that every gate needed Continue from the human. In Prepare + check the server sent no action other than WAIT. Round 3 adds the declaration, Aadhaar and GSK gates: 10 human gates per full run, all opened as "Your turn" and closed by Continue; 0 acts on a gate control in every run |
| 3 | The app does not start | Yes | It did not start at first; fixed (A-60). `pnpm dev` boots, all 20 pages load, the WebSocket refuses an unknown origin (`docs/progress.json`). Left: `pnpm start` (production mode) and the Docker image |
| 4 | better-auth on the jobs pool | Yes, basic | A second user sees none of the first user's rows (`docs/progress.json`). The design is unchanged (A-29, A-36), so it stays on the refactor list |
| 5 | Second drizzle-orm copy | Yes | Queries work across both copies (`docs/progress.json`). It is fragile: a change in `packages/db` broke the running app for about 3 minutes until the old module link was restored (`docs/e2e-log.txt` 18:31). Still two copies (A-25) |
| 6 | Evidence capture without `activeTab` | Yes, on the simulator | Without the toolbar click no screenshot is saved and each missed moment is recorded and shown. With it, masked screenshots are saved before submit and on the receipt page. Mask defects found and fixed (A-71). Round 3: evidence run saved 2 masked screenshots and the receipt, all 10 gates closed, leak scan clean. Left: the test gives the grant through Chrome's debug channel, not a real click. A run still does not wait for the grant (SHORTCUTS 29, owner decision) |
| 7 | In-memory state in one process | Fixed in round 3 | Before round 3: an engine restart mid-run recovered with the gate still open and no step lost. Round 3 moved loop state and used tokens into Postgres (A-77, closes SHORTCUTS 49, 55, 58). Restart mid-run, lost action, token reuse after restart: all pass on a private engine (92 actions for 92 steps, none twice; a lost action is handed to the human once; a used token is refused after restart). Left: still one app process; a second one is refused per run (SHORTCUTS 50, 70) |
| 8 | Seed skill page signatures computed by hand | Yes | Checked by code against every simulator page (`sigs`, A-57). Passes for the round 3 skill: 146 steps, 13 gates, 25 page states |
| 9 | RLS + FORCE with the owner role | Yes, before round 3 | On the live dev database all 34 tables had RLS forced and the app role saw 0 rows with no user set (`docs/progress.json`). Migration 0007 adds three tables for the jobs role only: re-checked, 39 of 39 tables have RLS forced; the three new tables have no policy, so the app role reads nothing from them |
| 10 | Retention breaks the audit chain | Fixed in round 1 | Chain anchor, legal hold inherited at delete time, blob delete outbox, orphan sweep (A-58, migration 0006). 29 of 29 checks on the dev database. Account deletion tested end to end (A-66). Left: listing blobs on S3 |

### Gaps from "What is not built" that are now closed

| Gap | Closed by |
|---|---|
| Mail sender (written, never sent a real mail) | A-61 |
| Forgot / reset password, TOTP QR code | SHORTCUTS 18, 19 |
| Extension version is enforced | A-62 |
| Seed skill: promoters 2 and 3, per-person binds, DSC / EVC conditions, Aadhaar and GSK steps | A-81, A-83 |
| Simulator: 20 canary clients, all states, real file uploads | A-68 |
| Eval runner measures the keyword router | A-69 |
| Custom (ARIA) dropdowns; same-origin iframes | A-79, A-80 |
| Document download | A-65 |
| Orphan blobs swept; failed blob deletes retried | A-58 |

Two "Known findings" above changed. Gate detection now runs from one shared rule set (A-67). After a restart the
loop no longer asks for the same review again; a step whose action was in flight is handed to the human (A-77).

### Still untested

| Item | Why |
|---|---|
| Any real portal | Gov automation stays off (R11). Only the simulator was used |
| Cloud deploy | CDK and Dockerfile are written, never deployed |
| Chrome's own permission prompt for **Allow**, and the real Alt+Shift+O key | Automation cannot press them; the test grants access another way (A-74) |
| The AI tier (T3) inside a run | No paid AI call in tests, so it was never exercised |
| Teach from recording to an approved skill | Recording, upload and the side panel were tested. Recipe writing needs an API key and stops with a clear message without one |
| Mail sender | Stub-tested only; never sent a real mail |

### Open owner decisions

From `docs/HANDOFF.md`. None was decided for the owner.

| # | Decision | Today |
|---|---|---|
| 1 | Account deletion: keep chats, messages and deadlines for 2 years like other run logs (docs/11)? Is a separate sign-in log needed for CERT-In? | They are deleted at once. Sessions are deleted too; no separate sign-in log exists (A-66) |
| 2 | Should a run pause until screenshots are allowed? | The run goes on, asks in the side panel and records each miss (A-59, SHORTCUTS 29) |
| 3 | Keyword router: add 20 more route cases? | 18 of 30 cases are answered with 0 tokens: exactly the 60 % gate, no margin (A-69, SHORTCUTS 111) |

What the owner must do after this round is in `OWNER_TODO.md`, section "After testing round 3".

## Where to look next

| File | Why |
|---|---|
| `docs/STATUS.md` | Current state, what is tested, next steps |
| `DECISIONS_TAKEN.md` | Every major choice, with how to undo it |
| `SHORTCUTS.md` | Every shortcut with its upgrade; start with high and medium rows |
| `OWNER_TODO.md` | Owner-only actions and the test order |
| `README.md` | Run guide |
| `apps/extension/CONTRACT.md` | Extension ↔ server contract (HTTP, WebSocket, executor, evidence, Teach) |
| `docs/08-evals-simulator.md` §5 | Owner checks after the build |
| `docs/11-security-legal.md` | Threat controls and the extension checklist |
| `docs/13-cost-risks.md` | Cost model and risks |

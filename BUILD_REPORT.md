# BUILD_REPORT.md — Orchesh v1 build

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

## Where to look next

| File | Why |
|---|---|
| `DECISIONS_TAKEN.md` | Every major choice, with how to undo it |
| `SHORTCUTS.md` | Every shortcut with its upgrade; start with high and medium rows |
| `OWNER_TODO.md` | Owner-only actions and the test order |
| `README.md` | Run guide |
| `apps/extension/CONTRACT.md` | Extension ↔ server contract (HTTP, WebSocket, executor, evidence, Teach) |
| `docs/08-evals-simulator.md` §5 | Owner checks after the build |
| `docs/11-security-legal.md` | Threat controls and the extension checklist |
| `docs/13-cost-risks.md` | Cost model and risks |

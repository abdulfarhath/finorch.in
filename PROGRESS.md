# PROGRESS.md — build state

The build loop ticks one box at a time, top to bottom. "Built" = code exists, wired in,
`pnpm typecheck && pnpm build` pass. No tests. Detail for each phase: `docs/12-build-order.md`.

## B0 — Repo
- [x] B0.1 pnpm monorepo: `apps/web`, `apps/extension`, `apps/simulator`, `packages/shared|db|vault|ai-proxy|snapshot|resolver`, `infra/`; TS strict; ESLint; root scripts `dev`, `build`, `typecheck`, `lint`, `gen:enums`, `sim`, `evals`, `db:migrate`, `db:seed`
- [x] B0.2 `docker-compose.yml` (Postgres) + `.env.example` + `packages/shared/src/canary.ts` (fake PAN/GSTIN/Aadhaar/mobile/email marked CANARY)
- [x] B0.3 `gen:enums`: `enums.ts` → Drizzle pg enums + zod enums

## B1 — Database (docs/10)
- [ ] B1.1 Drizzle schema for every table in docs/10 §2 with the common columns
- [ ] B1.2 Migrations incl. RLS (enable + force + policy per table), `audit_log.seq`, vault access function
- [ ] B1.3 Seed: 1 demo user, 4 agents + sub-agents (docs/01), 5 synthetic clients with canary values, GST domain rule = `human`

## B2 — Core packages
- [ ] B2.1 `shared`: zod schemas for cards, recipe, act, legality, summary, extension messages (mirror `prompts/schemas`), validators (PAN, GSTIN checksum, IFSC, PIN, mobile, email)
- [ ] B2.2 `vault`: `KeyProvider` (local AES-GCM, AWS KMS), envelope encrypt/decrypt, decrypt-one-field, `BlobStore` (local, S3)
- [ ] B2.3 `ai-proxy`: Anthropic client with user key, prompt loader + variable injection, prompt caching order, tool-use output validation, caps (turns, run tokens, month tokens), PII regex + canary scan (fail closed), `ai_usage` row per call, retry/backoff
- [ ] B2.4 `snapshot`: value-blind snapshotter, element ids, states, static-text rule, page signature (docs/03)
- [ ] B2.5 `resolver`: recipe types, cache lookup/write, rule matcher (exact → fuzzy → near text), AI resolve (3 turns), `expect` checker, failure classes (docs/04, docs/06)

## B3 — Web app base (docs/09)
- [ ] B3.1 Next.js app, Tailwind + shadcn/ui, tokens (dark default + light), layout: side nav with sections, top bar, right panel
- [ ] B3.2 better-auth: sign-up, login, TOTP MFA, session idle timeout 30 min; request sets `app.user_id` for RLS
- [ ] B3.3 Settings: API key add/test/remove (last 4 only), token limits, extension devices (revoke), rules list
- [ ] B3.4 Clients: list, profile fields (vault-backed, masked by default), documents upload, consent record; run blocked without consent
- [ ] B3.5 Audit log writer (seq + hash chain) used by all mutating routes

## B4 — Run engine (docs/02, docs/04, docs/06)
- [ ] B4.1 Tasks + runs + run_steps + gate_events APIs; run state machine in Postgres (statuses from enums; resume at last confirmed step)
- [ ] B4.2 WebSocket gateway: per-run JWT, origin + schema + `seq` checks, message contract from `ext-messages.schema.json`
- [ ] B4.3 Outer loop: gate handling, resolve → act → expect, autonomy pauses, token caps, step logging
- [ ] B4.4 Swap-in: bind check against fieldmap → vault decrypt → single `do` message with TTL; never logged
- [ ] B4.5 Evidence store (masked screenshots, receipts) + deadlines (GSK 15 days) + in-app reminders
- [ ] B4.6 Government-portal switch (R11): `ORCHESH_GOV_AUTOMATION` off → Prepare + check only on `*.gov.in` / `*.nic.in`

## B5 — Extension (docs/02 §1, docs/11 §2)
- [ ] B5.1 MV3 scaffold: manifest (minimum permissions, allowlisted hosts from server), service worker, content script, side panel, build to `apps/extension/dist`
- [ ] B5.2 Pairing + WebSocket client, reconnect on worker wake, idle logout
- [ ] B5.3 Snapshotter in the page (uses `packages/snapshot`) + page signature + static-text reporting
- [ ] B5.4 Executor: CLICK, TYPE, SELECT, UPLOAD (file from server), SCROLL, WAIT; occlusion + freshness check; drops values after typing
- [ ] B5.5 Gate detector (login, captcha, OTP, Aadhaar, DSC, EVC, payment, submit) + side panel "Your turn" + Continue/Pause/Stop
- [ ] B5.6 Evidence capture masked by field role at the 3 moments (docs/03 §5)
- [ ] B5.7 Prepare + check mode: field sheet with Copy buttons, state ticks
- [ ] B5.8 Recorder for Teach: events + snapshots + local bind match; no values leave the page

## B6 — Skills and Teach (docs/05)
- [ ] B6.1 Skill files (recipe, fieldmap, gates), content hash, signature (KeyProvider), verify before each run
- [ ] B6.2 Teach flow: trace upload → recipe writer call → deterministic checker → dry-run on stored snapshots → diff view → user approves → placement suggestion (keyword/domain overlap)
- [ ] B6.3 Skill change flow: diff + change-summary call + approve → new version; cache updates do not version
- [ ] B6.4 Autonomy slider per skill: unlock counts, auto-down on repair / new page signature

## B7 — Orchestrator and pages (docs/09)
- [ ] B7.1 Orchestrator chat: keyword/example routing first, then orchestrator prompt; renders cards from JSON; facts from DB
- [ ] B7.2 Cards: `your_turn`, `field_review`, `missing_data`, `result`, `error`, `rule_confirm`, `agent_suggest`, `text`
- [ ] B7.3 Queue page (tabs, table, keyboard shortcuts) + Task detail
- [ ] B7.4 Review screen: field, value (masked, show on demand), source, check, changed
- [ ] B7.5 Agents + Sub-agent/Skill pages (steps, binds, gates, versions with diff, autonomy)
- [ ] B7.6 Usage page from `ai_usage` (per run, sub-agent, day; first run vs replay)
- [ ] B7.7 Legality: fetch terms → legality prompt → `rule_confirm` → rule saved; weekly terms-hash job marks `review_needed`
- [ ] B7.8 Right panel: Needs you · Running · Recent (live)

## B8 — Simulator, evals, seed skill (docs/08) — build only, do not run
- [ ] B8.1 `apps/simulator`: REG-01-like pages (Part A, TRN, Part B pages, review, submit), login/captcha/OTP/DSC gates, synthetic clients, drift scripts
- [ ] B8.2 Eval runner (`pnpm evals`): loads `evals/cases`, runs resolve/route/legality/summary/leak/injection sets, prints scores
- [ ] B8.3 Seed skill "GST › Registration (REG-01)" written against the simulator pages, autonomy `suggest`, plus its fieldmap

## B9 — Ship shape
- [ ] B9.1 Retention job (delete past `delete_after`), terms-watch job, reminder job (simple scheduled route or worker)
- [ ] B9.2 `infra/`: AWS CDK app for ap-south-1 (VPC + endpoints, Fargate service, RDS, S3, KMS, Secrets Manager, ALB) + Dockerfile — not deployed
- [ ] B9.3 Root `README.md` run guide (compose up, migrate, seed, dev, load extension, open simulator) + `apps/extension/INSTALL.md`: firm IT install guide (Chrome/Edge enterprise policy `ExtensionInstallForcelist` / self-hosted update URL, allowlisted hosts, how to remove) — risk K2
- [ ] B9.4 Final sweep: `pnpm typecheck && pnpm build` on all packages; complete `SHORTCUTS.md` + `DECISIONS_TAKEN.md`; write `BUILD_REPORT.md`; create `.build-done`

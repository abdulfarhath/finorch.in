# DECISIONS_TAKEN.md — major decisions made without the owner

The owner reads this file after the build. Keep it short. **Major decisions only.**

Major = it changes architecture, the data model, a dependency, security or privacy behaviour,
what the user sees as a feature, or it leaves an item only partly built.
Not major (do not log): names, file layout, helper functions, styling details, library options.

## Format

| Field | Content |
|---|---|
| ID | `A-nn` (next number) |
| Item | `PROGRESS.md` id |
| Decision | One sentence |
| Why | One or two sentences |
| Other options | What was not chosen |
| Undo | How the owner can change it (file, flag, effort S/M/L) |

## Decisions taken before the build (by the planner, for the builder)

| ID | Item | Decision | Why | Other options | Undo |
|---|---|---|---|---|---|
| A-01 | B4.6 | Government portals run in Prepare + check mode only. Automation is behind `ORCHESH_GOV_AUTOMATION=off`. | No legal opinion yet (R11). The build must not wait for it. | Wait for the lawyer; build automation only | Set the flag to `on` after a positive opinion. Effort S. |
| A-02 | B8.1 | Simulator pages are written from public knowledge of the REG-01 form, not copied from the live portal. | The builder cannot and must not open the GST portal. | Skip the simulator | Replace pages in `apps/simulator/pages` with saved real page copies. Effort M. |
| A-03 | all | No tests are written or run. "Built" = typecheck + build pass. | Owner instruction: owner tests and refactors after the build. | Tests first; eval gates | Add tests later; `evals/` and the simulator are ready. Effort L. |
| A-04 | B2.2, B9.2 | Nothing is deployed. Dev uses local Postgres, local AES key and a local folder. AWS KMS/S3 sit behind `KeyProvider` / `BlobStore`. CDK code is written only. | No AWS account or credentials in the build. | Deploy to AWS | Set `KEY_PROVIDER=kms`, `BLOB_STORE=s3`, run `cdk deploy`. Effort M. |
| A-05 | B7.1, B7.3 | Home = Orchestrator chat in the centre. Queue is a separate page in the nav. | Owner asked for a chat-first home earlier; the queue idea is kept as a page. | Queue as home | Swap the default route. Effort S. |
| A-06 | B8.3 | First skill = GST REG-01, level `suggest`. | Pilot task in the plan. | Monthly task (GSTR-3B) first | Teach a new sub-agent by demonstration. Effort S. |
| A-07 | B3.1 | Avatars = a coloured rounded tile with a job icon (lucide). No mascot, no rank names. | Owner designs avatars in another chat. | Any mascot set | Replace `components/AgentAvatar.tsx`. Effort S. |
| A-08 | B2.3 | Model ids come from env: `MODEL_SMALL`, `MODEL_LARGE`, with defaults in `.env.example`. | Model ids change; the owner's key decides what is available. | Hard-code ids | Change env. Effort S. |
| A-09 | B3.2 | Auth = email + password + TOTP. Emails (verify, reset) are printed to the server log in dev. | No mail service in the build. | Magic link, SSO | Add an SES sender behind the mail interface. Effort S. |
| A-10 | B5.1 | The extension is built as an unpacked folder. No store listing, no signing. | Publishing needs the owner's accounts. | Publish | Pack + upload, or enterprise policy install. Effort M. |
| A-11 | B6.1 | Skill signatures use `KeyProvider.sign` (HMAC with the local key in dev, KMS asymmetric key in prod). | Same interface in both places; no AWS in the build. | KMS only | Switch provider by env. Effort S. |
| A-12 | B4.5 | Reminders are in-app only. | No email/WhatsApp service in the build. | SES, WhatsApp | Add a sender behind the notify interface. Effort S. |
| A-13 | B9.1 | Jobs run from one small worker loop inside the app service (interval timers + Postgres advisory lock). | One service, no extra infra. | EventBridge, DBOS, cron | Move the three jobs to EventBridge. Effort S. |

## Decisions taken during the build (builder adds rows below)

| ID | Item | Decision | Why | Other options | Undo |
|---|---|---|---|---|---|
| A-14 | B1.1 | Schema adds three things not in docs/10: `legal_hold` on every table, `clients.restricted`, and a default `delete_after` per retention class (2 years logs/usage, 8 years evidence/audit; none for account, client and eval data). `resolver_cache` is a user-owned table (RLS on `user_id`), not global. | docs/10 §0 says the retention job skips legal holds and docs/11 L7 needs a restricted flag, but no column was listed; docs/10 §2 gives `resolver_cache` a `user_id`. | Separate holds table; set dates in app code | Edit `RETENTION_YEARS` and the columns in `packages/db/src/schema.ts`, then a new migration. Effort S. |
| A-15 | B1.1 | UUID v7 ids are generated in app code (`packages/db/src/uuidv7.ts`), not by a database default. | Postgres 17 has no `uuidv7()`; no extension or new dependency needed. | Postgres 18 `uuidv7()`; `uuid` npm package | Move to Postgres 18 and set a column default. Effort S. |
| A-16 | B1.2 | Three database roles: owner (`DATABASE_URL`, migrations and seed), `orchesh_app` (`APP_DATABASE_URL`, RLS applies, no UPDATE on `pii_vault`, insert-only `audit_log`) and `orchesh_jobs` (`JOBS_DATABASE_URL`, BYPASSRLS, writes global tables). One SQL function `orchesh_secure_tables()` applies enable + force RLS, policy and grants to every table; later migrations call it again. | docs/10 §3 names an app role and a jobs role; one idempotent function keeps new tables from shipping without RLS. | Policies written per table by hand; Drizzle `pgPolicy` (cannot FORCE) | Edit `packages/db/migrations/0001_rls.sql` logic in a new migration. Effort S. |
| A-17 | B1.2 | RLS on `users` is `id = app.user_id`, so a look-up by email before login cannot use the app role. Auth (B3.2) must use the jobs role or a definer function for that one query. | Fail closed by default; the app role never sees other users. | Open SELECT on `users` for the app role | Add a policy in a new migration. Effort S. |
| A-18 | B2.4 | The static text set stores FNV-1a 64 hashes of normalised free text, not the text. The server counts hashes per client to build `page_signatures.static_text_set`; the extension keeps text whose hash is in the set. `toTable()` never prints hashes, so they never reach the AI. | The server never stores raw non-static text, which may hold client values. | Store raw text after a client-count threshold | Change `text_hashes` handling in `packages/snapshot/src/core.ts` and the server counter. Risk: an unsalted hash of a short value can be guessed; it stays in India (R10). Effort M. |
| A-19 | B2.4 | Page signature = hash of the URL path pattern + sorted unique `role:label` pairs of controls (textbox, combobox, checkbox, radio, file, button, tab). Headings, errors, links and free text are left out. docs/04 §3 says "roles count". | Repeated rows (number of promoters) and a client name in a heading must not create a new signature, watch mode and an autonomy drop (R16). | Role counts as in docs/04 | Edit `snapshot()` in `packages/snapshot/src/core.ts`. Effort S. |
| A-20 | B2.3 | `api_keys.key_ciphertext` holds the whole sealed envelope as JSON `{ciphertext, dataKeyId}` (aad = the `api_keys` row id). The tool definition comes from the prompt's front matter `schema:` file; callers pass only the zod mirror. All token kinds (input, output, cache read, cache write) count toward caps. Failed HTTP calls still write a 0-token `ai_usage` row. The PII scan fails closed on the whole request, so the legality caller must strip contact lines from terms text first. | No `data_key_id` column on `api_keys`; one schema source on disk; R14. | Add a column; caller-passed tools | Add `api_keys.data_key_id` in a new migration; edit `packages/ai-proxy/src/{keys,call,prompts}.ts`. Effort S. |
| A-21 | B5.1 | Extension host permissions: only the app origin (from APP_URL at build time) is required. Portal hosts are optional (`https://*/*`, `http://localhost/*` for the simulator); the user grants each allowlisted host in the side panel, and grants the server no longer lists are removed. `GET /api/extension/allowlist` returns `{ hosts: string[] }` (exact hostnames, https except localhost); any failure means no site is allowed. Content scripts are injected only by `scripting.executeScript` into the top frame of granted, allowlisted tabs. No manifest `key`, so the owner sets `EXTENSION_ORIGIN` after loading the unpacked build. | Minimum permissions (docs/11 §2); the server owns the allowlist. | Fixed hosts in the manifest; static content_scripts | Edit `apps/extension/static/manifest.json` and `src/background.ts`; add a `key` for a fixed ID; `allFrames` in B5.3 if portals use iframes. Effort S. |
| A-22 | B3.1 | Light theme uses green #007A66 (not #00997F) and amber #8A5C00 (not #9A6700). | docs/09 §8 values fail the 4.5:1 contrast rule (U12) on light surfaces; §8 marks them CHECK. | Keep doc values | Edit the two variables in `apps/web/src/app/globals.css`. Effort S. |
| A-23 | B3.1 | Theme = `<html data-theme>` + `localStorage.theme`, applied by an inline head script; dark is the default. | No `next-themes` dependency, no flash before hydration, pages stay static. | Cookie read on the server | Swap to a cookie. Effort S. |
| A-24 | B2.5 | Resolver: cache key `intent` column stores `step.id|step.intent` (repeated rows never share a target). `resolve()` runs the act via `deps.execute` and checks `expect` on the next snapshot; gates on the page, autonomy pauses, step logging and swap-in stay in B4.3/B4.4. Failure classes live in the resolver (not enums.ts): no_match, ambiguous, expect_failed, field_error, page_left, stale_target, bad_bind, invalid_act, gate, blocked, ai_error, portal_down; field_error, page_left, gate, blocked, ai_error and portal_down go straight to the human; executor errors are never retried. AI TYPE/SELECT/UPLOAD must target the step's role; an AI CLICK elsewhere (modal close) costs a turn; DONE is accepted only when `checkExpect` passes. | Repeated promoter rows; never type a field twice; R4, R5. | Intent-only key; failure classes in enums.ts | Edit `packages/resolver/src/index.ts`. Effort S. |
| A-25 | B2.5 | `packages/resolver` takes drizzle helpers from `@orchesh/db`, not its own `drizzle-orm` copy. | pnpm resolves a second drizzle-orm copy (different peer set) whose types clash. | Pin peers so one copy resolves | Have `@orchesh/db` re-export the drizzle operators. Effort S. |

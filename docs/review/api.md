STATUS: BLOCKED push refused: this session's permission settings deny `git push` (tried 3 times, incl. after the owner's "try again"); code is READY at d08d749 on local branch lane/api (from origin/lane/integ 052c91d)

# #15 Public API and SDK — lane/api review

Decided by cloud agent, 8 Dec 2026. Decisions: D-api1..D-api6 in `docs/log/DECISIONS_LOG.md` (the task named `docs/DECISIONS_LOG.md`; the repo's one log is
`docs/log/DECISIONS_LOG.md`, CLAUDE.md). Shortcuts 322, 323 in `docs/log/SHORTCUTS.md`.

## What it does

| Part | Where |
|---|---|
| (a) Per-user API keys `fo_<prefix>_<secret>`: create (name, scopes), list, revoke, last used; only sha256 stored; shown once. Scopes runs:read, runs:write, skills:read, workflows:run, files:read | `lib/api/keys.ts`, Settings › API (`app/(app)/settings/api/*`), table `public_api_keys` (migration 0036; `api_keys` already held model keys) |
| (b) REST `/api/v1`: `GET /skills`, `POST /runs` (skill_id or workflow_id + named values), `GET /runs/{id}` (status + step log), `POST /runs/{id}/cancel`, `GET /runs/{id}/files`, `GET /runs/{id}/files/{fileId}` | `lib/api/routes.ts` (route files only re-export), `lib/api/runs.ts` |
| Idempotency-Key (required on POST, accepted on GET; quoted form OK), stored with an HMAC request hash in the write's own transaction; same key + same request replays, another request 422 | `lib/api/idempotency.ts`, `handler.ts`, table `api_idempotency` |
| Per-key rate limit: Postgres one-minute windows, own short transaction, 429 + Retry-After + x-ratelimit-* | `lib/api/rate.ts`, table `api_rate_windows` |
| RLS: key looked up by hash on the jobs pool, then every query under `withUser` as the key's owner | `handler.ts` |
| (c) Webhooks: Standard Webhooks headers (`webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64 HMAC-SHA256>`), ±300 s window, outbox written by a `runs` trigger in the status change's transaction, worker with lease + SKIP LOCKED, 8 tries over ~27.6 h, SSRF guard at add time and pinned at connect | `lib/api/webhooks.ts`, `webhook-sign.ts`, `webhook-deliver.ts`, `lib/net/ssrf.ts`, `server.ts` |
| (d) OpenAPI 3.1 generated from the zod contract (`z.toJSONSchema`), served at `/api/v1/openapi.json`; `packages/sdk` (`@finorch/sdk`): typed client, retries with backoff + jitter (same Idempotency-Key on every retry), `waitForRun`, `verifyWebhook`, README | `lib/api/contract.ts`, `openapi.ts`, `packages/sdk/*` |
| (e) API runs start like the skill page's [Run] in a new chat of the owner, values through `scopeRunValues` (vault; the AI sees names only), all gates as in the app; Pay / gov Submit / OTP / captcha / card / PIN / DSC / EVC → `needs_owner` (+ kind) and a your-turn card in the app | `lib/api/runs.ts`, `status.ts`, `launch.ts` |

## Bench and unit rows (each with a fail-without-fix proof)

`apps/web/src/bench/scenarios/api.bench.ts` (11 rows, all green). Proof = the fix broken in place, the row run alone, red, restored.

| Row | Sabotage | Red with |
|---|---|---|
| api-key-hash-only | key text stored in `name` | "the key's secret part is in no column" |
| api-scope-enforced | scope check removed (`if (false)`) | 403 expected, got 201 |
| api-other-users-run-refused | `apiRun` reads on the jobs pool (no RLS) | 404 expected, got 200 |
| api-values-never-in-ai-prompt | API values stored without their text/bind hashes (masking cannot match) | "the AI never saw “Zorbaquin”" (the explorer read the unmasked contact) |
| api-pay-gate-needs-owner | `waiting_human` mapped to `running` | status needs_owner expected |
| api-gov-submit-needs-owner (extra) | free mode applied on a government portal (training.ts) | "a government Submit is the owner's even in free mode" |
| webhook-signature-verifies | timestamp left out of the signed text | "No matching signature." |
| webhook-ssrf-refused | pinned connect lookup check removed | "the connect lookup refused the private address" (DNS rebind) |
| idempotent-start | idempotency path skipped | second start made a second run |
| rate-limit-per-key | 429 branch removed | `[200,200,200,429]` expected |
| api-status-map-agrees (extra) | — (SQL `api_run_status` vs TS map) | — |

Units (each file alone, green): `lib/api/keys.test.ts` (4), `status.test.ts` (3), `openapi.test.ts` (3, incl. every route file in the document and the SDK naming every status/scope), `webhook-sign.test.ts` (4, incl. **webhook-signature-verifies** and the Standard Webhooks spec test vector), `webhook-deliver.test.ts` (5), `lib/net/ssrf.test.ts` (3, incl. **webhook-ssrf-refused**), `packages/sdk/src/client.test.ts` (16), `webhook.test.ts` (7, incl. the spec vector as text and bytes). Builder proofs for the two unit rows: the resolved-address check and the replay window broken → red.

## Full gate (at 73d88b5; d08d749 changed only API/SSRF/SDK files, re-run: API bench 11/11, all API/SDK units, typecheck, eslint)

- `pnpm typecheck`: OK. `pnpm lint` (eslint): OK. `node apps/extension/build.mjs`: OK.
- Every bench file alone: 31 files, all exit 0 (api 11, contract 2, controller 24, core3-a2 14, core3-b2 22, core3-b5 18, core3-lows2 18, core3-vals 17, ext-build 6, ext-y 31, extend 26, fixg 19, free-mode 12, gates-content 11, learn 9, lite 1, postcond 8, ready 4, recipes-v4b 4, recipes 12, runs-hold 1, runs-route 5, runs-setup 4, runs-tab 1, runs 8, values-order 6, values-sc 4, values-scope 4, values 27, whatsapp 5, words-matrix 4, words 9).
- Units, each of 223 files alone: 221 green. 2 red that are **red on origin/lane/integ too** (not this lane): `packages/shared/src/terms.test.ts` ("version" in `SAVE_SUBAGENT_TERMS.updated`) and `app/(app)/unreachable.test.ts` (`lib/browser/host-client.ts` "/sessions/start", lane srvbrowser).

## Review loop (Opus)

- Round 1: no HIGH; MED M1 (rate row lock + blob read inside the request transaction → pool exhaustion) and M2 (webhook head-of-line blocking, double send after lease) — both fixed (D-api6); all LOWs fixed or listed below.
- Research (official specs): keys, idempotency, rate limit, SSRF, OpenAPI confirmed; webhooks switched to Standard Webhooks; retries widened to ~1 day.
- Round 2: **no HIGH, no MED**. LOWs 2, 3, 4, 5, 7, 9, 10, 12 fixed in d08d749.

## Open items

1. **Push**: refused by this session's permission settings; branch lane/api exists only in this container. Someone must allow `git push` or push it.
2. No workflows exist in the product: `workflow_id` → 501 `workflows_not_available` (scope `workflows:run` enforced).
3. SHORTCUTS 322: with no FINORCH server browser configured an API run waits (`browser: waiting`); the owner's extension is not told. Needs a start inbox the extension polls.
4. SHORTCUTS 323: `startApiRun` repeats the steps of `startSubagentRun` (a "use server" file).
5. A saved skill of a government portal ends before Submit (the owner pressed it while learning), so its API run reports `done` with no Submit step rather than `needs_owner: SUBMIT`; code never submits either way (row api-gov-submit-needs-owner).
6. Migration 0036 has journal idx 24 and `when` 1797600000000: when other lanes' 0024..0035 merge, renumber the journal so `when` rises with idx (Drizzle skips an older `when` on a database that ran 0036).
7. Review r2 LOWs left: LOW-1 one slow endpoint can delay the next tick (~50 s, nothing lost); LOW-6 `browser` reads `owner` after a server run ends (in-memory registry); LOW-8 rotating BETTER_AUTH_SECRET makes in-flight idempotent retries 422 for up to 24 h; LOW-11 see item 5. Round 1 LOW-5 (SECURITY DEFINER trigger + no INSERT on webhook_events for the app role) left: `orchesh_secure_tables()` re-grants on every later migration.
8. Webhook endpoints are managed in Settings only (no API scope for them).

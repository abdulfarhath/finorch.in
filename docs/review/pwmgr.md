STATUS: BLOCKED push refused by the session's permission settings (git push to origin lane/pwmgr denied); the work is complete, gated and committed locally at 49800a5

# Feature #12: password managers as login sources (lane/pwmgr)

Branch `lane/pwmgr` from `origin/lane/integ` 052c91d. Cloud agent, 8 Dec 2026. Code head **49800a5** (this file is committed after it).

## What was built

| Part | What it does |
|---|---|
| (a) Connect | Bitwarden: the official CLI's Vault Management API (`bw serve`, after `bw login --apikey` + unlock); config = serve address, sealed secret = a proxy bearer (required off loopback). 1Password: the Connect server REST API (server URL + Connect token as Bearer, optional vault id). Credentials are sealed with the existing vault envelope (`@orchesh/vault` encrypt, aad `pm:<row id>:<provider>`), table `password_sources` (migration 0034, RLS owner_only, ON DELETE CASCADE). One live test call before anything is saved. Never logged, never sent to a model. |
| (b) Fill | A site login is filled by code exactly where the vault fill is (training.ts `openTrainingGate`, D-cc1 `secret_fill` frame). The AI only names `session.username` (offered in the explorer's value list when a manager is connected); the password is never named (J4). Matching is by site URL (match.ts: same host, or a parent domain by shape, no word lists). **One login = one source and one account**: the password follows the user name code typed (hash compare); several accounts for one site = the user is asked, never the first; a vault password is never paired with a manager account. Replay types the manager user name too (and, like the vault, never fills a password). With **no manager connected the old vault path runs unchanged**. |
| (c) Settings UI | Settings › Security › Password managers: per manager connect form (fields from the adapter, masked secret inputs), Test, Disconnect, and "which one fills a login first" (vault / password manager; `users.settings.loginSource`). Words in `PWMGR_TERMS`. Screenshots: `docs/review/pwmgr-settings-light.png`, `-dark.png` (real adapter fields; static render with stubbed actions). |
| Safety | SSRF guard before every manager call (MCP rule: public https name only; localhost only with `FINORCH_PM_ALLOW_LOCAL=1` outside production), `redirect: "error"`, one timer over headers and body, 2 MB body cap, 20 s per lookup, 10 connect/test per user per 10 min. Manager values typed into a page are masked like vault values (text + bind hash: page tables, held-value checks, chat hints, memory rules). |

## Files

New: `packages/db/migrations/0034_password_sources.sql`, `packages/db/src/password-sources.ts`, `apps/web/src/lib/pwmgr/{types,match,http,bitwarden,onepassword,source}.ts`, `apps/web/src/app/(app)/settings/security/{PasswordManagers.tsx,pwmgr-actions.ts}`, `docs/review/pwmgr-research/{bitwarden,1password}.md`, screenshots.
Changed: `packages/db/src/{schema.ts,index.ts,run-values.ts}`, `packages/db/migrations/meta/_journal.json` (idx 24, tag 0034), `packages/shared/src/terms.ts` (`PWMGR_TERMS`), `apps/web/src/lib/engine/{training,loop,swapin,explorer}.ts`, `apps/web/src/app/(app)/settings/security/page.tsx`, `docs/log/DECISIONS_LOG.md`, `docs/log/SHORTCUTS.md`.

## Call sites touched

- `engine/training.ts`: `openTrainingGate` (gate password via `loginPassword` when a manager is connected, else the old `valueToType`), the TYPE path in send (`session.username` via `loginUsername`; any value typed on a login page noted as a hash; `notePmValue` masking), the act pre-check (`session.username` not asked up front when a manager is connected). `fillOpenLogin` keeps the base behaviour (the vault value the user just saved).
- `engine/loop.ts`: `execute` (replay user name via `loginUserToType`, masking, cached held set), `missingFrom` (no up-front ask for `session.username` with a manager).
- `engine/swapin.ts`: `loginCtxFor` (null without a manager), `loginUserToType`, `swapIn` (`loginUser`: a string is typed; null = asked).
- `engine/explorer.ts`: value list adds the NAME `session.username` when a manager is connected.
- `packages/db/src/run-values.ts`: `notePmValue`; `runValueHashes`, `runValueTags`, `runValueCheck`, `anyValueCheck` include manager-value hashes (own user only).

## Tests

Bench `apps/web/src/bench/scenarios/pwmgr.bench.ts` (8 rows, fake `bw serve`, no real account):

| Row | Proves |
|---|---|
| pm-token-encrypted-at-rest | token sealed (v1 envelope), not in any table in plain text, aad binds row + provider, failed connect saves nothing |
| pm-secret-never-in-prompt-or-log | token, password and manager user name in no log line, no model request, no table; errors are code words |
| pm-fill-by-code-like-vault | learning run: code fills the password (secret_fill) and types `session.username` from the manager, no password card, AI sees only the name; masked in page text (also inside a longer line), held for brain/memory checks; replay types it again |
| pm-other-users-token-refused | real RLS (PGlite with the real migrations): B cannot read, list, update, delete, insert for A or use A's token; sealed token does not open in B's row |
| pm-disconnect-wipes-token | row gone, no lookup, manager not called again |
| vault-still-works-without-pm | no manager: vault password asked and filled by code as before, no new context; vault wins by default; manager fills the gap |
| pm-two-accounts-never-guessed | two client accounts on one portal: user asked; the named account's password filled |
| pm-no-mixed-sources | one source / one account in every review case (MED-1..6 of round 2, H2 of round 1) |

Units: `pwmgr/{match,http,bitwarden,onepassword,source}.test.ts` (35), `settings/security/pwmgr-ui.test.ts` (5), `engine/swapin-pm.test.ts` (2).

### Fail-without-fix proofs (fix broken temporarily, row run, fix restored)

| Row / test | Break | Broken | Restored |
|---|---|---|---|
| pm-token-encrypted-at-rest | store plaintext next to the envelope | fail | pass |
| pm-secret-never-in-prompt-or-log | log the opened secret | fail | pass |
| pm-fill-by-code-like-vault | resolver returns vault only | fail | pass |
| pm-fill-by-code-like-vault | mask without bind hash (exact only) | fail | pass |
| pm-fill-by-code-like-vault | page-echo hash not noted | fail | pass |
| pm-fill-by-code-like-vault | anyValueCheck without manager hashes / any user's | fail | pass |
| pm-disconnect-wipes-token | delete replaced by select | fail | pass |
| vault-still-works-without-pm | manager asked before the vault | fail | pass |
| pm-other-users-token-refused | migration grants without RLS | fail | pass |
| pm-two-accounts-never-guessed | ambiguity check removed | fail | pass |
| pm-no-mixed-sources | vault password for a manager account / typed-id filter off / top tier only / dupes = ambiguous / profile name filters | fail (each) | pass |
| source.test.ts (SSRF) | checkPmServer returns early | 2 fail | pass |
| http.test.ts | no body cap / timer cleared at headers | fail / hang (cancelled) | pass |
| bitwarden.test.ts | no proxy secret required off loopback | fail | pass |
| match.test.ts | two-label parent under a country TLD | fail | pass |
| swapin-pm.test.ts | null user name not asked | fail | pass |

## Gate (full, at 602680e; 49800a5 adds the LOW-A fix, re-run below)

- `pnpm typecheck`: exit 0. `npx eslint <changed files>`: exit 0. `node apps/extension/build.mjs`: exit 0.
- Every bench file run alone (32 files): all pass, 0 fail (pwmgr 8/8).
- Changed units + every `packages/db` test: pass, except `packages/shared/src/terms.test.ts` 3/4, a **pre-existing** failure (`SAVE_SUBAGENT_TERMS.updated()` says the banned word "version"; fails identically on base 052c91d; not touched here).
- After 49800a5: pwmgr bench 8/8, memory.test 16/16, run-values.test 5/5, values/words/controller/free-mode/lite benches green, typecheck + eslint clean.

## Review loop (Opus, skeptical, 5 rounds)

R1: 2 HIGH (manager user name unmasked; first-match wrong client / mixed sources), 3 MED (SSRF, unbounded body, open `bw serve`) → fixed. R2: 7 MED in the new pairing logic → redesigned (one decision per run and site). R3: 2 MED (prefix masking, replay held set) → fixed. R4: 1 MED (hints / memory rules) → fixed. **R5: no HIGH or MED.** One R5 LOW (cross-user check) fixed in 49800a5.

## Decisions made (docs/log/DECISIONS_LOG.md)

D-pwmgr-1 Bitwarden via `bw serve`; D-pwmgr-2 1Password via Connect; D-pwmgr-3 one source and one account per login; D-pwmgr-4 manager calls under the MCP network rules; D-pwmgr-5 table `password_sources` (0034, journal idx 24). Shortcuts 322-328 in docs/log/SHORTCUTS.md.

## Open items

1. **Push blocked**: `git push origin lane/pwmgr` was refused by this session's permission settings every time (also W3 in CLAUDE.md). Push the local branch `lane/pwmgr` (head = this file's commit) by hand or allow pushes for the scheduled task.
2. **Official docs not re-read**: bitwarden.com and developer.1password.com were not reachable from the session (network allow-list). Endpoint and field shapes come from the published docs as known; parsers are zod-strict. Re-check against the live docs (sources in `docs/review/pwmgr-research/`).
3. Shortcuts: DNS rebinding (no IP pinning); login choice and masking hashes in process memory (a restart forgets them: the gate then asks); per-process rate limit; at most 10 matching logins read per site; replay never fills a password (as with the vault).
4. LOW, not fixed: a parent-domain item under a 3+-letter TLD shared host (`herokuapp.com`) matches tenant subdomains (allowed-site check mitigates); accounts split across Bitwarden and 1Password are not judged together; a manager lookup can run for a run that is paused at that moment; Bitwarden service-account (Secrets Manager) and 1Password service-account tokens are not supported (no SDK without new dependencies).
5. Migration number 0034 sits at journal idx 24 on this lane: re-index when lanes 0024-0033 merge.
6. Not built (owner decision 5): authenticator / TOTP codes.

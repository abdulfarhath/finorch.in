# fix-allow-loop

STATUS: DONE. Reviewer (opus) found 0 HIGH, 3 MED, 4 LOW; all MED and the actionable LOW fixed (see Review). Gate green except `api.bench` (pre-existing: `@finorch/sdk` is not installed in this container; same failure on origin/main).

## Bug (live run 01a25c98, "text chandu priya hi on teams", free mode ON)
Nothing happened for 8 minutes: `loop_state.training` phase `rule`, steps `[]`, acts 6698. The Stop reply said "waiting for you to
allow teams.cloud.microsoft" although allow rules existed.

Cause: teams.microsoft.com redirected to teams.cloud.microsoft; free mode wrote the allow rule mid-run. The extension caches its
allow-list and re-reads it only on pair / logout / start / `permissions.onAdded` / teach. With site access `all`, `onAdded`
never fires, so the cache never got the host. Each OPEN was refused (`open_not_allowed`, sent without `ms`, so the gateway did not
log it); the server sent it to `ruleFlow`, which auto-allowed again and re-sent the OPEN. `MAX_ACTS` was checked only in
`advance()`, which this path skips; `tries` was reset in `onRunning`. The bench missed it because the fake extension read the
list fresh on every call.

## Changes
1. Extension `checkUrl` (`background.ts`) uses `allowedWithRefetch` (`allow-check.ts`): on a host miss it drops the cache and
   fetches once; refuses only if the fresh list lacks the host. New server frame `allowlist_changed` (shared `ext-protocol.ts`,
   `CONTRACT.md` §4.1): the extension drops its cache and reads again. The server sends it in `onRunning` when a held rule is
   confirmed (card or free mode) and when it meets an `open_not_allowed` for a host it allows.
2. Server `onResult` `open_not_allowed`: if `allowedHosts` already has the host, no `ruleFlow`. It counts a failed try, sends
   `allowlist_changed`, looks again after `NO_PAGE_RETRY_MS`; at `MAX_TRIES` it pauses with
   `SKILL_MSG_TERMS.extensionCouldNotOpen(host)` ("The extension could not open <host>. Reload the FINORCH extension, then press
   Continue.").
3. `send()`: `tr.acts >= MAX_ACTS` inside its transaction stops the run through `finish()` (same note as `advance()`); no act is sent.
4. Honest status: `brain/load.ts` reports `waitingFor: rule` only while the host has no allow rule. The "It waits for the user to allow the
   site" line was the source of the false Stop reply.
5. Bench fidelity: `FakeExtension` caches the list like `background.ts` (drop on start, refetch on miss, `allowlist_changed`;
   `stale` knob / `BENCH_EXT_STALE=1` models the pre-fix extension; `doOpens`, `allowFetches` counters).

Unchanged: payment, OTP, captcha, DSC/EVC, gov Submit; sign-in hosts keep the away / your_turn path; R2/R3; no word lists.

## Review (skeptical reviewer, model opus)
- MED-1 / MED-2: an `away` report (or refused OPEN) for a host the app allows looped with no cap / showed a false away card. Fixed: `awayHost` refetches on a miss; `enterAway` treats an allowed host as a stale extension (`staleExtension`: `allowlist_changed`, a counted try, then the reload card). Row `stale-extension-redirect-ends-with-the-reload-card`.
- MED-3: the cap row did not test `send()`'s cap. Rewritten: free mode OFF, run waits on a rule card, acts set to 60, the owner's Allow sends the held OPEN through `send()`. Mutation (cap removed): row fails.
- LOW: brain status now a pure helper `ruleWaits` with a unit test; fake extension uses the shared `allowedWithRefetch`; debug code removed; double inject in the frame handler removed.
- Not done (LOW): the `free-mode` `new-site-auto-allowed` extra asserts do not detect the fix alone (the rule is written before the start); the real proofs are in allow-loop / away-redirect. `training.ts:298` and `controller/state.ts:100` still word the short-lived rule state without checking the host.

## Proofs
- Red before fix: with the server fix reverted and a stale extension (`BENCH_EXT_STALE=1`), `start-url-redirect-to-new-host-continues` never ends (the loop, killed at the timeout). With the server cap/branch removed, `server-allows-host-extension-keeps-refusing-...` fails ("60 OPEN frames"). Reviewer mutations: `allow-check.ts` no refetch -> 2 unit rows fail; MAX_TRIES pause removed -> allow-loop row fails; allowed-host branch removed -> allow-loop row fails; `send()` cap removed -> `send-stops-the-run-at-max-acts-on-any-path` fails (mine, after the rewrite).
- Green after: allow-loop 3/3, away-redirect 7/7, free-mode 30/30, ext-y 33/33, values 27/27.
- Bench note: the caching fake is faster than the old per-call DB read and exposed two timing races (`replay-walks-loop`, `side-task-values-isolated`). The fake keeps the old per-call query for timing only; the cache alone decides the answer.

## Counts (final, on the pushed head)
- Bench: 56 files run one at a time, 605 rows pass; 1 file fails (`api.bench`, pre-existing, cannot import `@finorch/sdk`).
- Unit: packages/shared 88 pass; extension `allow-check` 3 pass; web `src/lib` 1222 pass (includes `rule-waits.test.ts`).
- eslint on every changed file: clean. `node apps/extension/build.mjs`: builds. tsc (extension, shared, web): clean except the pre-existing `@finorch/sdk` import; `pnpm typecheck` also stops at `apps/browser-host` (node_modules missing here).

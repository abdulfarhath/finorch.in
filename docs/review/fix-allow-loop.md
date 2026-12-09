# fix-allow-loop

STATUS: in review (lane/fix-allow-loop). Proofs and counts are filled in below as the gate runs.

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

## Proofs
(filled in at the end)

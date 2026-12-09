# Fast replay (lane fast-replay, 9 Dec 2026)

Plan: `docs/plans/speed-and-send.md` Part C1 + C3 (branch `plan/speed-send`). Goal: a saved skill replays at ~0.3 s per step, any step ~1 s.

## What changed

| Part | Change | Where |
|---|---|---|
| C1 | A resolver-cache row of a step that worked now holds the `page_sig` it worked on (`Fingerprint.sig`). Before a replay step, `fastMatch` compares: same `page_sig`, the target found exactly once (role, label, neighbours), the step's own rule (strict / label rules) names the same element. A match skips the Q4 look + Sonnet confirm + Opus look and acts at once; the resolver's cache tier already runs with no model call. | `packages/resolver/src/index.ts` (`fastMatch`, `cacheSlot`), `apps/web/src/lib/engine/loop.ts` (`fastReplay`, `runStep`) |
| C1 | A `{param}` step cannot hold a label in the cache (R2: it would be the value). It leaves a row with role + `page_sig` only (`ResolveDeps.sigOnly`); `fastMatch(..., {paramTarget})` reads it; the strict match by the run's value hashes names the element. | `replay-v4.ts` `v4Deps`, resolver `win()` |
| C1 | Drift (another page_sig, label changed, two matches, rule disagrees, no row, first replay of a new skill) keeps the Q4 confirm and the old tiers: cache, rule, ONE heal call (`aiTurnsMax`), then the user. The healed step becomes a repair note (next signed version): unchanged path. | unchanged |
| C3 | `waitReady` is event based: done when the document is loaded, no network request younger than 1.5 s is in flight, and the DOM was quiet 80 ms. Caps are counted from the act's start: 0.8 s after an act, 3 s after a navigation or a fresh document. | `apps/extension/src/page/ready.ts`, `settle.ts` |
| C3 | Network in flight: a MAIN-world hook wraps `fetch` and `XMLHttpRequest.send` and posts `{start/end, number}` (no URL, header or body) to the content script; the tracker ignores requests older than 1.5 s (long-poll, beacons). | `net-hook.ts`, `net-tracker.ts`, `hook.ts`, `content.ts` |
| C3 | Click effect check (`EFFECT_MS` 400 / `LATE_MS` 600) is kept FIXED on purpose (review HIGH-1: ending it early on an idle page presses a debounced handler twice). `settleText` (typing in a rich editor): ends when the DOM was quiet 40 ms, max 120 ms (was fixed 120). | `execute.ts` |
| C3 | Server: `LOAD_BACKOFF_MS` starts at 250 ms (total ~40 s kept: an empty / loading page is still waited on, a gate page counts as loaded: fixg `loadDecision` untouched). `RELOOK_MS` 1500 → 600. `tab-ready.ts` is already event based (tab events, 60 ms grace) and is unchanged. | `guard.ts`, `training.ts` |

Unchanged on purpose: gates (payment, OTP, captcha, DSC/EVC, government Submit), free-mode rules, the hand-send proof, the signed recipe check (R8), value typing by code (R2), Q4 for gate steps / WAIT / prepare (they never had it), the end-of-task effect check (one Opus call per run, not per step).

## Wall time per step, before and after

Real-browser timing is not possible in this cloud session (no portal, no paid model, no Brave). What was measured:

**1. Model calls per replayed step (bench `fast-replay:second-replay-no-model-calls`, WhatsApp skill, quality mode ON, scripted model).**

| Replay | Per-step model calls | Notes |
|---|---|---|
| Before (origin/main), every replay | 1 Sonnet confirm per action step (+1 Opus look on a doubt), plus a masked screenshot look before each | measured in the first replay row (`replay-confirms-before-act`) |
| After, 1st replay of a skill (no fingerprint yet) | same as before | rows get written |
| After, 2nd replay on matching pages | **0** (no `replay_confirm`, no `explore_act`); 4 run-level calls remain (order text into values, one end-of-task Opus check, chat words) | |

At the 1.5-3.2 s per Opus check and 0.6-0.8 s per screenshot look the owner measured on 10 Dec (run 01a25c21) this is the 1.5-3 s per step the plan names.

Scripted-bench wall for the whole 2-action replay (CPU only, model latency 0, machine busy with other benches): 1st replay (confirm path) ~1.4-1.6 s, 2nd replay (fingerprint path) ~1.05-1.25 s (`FAST_REPLAY_TIMES=<file>` appends one line per run of the row).

**2. Settle wait on a simulated clock (old `waitReady` from origin/main vs new, same page models; `ready.test.ts` runs the same models).**

| Page | Before | After |
|---|---|---|
| Fast page, DOM changes at 10 and 40 ms | 200 ms | 120 ms |
| Idle page | 0 ms | 0 ms |
| XHR result at 300 ms (request open 0-300 ms) | 450 ms | 380 ms |
| Page never goes quiet (ticker) | 3000 ms | 800 ms (cap from the act's start) |
| Request open for minutes (long-poll), seen by the tracker | 1625 ms (old code never had the hook: it did not wait for requests at all, and cut late XHR results) | 800 ms (cap); once older than 1.5 s: 0 ms |
| Page loading until 2000 ms after a navigation | 2150 ms | 2080 ms (cap 3 s) |

Fixed waits replaced: `QUIET_MS` 150 → 80, `QUIET_CAP_MS` 3000 → 800 (act) / 3000 (navigation), `BUSY_CAP_MS` 15000 → 3000 (the server's looks continue the wait), `settleText` 120 → quiet 40 (max 120), `LOAD_BACKOFF_MS` first look 500 → 250, `RELOOK_MS` 1500 → 600.

Estimate for a 50-step skill, per step: confirm 1.5-3 s → 0, settle ~0.1-0.3 s saved, so ~0.3-0.5 s per matching step plus the act itself; to be measured live by the owner on the WhatsApp test (the plan's "measure on the same test" step).

## Review (opus, mutation proofs) and fixes

HIGH-1 early idle end of the click check: removed. MED-1 failed `{param}` row stays trusted: `resolve` now marks the sigOnly row stale on any failure (test added). MED-2: whenQuiet net hold now tested (jsdom); the late-draw test moved from 100 ms to 40 ms because the spec's quiet window is 80 ms (a 100 ms debounce without XHR is no longer waited for: accepted by the task spec). MED-3: wrapper keeps native `name` / `toString`, no extra handler on the page's promise, `loadend` once. Not done: the per-request `postMessage` stays visible to page listeners (shortcut: use a MessageChannel or chrome.webRequest). LOW-2 fixed (DONE branch sets `fpSig`). LOW-3 (RELOOK_MS 600) and LOW-4 (50-step test is at resolver level, not a loop bench) accepted and stated.

## Tests

- `packages/resolver/src/fast.test.ts`: `fastMatch` hits and every miss kind; a 50-step skill replays with 0 `aiResolve` calls and its second replay takes the cache tier on all 50; a changed page makes exactly one heal call and caches the healed element with its page; a param step leaves no label.
- `apps/web/src/bench/scenarios/fast-replay.bench.ts`: first replay confirms and writes fingerprints with their page; second replay 0 confirms and 0 heal calls and code still typed the values; a changed page keeps the confirm, makes exactly one heal call and notes the new label.
- `apps/extension/src/page/ready.test.ts`, `net-hook.test.ts`: settle ends within the cap on a busy long-poll page and still waits on a loading page; the cap counts from the act's start; the hook reports start / end only; `capFor`.
- Adapted (fixed waits, same protection): `settle-wiring.test.ts` (late content at 40 ms inside the 80 ms window instead of 100 ms inside 150 ms: the quiet window still starts when the act ends); `ready.test.ts` cap constants.

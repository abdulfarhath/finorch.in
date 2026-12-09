# main-green: the 4 red bench rows on main

Order: owner, 9 Dec 2026. Full bench on main 929a3ea3 (after lane/fix-allow-loop, lane/live-tests, lane/send-word were merged
into ee18e9c9): 642 tests, 638 pass, 4 fail. Branch `lane/main-green` from origin/main e8b82570 (opus-all and send-word #6 had
landed since; there only `replay-walks-loop` failed in a full run, 644/645).

## 1. `ext-y.bench.ts` replay-walks-loop ("do it 3 times" sent 2 messages)

**Commit that introduced it:** fbecac6a (lane/fix-allow-loop), merged to main in 5e1be4e0. Run of the row alone on each commit:
ee18e9c9 ok, fbecac6a not ok, 5e1be4e0 / 61e7bfe6 / 929a3ea3 not ok, 955f0844 (live-tests) ok, 662daa87 (send-word) ok,
2633e3f2 (opus-all) ok. Inside fbecac6a, putting back the old `bench/harness/ext.ts` alone makes it green; putting back the
old `engine/training.ts` alone does not.

**Root cause (a real product race, now exposed):** fix-allow-loop made the fake extension cache its allow-list like the real
`background.ts` (it used to read the database on every call). The fake got faster and a race in the replay loop showed. Frame
trace of the third send: after the owner's approved Send the extension sends its own snapshot (epoch 33, `continue`); the
loop, kicked by that snapshot, resolves the next TYPE on epoch 33, while the WAIT the loop sent for a look comes back as
epoch 34. The TYPE leaves with epoch 33; the extension, already on 34, refuses it with `stale_target` (its epoch check, before
anything is typed). The replay treated `stale_target` as a repair failure: step 7 ("type the message") went to the owner,
run `needs_repair`, 2 sends instead of 3. The real extension caches the list too, so the race is live, not a bench artefact.

**Fix (code):** `engine/loop.ts` `runStep`: a `stale_target` executor failure means the act never ran (CONTRACT §6, §8 h
"always re-resolve on the new snapshot"). The step is resolved again on the newest snapshot, at most `STALE_RETRIES = 2`
times per step (`staleRetryAllowed`); then the usual hand-over. The refused try writes no step row, learns no miss and costs
no AI call; `inFlight` is cleared (nothing was sent that ran). The fake extension's cache (fix-allow-loop's intent) is
unchanged.

**Proof:** the row alone 3/3 green; unit `engine/stale-retry.test.ts` (bound, per-step count, reset).

## 2. `workflow-resume.bench.ts` workflow-skill-start-not-called-on-rollback

**Commit:** not one of the three merges. It was green alone on every commit here (ee18e9c9 .. e8b82570), also with 2 copies
of the file run at once beside 3 copies of lean-tab. The row dates from d56e1522 (WF fix4).

**Root cause (the row's wait):** the row sleeps `setTimeout(700)` and then checks that the committed run was started. The bench
clock (`bench/harness/clock.ts`) turns every timer of 10 s or less into 1 ms, so the "700 ms" was 1 ms: shorter than the start
(the 300 ms, so 1 ms, after-commit timer, then `runIsLive`'s database read). It was green only while PGlite had nothing else
queued; in a busy full run the read waited behind other queries and the check ran first. Mutation proof: holding the database
20 ms right after the commit makes the old row fail every time.

**Fix:** both sleeps are `await w.idle()` (every scheduled job, query and frame finished). Same two assertions; the rollback
check is stronger (it now waits for everything that could start a run, not 1 ms). With the 20 ms hold the row is green.

## 3. lean-tab.bench.ts: two rows red only in the full run

**Commit:** 68be83c3 / 7d8554b3 (lane/lean-tab, in ee18e9c9). The rows were not named in the order; they were green alone and
with three copies of the file at once (14/14 x3), and green in my full runs, so the exact pair could not be re-run red.

**Shared state found:** the file's `q()` wrapper set `setQualityFirst(true)` and reset it in a `finally` when the row's BODY
returned; `jpegRow` did the same with `setLeanShots(false)`. `scenario()` then runs `w.idle()`, the invariants and `w.close()`:
the run's own work still going (lean-tab moved the Opus step check off the hot path; the end-of-task check, the held act)
finished with quality mode OFF and lean shots back on. How much work is left when the body returns depends on load, hence
"only in the full run". The same early reset was in quality.bench.ts, quality-vision.bench.ts, fast-replay.bench.ts and two
fastlearn.bench.ts rows (model tier too).

**Fix (at the source, the harness):** `bench/harness/scenario.ts` owns the switches: `ScenarioOptions.before` sets them before
the world is made, and `resetTestSwitches()` (quality, lean shots, model tier, free mode, `QUALITY_PAGE_MODEL`) runs at the
start of each row and after `w.close()`. The wrappers set their switch in `before` and no longer reset early; the two
fastlearn rows keep switching mid-row (their set-up runs with quality off on purpose) and leave the reset to the harness.
New `test-switches.bench.ts`: work left after a body sees the row's switches; the next row starts from the env. Mutation proof:
the old "reset when the body returns" pattern makes its second row fail.

Timers, `startSigs` (start-reload.ts, keyed by user id: a new user per world) and env (`harness/env.ts`, per process) were
checked and do not leak between rows.

## Gate

PROOFS_PLACEHOLDER

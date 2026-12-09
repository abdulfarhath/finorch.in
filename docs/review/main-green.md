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

**Fix (code):** a `stale_target` executor failure means the act never ran (CONTRACT §6, §8 h "always re-resolve on the new
snapshot"): the step is done again on the newest look, at most 2 times per step, then the usual hand-over. This lane fixed it
in `engine/loop.ts` first (`staleRetryAllowed`); lane/never-stuck landed the same fix on main in parallel (`STALE_TARGET_TRIES`,
with a fresh poll). At the merge of origin/main main's version was kept and this lane's duplicate and its unit test removed, so
there is one mechanism. The fake extension's cache (fix-allow-loop's intent) is unchanged.

**Proof:** the row alone was red at fbecac6a..e8b82570 and is green with either fix (3/3 here with this lane's, green in the
post-merge full runs with never-stuck's).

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

## 4. Found on the way: `pnpm test`'s unit stage was red too

"All unit tests twice" was not green on main either. Fixed so both runs are fully green:

- **24 apps/web unit files** (templates, brain m12, engine, workflows, jobs, save-subagent, ws/gateway): `Cannot find package
  '@/...'`. The root `test` script ran the unit stage without `TSX_TSCONFIG_PATH`, which the bench stage sets, so apps/web's
  `@/` alias never resolved there. Fix: `package.json` sets it for the unit stage too. Pre-existing (not from the three lanes).
- **simulator `lite-files.test.ts` HTTP row** (`kill ESRCH`): a random port 4300-4799 could be held by another file of the
  same run, and with the unit stage's tsconfig path (relative, for apps/web) the spawned `tsx` in `apps/simulator` exits 1 at
  once. Fix: a free port from the OS, the child's env without `TSX_TSCONFIG_PATH`, a clear "the simulator answered" check (it
  named the exit code, which is how the second cause showed), ESRCH on cleanup is not an error.
- **browser-host `main-real.test.ts`** ("no launcher outlives the host", 0 !== 1): it counted every `launcher-main` process
  on the machine before and after, shared with `launcher.test.ts` running at the same time. Fix: it checks that THIS host's
  launcher pid (the one it already found) is gone (polled up to 5 s).
- **browser-host `launcher.test.ts`** ("event loop was not blocked by the sweep"): a `< 50 ms` bound on one `setImmediate`
  under load. Fix: judged by order: the 100 ms timer and the immediate both ran while the ~1 s sweep was still pending (a
  blocking sweep could not allow that).

## Gate (on lane/main-green 3173576d before the main merges, then on each merge of origin/main)

| Check | Result |
|---|---|
| `pnpm typecheck` | green (exit 0) |
| eslint on every changed .ts | clean |
| `node apps/extension/build.mjs` | built |
| `pnpm test` run 1 (unit + whole bench) | unit 2253/2253, bench 648/648 |
| `pnpm test` run 2, right after | unit 2253/2253, bench 648/648 |
| after merging origin/main (lane/live-tests #7), `pnpm test` once more | unit 2254/2254, bench 649/649; typecheck, eslint, extension build green |
| after merging origin/main again (lane/never-stuck #9, e6e45c72), `pnpm test` | unit 2274/2274, bench 668/668; typecheck, eslint, extension build green |

Mutation proofs: `replay-walks-loop` red with the `stale_target` re-resolve removed (the state before this lane); the rollback
row red with the old sleep and a 20 ms database hold, green with `w.idle()`; `test-switches.bench.ts` red with the old
"reset when the body returns" wrapper. Rows run alone on each merge parent are listed in section 1.

No assertion was removed or loosened; no row skipped. Lane intents kept: fix-allow-loop's cached allow-list in the fake
extension (and its allow-loop rows) unchanged; send-word and live-tests untouched; opus-all's model tier still reset per row
(now by the harness).

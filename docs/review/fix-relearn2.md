STATUS: READY f89a07da

# fix-relearn2 (review of 2bc5fb3d)

| # | Where | Fix | Test (fails before) |
|---|---|---|---|
| 1 HIGH | loop.ts loadWait cant_read | hand-over passes `loading: true`; handToHuman writes `repairWhy` on every replay BLOCKED hand-over | bench `relearn2:a-blank-page-twice-does-not-relearn` (no marker without the fix: assertion "the cant_read hand-over marks the run") |
| 2 MED | loop.ts runStep + extract site | `failedOnLoadingPage(st, r.snapshot)` in guard.ts: failure snapshot, never the few_ok page (`loadedSig`) | recipe-v4.test.ts "only the failure snapshot marks loading" (export missing before) |
| 2 cap | relearn.ts | LOADING_CAP = 3: 3 loading failures in a row count (reviewer said "2+"; 2 would contradict item 4 "splash twice does not re-learn") | recipe-v4.test.ts "loading failures in a row count after all at the cap" (LOADING_CAP missing before) |
| 3 LOW | loop.ts handToHuman | every replay BLOCKED hand-over sets or clears `repairWhy` | no bench: a same-run blank-to-real transition could not be driven (owner's `continue` does not re-run the step). Code only. |
| 4 LOW | bench/scenarios/relearn-loading.bench.ts | splash twice: replayed again; broken twice: training | both rows pass; row 1 fails without fix |

## Round 3 (re-review of b5a221f0)

| # | Fix | Test (fails before) |
|---|---|---|
| 1 HIGH | cant_read hand-over goes through `markRepair(st, true, step.id)`: sets `needsRepair` (a stopped run counts) | bench `a-page-that-never-loads-three-times-relearns` (fails: "a stopped blank run still counts") |
| 2 MED | relearn.ts `relearnFrom` skips loading rows, window 6 (`RELEARN_WINDOW`); cap kept for all-loading | bench `real-and-blank-replays-mixed-still-relearn` (fails before); unit "loading replays are skipped" |
| 3 MED | `markRepair` (guard.ts): an earlier real hand-over (`needsRepair` set, no `repairWhy`) is never overwritten by a loading one. No new schema field (packages/db is outside this lane's files) | unit "a real repair earlier in a run is never hidden" |
| 4 MED | bench asserts `stopped` after each `run_stop` (no swallowed catch); few_ok "Reload"-only row | `a-loaded-error-page-with-one-control-is-a-real-failure` (passes before too: round 2 already used loadedSig; kept as a guard) |
| 5 LOW | `loading` only when REPAIR.has(r.failure) | covered by the runs above |
| 6 LOW | `loadedSig` cleared when a page reaches go with >= 2 controls | none (no bench drives a few_ok then a loaded page) |

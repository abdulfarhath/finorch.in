STATUS: READY pending-sha

# fix-relearn2 (review of 2bc5fb3d)

| # | Where | Fix | Test (fails before) |
|---|---|---|---|
| 1 HIGH | loop.ts loadWait cant_read | hand-over passes `loading: true`; handToHuman writes `repairWhy` on every replay BLOCKED hand-over | bench `relearn2:a-blank-page-twice-does-not-relearn` (no marker without the fix: assertion "the cant_read hand-over marks the run") |
| 2 MED | loop.ts runStep + extract site | `failedOnLoadingPage(st, r.snapshot)` in guard.ts: failure snapshot, never the few_ok page (`loadedSig`) | recipe-v4.test.ts "only the failure snapshot marks loading" (export missing before) |
| 2 cap | relearn.ts | LOADING_CAP = 3: 3 loading failures in a row count (reviewer said "2+"; 2 would contradict item 4 "splash twice does not re-learn") | recipe-v4.test.ts "loading failures in a row count after all at the cap" (LOADING_CAP missing before) |
| 3 LOW | loop.ts handToHuman | every replay BLOCKED hand-over sets or clears `repairWhy` | no bench: a same-run blank-to-real transition could not be driven (owner's `continue` does not re-run the step). Code only. |
| 4 LOW | bench/scenarios/relearn-loading.bench.ts | splash twice: replayed again; broken twice: training | both rows pass; row 1 fails without fix |

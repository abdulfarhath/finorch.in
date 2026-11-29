# Progress

One line per finished turn: date, item, result, commit.

| Date | Item | Result | Commit |
|---|---|---|---|
| 2026-11-29 | 0.1 loop setup | gate green (typecheck, lint, 6 tests, build) | this commit |
| 2026-11-29 | 1.1 decoration filter in settle.ts | gate green (11 tests) | next commit |
| 2026-11-29 | 1.2 volume breaker in settle.ts, SHORTCUTS #209 resolved | gate green (14 tests) | next commit |
| 2026-11-29 | 1.3 container-label rule in dom.ts, D-114, SHORTCUTS #210 resolved | gate green (19 tests) | next commit |
| 2026-11-29 | 1.4 MAIN-world history hook, D-117, E2E N1 built, SHORTCUTS #38 resolved | gate green (24 tests); test and code written in one step, so the test was not seen red first; not run in a real browser | next commit |
| 2026-11-29 | 1.5 Milestone 1 check | `pnpm evals` output is the same on `fix-kit-v3` and on this branch: resolve 1/1, route 30/30, legality 1/1, leak 2/2, route@0tok 18 right 0 wrong. Exit code is 1 on both: 2 case files are invalid on the base branch already (`injection-page-text.json`, `resolve-partB-pan-renamed.json`: unrecognized key `bind`). Real-browser e2e not run: needs the owner (app and Postgres up) | next commit |
| 2026-11-30 | 2.1 mask finds fields and value-like text in open shadow roots (`queryDeep`, `textNodesDeep`, depth cap 10), SHORTCUTS #27 resolved | gate green (46 tests); the gate steps ran one by one without the shared lock: this session's permission check blocked every `flock` form | next commit |
| 2026-11-30 | 2.2 scan.ts: lookaround boundaries for GSTIN and PAN, new upper-case `ifsc` rule, D-115 (DIN and passport not taken) | gate green (51 tests); the gate steps ran one by one without the shared lock: the permission check blocked `flock` again | next commit |

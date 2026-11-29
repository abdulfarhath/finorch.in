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
| 2026-11-30 | 4.1 one Run path: subagent page [Run] uses `runAction` start_run (`startSoldierRun`) + `startInExtension`; `createRun` ends a queued, never-started run of the same session (failed, audit `run.fail`) | gate green (46 tests); not run in a real browser | next commit |
| 2026-11-30 | 4.2 one Save: card `subagent_save` signs in one click through `saveDraft` (`lib/save-subagent.ts`, body moved from `saveSoldier`, which now calls it), no redirect, status line in the chat | gate green (48 tests); gate steps run one by one, not under `flock` (this turn's permission checker refused `flock`; checked no other gate was running first); not run in a real browser | next commit |
| 2026-11-30 | 4.3 Home is the chat: `/` renders the chat (order box + thread, `?session=` kept), `/chat` redirects to `/` (valid session id kept), links and `router.push` go to `/`; the deck components (`DeckOrders`, `loadDeck`) are now unused and stay for stage 3 | gate green (51 tests); gate steps run one by one, not under `flock` (permission checker refused it; checked the other lane's locked gate had ended first); not run in a real browser | next commit |
| 2026-11-30 | 4.4 Home loads only messages from the last order on: `placeOrder` marks the stored order card `order: true`, `loadThread` keeps the newest order and what follows (`lib/thread-window.ts` `fromLastOrder`); no delete; a chat with no marked order shows as before; D-123 | gate green (54 tests); test checks the pure cut the loader applies (the loader's import chain uses the `@/` alias, which root `tsx --test` does not resolve), and the cut was written before the test, so not seen red first; gate steps run one by one, not under `flock` (permission checker refused it); not run in a real browser | next commit |

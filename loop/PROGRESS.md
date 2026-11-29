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
| 2026-11-30 | 5.1 mascot.py (tab head, option b): orchestrator, agent x6, helper x4, index.json, avatar-sheet.html; old avatar.py, sheet and 61 SVGs moved to fix-kit/reference/old-avatars/; copies in web and extension; D-140, SHORTCUTS #240 | gate green (45 tests). Gate run without `flock`: the turn's permission checker refused every `flock` command, so it was run after checking that no other Orchesh build was running | next commit |
| 2026-11-30 | 6.4 light/dark/system colour tokens in both hallmark.css files, no-flash head script, side panel follows the OS, D-141, SHORTCUTS #133 narrowed | gate green (52 tests); light look not checked in a browser (owner) | next commit |
| 2026-11-30 | 6.5 Light / Dark / System choice on Settings (`ThemeChoice.tsx`), `readTheme` / `applyTheme` in `lib/theme.ts` with try/catch storage; words kept in `theme.ts` (terms.ts is the main lane's) | gate green (56 tests); not checked in a browser (owner) | next commit |
| 2026-11-30 | 8.1 NDJSON stream `GET /api/chat/stream?runId=` (401 without a session, RLS reads via `loadRunView`), `readNdjson` / `streamRun` client reader, Home chat live line from the stream; dispatch event sent (ids and names only), the dispatch animation will read it; `sessionUser()` in session.ts; SHORTCUTS #241 | gate green (62 tests); stream not checked in a browser (owner) | next commit |
| 2026-11-30 | 8.6 upload progress chips: `uploadsReducer` / `percentOf` / `chipText` in `lib/upload-progress.ts`, `UploadChips` + `useUploads` in `components/deck/UploadChips.tsx`, XHR progress path in `uploadToSession` (redirect still refused); chips under the order box (attach file) and above it for missing_data files; words kept in `upload-progress.ts` (terms.ts is the main lane's) | gate green (66 tests); not checked in a browser (owner) | next commit |
| 2026-11-30 | 8.7 ghost cursor in the run tab: `planGhost` / `zGhostMessage` (box only, strict) and a closed-shadow-root overlay in `apps/extension/src/page/ghost-cursor.ts`; the executor shows it before each act after the gate checks, hides it on a gate; none under reduced motion; SHORTCUTS #242 | gate green (70 tests); not checked in a browser (owner) | next commit |

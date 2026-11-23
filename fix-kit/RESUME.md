# RESUME.md — state after the run screens + replay merge (2026-11-23)

Main line: branch fix-kit-v3. Ticked items: 31 of 40. Merged: run screens (`/runs/[id]`) and the replay stream
(FX6.1, FX6.2, FX7.2 run-time half, FX7.4); FX5.8 ticked (training run page, extension panel, train offer all on the
main line). `pnpm typecheck && pnpm lint && pnpm build` and the extension build pass. Interfaces: `AUDIT.md` §11, §12.

## Open items

- Training branch (in progress in its own worktree: `lib/engine/**` new files, `engine/api.ts`, `lib/ws/**`,
  `app/api/extension/**`, transport calls in `loop.ts`): FX5.1, FX5.2, FX5.4, FX5.6, server half of FX7.1, engine
  half of FX5.7. At its merge do the list in `AUDIT.md` §12 "The training branch must still connect".
- FX5.7 wiring check once the engine lands; FX9.1 (retention, also deletes sessions that still have runs), FX9.2, FX9.3.

## Notes

- The dev server is stopped. The local database is migrated and seeded for v3.
- A web build in a worktree can fail when Google fonts cannot be fetched (network), not a code error.
- Rules for every session: CLAUDE.md, fix-kit/FIX.md, fix-kit/CARRY_OVER.md.

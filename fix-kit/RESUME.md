# RESUME.md — state after the commander / sessions / pages merge (2026-11-23)

Main line: branch fix-kit-v3. Ticked items: 26 of 40. Nothing is waiting to be merged from the four page / chat
worktrees (settings, sessions, commander, runs + officers + files): all merged, `pnpm typecheck && pnpm lint && pnpm build`
pass. Interfaces: `AUDIT.md` §11.

## Open items

- Engine stream (in progress in its own worktree): FX5.1, FX5.2, FX5.4, FX5.6, FX6.1, server half of FX7.1, run-time
  half of FX7.2, FX7.4, engine half of FX5.7. It must replace the stubs in `apps/web/src/lib/engine/api.ts` (signatures
  in AUDIT §11), move the gateway to `zClientFrame` / `zServerFrame`, add `GET /api/extension/runs/:id/binds` and
  `POST /api/extension/runs/:id/trace`, create drafts as `skills.status = 'draft'` with `runs.skill_id` = draft id (the
  save-soldier page reads that), and treat a session value "" (text_hash "asked") as missing.
- Run screens (in progress in its own worktree): page halves of FX5.8 and FX6.2 (`app/(app)/runs/[id]/**`).
- FX5.7 wiring check once the engine lands; FX9.1 (retention, also deletes sessions that still have runs), FX9.2, FX9.3.

## Notes

- The dev server is stopped. The local database is migrated and seeded for v3.
- A web build in a worktree can fail when Google fonts cannot be fetched (network), not a code error.
- Rules for every session: CLAUDE.md, fix-kit/FIX.md, fix-kit/CARRY_OVER.md.

# RESUME.md — state when the usage limit stopped the orchestrator (2026-11-23)

Main line: branch fix-kit-v3. Ticked items: 16 of 40.

## Branches built in worktrees, NOT merged yet (merge in this order, then typecheck + build, tick boxes, log shortcuts)

| Branch | Items | Last commits |
|---|---|---|
| worktree-agent-aa4116dc75084d751 | FX8.3 usage, FX8.4 API keys, FX7.3 site rules page | 4608188 FX7.3: settings site rules;24cd5e5 FX8.4: settings API keys;12ebe49 FX8.3: usage page; |
| worktree-agent-ae2170d0fc2ea2dd7 | FX4.5 sessions | e786368 FX4.5: sessions, files, value extraction, missing data (pages: /sessions, /sessions/new, /sessions/[id]; server actions incl. missing_data_submit);8f22679 FX4.5: sessions, files, value extraction, missing data (server: session helpers, upload/view routes, text-PDF value extraction, saveMissingData); |
| worktree-agent-a44557fd13981e987 | FX4.2 show_card, FX4.4 commander chat, FX4.3 command deck | aef1909 FX4.3: command deck;ccb05bc FX4.4: commander chat, router, template actions;df3bce6 FX4.2: show_card tool, validation, enricher; |
| worktree-agent-a7e7ffef559c5329c | FX8.1 runs, FX8.2 officers/soldier/save soldier, FX8.5 files + templates (worker was STOPPED: check for uncommitted files in its worktree) | 68b2a79 FX8.2: officers, soldier, save soldier pages;b923767 FX8.1: runs page; |

Worktrees are under .claude/worktrees/agent-<id>. The reports of the sessions and commander workers were not read by the orchestrator: read each branch's diff, and the files apps/web/src/lib/engine/api.ts and apps/web/src/lib/sessions-api.ts on the commander branch (interfaces the engine and sessions streams must fill).

## Not started

- Engine stream: FX5.1, FX5.2, FX5.4, FX5.6, FX6.1, server half of FX7.1, FX7.2, FX7.4 (read AUDIT.md §9 and §10, apps/extension/CONTRACT.md; move the server gateway to zClientFrame / zServerFrame; add GET /api/extension/runs/:id/binds and POST /api/extension/runs/:id/trace).
- Run screens: page halves of FX5.8 and FX6.2 (RunTraining, RunYourTurn, FieldReview, RunResult).
- FX5.7 wiring check, FX9.1, FX9.2, FX9.3 (FIX_REPORT.md, .fix-done).

## Notes

- The dev server is stopped. The local database is migrated and seeded for v3.
- A web build in a worktree can fail when Google fonts cannot be fetched (network), not a code error.
- Rules for every session: CLAUDE.md, fix-kit/FIX.md, fix-kit/CARRY_OVER.md.

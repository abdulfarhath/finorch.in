# How to build and test FINORCH (loop turns read this)
<!-- Commands and conventions only. Progress goes in loop/PROGRESS.md. -->

## This loop overrides CLAUDE.md §2 B1, B3, B8
- Owner, 6 Dec 2026: "no review stops, no tests". Gate = `./loop/gate-build.sh` (typecheck, lint, build). Do not write or
  run tests; do not delete or weaken existing ones.
- Track items in `loop/fix_plan.json`, not `fix-kit/FIX_PROGRESS.md`. Commit message: `M11.1: <what>`.
- Still true: B2 (decision rows in `FIX_DECISIONS_TAKEN.md` too), B4 shortcuts, B5, B7, B9; rules R2/R3/R4.

## Run
- Install: `pnpm install --offline --frozen-lockfile`
- Postgres: `PG_PORT=5433 docker compose up -d --wait`, then `pnpm db:migrate`
- Dev server: `pnpm dev` (port from `.env`, usually 3100). Never stop a server you did not start.
- Simulator (test portal): `pnpm sim` (port 4000)

## Gate (must pass before every commit)
- `./loop/gate-build.sh` = `pnpm typecheck && pnpm lint && pnpm build` (flock: one build at a time). No tests.
- UI items: screenshot the page with headless Chrome (`/usr/bin/google-chrome`) via `playwright-core`
  (in `node_modules/.pnpm/playwright-core@*`), light and dark, and read the image before ticking.

## Conventions
- TypeScript, pnpm monorepo: `apps/web` (Next.js), `apps/extension` (MV3, esbuild), `apps/simulator`,
  `packages/*` (`shared`, `snapshot`, `resolver`, `ai-proxy`, `db`, `vault`).
- Tests sit next to code as `*.test.ts`, run by `tsx --test`.
- All screen words live in `packages/shared/src/terms.ts`; banned words are tested (incl. "orchesh").
- Migrations: repo skill `add-migration-rls`. Cards: repo skill `add-card`.
- Design: `TASTE.md`, final logo `fix-kit/design/logo/final/` (never redraw).
- Third-party code: header note + row in `THIRD_PARTY_NOTICES.md`; AGPL/GPL = ideas only.

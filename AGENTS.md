# How to build and test FINORCH (loop turns read this)
<!-- Commands and conventions only. Read CLAUDE.md for the product, rules and folder map. Progress goes in loop/PROGRESS.md. -->

## Loop rules
- Read `CLAUDE.md` first: product rules R1-R12, D-cc1, D-cc2, working rules W1-W9. This file does not change them.
- Tests are required and locked: add tests, never weaken, skip or delete one.
- Track items in `loop/fix_plan.json` (the one plan). Commit message: `M11.1: <what>`.
- Major choice: one row in `docs/log/DECISIONS_LOG.md` (and `loop/DECISIONS.md` for the loop). Shortcut: one row in
  `docs/log/SHORTCUTS.md`.
- Items marked `owner_only` (for example J1, a live test on the owner's own accounts) are not for a loop turn. Paid model calls for benches and evals are fine (W3).

## Run
- Install: `pnpm install --offline --frozen-lockfile`
- Postgres: `PG_PORT=5433 docker compose up -d --wait`, then `pnpm db:migrate`
- Dev server: `pnpm dev` (port from `.env`, usually 3100). Never stop a server you did not start.
- Simulator (test portal): `pnpm sim` (port 4000); short flow at `/lite/*`
- Extension: `node apps/extension/build.mjs`

## Gate (must pass before every commit)
- `./loop/gate.sh` = `pnpm typecheck && pnpm lint && pnpm test && pnpm build` (flock: one build at a time)
- UI items: screenshot the page with headless Chrome (`/usr/bin/google-chrome`) via `playwright-core`
  (in `node_modules/.pnpm/playwright-core@*`), light and dark, and read the image before ticking.

## Conventions
- TypeScript, pnpm monorepo: `apps/web` (Next.js), `apps/extension` (MV3, esbuild), `apps/simulator`,
  `packages/*` (`shared`, `snapshot`, `resolver`, `ai-proxy`, `db`, `vault`).
- Tests sit next to code as `*.test.ts`, run by `tsx --test`.
- All screen words live in `packages/shared/src/terms.ts`; banned words are tested (incl. "orchesh").
- Migrations: repo skill `add-migration-rls`. Cards: repo skill `add-card`.
- Design: `TASTE.md`, final logo `docs/design/logo/final/` (never redraw).
- Third-party code: header note + row in `THIRD_PARTY_NOTICES.md`; AGPL/GPL = ideas only.

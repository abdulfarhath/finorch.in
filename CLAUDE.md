# CLAUDE.md — FINORCH (START HERE)

## What FINORCH is

FINORCH (old name: Orchesh) is AI agents that do tasks on any website, finance first (CA firm work on portals).
The user gives an order in plain words in a chat. The AI works in the user's own browser tab through our extension.
Code types every real value; the AI only names it (`session.pan`). The user does every gate (captcha, OTP, payment).
Name on screen: **FINORCH**. Final logo: `docs/design/logo/final/` (never redraw it). Taste: `TASTE.md`.

## The one feature

A new task is done once by the AI, and every working step is saved. The next run of the same task is a replay
of the saved subagent with few or no AI tokens.

```
 order ("message chinnu saying hi on whatsapp")
   |
   v
 saved subagent for it? --yes--> [Run] replay saved steps (few tokens; AI only if a page changed)
   | no
   v
 allowed-site check --> learning run: AI opens the site in the user's tab and DOES the steps
   |                     each working step is SAVED at once
   |                     login: code fills name + saved password; user types captcha, presses Login (D-cc1)
   |                     Submit/Send: agent asks "Click Submit?" [Yes] [No] and clicks on Yes (D-cc2)
   |                     stuck 3 times: user does one step; it is saved
   v
 end: summary + result card with a name field and [Save] --> saved subagent (next time: replay)
```

## How to run (dev)

| What | Command |
|---|---|
| Install | `pnpm install --offline --frozen-lockfile` |
| Postgres | `docker compose start postgres` (first time: `PG_PORT=5433 docker compose up -d --wait`, then `pnpm db:migrate`, `pnpm db:seed`) |
| Web app | `cd apps/web && pnpm dev` (or `pnpm dev` at the root). Port from `.env`: 3100 |
| Extension | `node apps/extension/build.mjs` (reads `APP_URL` from `.env`), then reload `apps/extension/dist` in the browser |
| Simulator | `pnpm sim` on :4000. Short test flow for Part J: `http://localhost:4000/lite/login` (login + captcha, 3 steps, Submit); file flow (feature #8): `/lite/returns` (downloads), `/lite/upload` (upload + ack), `pnpm --filter @orchesh/simulator e2e:files` |
| Loop status | `MODE=status ./loop/loop.sh` (no agent call, no cost) |

Never stop a server you did not start. Never print `.env`.

## The gate (before every commit)

```
pnpm typecheck && pnpm test && npx eslint <changed files>    # pnpm test also runs the scenario bench (pnpm bench, CORE2-0)
```

Tests are REQUIRED. Write or extend a test for every change (`*.test.ts` next to the code, run by `tsx --test`).
Never weaken, skip or delete a test to get green. The old fix-kit rule "B3: no tests" is gone.
The full loop gate is `./loop/gate.sh` (typecheck, lint, test, build; one build at a time by flock).
UI change: take a headless screenshot (light and dark) and read it (see `AGENTS.md`).

## Folder map

| Path | What it is |
|---|---|
| `apps/web` | Next.js app, API, WebSocket server (`server.ts`), engine (`src/lib/engine`), brain (`src/lib/brain`) |
| `apps/extension` | MV3 extension: side panel, value-blind snapshot, executor, gates. Contract: `CONTRACT.md` |
| `apps/simulator` | Synthetic test portal (REG-01-like flow, `/lite/*`), evals, e2e |
| `packages/*` | `shared` (enums, zod, words in `terms.ts`), `db` (Drizzle, migrations, RLS), `snapshot`, `resolver`, `ai-proxy`, `vault` |
| `prompts/` | Runtime prompts and tool schemas (the only live copy) |
| `infra/` | AWS CDK (written, never deployed) |
| `scripts/`, `evals/` | Enum generator; eval cases |
| `docs/STATUS.md` | Today's state, open items, next steps |
| `docs/product/` | PLAN, TRAINING_LOOP, DATA_MODEL, UI, TEMPLATES, DECISIONS (F-01..F-24) |
| `docs/design/` | DESIGN.md, `logo/final/` (final logo), `avatars/` (mascot.py + SVGs; a test reads `svg/index.json`) |
| `docs/log/` | `DECISIONS_LOG.md` (D-xx rows), `SHORTCUTS.md` (shortcut ledger) |
| `specs/` | SPEC-1 flowprint (done), SPEC-2 UI (done), SPEC-3 M11-M14 (loop, current), SPEC-4 Part J (done except J1) |
| `loop/` | Build loop: `loop.sh`, `gate.sh`, `PROMPT.*.md`, `fix_plan.json` (the ONE plan), PROGRESS, DECISIONS, LEARNINGS |

History (old fix kit, reports, plan v2.1, old designs, old loops) is no longer in the tree (D-cleanup1). It is in git tag
`pre-cleanup-2026-12-06` (`git show pre-cleanup-2026-12-06:archive/<path>`) and on disk in
`~/Documents/_archive/orchesh-repo-archive-2026-12-06/`. A path `pre-cleanup-2026-12-06:archive/...` in a comment means that.
Old citations in code comments: `docs/NN §x` = plan v2.1 = `archive/history/plan-v2.1/NN-*.md` in that tag.
`CARRY_OVER`, `FIX.md`, `FXn.m` items = `archive/fix-kit-v3/`. `SIMPLIFY_BRIEF`, `AUDIT`, `E2E_FINDINGS` and A-nn
rows (`DECISIONS_TAKEN.md`, v1) = `archive/history/` (same tag).

## Product rules (full text: `docs/product/PLAN.md` §5)

| Rule | Short |
|---|---|
| R1 | One role; each user sees only own data (RLS on `user_id`). |
| R2 | The AI never sees, types or stores a real value. It names `session.x`; code types it. |
| R3 | The AI sees labels, roles, states and static page text only. |
| R4 | Gates are the user's: captcha, OTP, Aadhaar, DSC/EVC signing, payment. The AI cannot pay or sign. |
| D-cc1 | Login (changes R4 for the password only): code fills the user name and the saved password from the vault. The user types the captcha and presses Login. |
| D-cc2 | Next / Continue / Save: the agent clicks. Submit / Send / File: in free mode (`lib/policy.ts` `freeMode`, ON by default, owner 8 Dec 2026) the agent clicks itself; with free mode OFF it asks "Click Submit?" and clicks on Yes. Always the user's, even in free mode: Pay, government-portal submits, OTP, captcha, card/PIN, DSC/EVC. |
| R5 | New site action: AI proposes a rule, user confirms once. Unsure = human. |
| R6 | Step order: replay (cache), label rules, AI, user. |
| R7 | Code owns the loop. One AI call per turn returns a LIST of up to 8 safe acts (CLICK / TYPE / SELECT on the same page); code does each in order, checks and saves each as its own step, and stops the list at the first page change, gate, Send / Submit (D-cc2) or failed check. Max 3 model tries per step; a failure first goes down the code's retry ladder (look, other way, same label elsewhere, re-ask), then the user (D-core3-a2-6). |
| R8 | Each saved subagent version is hashed and signed; the run checks it first. |
| R9 | Stored data in AWS Mumbai, encrypted. |
| R10 | AI answers are templates `{t, v, data}`; facts come from the database. |
| R11 | Every AI call writes one `ai_usage` row. |
| R12 | Government portals follow `ORCHESH_GOV_AUTOMATION` (`off` = copy buttons only). |

## Where things are

| Need | File |
|---|---|
| Current spec (loop) | `specs/SPEC-5-core-v2.md` (core v2, milestone CORE2; research `docs/product/RESEARCH-core-v2.md`) |
| Part J spec | `specs/SPEC-4-agent-parity.md` |
| Plan (one list) | `loop/fix_plan.json` (`MODE=status ./loop/loop.sh` prints it) |
| Status | `docs/STATUS.md` |
| Binding product decisions | `docs/product/DECISIONS.md` |
| Decisions log | `docs/log/DECISIONS_LOG.md` (repo skill `log-decision`) |
| Shortcuts | `docs/log/SHORTCUTS.md` |
| Taste | `TASTE.md` (small, neat, like WhatsApp; plain words; one main button) |
| Build commands for loop turns | `AGENTS.md` |

## Working rules

| # | Rule |
|---|---|
| W1 | One worktree per lane (`git worktree add ../orchesh-<lane> -b lane/<lane>`). Do not work in another chat's tree. |
| W2 | Other chats may work in the main tree (`orchesh-build-kit`, app on :3100). Check `git status` first; tell them before a merge. Never stash or move their files. |
| W3 | Push your own `lane/*` branch when its work is done (owner OK, 9 Dec 2026). Never force-push, never push to main. Never deploy, publish or call a government portal. Paid model calls are allowed for building, benches and evals (quality first, owner 8 Dec 2026: tokens are no concern until the product is built); every call still writes an `ai_usage` row. |
| W4 | Major choice (architecture, data model, dependency, privacy, user-visible feature, partly done item): one row in `docs/log/DECISIONS_LOG.md`. |
| W5 | Shortcut: `// shortcut: <what> — upgrade: <how>` and one row in `docs/log/SHORTCUTS.md`. |
| W6 | Never cut: input validation at trust boundaries, R2/R3, gates, RLS, data-loss handling, accessibility. |
| W7 | No real personal data. Use the seeded demo data and the simulator. |
| W8 | Third-party code: header note + row in `THIRD_PARTY_NOTICES.md`. AGPL/GPL = ideas only. |
| W9 | Nothing personal is deleted. Old files leave the tree with `git rm` after a copy to `~/Documents/_archive/` (logged in `~/Documents/claude_help/CLEANUP-<date>.md`); git history keeps them too. |

## Words

| On screen | In code |
|---|---|
| FINORCH (the main agent you chat with) | `orchestrator` |
| agent | `agent` |
| skill (a saved task; D-167, "subagent" is banned on screen) | `subagent` (tables and routes may say `skill`) |
| helper (internal AI roles) | explorer, resolver, router, recipe-tidy |

All screen words live in `packages/shared/src/terms.ts`. Old words (commander, officer, soldier, "orchesh") are
banned on screen, and tests check it.

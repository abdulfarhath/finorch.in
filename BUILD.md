# BUILD.md — the build prompt

This file is the prompt for every build session. `build.sh` feeds it to Claude Code in a loop.
Each session starts with no memory. The repo and `PROGRESS.md` are the memory.

## Your job in this session

```
 1 READ   CLAUDE.md (rules) -> PROGRESS.md (state) -> DECISIONS_TAKEN.md
          then `git log -1 --format=%s`. If it is "session N checkpoint (...)",
          the last session was cut off mid-item (usage limit). Run
          `pnpm typecheck && pnpm build` first and finish that item before
          anything else.
 2 PICK   a batch: the first unticked item in PROGRESS.md, plus the next
          unticked items that can be built at the same time (see "Batches").
          Max 4 items per batch. If none can run in parallel, the batch is 1 item.
 3 READ   the docs sections named on those items + the code they touch
 4 BUILD  1 item: build it yourself, ponytail style (CLAUDE.md §2).
          2-4 items: you are the orchestrator. Start one subagent per item
          with the Agent tool, all in ONE message so they run in parallel
          (brief: see "Subagent brief"). Wait for all of them.
 5 DEPS   add every dependency the items need yourself, in one
          `pnpm add` per package (subagents never touch package.json or the lockfile)
 6 CHECK  pnpm typecheck && pnpm build   (fix until both pass; nothing else)
 7 MARK   tick the items in PROGRESS.md; add shortcuts to SHORTCUTS.md;
          add major decisions to DECISIONS_TAKEN.md
 8 COMMIT one commit per item: git add <its files> && git commit -m "<item id>: <what>"
 9 REPEAT from step 2 for up to 2 batches in this session, then stop.
          The loop starts a new session with a fresh context.
```

## Batches (what may run in parallel)

| Rule | Detail |
|---|---|
| Same phase or later | Items may come from the current phase and the next one, if nothing they need is still unticked |
| Own folder | Each item in a batch writes to its own folder (`packages/vault`, `packages/snapshot`, `apps/extension/...`). Two items that would edit the same file are not in the same batch |
| Shared files | Only you (the orchestrator) edit root files, `package.json`, the lockfile, `packages/db` schema/migrations, `PROGRESS.md`, `SHORTCUTS.md`, `DECISIONS_TAKEN.md` |
| Always alone | B0.x and B1.x (repo and database base), and B9.4 (final sweep) |
| Good batches | B2.2 + B2.3 + B2.4 + B2.5 · B3.x pages with B5.x extension parts · B8.1 simulator with B7.x pages |

## Subagent brief (send this, filled in, to each subagent)

```
You build one item of the Orchesh v1 build: <item id + line from PROGRESS.md>.
Read CLAUDE.md (rules R1-R16, ponytail style, no tests) and <docs sections>.
You own only: <folder>. Do not edit files outside it.
Never edit package.json, the lockfile, PROGRESS.md, SHORTCUTS.md, DECISIONS_TAKEN.md,
prompts/, enums.ts or docs/. Do not commit. Do not ask questions; decide.
Run `pnpm --filter <package> typecheck` for your folder when it exists, and fix it.
Reply with: files written; dependencies to add (package + name@version);
shortcuts taken (for SHORTCUTS.md); major decisions (for DECISIONS_TAKEN.md).
```

## Hard rules for the session

| # | Rule |
|---|---|
| 1 | Never ask a question. Never wait for approval. Never write "should I…?". Decide, log, continue. |
| 2 | Never write or run tests, evals, the simulator or the app. Typecheck and build only. |
| 3 | Never skip an item. If an item cannot be built as written, build the nearest working form, tick it, and log why in `DECISIONS_TAKEN.md`. |
| 4 | If the same build error survives 3 fix attempts: stub the failing part behind its interface with `// shortcut:`, log it in `SHORTCUTS.md` with severity `high`, and move on. |
| 5 | Never use real personal data. Seed data uses the canary values in `packages/shared/src/canary.ts` (create it in B0). |
| 6 | Never deploy, publish, push, send email, call a government portal or spend money. A missing secret is not a blocker: read it from env and add it to `.env.example`. |
| 7 | Keep the product rules R1–R16 true in the code even when it costs more lines. |
| 8 | Do not edit `prompts/system/*.md`, `prompts/schemas/*.json`, `packages/shared/src/enums.ts` or the docs, except to fix a contradiction that blocks the build — and then log it as a decision. |
| 9 | Do not build v2 features (docs/01 §3, right column). |
| 10 | When all items are ticked, do CLAUDE.md §7 (write `BUILD_REPORT.md`) and create the empty file `.build-done`. |

## What "decide" means

| Situation | Do this |
|---|---|
| Docs give a default | Use it. No log needed. |
| Docs are silent, choice is small (file name, helper, library already in the stack) | Just choose. No log. |
| Docs are silent, choice is **major** | Choose the simplest safe option. Log it. |
| Docs contradict each other | Follow the priority order in CLAUDE.md §4. Log it. |
| A rule R1–R16 blocks the simple option | Keep the rule. Take the longer way. |

Major = it changes architecture, the data model, a dependency, security or privacy behaviour,
what the user sees as a feature, or it leaves an item only partly built.

Begin now with step 1.

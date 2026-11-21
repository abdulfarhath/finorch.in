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
 2 PICK   the first unticked item in PROGRESS.md (top to bottom)
 3 READ   the docs sections named on that item + the code it touches
 4 BUILD  the item, ponytail style (CLAUDE.md §2)
 5 CHECK  pnpm typecheck && pnpm build   (fix until both pass; nothing else)
 6 MARK   tick the item in PROGRESS.md; add shortcuts to SHORTCUTS.md;
          add major decisions to DECISIONS_TAKEN.md
 7 COMMIT git add -A && git commit -m "<item id>: <what>"
 8 REPEAT from step 2 for up to 4 items in this session, then stop.
          The loop starts a new session with a fresh context.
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

# Orchesh build kit — start here

This folder is a complete kit. Claude Code builds all of Orchesh v1 from it with no questions and
no approvals. You test and refactor after it finishes.

## Run it

```
 unzip -> cd orchesh-build-kit -> ./build.sh
            |
            v
   +------------------------------+
   | session: read BUILD.md       |<---------------------+
   |  pick next item (PROGRESS)   |                      |
   |  build it (ponytail style)   |                      |
   |  typecheck + build           |                      |
   |  tick, log, commit           |                      |
   +--------------+---------------+                      |
                  | 4 items done / session ends          |
                  +--------------------------------------+
                  | all items ticked
                  v
   BUILD_REPORT.md + .build-done
```

| Step | Command / file |
|---|---|
| 1 | Read `OWNER_TODO.md` (safety note first) |
| 2 | `./build.sh` (stop: `touch .build-stop`) |
| 3 | When it ends: `BUILD_REPORT.md` → `DECISIONS_TAKEN.md` → `SHORTCUTS.md` |

## What is in the kit

| Path | Content |
|---|---|
| `CLAUDE.md` | Rules for the builder: build mode, ponytail style, product rules R1–R16, stack |
| `BUILD.md` | The prompt for every session (the loop steps) |
| `build.sh` | The loop runner |
| `PROGRESS.md` | 49 build items in order, B0–B9; the loop ticks them |
| `DECISIONS_TAKEN.md` | 13 decisions already taken for the builder + the place where it logs its own major ones |
| `SHORTCUTS.md` | Ledger of every `// shortcut:` left in the code |
| `OWNER_TODO.md` | What only you can do (legal, AWS, testing) |
| `docs/` | The plan v2.1: product, architecture, privacy, resolver, teach, loop engineering, prompts, UI, data model, security, build order |
| `prompts/system/` | 5 runtime prompts (resolver, recipe writer, legality, orchestrator, change summary) |
| `prompts/schemas/` | Tool, output and message JSON schemas |
| `packages/shared/src/enums.ts` | The one enums file |
| `evals/` | Eval case format + sample cases (the build writes the runner; you run it) |
| `.claude/` | Settings (no permission prompts) + builder skills |
| `reference/design/` | The approved Home screen image (look and layout guide) |

## What the build will not do

| Not done | Reason |
|---|---|
| Tests, eval runs, running the app | You test (A-03) |
| Deploy to AWS, publish the extension | Needs your accounts (A-04, A-10) |
| Automation on government portals | Off until a legal opinion (A-01) |
| v2 features (cloud browser, api-anything, connectors, Bedrock, teams) | Out of v1 scope |

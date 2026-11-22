# Orchesh build kit — start here

Claude Code builds Orchesh v1 from this kit, item by item, in an open session.
You test and refactor after it finishes.

## Run it

Open Claude Code in this folder and say "continue the build". It follows `BUILD.md`:
pick the next open item in `PROGRESS.md`, build it, `pnpm typecheck && pnpm build`, tick, commit.

When every item is ticked, read `BUILD_REPORT.md` → `DECISIONS_TAKEN.md` → `SHORTCUTS.md`.

## What is in the kit

| Path | Content |
|---|---|
| `CLAUDE.md` | Rules for the builder: build mode, ponytail style, product rules R1–R16, stack |
| `BUILD.md` | The steps for every build session |
| `PROGRESS.md` | 49 build items in order, B0–B9; ticked as they are built |
| `DECISIONS_TAKEN.md` | 13 decisions already taken for the builder + the place where it logs its own major ones |
| `SHORTCUTS.md` | Ledger of every `// shortcut:` left in the code |
| `OWNER_TODO.md` | What only you can do (legal, AWS, testing) |
| `docs/` | The plan v2.1: product, architecture, privacy, resolver, teach, loop engineering, prompts, UI, data model, security, build order |
| `prompts/system/` | 5 runtime prompts (resolver, recipe writer, legality, orchestrator, change summary) |
| `prompts/schemas/` | Tool, output and message JSON schemas |
| `packages/shared/src/enums.ts` | The one enums file |
| `evals/` | Eval case format + sample cases (the build writes the runner; you run it) |
| `.claude/` | Settings + builder skills |
| `reference/design/` | The approved Home screen image (look and layout guide) |

Source zips of this kit and the design system: `~/Documents/reference/orchesh/`.

## What the build will not do

| Not done | Reason |
|---|---|
| Tests, eval runs, running the app | You test (A-03) |
| Deploy to AWS, publish the extension | Needs your accounts (A-04, A-10) |
| Automation on government portals | Off until a legal opinion (A-01) |
| v2 features (cloud browser, api-anything, connectors, Bedrock, teams) | Out of v1 scope |

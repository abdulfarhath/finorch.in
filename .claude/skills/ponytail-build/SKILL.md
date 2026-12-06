---
name: ponytail-build
description: Build one loop/fix_plan.json item with the minimum code that works, with its test, without questions or approvals. Use for every build item in this repo.
---

# Ponytail build (lazy, not negligent)

## Ladder — stop at the first step that holds

| Step | Question | If yes |
|---|---|---|
| 1 | Is this needed for the item I am building? | If no: skip it |
| 2 | Is it already in the repo? | Reuse |
| 3 | Standard library / platform feature? | Use it |
| 4 | Installed dependency? | Use it |
| 5 | A few lines? | Write them |
| 6 | Otherwise | Minimum that works |

## Always

| Do | Detail |
|---|---|
| Read first | `CLAUDE.md`, the item in `loop/fix_plan.json`, its spec in `specs/`, and the code it touches |
| Test first | Write or extend the item's test (`*.test.ts` next to the code). See it fail, then make it pass |
| Validate at trust boundaries | zod on API input, WebSocket and extension messages, AI output |
| Keep R1–R12, D-cc1, D-cc2 | Even when it costs more lines (`CLAUDE.md`, product rules) |
| Handle data loss | Transactions; idempotent steps; resume |
| Keep it accessible | Labels, focus order, keyboard, state = icon + word + colour |
| Mark shortcuts | `// shortcut: <what> — upgrade: <how>` + one row in `docs/log/SHORTCUTS.md` |
| Finish | `pnpm typecheck && pnpm test` pass, eslint on changed files → set `passes: true` on the item → one row in `loop/PROGRESS.md` → commit (`M11.1: <what>`) |

## Never

| Do not | Reason |
|---|---|
| Ask a question or wait | Owner is absent (decide; log major choices with the `log-decision` skill) |
| Weaken, skip or delete a test | Tests are locked; add, never remove |
| Add abstractions, options or files "for later" | Not needed now |
| Build v2 features | Out of scope (`docs/product/PLAN.md` §7) |
| Use real personal data, deploy, publish, push, paid model calls | Safety |

## End each item with a 3-line note in the commit body

```
built: <what exists now>
skipped: <what was left out on purpose>
risk: <what the owner should test first>
```

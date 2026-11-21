# SHORTCUTS.md — shortcut ledger

Every deliberate shortcut in the code has a comment:

```ts
// shortcut: <what was simplified> — upgrade: <what to do later>
```

and one row here, added in the same change. The owner uses this list to plan testing and refactoring.
`grep -rn "shortcut:" apps packages infra` must match this table.

| Severity | Meaning |
|---|---|
| high | A feature is stubbed or only partly works |
| medium | Works for the main path; edge cases not handled |
| low | Simple form of something that can be richer later |

Never a shortcut (CLAUDE.md §2): input validation at trust boundaries, R1–R16, RLS, vault,
data-loss handling, accessibility.

| # | Item | File | Shortcut | Upgrade | Severity |
|---|---|---|---|---|---|

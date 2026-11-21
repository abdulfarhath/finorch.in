---
name: log-decision
description: Record a major decision taken without the owner in DECISIONS_TAKEN.md. Use when the docs are silent or contradict each other and the choice changes architecture, data model, a dependency, security/privacy behaviour, a user-visible feature, or leaves an item partly built.
---

# Log a decision

| Step | Action |
|---|---|
| 1 | Check it is major (list in `DECISIONS_TAKEN.md`). Small choices are not logged. |
| 2 | Pick the simplest option that keeps R1–R16 and the fixed stack (CLAUDE.md §6). |
| 3 | Add one row under "Decisions taken during the build": next `A-nn`, item id, decision, why, other options, undo (file/flag + effort S/M/L). |
| 4 | One sentence per cell. Plain words. |
| 5 | Continue building. Do not wait. |

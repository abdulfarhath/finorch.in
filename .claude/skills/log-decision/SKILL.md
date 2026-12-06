---
name: log-decision
description: Record a major decision taken without the owner in docs/log/DECISIONS_LOG.md. Use when the docs are silent or contradict each other and the choice changes architecture, data model, a dependency, security/privacy behaviour, a user-visible feature, or leaves an item partly built.
---

# Log a decision

| Step | Action |
|---|---|
| 1 | Check it is major (architecture, data model, dependency, privacy, user-visible feature, item only partly done). Small choices are not logged. |
| 2 | Pick the simplest option that keeps R1–R12, D-cc1, D-cc2 (`CLAUDE.md`) and the binding decisions F-01…F-24 (`docs/product/DECISIONS.md`). |
| 3 | Pick the next free id. Numbered rows: one more than the highest `D-nnn` in the file. Topic rows: `D-<topic><n>` (for example `D-cc8` after `D-cc7`); check with `grep -o "^| D-<topic>[0-9]*" docs/log/DECISIONS_LOG.md`. Never reuse an id. |
| 4 | Append one row at the end of the table in `docs/log/DECISIONS_LOG.md`: `\| ID \| Item \| Decision \| Why \| Other options \| Undo (file / flag, effort S/M/L) \|`. Item = the plan item id (for example `M12 J3`). |
| 5 | One sentence per cell where you can. Plain words. Name the files. |
| 6 | Loop turns also add a row to `loop/DECISIONS.md`. Then continue building. Do not wait. |

# Planning turn

You are in planning mode. Write no product code in this turn.

Spec: `loop/SPEC.md` (frozen; never edit it)
Decisions: `FIX_DECISIONS_TAKEN.md` (repo root)
Loop folder: `loop/`

1. Read the spec and the last rows of `FIX_DECISIONS_TAKEN.md` (D-109 and later).
2. Read the code that the spec touches. Search before you decide that something is missing.
3. Rewrite `loop/fix_plan.md`:
   - One line per gap between the spec and the code.
   - Each item is small enough to build and test in one turn.
   - Order the items so that one end-to-end slice comes first.
   - Group the items under milestone headings. A milestone ends with a human review.
   - Each item names its test: the file and what it must prove.
   - Keep ticked items as they are.
4. If the spec and the code disagree, list the differences at the top of
   `loop/fix_plan.md` under "Owner must choose". Do not choose.
5. Stop.

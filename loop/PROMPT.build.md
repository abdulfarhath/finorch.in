# Building turn

You are in building mode. Do one item, then stop.

Spec: `specs/SPEC-3-finorch-m11.md` (and `TASTE.md`, `CLAUDE.md` rules R2/R3/R4) (frozen; do not edit)
Gate: `./loop/gate-build.sh` (typecheck, lint, build; NO tests — owner rule, 6 Dec 2026)
Loop folder: `loop/`

1. Read `loop/fix_plan.json`, `loop/PROGRESS.md`, `loop/DECISIONS.md`, `loop/LEARNINGS.md`, `AGENTS.md`, and `TASTE.md` if present.
2. Smoke test: run the gate. If it is red, this turn's only job is to make it green.
3. Take the first item with `passes: false`. Only one. Owner rule: no review stops. When the last item of a
   milestone passes, tag it (`git tag <milestone id>-green`) and go on next turn; never stop for review.
4. Search the code (use subagents) for something to reuse before writing anything new.
5. Owner rule: do not write or run tests (no `pnpm test`, no evals, no simulator runs). Check your work by reading it.
6. Build the smallest complete change that passes. Implement fully: no placeholders, stubs or TODOs,
   because a stub passes a shallow test and leaves the work undone. Stay inside what the spec asks.
7. For UI items, take one headless screenshot (see AGENTS.md) and read it; check it against `TASTE.md`.
8. Run the gate.
   - Green: stage only files you changed, commit with a message naming the item, set `passes: true`,
     add one row to `loop/PROGRESS.md`.
   - Red after two tries: revert your changes, write what failed in the item's `notes`, stop with `STATUS: BLOCKED`.
9. Found a gotcha? Add one line to `loop/LEARNINGS.md`. Made a major choice the spec did not? Add a row to `loop/DECISIONS.md`.
10. Stop. Do not start another item.

Existing tests stay as they are: do not delete or weaken them (they are not run in this loop).
Not in a turn: deploy, migrate a shared database, push to main, delete files you did not create, or use a
secret that is not already in the local environment file. If the item needs one of these, write it in the item's `notes`, set `passes: true` only if the rest is done, and go on.
Use `STATUS: NEEDS_OWNER` only when nothing at all can be built without the owner.

Last line of your reply, exactly one of:
STATUS: PROGRESS | STATUS: DONE | STATUS: BLOCKED | STATUS: NEEDS_OWNER
(DONE only when every item in fix_plan.json has passes: true.)

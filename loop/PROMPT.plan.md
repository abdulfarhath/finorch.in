# Planning turn

You are in planning mode. Write no product code and make no commits.

Spec: `specs/SPEC-3-finorch-m11.md` (and `TASTE.md`, `CLAUDE.md` rules R2/R3/R4) (frozen; do not edit)
Loop folder: `loop/`

1. Read the spec, `AGENTS.md`, `loop/DECISIONS.md`, `loop/LEARNINGS.md`, and `TASTE.md` if present.
2. Read the code the spec touches. Use subagents to search. Do not assume something is missing; search first.
3. Where a library, SDK or MCP server could replace custom work, note it in `loop/DECISIONS.md` as a proposal.
4. Rewrite `loop/fix_plan.json`:
   - One item per gap between spec and code.
   - Each item fits one context window. "Add a column and its API" is right; "build the dashboard" is too big.
   - Each item has `done_means` (one sentence a user would recognise) and `test` (file and what it proves).
   - UI items include a browser check in `done_means`.
   - One thin end-to-end slice first. Group items into milestones; each milestone ends with a human review.
   - Keep items that already have `passes: true`.
5. Where the spec disagrees with the code or a prototype, add the difference to `owner_must_choose`. Do not choose.
6. Show the plan as a short table (milestone, item, done means). End with `STATUS: NEEDS_OWNER`.

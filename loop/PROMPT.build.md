# Building turn

You are in building mode. Do one item and stop.

Specs (frozen; never edit them): `loop/SPEC.md` (Flowprint port) and `loop/SPEC-2-ui.md` (UI refresh).
Each milestone in `loop/fix_plan.md` names its spec. SPEC-2 points to more docs (§0): read the parts your item needs.
Gate: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`, always run through the shared lock so
only one build runs on this laptop at a time:
`./loop/gate.sh` (runs typecheck, lint, test and build behind the lock; use it, not the steps one by one)
Decisions: `FIX_DECISIONS_TAKEN.md` (repo root). Use only the decision ids and shortcut rows the header of
`loop/fix_plan.md` gives you (parallel lanes share these files).
Loop folder: `loop/`
Sources to port from (read-only, never edit): `~/Documents/flowprint/src` and
`~/Documents/vcfo-suite/.claude/worktrees/ask-memory`

1. Read `loop/fix_plan.md`, `loop/PROGRESS.md` and the last rows of `FIX_DECISIONS_TAKEN.md`.
2. Run the gate. If it is red, this turn's only job is to make it green.
3. Take the first open item in `loop/fix_plan.md`. Take only one.
4. No milestone stops in this run (owner, D-122): go on to the item.
5. Search the code for something to reuse before you write anything new.
6. Write or extend the test the item names. Run it and see it fail.
7. Build the smallest change that makes it pass. Stay inside what the spec asks.
8. Run the gate.
   - Green: stage only the files you changed, commit with a message that names the item
     (`loop 1.2: <what>`), tick the item, and add one line to `loop/PROGRESS.md`.
   - Red after two tries: revert your changes, write what failed under the item, and stop.
9. If you made a major choice that the spec did not make, add a row to `FIX_DECISIONS_TAKEN.md`.
10. Stop. Do not start another item.

Run the gate in the foreground and wait for it, even when it waits minutes for the lock (use a
600000 ms timeout and run it again if it times out). Never run a command in the background and never
end the turn while one runs: this turn is your only chance; nobody comes back to it.
If you find finished but uncommitted work for your item from an earlier turn, check it, run the gate,
and commit it.


Orchesh rules that hold in every turn:

- This loop is the one exception to rule B3 in `CLAUDE.md` (see D-113): it writes and runs tests.
- R2 + R3: no real value reaches the AI. Read text with `safeText`, never `innerText`.
- Port to TypeScript. Do not copy plain JavaScript from Flowprint or Tailwind classes from VCFO Suite.
- Words on screen follow SPEC-2 §2. Colours are tokens only, light and dark (SPEC-2 §3.3).
- Each shortcut: a `// shortcut: <what> — upgrade: <how>` comment and a row in `SHORTCUTS.md`.
  When an item closes a shortcut, remove its comment and its row together.
- Never edit a file in `~/Documents/flowprint` or `~/Documents/vcfo-suite`.
- Never start `pnpm dev` and leave it running (it blocks `pnpm build`).

Never in a turn: deploy, migrate a shared database, push, delete files you did not create,
call a real portal, or use a secret that is not already in the local environment file.

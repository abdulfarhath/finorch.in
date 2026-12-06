# STATUS — FINORCH (6 Dec 2026)

Main tree: `orchesh-build-kit`, branch `loop/finorch-m11`, at 7ad94ae (M12 review fixes, D-rev12). App on :3100.
Nothing is pushed or deployed. The plan is one list: `loop/fix_plan.json` (`MODE=status ./loop/loop.sh`).
Older state (fix kit, round 3 tests, plan v2.1): git tag `pre-cleanup-2026-12-06` (`archive/`), copy in
`~/Documents/_archive/orchesh-repo-archive-2026-12-06/`.

## How to see what runs

Build id (CORE2-6, D-live1) = `<git sha>[+dirty]@<MMDD-HHMMSS UTC server start>`: small under the user name in the side
menu, in the server log (`> FINORCH ready ... build <id>`), at `GET /api/build`, and in the extension side panel footer
(extension version + app build). Server restarted while a page is open: the page shows "A newer FINORCH is running.
[reload]". Dev: "restart needed" under the id = HEAD moved since the server started (TS engine code needs a restart);
prompt files (`prompts/system/*.md`) and their schema files (`prompts/schemas/*.json`) load on the next call without one.

## What works

```
+-----------+------------------------------------------------------------+------------------+
| Milestone | What it gave                                               | State            |
+-----------+------------------------------------------------------------+------------------+
| fix kit   | v3 product: learning run, saved subagents, replay, gates   | done (40/40 FX)  |
| SPEC-1    | Six flowprint pieces (stable keys, label fallbacks, ...)   | done             |
| SPEC-2    | New words, mascot avatars, smaller app, light/dark         | done             |
| M1, M1b   | WhatsApp message flow end to end; review fixes             | done             |
| M2        | Diagram and live line in the right panel                   | done             |
| M3        | Conversational agent core                                  | done             |
| M4        | Small neat chat like a messaging app                       | done             |
| M5        | Memory: remember / always / never, rules per site          | done             |
| M6        | One chat = one agent; new chat button                      | done             |
| M7        | Run page redesign: one card like the chat                  | done             |
| M8        | Hand-off works                                             | done             |
| M9        | Live test fixes (6 Dec 04:26) + side nav with names        | done except H7   |
| M10       | A brain that talks (one small-model turn per message)      | done             |
| M12-J     | Claude Code agent parity (Part J, SPEC-4): plan list, ask  | done except J1   |
|           | then click (D-cc2), login fill (D-cc1), interrupt, side    |                  |
|           | task, ask_choice, rolling summary, "what I see", summary   |                  |
+-----------+------------------------------------------------------------+------------------+
```

Gate on this tree: `pnpm typecheck` green, `pnpm test` 622 of 622 pass. Migrations 0000-0014.
Cleanup (D-cleanup1, branch `chore/cleanup`): `archive/`, 7 dead files, 52 dead exports and 1 unused dependency removed;
648 of 648 tests there. Not merged into main yet.
Logo: final FINORCH logo in the app and the extension (F-23, `docs/design/logo/final/`).

## What is open

```
+-------+-------------------------------------------------------+----------------------------------------+
| Item  | What                                                  | Who / note                             |
+-------+-------------------------------------------------------+----------------------------------------+
| J1    | Live test of the brain with the real small model:     | OWNER (paid calls). Tune               |
|       | WhatsApp transcript + simulator /lite/* flow          | prompts/system/brain.md from it        |
| H7    | React conditional use() dev error on Home             | loop or lane                           |
| M11   | 11.1 valid test Aadhaar, 11.2 zAadhaar on fields,     | SPEC-3. Open in main. Built on branch  |
|       | 11.3 explorer injection evals                         | loop/finorch-m11-run (see below)       |
| M12   | 12.1 snapshot reach bench, 12.2 missing heuristics    | same                                   |
| M13   | 13.1 evidence.step_id, 13.2 thumbnail per step,       | same                                   |
|       | 13.3 run page thumbnails                              |                                        |
| M14   | 14.1 export Recorder JSON, 14.2 import it             | same                                   |
+-------+-------------------------------------------------------+----------------------------------------+
```

The loop worktree `orchesh-loop-m11` (branch `loop/finorch-m11-run`, e67a8d0) has all ten M11-M14 items passing
(tags M11-green to M14-green). It is not merged into main yet. That branch ran with the owner's 6 Dec rule
"no review stops, no tests" (`loop/gate-build.sh`). Run `pnpm test` before or at the merge.

Owner must choose (from `loop/fix_plan.json`): the `downloads` permission for receipts (P5b), rrweb replay
(P5c), the tagline in the logo files (F-24), when to build the v2 menu (schedules, clients, team).

Shortcuts worth knowing (`docs/log/SHORTCUTS.md`, 2 high, about 50 medium, about 90 low):

| Row | Note |
|---|---|
| 125 | Dev login bypass (`ORCHESH_DEV_AUTH_BYPASS`). Delete `dev-auth.ts` before any deploy. |
| 188 | A control with no label and no stable id is found by position only. |
| J4 | Login fill works on a learning run; a replay does not fill the login yet (J4 note in `loop/fix_plan.json`). |
| 260, 261 | Brain rule lines and summary guard live in process memory (one server process only). |

## Next steps

1. Owner: run J1 (live test) on :3100 with the simulator `/lite/*` flow and WhatsApp.
2. Merge `loop/finorch-m11-run` into main when its loop is idle. Expect conflicts in `AGENTS.md`,
   `loop/fix_plan.json` (keep its M11-M14 `passes`, keep the folded M1-M12-J list) and `loop/PROMPT.build.md`.
   Then run the full gate with tests.
3. Merge `chore/restructure` (this layout) when the main tree is idle.
4. Fix H7. Then split the big files one per loop item, no behaviour change, tests before and after:
   `engine/training.ts` (~1990 lines), `extension/src/background.ts` (~1640), `chat/actions.ts` (~1370),
   `engine/loop.ts` (~1150).
5. Gov automation stays `off` until a written legal opinion. Nothing is deployed (CDK in `infra/` only).

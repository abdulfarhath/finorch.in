# STATUS — FINORCH (6 Dec 2026)

Main tree: `orchesh-build-kit`, branch `loop/finorch-m11`, at 7ad94ae (M12 review fixes, D-rev12). App on :3100.
Nothing is pushed or deployed. The plan is one list: `loop/fix_plan.json` (`MODE=status ./loop/loop.sh`).
Older state (fix kit, round 3 tests, plan v2.1): git tag `pre-cleanup-2026-12-06` (`archive/`), copy in
`~/Documents/_archive/orchesh-repo-archive-2026-12-06/`.

## Ready to land in main (9 Dec 2026): lane/integ, push to main refused in the cloud session (docs/review/landing.md)

lane/integ (12 lanes + fix-ordervals, fix-ext2, fix-relearn2 + landing fixes D-land-away) passed 7 review
rounds (final 0 HIGH / 0 MED) and a full gate (596 bench, 2129 unit, 0 fail; fresh migrate 37). See docs/review/integ.md.
Owner retest: `rm -rf apps/web/.next/dev/types`, restart the app on :3100, `node apps/extension/build.mjs`, reload the
extension; then "send hi to chinnu on whatsapp" (sends by itself in free mode), "do it 3 more times", "learn again"
(updates the same skill). New: a [done] while the tab is on an outside site asks the site rule card (no auto allow).

## Server browser (D-srv, lane/srvbrowser, 8 Dec) - built, not merged, not deployed

Run a task in a Chrome on OUR server and watch it in the run page (browser centre, run card right). `apps/browser-host`
loads the built extension worker in a Node vm with a chrome.* shim on CDP, so every gate is the extension's own code.
Local: `docker compose --profile browser up -d browser-host` (needs `BROWSER_HOST_SECRET` and `EXTENSION_ORIGIN` in `.env`,
and `BROWSER_HOST_SECRET` for the app too). AWS: `infra/src/browser-host-stack.ts` + `infra/README-browser-host.md` (not deployed).
Open: the chat's start path must call `POST /api/browser/start` when "FINORCH browser" is chosen (hook in `chat/actions.ts`,
lane/fixg's file); runs-in-server memory registry (shortcut 311); iframes (shortcut 310).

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

### Low items left from CORE3 (A3, A5, B2, B5), 7 Dec

All lanes are in main (32d217e). Each lane had an Opus review with a final OK. These are the LOW items and known limits
that were left open. None of them is a safety leak. Fix them after the owner's live retest, one row per loop item.

| Lane | Item | Where | Why it is left | Suggested fix |
|---|---|---|---|---|
| A3 | The cause of the 2 calls per brain reply is not proven. | `ai-proxy` `call.ts` (first-try zod issue log) | Needs a live run; the bench uses the fake model. | Read the logged field paths after the owner's retest. Fix that field. |
| A5 | The hand-send proof does not need the chat region to exist when the gate opens. | `engine/hand-send.ts` | An empty new chat has no region yet; requiring it blocks a first message. | Accepted by review. Keep it unless a live run shows a false pass. |
| B2 | L-a: "mostly new content" needs a delta. A new page_sig after a fresh look escalates only when a dialog is open. **Fixed (D-core3-lows).** | `engine/explorer.ts` `newPageType` | Narrow rule by choice (shortcut 306); one failed try still escalates. | When there is no `before`, compare with the last snapshot seen at that address. |
| B2 | L-b: rule 17 (how to read a page-change diff) was removed from the prompt. | `prompts/system/explorer.md` | It cost about 100 weighted tokens; the diff text explains itself. | Add it back if a live run shows the small model misreads diffs. |
| B2 | L-c: an explore call still in flight can refill the chat memory after `forgetRun`. **Fixed (D-core3-lows).** | `packages/db/src/runs.ts` `onRunEnd` | Capped by the 30 min idle limit and the 50-run LRU. | Run the hook after the commit, or drop late writes for ended runs. |
| B2 | L-d: when the small model fails every step on a site, each step costs 2 calls (small, then large). | `engine/explorer.ts` `pickTier` | The run still finishes; cost only. | Per-site memory: after 2 escalations on one host in a run, start that host on the large model. **Fixed on `lane/core3-lows2`: `pickTier` takes `hostLarge`; per-host count of real small failures, 2 = large start, cleared with the run; bench `host-remembers-two-escalations`.** |
| B2 | The explorer chat is lost on a server restart. | `engine/explorer.ts` (shortcut 307) | Only the cache is lost; the run goes on with a fresh chat. | Accept, or store the masked chat on the run row. |
| B2 | The speed numbers are estimates (small 1.5 s, large 4 s per call). | `LATENCY_S` | No real calls in the bench. | Replace with times measured in live runs. |
| B5 | The direct search skips the extension's `mayPressEnter` checks while learning. Replay meets them first. | `engine/training.ts` direct path (shortcut 308) | Templates are code data only. | Check the target box with the same rule on the server. **Fixed on `lane/core3-lows2`: shared `mayPressEnterOn`, `SnapEl.enter` and `SnapEl.action`, `directBoxOk`; benches `direct-search-needs-the-shared-enter-rule`, `a-search-box-of-another-form-on-the-site-is-typed-*`.** |
| B5 | `directRetry` is not cleared by a gate, a hint or `clearInFlight`. After a login gate it can type the search on the first page that has a search box. **Fixed (D-core3-lows).** | `engine/training.ts` `advance()` | PLAUSIBLE only; not seen in the bench. | Clear it on a gate, a hint and a run restart. |
| B5 | The TYPE step saved by the fallback keeps the page_sig of the wrong page it was typed on. **Fixed (D-core3-lows).** | `engine/training.ts` `settleAct` | Replay finds the box by role and label, so it still works. | Save the page_sig of the page the box was found on. |
| B5 | A sign-in wall on the same host and path passes the "landed" check. | `engine/training.ts` landed check | The saved TYPE is still the right step; the password field then opens the LOGIN gate. | Use the HTTP status once the extension sends it (needs an extension change). **Fixed on `lane/core3-lows2`: snapshot frame `status`; `statusNotLanded` (401/403/3xx, not 304); bench `a-403-main-document-is-not-landed`.** |
| B5 | The direct search needs the plan's next item to be "Search the <noun>", and the cache needs a plan item. | `engine/training.ts`, `engine/locator-cache.ts` | A run with no plan gets neither. | Key on the explorer's own search intent too. **Fixed on `lane/core3-lows2`: the explorer's own search TYPE goes direct; `SEARCH_INTENT` cache key only after a TYPE; benches `no-plan-run-still-*`.** |
| B5 | The N3 bench row (`a-direct-note-does-not-outlive-its-act`) is a guard row; it passes with and without the fix. | `bench/scenarios/core3-b5.bench.ts` | The stale case could not happen in the current code. | Keep it as a lock-in row. |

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

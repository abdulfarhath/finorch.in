# never-stuck

STATUS: done, review clean (lane/never-stuck, builds on lane/fix-allow-loop). Gate after the origin/main merge: typecheck,
eslint on changed files, extension build, unit tests (shared 89, ai-proxy 46, extension 272, web lib 308), every bench
file alone: 59 files, 665 tests, 0 failures. Owner order, 10 Dec 2026: "Fix the reason why such things
happen, not only Teams. It must not get stuck on the GST portal, MCA, or any other site." Decision row: D-never-stuck.

## The incident and its cause class

Run 01a25c98 ("text chandu priya hi on teams") sent 6,698 OPEN acts in 5 minutes. It saved no step, made no AI call and
posted no card, and the chat said "working on it". lane/fix-allow-loop fixed that one instance: the extension's
allow-list copy was old, and the refused OPEN went back into the rule flow and was sent again.

The class behind it has two halves:

1. **Split state.** The server and the extension each hold a copy of the same facts: the allow-list, the run's phase
   (paused / taken over / human step), gates, the run tab, the session. When the extension refuses an act because of an
   old copy, the server read the refusal as "the act did not run" and either retried at once or stopped quietly. It
   never refreshed the copy. One side was then stuck for good, and nobody told the owner.
2. **Unbounded paths.** Bounds lived in each path, mostly in the training loop's `advance()`. Every path that skips
   `advance()` could send acts with no bound: a refused OPEN's rule flow, a retry timer, a reconnect, an away poll, the
   replay's gate poll.

A third, quieter half is the **silent wait**. A run could be "running" with nothing scheduled: a refusal that only
cleared the act in flight, a reply that never came, a look that never answered. The chat then says "working on it"
for ever.

## The fix: general mechanisms, no word lists, no per-site code

### 1. One bound at the one place every act leaves (`apps/web/src/lib/ws/act-guard.ts`)

Every act, from training, replay, extract, approve or fill, and from any path, leaves through the gateway's
`sendToRun`. The guard checks each `do` there before it leaves:

| Bound | Value | Reset by |
|---|---|---|
| hard cap (non-WAIT acts) | 2000 | a saved step or an owner answer |
| life cap (non-WAIT acts) | 20,000 | an owner answer |
| the same act (op + target id + host/path; never a value or query) | 4 | progress |
| acts in a row with no progress | 16 | progress |
| looks (WAIT) in a row with no progress | 40 | progress |
| refusals in a row (every refusal counts as a try) | 8 | progress |
| looks while the run waits for the owner, paced or not (backstop) | 300 | progress / owner answer |
| paced looks (wait_ms ≥ 2 s) while running, on pages already seen | 300 (15 min at 3 s), card "I watched the page for 15 minutes…" | progress |
| watchdog: no frame, act or AI call while running | 3 min | any activity |
| watchdog: no progress while running | 8 min | progress |

**Progress** means one of three things:

- a page not seen since the last step or owner answer (a page that flips between a spinner and its form is not
  progress);
- a step saved;
- the owner's answer.

An AI call is activity, not progress. A look the loop declares an owner watch (`noteOwnerWatch`: prepare mode, where the
owner does every step and FINORCH only ticks them) is the owner's time and is never counted. Every other paced look is
bounded by the watch cap.

**A trip** does two things:

- It blocks every further act of the run: `sendToRun` returns false, as with no socket.
- It calls the run loop's trip handler once (`training.ts` and `loop.ts`). The handler drops the act in flight, which
  counts as a failed try, and posts a SETUP your_turn card. The card's lines name the last act and what blocked it,
  taken from the real refusal code and host (`NEVER_STUCK_TERMS` in `packages/shared/src/terms.ts`), for example:
  - "I tried "open the other site" 4 times and the extension kept refusing to open new.test."
  - "Nothing happened for 3 minutes: the FINORCH extension did not answer."
  - "The extension refused 8 actions in a row: the extension kept saying the run is paused."

  The second line says what to do: "press done to try again, or stop the run".

Only the owner's answer after that card lifts the block. Engine-internal status moves, such as free mode moving a run
waiting → running, do not.

**The status listener runs first.** The guard registers its own `onRunStatus` listener when it is imported, and the
run loops import it, so it hears every status move before them. Without this, review HIGH 1: replay's first act after
the owner's done was blocked and the run went silent.

**A stale "waiting" flag is checked.** A run the guard thinks is waiting, with no status event or real act for 3
minutes, has its status read again from the database (a read older than a status event that came meanwhile is
ignored). A move to running that came with no event can no longer blind the watchdog (review HIGH 3).
A real act also clears that flag.

### 2. Split state: the server's copy is the truth, and the extension is told

- **A new server frame, `state_changed {facts: ["allowlist" | "phase"], phase?: "running"}`.** It goes out on every
  move of the run to running, and after any refusal on a copy the server does not hold. The extension drops the named
  copy at once (`background.ts`). A pause or take over the owner pressed in the panel in the last 15 seconds wins over a
  crossing "running".
- **Refusals name the copy.** `open_not_allowed` carries `ver` (FNV-1a of the list copy, `factVersion`):
  - The server's list allows the host but `ver` differs: the copy is stale. The server sends a refresh and counts a try.
  - The server's list allows the host and `ver` is the same: the extension read the current list and still says no.
    The owner gets the card at once.
- **Repairing the extension's copy before refusing.** The extension now refreshes its own copy before it refuses:
  - The allow-list is re-read once (fix-allow-loop).
  - For the paused / taken over / human-step phase, the server checks its own state. Running, with no gate, no human
    step and no hold, means the copy is old. The server sends `state_changed`, counts a try and looks again after a
    growing pause. At 3 tries the owner gets a card. This is in both `training.ts` `onResult` and `loop.ts`
    `staleCopy`.
- **A stale gate.** A `gate` refusal with no gate open on the server sends `gate_closed`. Replay never closes a gate
  the extension has just announced (R4).

### 3. The paths found, and how each is now bounded

| Path | Before | Now |
|---|---|---|
| training `onResult` open_not_allowed → `ruleFlow` → OPEN (the incident) | unbounded | fix-allow-loop: tries + card; guard repeat cap; `ver` short cut |
| training `send()` past MAX_ACTS on a path that skips `advance()` | unbounded | fix-allow-loop cap in `send()`; guard hard cap |
| training held refusal (paused / taken over / human step) | cleared, nothing scheduled: silent | state_changed, counted try, backoff, card at 3 |
| training gate refusal with no server gate | counted try only | + `gate_closed`; backoff |
| training generic refusal retry (`NO_PAGE_RETRY_MS` fixed) | fixed 3 s | backoff 3 s → 10 s; guard caps |
| training `onOpen` drops the act in flight | not a try: a drop on every act looped until MAX_ACTS | a counted try |
| training `pollAway` (away tab, card up) | every 3 s for ever (3,518 looks in the bench) | backoff 3 s → 60 s; 300-look backstop |
| training lost reply (`REPLY_MS` then reconnect) | a 45 s cycle for ever | guard repeat / no-progress caps; watchdog |
| replay held refusal → "halt" | stopped quietly: silent | `staleCopy`: refresh, backoff, card at 3 |
| replay gate refusal → poll again in 3 s | for ever while the extension held a gate the server did not | `gate_closed` + card at 3; guard refusal cap |
| replay `poll` away → poll again | for ever | guard look cap; watchdog |
| replay gate step whose page is not up (`behind`) | a 3 s watch for ever, no card | OFF_PAGE_POLLS looks, then the gate is the owner's with its card |
| replay act sent while a look was in flight (an older epoch) | `stale_target`, a lost step (found by the ext-y bench once the fake extension cached like the real one) | never sent behind a pending look; a bounded `stale_target` retry (2 per step) |
| a reply that never comes (open socket, no answer) | replay: 45 s close → reconnect cycle; training: silent after the timer | watchdog "silent" card |
| extract / approve_click / secret_fill | own bounds (`max_pages`, the owner's press) | counted as activity; reviewed: no unbounded path |

### 4. Invariants (held for every row of the chaos bench, `never-stuck.bench.ts`)

- **N1** Acts are bounded: at most 60 `do` frames per run in the bench rows.
- **N2** No identical act (same op + target + address on the same page) is sent more than the repeat cap + 1 times.
- **N3** No silent wait: after the watchdog's time, the run has ended or waits for the owner. It is never "running"
  with nothing scheduled.
- **N4** Every hold has a card: a waiting run has a hold card in its chat (your_turn, error, field_review, missing_data
  or rule_confirm), and the rows that name a blocker check its words.

### 5. Bench fidelity (`apps/web/src/bench/harness/ext.ts`)

The fake extension now behaves like the real one in these ways:

- It caches the allow-list (fix-allow-loop).
- It obeys `state_changed`.
- Its refusals carry `ver`.
- It logs every `do` frame with a value-free key and its page.

It has these fault hooks:

| Hook | Fault |
|---|---|
| `dropOnDo` | the socket drops on an act |
| `muteDo` | an act is never answered |
| `ignorePhase` | an old build that never takes the server's phase |
| `restart()` | a worker restart, or with `{browser:true}` a browser restart that loses storage too |
| `beforeDo` | a fault injected at the n-th act |

`w.watchdog(ms)` runs the watchdog's sweep as if `ms` had gone by.

## Proofs and counts

**Chaos bench: 19 rows, all pass** (also under a loaded machine, with other bench files running beside it).

**Pre-fix proof.** The same bench file was run on fix-allow-loop's code, with this lane's `training.ts`, `loop.ts` and
`gateway.ts` reverted and the sweep turned off. These 6 rows fail:

| Row | Fails with |
|---|---|
| stale-paused-copy-learning | N3 silent "running" |
| stale-paused-copy-that-never-refreshes | N3 |
| stale-paused-copy-replay | N3 |
| reply-never-comes-learning | N3 |
| slow-page-never-answers-a-look-replay | N3 |
| portal-sends-the-tab-to-another-host | N1: 3,518 do frames |

Rows 14 to 16 then time out, because the endless away poll of the row before leaks into them.

**Review rows.** The two `owner-done-after-a-stop-goes-on-*` rows reproduce review HIGH 1. The reviewer's mutation
showed 3 → 3 frames before the fix and 3 → 7 after it.

**Rows that were already safe** are marked `(guard)` and kept as regressions:

- stale gate copy in replay
- drop on every click in learning
- drop on every act in replay
- worker and browser restart
- session timeout to a login page
- reloading page
- captcha page
- access revoked mid-run
- the incident row (fixed by fix-allow-loop)

**Unit tests.** `act-guard.test.ts` has 16 tests:

- each bound;
- the owner lift;
- an internal status bounce does not lift;
- the watchdog: silent, stalled, waiting and AI-in-flight runs;
- review HIGH 2 and HIGH 3, and MED 1;
- paced looks;
- no value in a key.

`ext-protocol.test.ts` adds a test for `factVersion` and the frames.

**Review.** A skeptical opus reviewer reviewed the diff:

| Round | Findings | Outcome |
|---|---|---|
| Round 1 | 3 HIGH, 2 MED, 6 LOW | every HIGH/MED fixed; 3 LOWs fixed (no-state handler, AI = activity only, trip handler failure); the others are noted below |
| Round 2 | 1 HIGH (paced looks unbounded), 3 LOW | all fixed: watch cap, gate-behind limit, recheck race, cap since last step |
| Round 3 | 2 MED (stale waiting flag + paced looks; prepare-mode false stop) | both fixed: owner watch, backstop, recheck clock |
| Round 4 | none: "clean" (both round-3 MEDs re-proved fixed; the origin/main merge adds no unbounded act path) | — |

Unchanged:

- Payment, OTP, captcha, DSC/EVC, gov Submit and sign-in stay the owner's (R4, R12, D-cc1, D-cc2).
- R2 and R3: the guard sees op, target id, host/path and the act's own reason, never a value.

**Found on the way (a pre-existing race):** replay built an act on an older snapshot while a look was in flight; the
extension answered `stale_target` and a list step was lost. It showed only once the fake extension cached its list like
the real one (`ext-y replay-walks-loop`). Now an act is never sent behind a pending look.

**LOWs left open:**

- The fake extension has no "taken_over" phase. Its refusal takes the same path as "paused".
- A 300-look backstop trip during an away wait adds no new card, because one is already up.
- A trip handler with no live run state (another process) releases the stop instead of posting a card from the
  database; the watchdog stops the run again later.
- The gate-behind hand-over can show a gate card about 15 s early while the owner is still on earlier pages.

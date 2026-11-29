# Orchesh: simplify brief for the builder

Date: 2026-11-30. Written for a builder that has not seen the earlier talks.
Read this file to the end before you change code.

## 1. The goal

The owner used the app and could not find their way. Their words: "very simple, very minimum
thing, very minimal buttons and very minimal text". Make the app this:

> One box to type an order. The saved tasks under it. Settings. Nothing else on screen.

The user types what they want. Orchesh does it in the user's tab, stops when it is the user's
turn, and saves the task. Next time, one click runs it.

This is a change to screens and words first. The engine (training loop, replay, resolver,
snapshot, value guard, extension protocol) works and stays.

## 2. What must not change

These rules win over everything in this brief.

```
+---------+--------------------------------------------------------------------------+
| Rule    | Meaning                                                                  |
+---------+--------------------------------------------------------------------------+
| R2 + R3 | The AI never sees or types a real value. It names `session.x`; code      |
|         | types it. Read page text with `safeText`, never `innerText`.             |
+---------+--------------------------------------------------------------------------+
| R4      | Login, captcha, OTP, Aadhaar, DSC, EVC, payment and final submit are     |
|         | always done by the user ("your turn").                                   |
+---------+--------------------------------------------------------------------------+
| Legal   | The site rule and terms check before a new site, and the government      |
|         | switch, stay. They can look simpler. They cannot be skipped.             |
+---------+--------------------------------------------------------------------------+
| R8      | A saved task is still signed (`approveAndSign`). The user just does not  |
|         | see the words "sign", "draft" or "version".                              |
+---------+--------------------------------------------------------------------------+
| B5      | Never cut: input validation, row-level security, audit rows,             |
|         | data-loss handling, accessibility.                                       |
+---------+--------------------------------------------------------------------------+
| B7      | No deploy, no push, no real portal, no real personal data, no paid call  |
|         | that the owner did not start.                                            |
+---------+--------------------------------------------------------------------------+
```

Where this brief and `CLAUDE.md` / `fix-kit/` disagree about screens, words or cards, this
brief wins (owner order, 2026-11-30). Log that as one row in `FIX_DECISIONS_TAKEN.md`.
Rule B3 ("no tests") is already off for this branch (D-113).

## 3. Repo facts

```
+----------------+-------------------------------------------------------------------+
| Thing          | Value                                                             |
+----------------+-------------------------------------------------------------------+
| Repo           | ~/Documents/orchesh/orchesh-build-kit                             |
| Stack          | pnpm 10 monorepo, TypeScript ESM, Node 22, Next.js 16 (apps/web), |
|                | Drizzle + Postgres 17 (Docker, port 5433), MV3 extension          |
|                | (apps/extension, esbuild), simulator (apps/simulator, port 4000)  |
| Run            | `pnpm dev` (web, port 3100), `pnpm sim`                           |
| Gate           | `pnpm typecheck && pnpm lint && pnpm test && pnpm build`          |
|                | Stop `pnpm dev` before `pnpm build`.                              |
| Tests          | `tsx --test`, node:test, files `*.test.ts` beside the code        |
| Words on screen| `packages/shared/src/terms.ts` (`TERMS`, `SHELL_TERMS`, ...)      |
| Menu           | `apps/web/src/components/shell/SideNav.tsx`                       |
| Chat actions   | `apps/web/src/app/(app)/chat/actions.ts`                          |
| Cards          | `apps/web/src/components/templates/` (registry, schemas,          |
|                | renderers), names in `packages/shared/src/enums.ts`               |
| Tell extension | `apps/web/src/lib/tell-extension.ts` (`startInExtension`)         |
| Tables         | `packages/db/src/schema.ts`                                       |
| Ledgers        | `FIX_DECISIONS_TAKEN.md` (next free id: D-122; D-115 and D-116    |
|                | are reserved), `SHORTCUTS.md` (next free row: 215)                |
| Branch now     | `loop/flowprint-port`. It has uncommitted bug fixes (D-118..121). |
|                | The owner commits them first. Then branch `simplify/ui` from it.  |
+----------------+-------------------------------------------------------------------+
```

Old name to new name. Table and column names do NOT change. Only what the user reads changes.

```
+------------------------------------+--------------------+--------------------------+
| Old word on screen                 | New word on screen | In code / DB             |
+------------------------------------+--------------------+--------------------------+
| soldier, skill, subagent           | task               | `subagents`, `skills`    |
| commander, command deck            | home               | `chats`, `messages`      |
| officer, agent                     | (not shown)        | `agents`                 |
| session                            | (not shown)        | `work_sessions`          |
| gate                               | your turn          | `gate_events`            |
| training, teach, demo              | learning           | run mode `training`      |
| replay, run, mission               | run                | `runs`                   |
| save and sign, draft, version      | save               | `skills.status`          |
| site rule                          | allowed site       | `rules`                  |
+------------------------------------+--------------------+--------------------------+
```

## 4. The target app: three views

```
 1 HOME  (path "/")                         2 WHILE IT WORKS  (same page)
+--------------------------------------+   +--------------------------------------+
| What do you want done?        [ Go ] |   | Step 2 of about 6: typing the search |
|                                      |   |                                      |
| Saved tasks                          |   | +----------------------------------+ |
|   Play a song on YouTube     [ Run ] |   | | Your turn                        | |
|   Search Wikipedia           [ Run ] |   | | Sign in on the site. I do not    | |
|   Renew LUT for a client     [ Run ] |   | | see what you type.               | |
+--------------------------------------+   | |            [ Done, go on ] [Stop]| |
                                           | +----------------------------------+ |
 3 SETTINGS  (path "/settings")            +--------------------------------------+
+--------------------------------------+
| API key                       active |    Menu: Home, Settings. Nothing else.
| Sites I allow                4 sites |    Each saved task has one small "History"
| This browser               connected |    link: old runs, files, usage, steps.
| Sign out                             |
+--------------------------------------+
```

The path for the user:

```
+------------+----------------------------------------------------------------------+
| First time | type order -> allow the site (new site only) -> Orchesh does the     |
|            | steps, stops at each "your turn" -> [Save]                           |
+------------+----------------------------------------------------------------------+
| Next time  | click [Run] on the saved task (or type the same order)               |
+------------+----------------------------------------------------------------------+
```

Target counts: screens 30 to 3, menu items 8 to 2, card kinds 17 to 8, buttons about 95 to
about 15. These are targets, not a contract. A safety control is never cut to hit a number.

## 5. What is wrong today (causes found in the code)

"Checked" means the code was read on 2026-11-30. "Reported" means a code-reading worker
reported it and you must confirm it before you rely on it.

```
+---+-----------------------------+---------------------------------------------+----------+
| # | What the owner saw          | Cause in code                               | State    |
+---+-----------------------------+---------------------------------------------+----------+
| 1 | "I cannot find the chat"    | `SideNav.tsx` NAV has home, runs, skills,   | Checked  |
|   |                             | files, usage, settings. No `/chat` link.    |          |
|   |                             | Home `/` and `/chat` are two pages.         |          |
+---+-----------------------------+---------------------------------------------+----------+
| 2 | "I see the old chats"       | `/chat` shows the newest `chats` row with   | Reported |
|   |                             | its last 100 messages (`chat/page.tsx`,     |          |
|   |                             | `lib/orchestrator-chat.ts`). "new session"  |          |
|   |                             | makes a `work_sessions` row, not a chat.    |          |
+---+-----------------------------+---------------------------------------------+----------+
| 3 | "Saved under some officer"  | `writeDraft` in `lib/engine/finish.ts`      | Checked  |
|   |                             | picks an officer by keyword match, or makes |          |
|   |                             | a new one, before the user clicks anything. |          |
+---+-----------------------------+---------------------------------------------+----------+
| 4 | "Random buttons to save"    | Card action `subagent_save` in              | Checked  |
|   |                             | `chat/actions.ts` only redirects to         |          |
|   |                             | `/skills/save/<id>`. The real save is       |          |
|   |                             | `saveSoldier` in `skills/save/              |          |
|   |                             | [draftSkillId]/actions.ts`.                 |          |
+---+-----------------------------+---------------------------------------------+----------+
| 5 | "The soldier does not run"  | `skills/[subagentId]/RunSoldierButton.tsx`  | Checked  |
|   |                             | does POST `/api/runs` then opens the run    |          |
|   |                             | page. It never calls `startInExtension`.    |          |
|   |                             | The run stays open, and `packages/db/src/   |          |
|   |                             | runs.ts` then refuses the next run of that  |          |
|   |                             | session ("already has a run in progress").  |          |
|   |                             | The working path is `startSoldierRun` in    |          |
|   |                             | `chat/actions.ts` (action `run_start`).     |          |
+---+-----------------------------+---------------------------------------------+----------+
| 6 | "Skills opens officers"     | `skills/page.tsx` lists officers.           | Reported |
+---+-----------------------------+---------------------------------------------+----------+
```

## 6. Work, in three stages

Each stage ends with a green gate, a commit, and a stop for the owner's review.
Do one item, run the gate, commit (`simplify 1.2: <what>`), then take the next item.

### Stage 1: make it work (small fixes, no data change)

```
+-----+--------------------------------------------------------------------------------+
| 1.1 | One Run path. The task's [Run] button uses the same server path as the chat    |
|     | (`startSoldierRun`) and then `startInExtension`. A run that the extension      |
|     | never picked up must not block the next run: end it (failed, with a reason)    |
|     | when a new start arrives, or after a time limit.                               |
|     | Test: a start with an open, never-started run of the same session succeeds.    |
+-----+--------------------------------------------------------------------------------+
| 1.2 | One Save. The [Save] button on the card saves and signs in that one click,     |
|     | with the name the card shows (the user can edit the name on the card). Reuse   |
|     | the body of `saveSoldier`. No redirect to a second page.                       |
|     | Test: `subagent_save` on a draft gives an approved skill and no redirect.      |
+-----+--------------------------------------------------------------------------------+
| 1.3 | Home is the chat. `/` shows the order box and the thread. `/chat` redirects to |
|     | `/`. The old dashboard content of `/` goes.                                    |
+-----+--------------------------------------------------------------------------------+
| 1.4 | Home shows the task in progress only: messages from the last order onward.     |
|     | Older messages are not loaded. (No delete. They stay in the table.)            |
+-----+--------------------------------------------------------------------------------+
```

### Stage 2: take things out (screens and words; engine untouched)

```
+-----+--------------------------------------------------------------------------------+
| 2.1 | Menu: Home and Settings only. Remove the "new session" button, the officers    |
|     | group and the "on mission" rail from `SideNav.tsx` / `ActivityPanel.tsx`.      |
+-----+--------------------------------------------------------------------------------+
| 2.2 | Saved tasks list under the order box: one flat list of the user's tasks that   |
|     | have an approved skill. Each row: name, [Run], a small "History" link.         |
|     | No officer name, no version, no status words.                                  |
+-----+--------------------------------------------------------------------------------+
| 2.3 | No officer choice anywhere. Remove the cards `agent_suggest`, `agent_create`,  |
|     | `subagent_pick` and the actions `open_officer`, `pick_another`,                |
|     | `agent_create` from what the user can reach. `writeDraft` keeps working        |
|     | (it still needs an `agent_id`); the user never sees which one.                 |
+-----+--------------------------------------------------------------------------------+
| 2.4 | No `teach` card. An order with no saved task starts learning at once, after    |
|     | the allowed-site check. "i will show you" and "upload a guide" leave the       |
|     | screen. Log this as a decision: it removes one click and one confirmation.     |
+-----+--------------------------------------------------------------------------------+
| 2.5 | Cards down to 8: `text`, `run_progress`, `your_turn`, `field_review`,          |
|     | `rule_confirm`, `missing_data`, `error`, `result`. The `result` card of a      |
|     | learning run carries the name field and [Save] (it takes over from             |
|     | `save_subagent`). `table`, `chart`, `compare`, `file_card` are not sent any    |
|     | more. Old rows with a removed card kind must not crash the page: render them   |
|     | as plain text or skip them. Change the AI prompt and schema so the model       |
|     | cannot pick a removed kind.                                                    |
+-----+--------------------------------------------------------------------------------+
| 2.6 | One live line. While a run works, show one line ("Step 2 of about 6: ...")     |
|     | that updates in place, not a new card per step. Same line in the side panel.   |
+-----+--------------------------------------------------------------------------------+
| 2.7 | Settings is one page: API key, Sites I allow, This browser, Sign out.          |
|     | `settings/rules`, `settings/devices/pair`, `settings/security` become sections |
|     | or links on that page.                                                         |
+-----+--------------------------------------------------------------------------------+
| 2.8 | History. One page per task, reached by the "History" link: its runs, files,    |
|     | usage, steps. The pages `/runs`, `/runs/[id]`, `/files`, `/usage` stay but     |
|     | are reached only from there.                                                   |
+-----+--------------------------------------------------------------------------------+
| 2.9 | Words. Change `packages/shared/src/terms.ts` to the table in section 3.        |
|     | After this, the words soldier, officer, commander, session, gate, sign, draft  |
|     | and version do not appear in any text the user reads (web and side panel).     |
|     | Test: a test that scans the terms file for the banned words.                   |
+-----+--------------------------------------------------------------------------------+
| 2.10| Unreachable pages: `/agents`, `/agents/[id]`, `/sessions`, `/sessions/new`,    |
|     | `/sessions/[id]`, `/teach`, `/teach/[id]`, `/skills/templates`,                |
|     | `/skills/save/[id]`, `/skills/[id]/change`, `/welcome`, `/after-login`.        |
|     | In this stage they redirect to `/`. Do not delete the files yet.               |
+-----+--------------------------------------------------------------------------------+
```

### Stage 3: clean inside (touches data; last, with a backup)

```
+-----+--------------------------------------------------------------------------------+
| 3.1 | Back up the local database first (`pg_dump`). Say where the file is.           |
+-----+--------------------------------------------------------------------------------+
| 3.2 | One hidden default group per user in place of officers. New tasks go there.    |
|     | Remove `suggestPlacement` and the keyword placement code.                      |
+-----+--------------------------------------------------------------------------------+
| 3.3 | One hidden default session per user, made on first use. Remove the session     |
|     | pages and actions. `session_values` and the vault stay.                        |
+-----+--------------------------------------------------------------------------------+
| 3.4 | One thread per order, so Home never has to cut an endless thread.              |
+-----+--------------------------------------------------------------------------------+
| 3.5 | Delete the pages from 2.10 and the code only they use (components, actions,    |
|     | terms, CSS). Move, do not `rm`, anything you did not create and are not sure   |
|     | about: put it in `~/Documents/_archive/` and list it.                          |
+-----+--------------------------------------------------------------------------------+
| 3.6 | Update `CLAUDE.md`, `docs/STATUS.md`, `docs/09-ui.md`, `docs/15-glossary.md`   |
|     | and `apps/extension/CONTRACT.md` to the new shape.                             |
+-----+--------------------------------------------------------------------------------+
```

## 7. How to work

1. Reuse first. Search for code that already does the thing before you write new code.
2. Smallest change that does the item. No new dependency without a decision row.
3. Test first where the item names a test: see it fail, then make it pass.
4. One item per commit. Stage only the files you changed.
5. A major choice that this brief did not make: one row in `FIX_DECISIONS_TAKEN.md`
   (decision, why, other options, how to undo).
6. A shortcut: a `// shortcut: <what> — upgrade: <how>` comment and a row in `SHORTCUTS.md`.
   When you remove code that holds a shortcut comment, remove its row too.
7. Keep every existing comment that you were not asked to change.
8. Screen text: plain words, short lines, lower case as the app uses now. No new jargon.
9. Keep keyboard use, focus order, labels and `aria-*` at least as good as today.

Stop and ask the owner when: an item needs a schema change before stage 3, a safety rule in
section 2 seems to block an item, the gate is red after two tries, or you need a secret.

## 8. Checks at the end of each stage

```
+-------+--------------------------------------------------------------------------------+
| All   | Gate green. `grep -c "// shortcut:"` in code equals the row count in           |
|       | `SHORTCUTS.md`. No push, no deploy.                                            |
+-------+--------------------------------------------------------------------------------+
| 1     | On the simulator: type a new order, allow the site, let it learn, click        |
|       | [Save] once. Then click [Run] on the task: the tab opens and the steps run.    |
|       | Start a second run right after: it is not refused.                             |
+-------+--------------------------------------------------------------------------------+
| 2     | The menu has 2 items. No banned word on any reachable screen. An order with a  |
|       | login still stops at "your turn". A new site still asks to be allowed. A       |
|       | missing value still asks with the `missing_data` card. A chat with old cards   |
|       | still opens.                                                                   |
+-------+--------------------------------------------------------------------------------+
| 3     | Tasks, runs and allowed sites from before the change are still there and       |
|       | still run. The backup file exists.                                             |
+-------+--------------------------------------------------------------------------------+
```

## 9. Known open points (not part of this work)

- Bug fixes D-118 to D-121 (rule card repeat, old-card pointer, click with no effect, chat
  words in a stuck run) are in the working tree. Only the first was proven in a browser.
- Why a YouTube search click did not search is not proven. It may need trusted events
  (`chrome.debugger`). Do not solve it here.
- The Flowprint port has Milestones 2 and 3 open (`loop/fix_plan.md`). Separate work.
- `pnpm evals` exits 1 on two old invalid case files. That was so before this work.

## 10. Where the design comes from

Products looked at: OpenAI Operator, Claude in Chrome, Perplexity Comet, Browser Use,
Bardeen, Zapier Agents, Manus. They share these habits, and this brief copies them: start
with one text box; keep saved tasks beside the box under one plain name; offer to save after
a good run; one pause state for the human; confirm only steps that cannot be undone; one
line of live progress; replay without the AI, and use the AI only to learn or repair.

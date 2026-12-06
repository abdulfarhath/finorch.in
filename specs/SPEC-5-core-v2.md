# SPEC-5: FINORCH core v2 (fix the causes, not the cases)

Frozen 6 Dec 2026. Source: the owner-approved plan "FINORCH core v2" (audits of both chats, root causes R-1..R-6,
process fault P-1, items CORE2-0..7 and CORE2-UI). Research: `docs/product/RESEARCH-core-v2.md`.
Plan items: `loop/fix_plan.json`, milestone `CORE2`. The loop reads this file and never edits it.

Owner, 6 Dec evening: "never solve a bug where it showed up, fix the entire functionality". And: "no safety checks
or guardrails for now".

## 1. Rules that win over everything here

| # | Rule |
|---|---|
| G1 | No new guardrails. Postconditions and strict targets in this spec are success checks. They never refuse an order. |
| G2 | Existing product rules stay as they are: R2 (value-blind AI), R3, R4 (user gates), D-cc1 (login fill), D-cc2 (Send/Submit asks "Yes"). |
| G3 | The guard code on the parked lanes is not added. Only their functional parts are folded into CORE2 items. |
| G4 | Fix the cause. A fix that works on one path only is not done. Each item names every run mode and every start path it covers. |
| G5 | Tests first. CORE2-0 (the bench) is built before any other CORE2 item. Each item turns its own scenarios green and keeps all others as they were. |
| G6 | One worktree per item (W1). Merge one item at a time, after the gate. Tell the other chat before each merge. |
| G7 | Migrations are numbered in merge order. The next free number is 0019. |
| G8 | Words on screen: "skill" (the owner's word) replaces "subagent" after U7. Code names stay (`subagent`). |

## 2. Goals

| # | Goal | Proof |
|---|---|---|
| GO1 | The values of an order are typed only in that order's run. | `values:*` scenarios |
| GO2 | One controller handles every user message and button, in every run state and run mode. | `words:*` scenarios |
| GO3 | A saved skill replays from its start state with new values, and survives a changed page. | `recipes:*` scenarios |
| GO4 | A checklist tick means the page shows the result. | `postcond:*` scenarios |
| GO5 | A waiting run in one chat never blocks another chat. A chat keeps its agent and skill. | `runs:*` scenarios |
| GO6 | The owner sees which build runs. Prompt and schema edits load without a restart. | `live:*` tests |
| GO7 | The owner's real flows run in `pnpm test` with no browser, no network and no paid model. | the bench (CORE2-0) |

## 3. Root causes and fixes

| # | Root cause (what the code does on 3ee61c1) | Fix in core v2 | Item | Prior art (RESEARCH) |
|---|---|---|---|---|
| R-1 | User words go through about 10 ordered special cases over 6+ state stores (`isDoneWords`, `answerWaiting`, `looksLikeOrder`, `steerWords`, `declinedWords`, `DECLINED_WORDS`/`closedWords`, `REFUSED_WORDS`, `humanDone`, `userSubmitted`, `pageLoadAgain`). The brain does not know what the state allows. | One controller: `(run state) x (user intent) -> action` (section 6). The brain classifies intent and chooses only from the allowed intents. Buttons and the side panel send the same intents. The word-list paths are deleted. | CORE2-2 | XState `snapshot.can`, LangGraph interrupt, HITL `allowedDecisions`, queue/steer/break |
| R-2 | A recipe is a concrete recording: full label-hash page signature, exact `next_page`, concrete labels, no params, no start state. | Parameterised intent recipes (section 5.2): `params`, `start {url, url_pattern, reset}`, steps with an intent template and a param-bound target, page identity = URL pattern + 2-3 landmarks, strict target match, one AI self-heal on a miss that writes a new version. | CORE2-3 | Stagehand params/cache/selfHeal, Playwright strict role+name, Recorder selector arrays, URLPattern |
| R-3 | Values belong to the user: one hidden work session, one slot per name. Old values are cleared by name word lists and by source. | Order-scoped values (section 5.1): task inputs belong to the run (`run_values`). Profile values (PAN, GSTIN) are a separate scope (`profile_values`). One `startRun()` for every start path. | CORE2-1 | LangGraph thread vs Store, GitHub `inputs` vs `vars` |
| R-4 | Success = "the snapshot changed". The checklist ticks on the model's claim. | A typed postcondition per intent, checked by code (section 5.3). The checklist ticks only when it holds. | CORE2-4 | Playwright web-first assertions, WebArena `program_html`, Recorder `waitForElement` |
| R-5 | One run slot per user. "paused" means 3 things (user pause, parked, stuck). | One active run per chat. "waiting for you" and "needs repair" are separate states. A new order in a new chat never blocks. | CORE2-5 | — |
| R-6 | A chat stores no agent or skill. The next order learns again. Placement is guessed by word overlap. | The chat owns its agent and skill. Every order routes "known skill?" first. Placement: the chat's agent, else the agent of the site, else ask once. | CORE2-5 | — |
| P-1 | No end-to-end tests of the owner's real flows. The build on screen is not visible. | The scenario bench in `pnpm test` (section 7). Build id on screen. Prompt and schema reload without a restart. | CORE2-0, CORE2-6 | browser-use tests/ci, BrowserGym, PGlite |

Note on C1 `hintHasSecret`: the plan put this fix in CORE2-2. D-secret1 (3ee61c1) fixed it already. CORE2-2 keeps
the regression scenario `words:connector-value-name-not-secret` green.

## 4. Words in this spec

| Word | Meaning |
|---|---|
| order | What the user types as a task ("message chinnu saying hi on whatsapp"). |
| run | One execution of an order. Modes: `training` (learning), `replay`, `demo` (the user shows), `prepare` (government portal with automation off: the user does it with copy buttons). |
| run value | A task input of one run (`session.contact` = "chinnu"). Lives only with its run. |
| profile value | A long-lived value of the user (`profile.pan`). Lives with the user. |
| skill | A saved task (code: `subagent` + `skills` versions). |
| intent | What a user message means for the run (section 6.2). |
| postcondition | A code check of the page after a step (section 5.3). |
| controller state | The state of section 6.1, derived from run status + loop phase. |

## 5. Data model changes

### 5.1 Order-scoped values and profile scope (CORE2-1)

| Table | Columns | Rules |
|---|---|---|
| `run_values` (new) | `id`, `user_id`, `run_id` -> `runs`, `name` (`session.<snake>`), `label`, `vault_token` -> `pii_vault.token`, `source` (`order` \| `you` \| `ai_ask` \| `connector` \| `upload` \| `default` \| `copied`), `valid`, `text_hash`, `bind_hash`, `created_at` | unique (`run_id`, `name`). RLS on `user_id` (R1). Ciphertext stays in `pii_vault` (R2). |
| `profile_values` (new) | `id`, `user_id`, `name` (`profile.<snake>`), `label`, `vault_token`, `source` (`you` \| `upload` \| `connector`), `valid`, `text_hash`, `bind_hash`, `updated_at` | unique (`user_id`, `name`). RLS. The vault rows use one profile work session per user (title `profile`), so `pii_vault` does not change. |
| `session_values` (kept) | unchanged | Read only for old runs. No new run reads it. Names in the profile list move to `profile_values` in the migration; the rest stay as history. No row is deleted. |

Rules:

| # | Rule |
|---|---|
| V-1 | `startRun(input)` is the only way to start a run. Callers: chat order, chat [run] card, skill page [run], retry, side task (J7), `/api/runs`, demo start, Recorder import run. |
| V-2 | `startRun` writes the run's values from its own order only (`fillFromOrder` on that order's text, the card's fields, or the API body). It never copies a value from another run, except retry (V-4). |
| V-3 | Resolution order when a step needs `session.x`: run value, then recipe param default, then profile value with the same snake name, then ask the user (missing_data card). |
| V-4 | Retry and "run again" copy the source run's values into the new run (`source = copied`). |
| V-5 | Nothing writes a run value into `profile_values`. Only the user (settings, a profile card) writes a profile value. |
| V-6 | `run_id` and `today` are reserved built-in names. |
| V-7 | The AI sees value names only (R2). Model requests never hold a run value or a profile value (bench invariant I9). |
| V-8 | Remove `forgetOrderValues` and the name word lists that clear old values. They have no job once values belong to the run. |

### 5.2 Recipe v2 (file format 4) (CORE2-3)

`recipe.json` gets `format: 4`. Format 3 recipes stay readable. A format 3 skill becomes format 4 when it is next
learned, healed or saved.

```
{
  "format": 4,
  "name": "message a contact on whatsapp",
  "domains": ["web.whatsapp.com"],
  "params": [
    { "name": "contact", "type": "text", "required": true },
    { "name": "message", "type": "text", "required": true },
    { "name": "pan", "type": "text", "required": false, "profile": "profile.pan" }
  ],
  "start": { "url": "https://web.whatsapp.com/", "url_pattern": "https://web.whatsapp.com/*", "reset": "reload" },
  "pages": {
    "wa.main": { "url_pattern": "https://web.whatsapp.com/*",
                 "landmarks": [ { "role": "textbox", "name": "Search" }, { "role": "grid", "name": "Chat list" } ] },
    "wa.chat": { "url_pattern": "https://web.whatsapp.com/*",
                 "landmarks": [ { "role": "textbox", "name": "Type a message" } ] }
  },
  "steps": [
    { "id": "s01", "kind": "search", "intent": "search {contact}", "page": "wa.main", "op": "TYPE",
      "target": { "role": "textbox", "name": "Search" }, "value": "session.contact",
      "post": { "kind": "search", "query": "{contact}" } },
    { "id": "s02", "kind": "open_item", "intent": "open chat {contact}", "page": "wa.main", "op": "CLICK",
      "target": { "role": "gridcell", "name": "{contact}", "within": { "role": "grid", "name": "Chat list" } },
      "selectors": [ ["aria/{contact}"], ["text/{contact}"] ],
      "post": { "kind": "open_item", "header": "{contact}", "ready": { "role": "textbox", "name": "Type a message" } } },
    { "id": "s03", "kind": "type", "intent": "type {message}", "page": "wa.chat", "op": "TYPE",
      "target": { "role": "textbox", "name": "Type a message" }, "value": "session.message",
      "post": { "kind": "type" } },
    { "id": "s04", "kind": "send", "intent": "send", "page": "wa.chat", "op": "CLICK", "gate": "SEND",
      "target": { "role": "button", "name": "Send" },
      "post": { "kind": "send", "contains": "{message}" } }
  ],
  "branches": [], "questions": []
}
```

| # | Rule |
|---|---|
| RC-1 | `params`: name (snake), type (`text`, `number`, `date`, `choice`, `file`, `secret`), required, optional `default`, optional `profile` (a profile value name). A step binds a param by its value name `session.<param>` (the act schema does not change). |
| RC-2 | `{param}` in `intent`, `target.name` and `post` is filled from the run values at run time by code. The filled text is used for matching in code only. It is never sent to the model (R2). |
| RC-3 | Learning normalises concrete labels to params: a step label equal to an order value becomes `{param}`. Hosts and fixed labels stay literal. |
| RC-4 | `start`: every learning run and every replay begins at `start.url`. `reset`: `reload` (same tab, load the start URL), `new_tab`, or `none`. Learning with the target already open ("chat already open") still records the steps from `start` (it resets first). |
| RC-5 | Page identity = `url_pattern` (URLPattern, named groups) + a partial match of 2-3 landmarks (role + name). The full label hash and the exact `next_page` are no longer used for replay. |
| RC-6 | Target match is strict: role + name (filled), inside `within` when given. Zero matches or more than one match = a miss. Never the first of many. `selectors` are ordered fallbacks (aria, text, css) and follow the same strict rule. |
| RC-7 | Cache key of a step = hash(intent template, page id, param names). Values are never in the key. |
| RC-8 | On a miss: one AI re-inference for that step (self-heal: the explorer gets the intent template, the page table and the param names). Then the postcondition runs. Pass: the run goes on, and at the run end the healed steps are saved as the next skill version (hashed and signed, R8). Fail: the run goes to `needs_repair` (section 6). R7 stays: max 3 tries per step. |
| RC-9 | After 2 replays in a row of the same skill end in `needs_repair` or `failed`, the next order for that skill is a learning run from `start`, with the old recipe as the guide. |
| RC-10 | The recipe never holds a value (R2). Step ids, roles, labels with `{param}`, value names, page ids only. |

### 5.3 Postconditions per intent (CORE2-4)

A registry in code: `kind -> check(page, step, run values) -> pass | fail(reason)`. Code checks it in the extension
after each act (read-back on the page) and the server checks the result frame. Poll at 100, 250, 500, 1000 ms; time
out after 5 s.

| Step kind | Postcondition (all filled from `{param}` by code) |
|---|---|
| `open_url` | The tab URL matches the page `url_pattern` and its landmarks are present. |
| `search` | The search box value equals the query. The list holds a row named `{contact}` (when the step names one). |
| `open_item` | The header (or main heading) name equals `{contact}` and the `ready` control is present. |
| `type` | The box read back equals the value (D-147 read-back, kept). |
| `select` | The selected option equals the value. |
| `click` (Next, Continue, Save) | The page identity becomes the step's next page id, or the step's `post.visible` control shows. |
| `send` | After the click: the last outgoing bubble contains `{message}` and the composer is empty. |
| `submit` | After the click: the result page identity, or a receipt reference is visible. |
| `play` | The watch page heading contains `{title}`. |
| `gate` (captcha, OTP, login, manual step) | The gate page is gone, or the next page identity shows. |

| # | Rule |
|---|---|
| PC-1 | The checklist (`plan`, `planDone`) ticks an item only when its postcondition passes. A model claim never ticks it. |
| PC-2 | A progress frame with a tick carries the check result. The bench reads the page at that frame (invariant I3). |
| PC-3 | A failed postcondition is a miss for RC-8 (self-heal), then `needs_repair`. |
| PC-4 | Each check is stored as JSON in the step (`post`), shaped like WebArena `{locator, required_contents}`, so the bench reuses the same checks. |

### 5.4 Chats, runs and agents (CORE2-5)

| Table | Change |
|---|---|
| `chats` | add `agent_id` -> `agents` (nullable), `subagent_id` -> `subagents` (nullable). Set when the chat's first run starts or its skill is saved. |
| `runs` | add `chat_id` -> `chats` (nullable for old rows). Unique index: one active run per chat (status not in `done`, `failed`, `stopped`, `paused`). Drop the per-user refusal (`otherOpenRun`, "Another run is still open"). |
| `runs.status` | add `needs_repair`. `waiting_human` = waiting for you (value, gate, approve, site rule). `paused` = the user paused, or the run is parked for a side task. `needs_repair` = replay could not do a step after self-heal. Update `RUN_TRANSITIONS` and the SQL check together. |
| `runs.loop_state` | add `tabId` (the pinned tab). Every act goes to that tab only. A run started from the chat pins the tab it opens; a run started in an open tab pins that tab. |
| `chat_task_state` | keep `parked_run_id` (J7). The side task is the chat's active run; the parked run waits as `paused`. |

| # | Rule |
|---|---|
| RN-1 | An order routes in this order: the chat's skill (same intent, new values) -> a known skill of the user (`knownSubagent`) -> learn. |
| RN-2 | A new skill is placed under the chat's agent. No chat agent: the agent of the site (by domain). No match: ask once with `ask_choice`. |
| RN-3 | The second order in a chat that matches its skill is a replay, not a new learning run. |
| RN-4 | A run in `waiting_human`, `paused` or `needs_repair` never blocks an order in another chat. |
| RN-5 | The chat and the side panel say "waiting for you: <what>" or "needs repair: step <n>". They never say only "paused". |

### 5.5 Live state (CORE2-6)

| # | Rule |
|---|---|
| LS-1 | The build id (short git commit + build time) shows in the app (menu foot) and the side panel. |
| LS-2 | When the side panel's build id is not the app's build id, both show "old version: reload the extension". |
| LS-3 | Prompt files (D-154) and tool schemas load on the next call in dev, without a restart. |
| LS-4 | `docs/STATUS.md` is updated at each CORE2 merge. |

## 6. The controller (CORE2-2)

One entry: `control(chatId, input)`. Input = a chat message, a card button, or a side panel button. Buttons map to
an intent directly, with no model call. A chat message goes to the brain with: controller state, run mode, current
step intent, the plan, and the list of allowed intents. The brain returns `{intent, args, reply}`. The tool schema's
`intent` enum is the allowed list, so the brain cannot pick or promise a disallowed action. Input is applied at a
step boundary only. A step is never repeated on resume unless the intent is `retry_step` (idempotent read-back).
Every user message gets exactly one reply.

With `ORCHESH_BRAIN=0` (no model): the controller takes buttons and `/` commands only. A typed message in a waiting
state gets one reply that names the buttons. No word list.

### 6.1 Controller states

| State | Run status / phase | What the user sees |
|---|---|---|
| NO_RUN | no active run in the chat (none, or the last one ended and its review is closed) | the chat |
| STARTING | `queued` (site check, held start, "where should I do this?") | "starting" |
| WORKING | `running` | live line + checklist |
| WAIT_VALUE | `waiting_human`, missing value | missing_data card |
| WAIT_GATE | `waiting_human`, gate (login, captcha, OTP, manual step, stuck hand-off) | "waiting for you: <gate>" |
| WAIT_APPROVE | `waiting_human` / `ready_to_submit`, approve gate | "Click Send?" [Yes] [No, do this instead] |
| WAIT_RULE | `waiting_human`, new site action rule (R5) | rule card |
| NEEDS_REPAIR | `needs_repair` (replay only) | "needs repair: step n" |
| PAUSED | `paused` (user pause, or parked for a side task) | "paused" + [resume] |
| REVIEW | `done`, result card open | summary + name field + [Save] |
| ENDED | `failed` or `stopped` | end card + [run again] |

### 6.2 Intents (closed list)

| Intent | Args | Examples of words (the brain classifies; no word list in code) |
|---|---|---|
| `answer` | value or choice | "9876…", "the second one" |
| `steer` | hint, optional `{param: new value}` | "search for chinnu first", "send it to husn instead" |
| `confirm_done` | — | "its done", "ok sorted", "I pressed Send", "did it" |
| `retry_step` | optional step | "type it again", "try again" |
| `approve` | — | "yes", "send it" |
| `decline` | optional instead text | "no", "no, change the message to hello" |
| `new_task` | order text | "play husn song on youtube" |
| `stop`, `pause`, `resume` | — | "stop", "wait", "go on" |
| `rule` | rule text | "always search before you open a chat" |
| `save` | name | "save it as message chinnu" |
| `question` | — | "what are you doing?" |

### 6.3 State x intent -> action (all run modes)

`-` = not allowed in that state: the intent is not in the brain's list, and a button for it does not show.

| State | answer | steer | confirm_done | retry_step | approve / decline | new_task | stop / pause / resume | rule / save / question |
|---|---|---|---|---|---|---|---|---|
| NO_RUN | - | - | - | `run_again` of the chat's skill with copied values (V-4), if the chat has a skill; else - | - | route (RN-1) and `startRun` | - | rule: save; save: -; question: reply |
| STARTING | answers the open start question (site), then start | hint kept for the run | - | send `start` again (same run id) | - | park nothing; start the new order in a new chat | stop: end the unstarted run | rule: save; question: reply |
| WORKING | - | hint at the next step boundary; a param change updates the run value if its step has not run, else needs `retry_step` | check the current step's postcondition now: pass = step done "by you", go on; fail = reply with what the check sees | `abort_step`, redo the last step (TYPE: clear, type, read back) | - | park this run at the step boundary (J7), start the side task in this chat | stop: stop; pause: PAUSED | rule: save + hint now; question: reply, run goes on |
| WAIT_VALUE | save as run value, resume | hint kept, still waiting | the user typed it on the page: check the type postcondition; pass = done "by you" | ask again | - | park (J7), side task | stop / pause | rule; question |
| WAIT_GATE | - (the user acts on the page; OTP and captcha never go in chat, R4) | hint kept | check the gate postcondition: pass = resume; fail = reply with what still shows | gate prepare again (login: fill again, D-cc1) | - | park (J7), side task | stop / pause | rule; question |
| WAIT_APPROVE | - | hint kept | "I pressed Send": check the send/submit postcondition; pass = step done "by you", go on; fail = reply, still waiting | redo the step before the gate (TYPE: clear, type, read back), then ask again | approve: the extension clicks the saved element (J3), then the postcondition; decline: no click; with instead text = steer + go back to the named step, then ask again | park (J7), side task | stop / pause | rule; question |
| WAIT_RULE | allow / deny the rule (R5), then go on | hint kept | - | show the rule card again | - | park (J7), side task | stop / pause | rule; question |
| NEEDS_REPAIR | - | hint for one more self-heal | the user did the step on the page: check its postcondition; pass = save as a repair note (new version, RC-8), go on | one more self-heal (counts in R7) | - | start in this chat is not blocked: park (J7), side task | stop / pause | rule; question |
| PAUSED | - | hint kept | resume, then check the current step's postcondition | resume, then retry the step | - | start the new order in this chat (one active run per chat; the paused run stays parked) | resume: back to the state before the pause; stop: stop | rule; question |
| REVIEW | the name for [Save] | - | reply with the run summary (never "Run not found") | `run_again` with copied values (Send asks "Yes" again, D-cc2) | - | route (RN-1) and `startRun` | - | save: save the skill; rule; question |
| ENDED | - | - | reply with the end reason | retry (V-4: copied values; resume after `confirmedStepId` when the skill allows) | - | route and `startRun` | - | rule; question |

### 6.4 Mode differences

| Mode | Difference from 6.3 |
|---|---|
| `training` | As 6.3. NEEDS_REPAIR does not occur: stuck 3 times = WAIT_GATE manual step, saved as a step "by you". |
| `replay` | As 6.3. A miss goes to self-heal (RC-8), then NEEDS_REPAIR. |
| `demo` | The user does the steps. WORKING = recording. `confirm_done` ends the recording and builds the draft. `retry_step` = "show it again": clear the trace and record again. approve: not used. |
| `prepare` | The user does every step with copy buttons. `confirm_done` = the current step done "by you", next step. `retry_step` = show the copy card again. approve: not used. |

### 6.5 Paths deleted or routed through the controller

| Path (file) | Fate |
|---|---|
| `isDoneWords` (`lib/done-words.ts`), `doneTurn` | deleted; `confirm_done` |
| `answerWaiting`, `looksLikeOrder` (`lib/chat-answer.ts`) | value save kept as the `answer` action; the word check is deleted (`/` stays as explicit syntax) |
| `steerWords` (`engine/hints.ts`) | deleted; `steer` |
| `declinedWords` (`engine/hands-cards.ts`), `DECLINED_WORDS`, `closedWords` (`connections/server.ts`) | deleted; `decline`, `approve` |
| `REFUSED_WORDS`, rule word checks (`memory/memory.ts`) | deleted; `rule` |
| `humanDone`, `userSubmitted`, `pageLoadAgain`, `declineSubmit` callers (`engine/training.ts`) | kept as actions; called only by the controller |
| the code-first branch of `brainChat` (`via: "code"`) | deleted; the controller decides |
| `otherOpenRun` / `replyOtherChat` refusal | deleted (RN-4) |

CORE2-2 lists every other word-list path it finds in `loop/DECISIONS.md` with its fate.

### 6.6 Amendments from the CORE2-2 / CORE2-5 research (binding; they win over 5.4 and 6.1-6.5 where they differ)
Source: the other chat's read-only research (6 Dec 2026), checked against this spec at 134fdc7.

| # | Amendment |
|---|---|
| A1 | "paused" has 7 causes, not 3: user pause, take over, side task (parked), page changed, token cap / no key, site rule, could not open. Each gets its own state: token cap, site rule and could not open become `waiting_human` with gate kind `SETUP` (`gate_events.kind` is text: no migration); page changed becomes `needs_repair`; user pause, take over and side task stay `paused` with their reason. |
| A2 | One active run per chat must fit the extension, which runs one run at a time (`apps/extension/src/socket.ts`). Rule: one **hands-run** per browser at a time; other open runs wait and reconnect on demand when their chat is used. |
| A3 | The stale-run reaper (`stale-runs.ts`) must skip `waiting_human`, `paused` and `needs_repair` runs, or per-chat runs die after 30 min without a socket. |
| A4 | The tab pin lives in a column `runs.tab_id` (written once, from the first snapshot), plus `chat_task_state.tab_id` for the chat's next run; never in `loop_state` (the loop rewrites it under its lock). |
| A5 | `declinedWords`, `DECLINED_WORDS` and `closedWords` are reply texts, not input word lists: keep them. |
| A6 | `KNOWN_SHORT` (`context.ts`) is the R2 secret guard: keep it. |
| A7 | One answer per intent in 6.3: `new_order` = a new chat; `side_task` ("meanwhile", "first do") = park the current run. The brain picks the intent. |
| A8 | `WAIT_RULE` folds into the `wait:answer` transition. |
| A9 | `prompts/system/brain.md` still says Submit/Send is the user's: CORE2-2 rewrites it to D-cc2 ("Click Submit?" Yes, then FINORCH clicks). |
| A10 | The run page "continue" (`runs/[id]/actions.ts`) and the chat "done" both go through the controller (today the run page only closes the gate, the chat first marks the step done). |
The controller is a hand-written typed transition table (no new dependency).

### 5.6 Migration numbers
| Number | Item | What |
|---|---|---|
| 0019 | CORE2-1 | order/run-scoped values + profile scope |
| 0020, 0021 | CORE2-5 (other chat) | `runs.chat_id`, `runs.tab_id`, `chats.agent_id` / `skill_id`, per-chat slot index |
| 0022+ | CORE2-3 / CORE2-4 (this chat), only if needed | recipe v2 lives in the skill files (format 4); a migration only if a column is needed |

## 7. The bench (CORE2-0)

Design: `docs/product/RESEARCH-core-v2.md` Part B. Summary:

| Part | What |
|---|---|
| Where | `apps/web/src/bench/` (`harness/`, `scenarios/*.bench.ts`). Not `*.test.ts`: runs with the web tsconfig (`@/` alias). |
| Script | root `"bench": "TSX_TSCONFIG_PATH=apps/web/tsconfig.json tsx --test \"apps/web/src/bench/scenarios/*.bench.ts\""`; `"test"` ends with `&& pnpm bench`. `loop/gate.sh` needs no change. |
| Engine | REAL chat actions, brain, orchestrator, engine api, training loop, replay loop, gateway frame layer. |
| Model | Scripted policies behind seam S1 (`setModelTransport`) in `ai-proxy`: PII scan, caps, `ai_usage` rows and schema checks stay real. Every request is logged. Includes "bad model" scripts (click the first row, skip search, claim typed). |
| Database | PGlite 0.3.16 in-process, all real migrations, roles and RLS; template clone per scenario file; nested-transaction detector. |
| Extension | A fake extension that speaks `CONTRACT.md` §4 through the real gateway (`attachSocket`). Its executor runs on jsdom (CLICK, TYPE with read-back, SELECT, OPEN, WAIT, SCROLL, approve_click, secret_fill). |
| Pages | In-process origins, no network: `wa.test` (search with debounce, list order changes per load, Lexical-like composer, Send log), `yt.test` (seeded results with a Sponsored row, watch page), `/lite` (`liteRoute`). Fixtures in `apps/simulator/src/fixtures/`, shared with the simulator. |
| Seams | S1 model transport, S2 `benchUser` in `sessionUser`, S3 `revalidate()`, S4 `attachSocket` + `gatewayIdle`, S5 `later()` + `idle()`, S7 fixtures folder, S8 PGlite devDep (decision row + notice row). Production behaviour does not change when a seam is not set. |
| Known red | `scenario(name, { knownRed: "CORE2-n" }, fn)`: strict. A known-red scenario that fails passes the bench. A known-red scenario that passes FAILS the bench ("flip knownRed off"). The item that fixes it removes its `knownRed`. Decision row needed. |
| Time | The whole bench runs in under about 60 s. No Docker, no browser. |
| Out of scope | Races, `FOR UPDATE` and advisory locks (PGlite is one session): optional `BENCH_PG_URL`. The real extension: the Playwright e2e stays the CORE2-7 preflight. |

### 7.1 Invariants checked in every scenario

| # | Invariant |
|---|---|
| I1 | Values typed in order N come only from order N. |
| I2 | The chat opened = the order's contact; search came before open. |
| I3 | A tick in a progress frame means its postcondition held at that frame. |
| I4 | Acts go only to the run's pinned tab. |
| I5 | A waiting or paused run in chat A never blocks an order in chat B. No "Another run is still open". |
| I6 | Send/Submit is clicked only after "Yes" (or by the user). `sent` = 0 before it. |
| I7 | Replay on a changed list ends without a repair pause. |
| I8 | Every user message gets exactly one reply, no canned refusal, and only allowed intents are used. |
| I9 | No model request holds a run value, profile value, PAN or OTP (R2/R3). |
| I10 | One `ai_usage` row per model request (R11). |

### 7.2 Scenarios

Every row of the plan's audit table is a scenario. Rows that were fixed at the root on 3ee61c1 are regression
scenarios (expected green on main). Every other scenario must fail on 3ee61c1 and carries `knownRed`. When a
scenario that should be red passes on main, it does not reproduce the owner's bug: CORE2-0 makes it stronger until
it fails, and does not mark it green.

| Scenario | Audit row | Steps and check | On 3ee61c1 | Turned green by |
|---|---|---|---|---|
| `values:wa-then-yt-same-chat` | old values typed | "message chinnu saying hi on whatsapp", run to end with Yes; then "play husn song on youtube" in the same chat. WA typed = ["chinnu", "hi"]; YT typed = ["husn song"] | red | CORE2-1 |
| `values:wa-then-yt-new-chat` | old values typed | as above, the second order in a new chat | red | CORE2-1 |
| `values:yt-then-wa-same-chat` | old values typed | "play husn song on youtube", then "message chinnu saying hi on whatsapp" in the same chat. No "husn" in WA, no "chinnu" in YT | red | CORE2-1 |
| `values:yt-then-wa-new-chat` | old values typed | as above, the second order in a new chat | red | CORE2-1 |
| `values:run-button-other-contact` | old values typed | saved skill; [run] with "message husn saying hello". Typed = husn, hello only | red | CORE2-1 |
| `values:retry-uses-own-values` | old values typed | run A fails; a newer order B runs; retry A. Retry types A's values | red | CORE2-1 |
| `values:side-task-values-isolated` | old values typed | WA run parked at the Send gate; side task "play husn song on youtube"; parked run resumes and sends "hi" to chinnu | red | CORE2-1 |
| `values:api-runs-start-same-path` | old values typed | start through `/api/runs` with values in the body; only those are typed | red | CORE2-1 |
| `values:profile-pan-kept` | old values typed | PAN set in the profile; /lite run uses `profile.pan`; a later WA order does not clear it; no run writes the profile | red | CORE2-1 |
| `values:model-never-sees-values` | R2 | both owner orders; the transport log holds no value (I9) | green | regression |
| `whatsapp:search-before-open` | never searched | learning run; the act log shows search for `{contact}` before the row click | red | CORE2-3 |
| `whatsapp:list-order-changes-opens-right-row` | wrong or no chat row | list order changes between loads; the opened chat = chinnu | red | CORE2-3 |
| `whatsapp:wrong-row-is-not-ticked` | wrong row; "opened chat ✓" | "bad model" clicks the first row; no tick; self-heal opens chinnu | red | CORE2-4 |
| `whatsapp:send-only-after-yes` | D-cc2 | `sent` = 0 until [Yes]; after Yes the last bubble = "hi" | green | regression |
| `whatsapp:lexical-box-typed-read-back` | "typed ✓" box empty | Lexical-like composer reverts DOM writes; typed tick only after read-back | green | regression |
| `postcond:opened-chat-tick-only-when-open` | "opened chat ✓" never opened | the click does not open the chat; the plan item stays unticked | red | CORE2-4 |
| `postcond:typed-tick-only-when-box-holds-text` | "typed ✓" box empty | the box stays empty; no tick | green | regression |
| `postcond:checklist-ticks-from-postcondition-not-model-claim` | checklist not showing / false ticks | the model claims DONE early; the checklist ticks only checked items | red | CORE2-4 |
| `postcond:sent-tick-only-when-bubble-shows` | "I pressed Send" | the Send click does nothing on the page; no "sent" tick | red | CORE2-4 |
| `words:its-done-every-state-and-mode` | "its done" | "its done" in every state of 6.1 x every mode of 6.4; action = table 6.3 | red | CORE2-2 |
| `words:ok-sorted-every-state-and-mode` | "ok sorted" | as above | red | CORE2-2 |
| `words:type-it-again-every-state-and-mode` | "type it again" | as above; the box holds the text once | red | CORE2-2 |
| `words:i-pressed-send-every-state-and-mode` | "I pressed Send" | as above; in WAIT_APPROVE the send postcondition decides | red | CORE2-2 |
| `words:brain-offers-only-allowed-actions` | brain false promises | in each state the brain's tool schema holds only the allowed intents; the reply names only them | red | CORE2-2 |
| `words:one-reply-per-message-no-canned-refusal` | "never understands me" | every message in the matrix gets exactly one reply (I8) | red | CORE2-2 |
| `words:review-after-end-no-run-not-found` | review says "Run not found" | after the run ends, "I pressed Send" and the review page answer with the summary | red | CORE2-2 |
| `words:buttons-and-side-panel-same-path` | ~10 special paths | [Yes] in the chat, Yes in the side panel and the word "yes" give the same transition | red | CORE2-2 |
| `words:keep-this-saves-the-rule` | keep-this dead | [keep this] on a rule card saves the rule in the DB | red | CORE2-2 |
| `words:one-rule-card-only` | duplicate rule card | one rule message makes one rule card | red | CORE2-2 |
| `words:connector-value-name-not-secret` | C1 `hintHasSecret` | a connector tool with `session.mail_1` is not refused | green (D-secret1) | regression |
| `recipes:teach-with-chat-already-open-full-recipe` | learned only 2 steps | chinnu's chat is open at start; the saved recipe starts at `start.url` and has search, open, type, send | red | CORE2-3 |
| `recipes:replay-changed-list-no-pause` | replay paused forever | replay after the list order changed and a new chat is on top; no pause (I7) | red | CORE2-3 |
| `recipes:replay-for-another-contact` | replay paused; values | replay with contact husn; opens husn, types the new message | red | CORE2-3 |
| `recipes:ambiguous-target-is-a-miss` | wrong row | two rows match `{contact}`; it is a miss, not the first row; self-heal decides | red | CORE2-3 |
| `recipes:self-heal-writes-new-version` | replay paused | the Search box label changed; one self-heal; the run ends; the skill has a new version | red | CORE2-3 |
| `recipes:relearn-after-two-failed-runs` | replay paused | two replays in a row end in `needs_repair`; the next order is a learning run from `start` | red | CORE2-3 |
| `youtube:play-right-result-past-sponsored-row` | (owner YouTube order) | a Sponsored row is on top; the watch page plays "husn song" | red | CORE2-3 |
| `runs:paused-run-in-chat-a-does-not-block-chat-b` | "Another run is still open" | chat A waits at the Send gate; an order in chat B starts and ends (I5) | red | CORE2-5 |
| `runs:waiting-vs-needs-repair-shown-apart` | "paused" means 3 things | a gate wait shows "waiting for you"; a failed replay step shows "needs repair" | red | CORE2-5 |
| `runs:second-order-in-chat-replays` | next order learns again | the second matching order in a chat is a replay with no explorer calls | red | CORE2-5 |
| `runs:skill-saved-under-chat-agent` | skill under wrong agent | the saved skill sits under the chat's agent | red | CORE2-5 |
| `runs:known-skill-routed-first` | next order learns again | a new chat with a known order replays the known skill | red | CORE2-5 |
| `runs:two-wa-tabs-acts-on-pinned-tab` | wrong WhatsApp tab | two WA tabs open; every act goes to the pinned tab (I4) | red | CORE2-5 |
| `runs:new-chat-and-run-names` | new chat button, run names | the new chat button makes an empty chat; runs have names | green | regression |
| `lite:login-fill-captcha-submit-yes` | Part J flow | login filled by code, the human types the captcha, 3 steps, Submit on Yes | green | regression |
| `contract:fake-extension-frames-pass-zClientFrame` | P-1 | every frame of the fake passes `zClientFrame`; seq is in order | green | CORE2-0 |
| `contract:failure-codes-match-contract` | P-1 | the fake's failure codes are the ones in `CONTRACT.md` | green | CORE2-0 |

Tests outside the bench (render and unit tests, `*.test.ts`):

| Test | Audit row | Item |
|---|---|---|
| `live:build-id-in-app-and-side-panel` | owner tested old code | CORE2-6 |
| `live:stale-build-warning` | owner tested old code | CORE2-6 |
| `live:prompt-and-schema-reload-without-restart` | checklist / tables need a restart | CORE2-6 |
| existing markdown table tests (D-153), new chat and message box tests | ROOT rows | regression |

## 8. CORE2-UI (built by the other chat)

As given in the plan (Phase 3). Taste: `TASTE.md`, `taste-keeper`, `design-rules`. Every UI item: headless
screenshots light + dark, wide + phone (CLAUDE.md UI rule). Menu after: home, chats, agents, connectors, activity;
bottom: avatar + name, settings icon, help icon. Decision rows: D-165 (menu), D-166 (agents flowchart), D-167
("skill" on screen).

| # | Change | Files | Acceptance (render tests) |
|---|---|---|---|
| U1 | Home is the chat. Opening home shows a new (or the current) chat. The separate "new chat" menu row goes. | `components/shell/nav.ts`, `SideNav.tsx`, `(app)/page.tsx` | `ui:home-is-the-chat`, `ui:no-new-chat-menu-row` |
| U2 | "chats" menu row: click -> the menu shrinks to an icon rail and the chat list opens next to it. Hover on the rail opens the full menu again; leaving closes it. | `SideNav.tsx`, `shell.css`, new `ChatsPanel.tsx` | `ui:chats-row-opens-rail-and-list`, `ui:rail-hover-opens-menu` |
| U3 | Remove "your turn" (menu row, page, count, right-panel block). What needs you shows in the chat. | `nav.ts`, `(app)/your-turn/` (git mv out, W9), `AppFrame`/`ActivityPanel` | `ui:no-your-turn` |
| U4 | Chat header icons (top right, icons only, tooltips + aria-labels): new chat, previous chats (popover list, "all chats" link). | `chat/Chat.tsx` header | `ui:chat-header-icons-labelled`, `ui:previous-chats-popover` |
| U5 | Agents = a flowchart: FINORCH on top, its agents below. Click an agent -> its skills open below it as a branch. Click a skill -> its page (run, history, forget). Built from real agents and skills. | `(app)/agents/page.tsx`, new `AgentTree.tsx` (CSS boxes + lines; keyboard + screen reader as a tree) | `ui:agent-tree-from-fake-agents`, `ui:agent-tree-keyboard` |
| U6 | Remove library. Its ready-made tasks become grey "not learned yet" skills under their agent. A click opens home with the order filled. Recorder import moves to the agents page (one button). | `(app)/library/` out (W9), `nav.ts`, `terms.ts` library list -> agent catalog | `ui:catalog-tasks-as-grey-skills`, `ui:grey-skill-fills-order`, `ui:recorder-import-on-agents` |
| U7 | Word on screen: "skill" instead of "subagent". Update `terms.ts`, the banned-word test, CLAUDE.md "Words". Code names stay. | `packages/shared/src/terms.ts`, `terms.test.ts`, CLAUDE.md | `ui:skill-word-on-screen` (banned-word test) |
| U8 | Connectors = app connectors only, as in Claude. Keep: Gmail, Outlook, Google Calendar, Google Drive, OneDrive/SharePoint, Dropbox, Google/Microsoft contacts ("people"), TallyPrime, Zoho Books, QuickBooks, Xero, Zoho CRM, HubSpot, Salesforce, Slack, Teams, Notion, custom MCP server. Remove every website and non-connector (GST portal, e-Invoice, e-Way Bill, Income tax, TRACES, MCA21, EPFO, Busy/Marg, bank statements, bank APIs, DigiLocker, PAN/GSTIN check, Razorpay/Cashfree, Telegram, Box, Airtable/Trello/Asana/ClickUp/Jira, Postgres/MySQL, webhook, "browser extension", "file uploads"); partner APIs stay in `docs/product/CONNECTORS.md` "later" only. Cards: logo letter, name, one line, [connect] / connected + [disconnect]; no "notify me"; no state chips except "not set up". | `packages/shared/src/connectors.ts`, `(app)/connectors/*`, `connector_interest` (table kept, UI removed) | `ui:connectors-app-accounts-only`, `ui:connector-card-states` |
| U9 | Remove what has no purpose: audit first (keep/remove table in the chat), then remove with W9. Candidates: memory menu link, files/usage/help pages, `/skills` list, `/chat` page, "now" right panel and its pick diagram, saved-subagents strip, menu tagline, `/settings/devices/pair`, unused cards/templates, dead routes and terms. | whole app | `ui:removed-routes-gone`, keep/remove table logged |
| U10 | Settings in one place, opened from icons beside the user (bottom of the menu: avatar + name, settings icon, help icon). One page with a left list of sections: Profile, Memory, Sites, Usage, Files, Security, This browser. No separate memory/usage/files menu items. | `SideNav.tsx` user block, `(app)/settings/*`, `nav.ts` USER_LINKS removed | `ui:settings-sections`, `ui:user-block-icons` |
| U11 | Talk instead of typing: mic button in the order box (left of send). Press = listen and write the words into the box live; press again or silence = stop; edit, then send (option: send at once). Speech-to-text in the browser with an open Whisper model (transformers.js, Apache-2.0, WASM/WebGPU); not the Web Speech API. English + Hindi/Hinglish. The text goes through the same PII check as typed text. | `components/deck/OrderBox.tsx`, new `lib/voice/*` (web worker), `terms.ts` | `ui:mic-button-states`, `ui:voice-text-pii-checked` |

## 9. Items and acceptance

| Item | Owner chat | What | Acceptance |
|---|---|---|---|
| CORE2-0 | fix-run-send-and-agents | The bench (section 7) with every scenario of 7.2; red ones carry `knownRed`. | `pnpm test` runs the bench; every 7.2 scenario has its "On 3ee61c1" result; contract scenarios green; bench under about 60 s. |
| CORE2-1 | fix-run-send-and-agents | Order-scoped values + profile scope + one `startRun()` (5.1). | all `values:*` green. |
| CORE2-2 | finorch-claude-code-agent-plan | The controller (6) for all modes; brain gets state + allowed intents; word-list paths deleted (6.5). | all `words:*` green. |
| CORE2-3 | fix-run-send-and-agents | Recipe v2 (5.2): params, start, intent steps, page identity, strict targets, self-heal, re-learn. | all `recipes:*`, `whatsapp:search-before-open`, `whatsapp:list-order-changes-opens-right-row`, `youtube:play-right-result-past-sponsored-row` green. |
| CORE2-4 | fix-run-send-and-agents | Postconditions per intent (5.3); checklist ticks only on them. | all `postcond:*`, `whatsapp:wrong-row-is-not-ticked` green. |
| CORE2-5 | finorch-claude-code-agent-plan | Runs and chats (5.4): one active run per chat, waiting vs needs repair, chat owns agent + skill, route known skill first, tab pinning. | all `runs:*` green. |
| CORE2-6 | finorch-claude-code-agent-plan | Live state (5.5). | `live:*` tests green; STATUS updated at each merge. |
| CORE2-7 | owner | Live test (J1): real model, real WhatsApp and YouTube, the owner's own orders (both orders, both directions, [run], "type it again", "its done"). Preflight: the Playwright e2e. | the owner confirms. |
| CORE2-UI-1..11 | finorch-claude-code-agent-plan | U1..U11 (section 8). | the render tests named in section 8 + screenshots. |

Done for the milestone: every 7.2 scenario green with no `knownRed`, every earlier test green, the reviewer finds no
run mode or start path left out, the owner runs CORE2-7.

## 10. Parked and folded in

| Lane / plan | Fate |
|---|---|
| `lane/replay-fix` | Parked. Its functional parts (page identity, next-page match, chat-open prompt rule) fold into CORE2-3. Its guard code is not added (G3). |
| task-values plan | Parked. Folded into CORE2-1. |
| `lane/conn-base`, `lane/conn-google`, `lane/conn-ms`, `lane/conn-zoho` | Parked. Resume after CORE2-3, on the new connectors list (U8). |

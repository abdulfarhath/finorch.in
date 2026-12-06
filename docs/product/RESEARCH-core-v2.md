# RESEARCH: FINORCH core v2 (R-1..R-4 and the CORE2-0 bench)

Checked 2026-12-06. Input to `specs/SPEC-5-core-v2.md`. Plan: the owner-approved "FINORCH core v2" plan (audits,
root causes R-1..R-6, P-1, items CORE2-0..7 and CORE2-UI).

Two reports, kept as they were written, with every link:
- Part A: prior art for R-1 (controller), R-2 (recipes), R-3 (values), R-4 (postconditions).
- Part B: the CORE2-0 bench (research and build plan).
- Part C: what we copy (W8: header note + `THIRD_PARTY_NOTICES.md` row) and what is ideas only.

Repo liveness came from `gh api repos/...`. Docs were fetched live. No code was edited for this research. The main
tree, the main branch and :3100 were not touched.

---

# Part A. Core v2: prior-art research for R-1..R-4

## A0. Frame
- **What:** one interaction controller (R-1), parameterised self-healing recipes (R-2), order-scoped values (R-3), and
  per-intent postconditions (R-4) for the FINORCH MV3 extension and web app.
- **Who:** the owner, giving orders such as "message chinnu ..." on live WhatsApp Web and YouTube.
- **Done:** the CORE2-0 bench scenarios fail on 310a956 and pass after CORE2-1/3/4. The chat
  `fix-run-send-and-agents` owns those items. The other chat (`finorch-claude-code-agent-plan`) owns CORE2-2 (the
  R-1 controller), so section R-1 is input for that chat.

## A1. Candidates: liveness, licence, cost

| Candidate | Stars | Last push | Open issues | Licence | Cost | Verdict |
|---|---|---|---|---|---|---|
| [browserbase/stagehand](https://github.com/browserbase/stagehand) | 26.3k | 2026-12-05 | 506 | MIT | Library free. Server cache needs Browserbase: Free 1 h, $20/100 h, $99/500 h ([pricing](https://www.browserbase.com/pricing)) | **COPY** ideas and code: `%var%` params, cache key, selfHeal |
| [langchain-ai/langgraphjs](https://github.com/langchain-ai/langgraphjs) | 3.4k | 2026-12-06 | 260 | MIT | Free. Hosted platform is paid (price not checked) | **COPY pattern** (interrupt/resume, decisions). Do not adopt the runtime |
| [langchain-ai/langgraph](https://github.com/langchain-ai/langgraph) | 45.9k | 2026-12-06 | 528 | MIT | Free | Reference |
| [langchain-ai/agent-inbox](https://github.com/langchain-ai/agent-inbox) | 1.1k | 2026-09-18 | 25 | MIT, **archived** | Free | Ideas only (dead). Its successor is HITL middleware |
| [statelyai/xstate](https://github.com/statelyai/xstate) | 30.6k | 2026-12-06 | 77 | MIT | Free | **ADOPT or COPY**: `snapshot.can(event)`, persisted snapshots |
| [microsoft/playwright](https://github.com/microsoft/playwright) | 101.9k | 2026-12-06 | 39 | Apache-2.0 | Free | **COPY**: role/name locators, aria-snapshot matching, expect poll intervals |
| [puppeteer/replay](https://github.com/puppeteer/replay) (Chrome DevTools Recorder format) | 1.4k | 2026-11-29 | 22 | Apache-2.0 | Free | **COPY** schema: selector arrays, `waitForElement`, `assertedEvents` |
| [browser-use/browser-use](https://github.com/browser-use/browser-use) | 122.9k | 2026-12-06 | 594 | MIT | Free (cloud is paid) | Reference: `add_new_task`, pause/resume |
| [browser-use/workflow-use](https://github.com/browser-use/workflow-use) | 4.3k | 2026-12-06 | 72 | **AGPL-3.0** | Free | **IDEAS ONLY**. The README says "very early development … don't recommend using this in production" |
| [Skyvern-AI/skyvern](https://github.com/Skyvern-AI/skyvern) | 23.6k | 2026-12-06 | 321 | **AGPL-3.0** | Cloud $29/mo or $149/mo, no free plan ([pricing](https://www.skyvern.com/pricing)) | **IDEAS ONLY** |
| [nanobrowser/nanobrowser](https://github.com/nanobrowser/nanobrowser) | 14.5k | 2026-12-04 | 67 | Apache-2.0 | Free | Reference: a TS Chrome extension that runs a browser-use-style agent |
| [cashew-labs/libretto](https://github.com/cashew-labs/libretto) (was saffron-health) | 913 | 2026-11-15 | 21 | MIT (licence file is in `packages/libretto`, per [HN](https://news.ycombinator.com/item?id=47780971)) | Free | Idea: the agent rewrites the script on failure |
| [healenium/healenium-web](https://github.com/healenium/healenium-web) | 202 | 2026-11-18 | 37 | Apache-2.0 | Free | Idea only (Selenium, Java) |
| [ServiceNow/BrowserGym](https://github.com/ServiceNow/BrowserGym) | 1.5k | 2026-11-18 | 60 | Apache-2.0 | Free | **COPY** eval-harness ideas |
| [web-arena-x/webarena](https://github.com/web-arena-x/webarena) | 1.7k | 2025-11-26 | 107 | Apache-2.0 | Free | **COPY** the evaluator schema (`program_html`). Repo is slow |
| [Farama-Foundation/miniwob-plusplus](https://github.com/Farama-Foundation/miniwob-plusplus) | 408 | 2026-11-21 | 3 | MIT | Free | Idea: small synthetic task pages. Maintenance mode |
| [wwebjs/whatsapp-web.js](https://github.com/wwebjs/whatsapp-web.js) | 23.0k | 2026-12-06 | 123 | Apache-2.0 | Free | Community evidence only. Do not use: it drives WA internals |
| [windmill-labs/windmill](https://github.com/windmill-labs/windmill) | 19.0k | 2026-12-06 | 860 | NOASSERTION (AGPL + proprietary) | Self-host free; cloud price not checked | Ideas only (R-3) |
| n8n, inngest, mastra, vercel/ai | — | active | — | NOASSERTION (custom/SUL) | — | Not used |

## A2. R-1: one interaction state machine (chat + run)

**What prior art does**
- **LangGraph `interrupt()`:** `interrupt(value)` pauses a node. A checkpointer saves the state per `thread_id`.
  `Command({resume})` resumes the run, and the node restarts from its beginning. Rules: side effects must be
  idempotent, do not catch the interrupt, payloads must be serializable, and resume order must stay consistent. An
  optional Zod `responseSchema` validates the resume value
  ([docs](https://docs.langchain.com/oss/javascript/langgraph/interrupts)).
- **LangChain HITL middleware:** each pause declares `allowedDecisions` ⊂ {`approve`, `edit`, `reject`, `respond`}.
  Payload shapes are `{type:"edit", editedAction:{name,args}}` and `{type:"reject", message}`
  ([docs](https://docs.langchain.com/oss/javascript/langchain/human-in-the-loop)). The older Agent Inbox schema has
  `allow_accept/edit/respond/ignore` per interrupt ([README](https://github.com/langchain-ai/agent-inbox)). This is
  the "allowed actions per state" idea, already in production use.
- **XState v5:** `snapshot.can(event)` is true only if a transition is enabled in the current state, and it runs the
  guards ([docs](https://stately.ai/docs/states)). Actors process one event at a time from a mailbox.
  `getPersistedSnapshot()` returns a snapshot that can restore the actor ([docs](https://stately.ai/docs/actors)).
  From these two calls you can build the list of allowed actions to give the brain.
- **Classifying a user message mid-run:** no library ships an LLM classifier for this. The common design has 3
  modes, and input is applied only at safe boundaries (between tool calls or steps):
  - `queue`: a new task, run after this one.
  - `steer`: a correction to the current task.
  - `break`: stop or replace.

  Sources: [OpenCode #32157](https://github.com/anomalyco/opencode/issues/32157), which lists "Actually use v2",
  "Wrong directory", and "That error is expected; continue" as steer examples, against "After this, also update
  README" as queue; [Kiro queue/steer](https://kiro.dev/docs/cli/chat/queue-steering/), where steer is the default;
  [Ably steer / cancel-and-reprompt / concurrent](https://ably.com/blog/ai-transport-mid-run-steering). browser-use
  exposes `add_new_task()`, `pause()` and `resume()`
  ([follow-up docs](https://docs.browser-use.com/open-source/examples/templates/follow-up-tasks.md)). Its cloud docs
  say to `stop` a running task before a follow-up ([streaming](https://docs.browser-use.com/cloud/agent/streaming)).

**What breaks:** in LangGraph a node re-runs on resume, so anything typed before the interrupt is typed again. This
is how a "type it again" bug happens.

## A3. R-2: parameterised, resilient recipes

- **Stagehand (MIT):**
  - Params: `act("type %email% into …", {variables})`.
  - Cache key: instruction + page content + options + URL. Tracking query params are filtered out. **Variable keys
    are in the key, values are not**, so alice and bob share one entry
    ([caching](https://docs.stagehand.dev/v3/best-practices/caching)).
  - Local `cacheDir` key for agents: instruction + start URL + options.
  - `selector` scopes the snapshot to a container, so changes outside it do not bust the cache.
  - v4 `selfHeal`: "If the recorded selector no longer resolves and `selfHeal` is on, Stagehand re-infers the action
    and retries once" ([act.mdx](https://github.com/browserbase/stagehand/blob/main/packages/docs/v4/basics/act.mdx)).
    `metadata.cache.status` is HIT, MISS or DISABLED.
  - Known weakness: cached XPaths break on a new wrapper div. Issue
    [#1555](https://github.com/browserbase/stagehand/issues/1555) asks for stable selectors.
- **workflow-use (AGPL, ideas only):**
  - `input_schema` holds `{name,type,required}`. Steps hold `value: '{search_term}'` and `default_value`.
  - Primary target is `target_text`, for example "Submit (in Personal Information)". `xpath`, `cssSelector` and
    `elementHash` are marked **LEGACY**. `selectorStrategies[]` is an ordered fallback list.
  - Each step has `expected_outcome` "used for AI verification"
    ([example](https://github.com/browser-use/workflow-use/blob/main/workflows/examples/workflows/basic/example_workflow_with_default.yaml),
    [schema](https://github.com/browser-use/workflow-use/blob/main/workflows/workflow_use/schema/views.py)).
  - The fallback is "currently really bad" (README). Open bug
    [#146](https://github.com/browser-use/workflow-use/issues/146): self-healing crashes.
- **Skyvern (AGPL, ideas only):** inputs are typed (string, credential, float, integer, boolean, file, json) with
  defaults. Blocks reference them as `{{ key }}`. Block outputs are `{{ label_output }}`. Built-ins include
  `workflow_run_id` and `current_date`. `sensitivity: redacted` is available
  ([docs](https://www.skyvern.com/docs/workflows/workflow-parameters)).
- **Chrome DevTools Recorder / puppeteer-replay (Apache):**
  - Each step stores `selectors: Selector[]`, where `Selector = string | string[]` holds alternatives
    ([Schema.ts](https://github.com/puppeteer/replay/blob/main/src/Schema.ts#L11)).
  - Recording priority: data-testid-like attributes, then ARIA, then CSS, then XPath and pierce
    ([reference](https://developer.chrome.com/docs/devtools/recorder/reference)).
  - `waitForElement {operator: >=|==|<=, count, visible, attributes, properties}` and `waitForExpression`.
    `assertedEvents` holds a single navigation `{url,title}`.
- **Playwright (Apache):**
  - Locator priority is `getByRole(name)`, then text/label, then testid, then CSS/XPath. Locators are **strict**: an
    action throws if more than one element matches. `first()`/`nth()` are discouraged because they "silently target
    the wrong element" ([locators](https://playwright.dev/docs/locators)). This matches the "clicked the wrong chat
    row" bug.
  - Use `filter({has, hasText})` and chain `within` a landmark.
  - `toMatchAriaSnapshot` is a YAML partial match (`contain` mode, regex names) on a region
    ([aria snapshots](https://playwright.dev/docs/aria-snapshots)). This is the landmark-based page identity.
- **Page identity by URL:** `URLPattern` with named groups is Baseline 2025 and available in workers
  ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/URLPattern)).

## A4. R-3: run-scoped values vs profile values

- **LangGraph:** the checkpointer is scoped to "a single thread" (per run). The Store is "long-term, cross-thread
  memory", read and written directly ([persistence](https://docs.langchain.com/oss/javascript/langgraph/persistence)).
- **GitHub Actions:** `inputs` belong to the triggered run. `vars` are repo/org/environment configuration
  ([contexts](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts)).
- **Windmill (ideas only):** inputs are per execution. Variables and resources persist and are passed **by
  reference** (`$var:path`, `$res:path`), resolved at run time with the job's permissions. Sensitive inputs become
  ephemeral secret variables ([docs](https://www.windmill.dev/docs/core_concepts/variables_and_secrets)).
- **Skyvern:** run inputs come from the run form and defaults. Credentials are a separate type fetched at run time
  and masked. `workflow_run_id` is a built-in name.
- **Shared rule:** task inputs never live in a user-level slot. Long-lived profile data lives in a separate store and
  is referenced by name.

## A5. R-4: per-intent postconditions

- **Playwright web-first assertions:** `toBeVisible`, `toHaveText`, `toContainText`, `toHaveValue`, `toHaveURL` and
  `toBeFocused` retry until pass or timeout (default 5 s). `expect.poll` uses intervals of 100, 250, 500 and 1000 ms
  ([assertions](https://playwright.dev/docs/test-assertions)).
- **WebArena evaluators (Apache):** `StringEvaluator` (exact_match, must_include, fuzzy_match), `URLEvaluator`
  (`url_note: GOLD in PRED`), and `HTMLContentEvaluator`. The last one uses
  `program_html: [{url, locator, required_contents:{exact_match|must_include}}]` and is checked by code after the run
  ([evaluators.py](https://github.com/web-arena-x/webarena/blob/main/evaluation_harness/evaluators.py)).
- **Chrome Recorder assertions:** `waitForElement` with count, attributes and properties, and an error after a
  timeout ([reference](https://developer.chrome.com/docs/devtools/recorder/reference)).
- **workflow-use:** `expected_outcome` per step, checked by the AI (weaker than a code check).
- **BrowserGym (Apache) and MiniWoB++ (MIT):** small synthetic pages with code-checked rewards. This is the model
  for the CORE2-0 bench simulators.

## A6. Community: what broke with recorded replays on live SPAs

Reddit and X could not be searched: the agent-reach `reddit` channel has no OpenCLI browser extension connected, and
`twitter` has no cookies. Hacker News (Algolia API), GitHub issues and the web were used instead.

1. **Self-heal cascades.** The workflow-use authors on [HN 44007065](https://news.ycombinator.com/item?id=44007065):
   "very easy to get off the rails if one step fails … if your assertions of if the fix was correct are off, then
   the next and next steps will also fail". They plan to **regenerate the whole flow** when it breaks, not patch one
   step. Their timing fix: wait until there is no network traffic. A summary of the thread reports that the most
   stable approach was to regenerate all steps after 2 consecutive failed runs.
2. **Synthetic typing is ignored by rich editors.**
   - WhatsApp's composer is a Lexical editor (`data-lexical-editor="true"`, per a Stack Overflow question in the
     [search results](https://backiee.wasmer.app/https_stackoverflow_com/questions/79602974/issue-with-injecting-text-into-whatsapp-web-input-via-javascript-extension)).
   - DOM fill and `execCommand('insertText')` update the DOM but not the editor state. The Send button stays
     disabled, or the message goes out empty
     ([dev.to](https://dev.to/ottoautomaton/your-ai-agent-typed-the-tweet-and-clicked-post-but-nothing-was-sent-heres-why-3gco)).
   - Fix: read the text back before sending, and confirm the message appears after sending: "a click alone doesn't
     prove it was sent". Root fix D-147 (read-back) matches this.
3. **Stale element refs and virtualized lists.** Snapshot refs "may no longer exist or may resolve to a different
   element" on replay
   ([MS forum](https://techcommunity.microsoft.com/discussions/communityquestions/looking-for-guidance-improving-playwright-mcp-runbook-replay-reliability/4542843)).
   A virtualized list re-renders rows
   ([dev.to](https://dev.to/vietnd96/record-and-playback-test-automation-is-not-enough-for-the-ai-era-1hnn)). This
   matches "clicked wrong or no chat row" and PAGE_CHANGED.
4. **WhatsApp Web updates break internal hooks.** In whatsapp-web.js
   [#5758](https://github.com/wwebjs/whatsapp-web.js/issues/5758), clients were "stuck at 99% loading" after a WA
   update on 28 Jan 2026 (36 comments). In an older script, `whatsplay`
   [#187 "Selectors changed"](https://github.com/whatsplay/whatsapp-play/issues/187). Lesson: target role, name and
   visible text only. Never target WA internals or hashed classes.
5. **Structural XPaths break on wrapper changes.** [Stagehand #1555](https://github.com/browserbase/stagehand/issues/1555).
6. **Agent-written scripts with repair on failure work in practice.** Libretto on
   [HN 47780971](https://news.ycombinator.com/item?id=47780971): "maintenance of the code is on the agent and the code
   is purely an optimization". Donobu reached the same "fallback to agent on break" pattern
   ([HN thread](https://news.ycombinator.com/item?id=44007065)).
7. **Bound the repair loop.** One 2026 paper warns of non-convergence without explicit bounds
   ([alphaxiv 2605.01471](https://www.alphaxiv.org/abs/2605.01471.md)).
8. **ToS note.** WhatsApp restricts automation. FINORCH drives the user's own browser through the extension; this is
   not legal advice.

## A7. Recommended design (3-5 lines each)

**R-1 (for the other chat, CORE2-2)**
- Use one XState v5 machine (MIT) per run as an actor. Persist it with `getPersistedSnapshot()` in the run row.
  Every input goes through `actor.send`: chat words, buttons and the side panel.
- Build `allowedEvents` by checking each candidate with `snapshot.can`, then give that list to the brain.
- The brain returns `{intent: answer|steer|confirm_done|retry_step|new_task|control(stop|pause|resume), args}`
  through a schema whose `intent` enum is the allowed list. The brain cannot promise an action that is not allowed.
- Apply input only at step boundaries. `new_task` queues or opens a new chat; it never mutates the run.
- Keep LangGraph's rule: no side effect is repeated on resume, so steps are idempotent with a read-back.

**R-2 (CORE2-3)**
- Recipe = `{params: [{name,type,required,default}], start: {url, urlPattern, reset}, steps: [{intent: "open chat
  {contact}", target: {role, name: "{contact}", within: landmark}, selectors: [aria, text, css] /* Recorder-style
  fallbacks */, post: <R-4 id>}], version}`.
- Page identity = `URLPattern` match plus a partial aria-snapshot match of 2-3 landmarks (search box, chat list,
  composer). Do not use a full label hash.
- Cache key = hash(intent template, page id, param **names**), as in Stagehand. Resolve targets with strict
  role/name; more than one match is a miss, never `first()`.
- On a miss, run one AI re-inference (selfHeal), check the postcondition, and save a new recipe version. After 2
  consecutive failed runs, re-learn the whole recipe from `start`.

**R-3 (CORE2-1)**
- `run_values(run_id, name, value, source)` is the only place task inputs live. It works like the LangGraph thread
  state or GitHub `inputs`, and every entry path goes through one `startRun()`.
- `profile_values(user_id, name)` (PAN, GSTIN) is a separate store, like LangGraph Store or GitHub `vars`. Recipes
  reference it by name only (`{profile.pan}`, like Windmill `$var:`).
- Resolution order: run value, then recipe default, then profile value, then ask the user. Nothing writes run
  values back to the profile.
- Built-ins (`run_id`, `today`) are reserved names, as in Skyvern.

**R-4 (CORE2-4)**
- Build a typed registry of postconditions per intent, checked by code: `open_chat` = header has name `{contact}`
  and composer visible; `search` = box value equals query and the list contains `{contact}`; `type` = composer text
  read back equals value; `send` = last outgoing bubble contains value and composer is empty.
- Poll at 100/250/500/1000 ms, with a 5 s timeout (Playwright defaults).
- The checklist ticks only when the postcondition passes. The model's claim never ticks it. A failure goes to R-2
  self-heal, then to "needs repair".
- Store each check as WebArena-style `{locator, required_contents}` JSON so the CORE2-0 bench reuses the same checks.

---

# Part B. CORE2-0 bench: research and build plan (research-first)

## B0. Frame
- **What:** a deterministic end-to-end bench inside `pnpm test`. It runs the REAL server engine (chat actions, brain,
  training, replay loop, gateway frame layer) against a fake extension. The fake extension acts on jsdom fixture
  pages. A scripted model, no network, no paid model.
- **Who uses it:** both chats as the gate for every CORE2 item. The owner's audit rows are its scenarios.
- **Done:** every audit row is a scenario. On main, each one is red, recorded as strict "known-red". Each CORE2 item
  turns its own scenarios green. The whole bench runs in under about 60 s with no Docker and no browser.

Repo state when checked: branch `loop/finorch-m11`. HEAD had moved to `3ee61c1` ("D-secret1: value names are not
secrets", the other chat's C1 fix). `git status` was clean.

## B1. What the repo already has (local evidence)

| Piece | File | Reuse? |
|---|---|---|
| WhatsApp-like list (click handler on the inner gridcell only, `#sent` counter) | `apps/simulator/src/fixtures.ts` `chatFixture()` | extend: add search, a list that changes, a Lexical-like box |
| Gmail compose fixture | `fixtures.ts` `mailFixture()` | keep |
| /lite GST-like flow, callable in-process | `apps/simulator/src/lite.ts` `liteRoute(s, path, post, body)` (exported, state in a WeakMap per session) | adopt as an in-process origin |
| jsdom + real `@orchesh/snapshot` on fixture HTML | `apps/simulator/src/bench/reach.ts` | adopt the pattern for the fake tab snapshot |
| Real-browser e2e (Playwright, real extension, real DB, real app) | `apps/simulator/src/e2e/{lib,order,run}.ts` | keep outside `pnpm test` (CORE2-7 preflight). No Playwright browsers in `~/.cache/ms-playwright` |
| Fake model at the brain level | `apps/web/src/lib/brain/brain.test.ts` (`Think` injection via `ChatDeps`) | idea only: `actions.ts` passes `modelThink`, so the seam must sit lower |
| pg-proxy fake DB | `packages/db/src/*.test.ts` (10 files) | unit RLS tests only. See B3 |
| Model call | `packages/ai-proxy/src/call.ts` `send()` → `client.messages.create(params)`; key from the DB vault | seam here |
| Socket layer | `apps/web/src/lib/ws/gateway.ts` `attach()` (internal), `receive()` (zod + seq), `startFrame()`; state on `globalThis.orcheshWs` | seam: export attach |
| DB pools | `apps/web/src/lib/db.ts` pools on `globalThis.orcheshPools` keyed by env | existing seam |

Facts checked by running code (scratchpad only):
- **tsx resolves the `@/` alias only with the web tsconfig.** From the repo root, the chat actions import fails with
  `Cannot find package '@/components'`. With `TSX_TSCONFIG_PATH=apps/web/tsconfig.json` (or `--tsconfig`) all 5
  exports load. So bench files must not match the root `*.test.ts` glob.
- **`revalidatePath` throws outside a request.** The error is
  `Invariant: static generation store missing in revalidatePath("/")`. `chat/actions.ts` has 6 calls.
- **`withRequestUser` → `sessionUser` → `headers()`** needs a Next request, so it needs a seam.
- **jsdom 29.1.1 cannot run the real content-script executor.** These are missing: `isContentEditable`,
  `document.execCommand`, `DataTransfer`, `ClipboardEvent`, `elementFromPoint`, `innerText`, and layout
  (`getBoundingClientRect` is all 0). These work: `InputEvent`, `PointerEvent` and `beforeinput`. `execute.ts` and
  `snapshot.ts` `onScreen` depend on the missing parts. So the bench needs its own executor.
- **PGlite 0.3.16 (copy found in the npx cache) runs all 19 real migrations.** That is 0000 to 0018, 40 tables,
  roles, plpgsql and SECURITY DEFINER. RLS is enforced: as `orchesh_app` with `app.user_id = A`, a query sees 1 of 2
  users. `pg_try_advisory_lock` works. Timings: boot 0.85 s, migrate 0.56 s, clone of a migrated template
  (`dumpDataDir` + `loadDataDir`) 0.31 s.
- **PGlite trap:** a query outside a transaction, awaited inside an open transaction, deadlocks (the test timed
  out). Two separate transactions in parallel are fine (serialised). The engine opens its own `withUser` in
  `training.ts:139,170`, `loop.ts:171,733,896`, `task-end.ts:51` and `brain/events.ts:27`. The DB adapter must detect
  this pattern and fail with a clear message.
- Anthropic SDK 1.8.0 has `ClientOptions.fetch` (`client.d.ts:119`). It is an alternative seam, but the key comes
  from the vault, so a transport seam is simpler.

## B2. Prior art

| Project | What it does for tests | Alive / licence | Verdict | Steal |
|---|---|---|---|---|
| browser-use `tests/ci` ([conftest.py](https://github.com/browser-use/browser-use/blob/main/tests/ci/conftest.py), [test_agent.py](https://github.com/browser-use/browser-use/blob/main/tests/ci/test_agent.py)) | `script()` = a FunctionModel that plays tool calls in order and returns `seen` (every request). Pages from a local `serve()` on 127.0.0.1:0 or `data:` URLs. Real headless Chrome | active, MIT | build (Python) | scripted turns plus a `seen` log of every model input |
| Vercel AI SDK [testing](https://ai-sdk.dev/docs/ai-sdk-core/testing) | `MockLanguageModelV4` returns tool calls; `mockValues` | active, Apache-2.0 | idea | a mock at the provider layer, so the real call path (validation, usage) still runs |
| Stagehand [caching](https://docs.stagehand.dev/v3/best-practices/caching) | `cacheDir` replays actions with 0 LLM calls and falls back to inference on a miss; a "replay test" with its own cache dir | active, MIT | idea (CORE2-3) | scenario "replay with cache, then self-heal on a changed page" |
| [BrowserGym](https://github.com/ServiceNow/BrowserGym) | gym `reset/step`; custom tasks subclass `AbstractBrowserTask` | active | idea | Task = `setup(world)`, `goal`, `validate(world)` |
| [MiniWoB++](https://github.com/Farama-Foundation/miniwob-plusplus) | small synthetic pages, Selenium; "maintenance mode" | maintenance only | idea | tiny seeded pages that differ per episode |
| [WebArena](https://github.com/web-arena-x/webarena) | real self-hosted sites in Docker, reset between tasks, program checks | heavy | no | check end state by program, not by text |
| [PGlite](https://github.com/electric-sql/pglite) + [drizzle-orm/pglite](https://orm.drizzle.team/docs/connect-pglite) | Postgres compiled to WASM, in-process, in-memory; drizzle driver present in repo (`drizzle-orm@0.45.4/pglite`) | active, Apache-2.0 / PostgreSQL | **adopt** (devDep) | real SQL, real migrations, real RLS, no Docker |
| [jsdom](https://github.com/jsdom/jsdom#unimplemented-parts-of-the-web-platform) | no layout (zeros), no navigation (`location.href =` does nothing) | already a dep | adopt with a fake browser around it | handle navigation and form submit in-process |

Cost: all free and open source. No hosting cost was found.

## B3. DB decision

| Option | Realism | CI without Docker | Cost to build | Verdict |
|---|---|---|---|---|
| pg-proxy fake | low: the bench path makes about 70 drizzle calls (training, loop, chat actions, sessions, step-saver, finish), RLS, plpgsql | yes | a SQL engine in a fake | unit tests only |
| Throwaway schema or DB on Docker Postgres | highest (real concurrency, locks between sessions) | **no** | low | optional: `BENCH_PG_URL` (local, `CREATE DATABASE … TEMPLATE`) for weekly checks of races |
| **PGlite in-process** | real Postgres 17 SQL, all migrations, roles, RLS proven above | yes | small adapter | **default** |

PGlite adapter (`bench/harness/db.ts`):
- Migrate once per process, then `dumpDataDir` as the template. Clone per scenario file (0.3 s), or use one DB with a
  new user per scenario (RLS isolates).
- Two role views over one instance: `app.transaction(fn)` starts with `SET LOCAL ROLE orchesh_app`; the jobs view
  uses `orchesh_jobs`. Put both into `globalThis.orcheshPools`.
- A nested-transaction detector: AsyncLocalStorage marks "inside tx". A query from outside while a tx is open in the
  same async chain throws `nested transaction would deadlock (PGlite single session): <stack>`.
- Limitation: there is one session, so the bench cannot catch races, `FOR UPDATE` contention (9 sites) or the
  advisory-lock path. Those need `BENCH_PG_URL` or the Playwright e2e.

## B4. Architecture

```
 scenario (*.bench.ts)
   │ human.say("message chinnu saying hi on whatsapp")  human.click(card "Yes")  human.continueGate()
   ▼
 chat driver ──► REAL apps/web/src/app/(app)/chat/actions.ts (giveOrder / runAction / newChat)
                   │ benchUser (ALS seam)  revalidate() seam
                   ▼
            REAL brain / orchestrator / engine/api / training.ts / loop.ts
                   │ call() ──► ai-proxy ──► [MODEL TRANSPORT SEAM] ──► scripted model
                   │                              (records every request; R2 scan)
                   │ sendToRun ◄─► gateway.receive/startFrame (REAL) ◄─► attachSocket(fakeWs)
                   ▼                                                        │
            PGlite (real migrations + RLS)                         fake extension (ext.ts)
                                                                   start/do/gate/stuck/approve_click/
                                                                   secret_fill/abort_step/progress
                                                                            │
                                                                   fake browser: tabs → JSDOM per load
                                                                   in-process origins (no network):
                                                                   wa.test · yt.test · lite (liteRoute)
                                                                            │
                                                                   world state: sent log, typed log,
                                                                   opened chat, list order per load
```

## B5. File layout

```
apps/web/src/bench/                      not *.test.ts: runs under the web tsconfig (@/ alias); type-checked with src/**
  harness/
    env.ts            fixed test env: KEY_PROVIDER=local, LOCAL_MASTER_KEY, RUN_JWT_SECRET, EXTENSION_ORIGIN,
                      MODEL_SMALL/LARGE=bench, ORCHESH_BRAIN=1, NODE_ENV=test. Never reads .env
    db.ts             PGlite boot, migrations, template clone, app/jobs role views, nested-tx detector, seed
                      (user, device, agents, allowed rules for wa.test / yt.test / lite)
    model.ts          setModelTransport(): routes by purpose (route/explore/tidy/chat/summary/repair/legality)
                      to policies; logs {purpose, system, messages, tools}; a fake usage for ai_usage rows
    explorer-policy.ts  DSL resolved against the SAME table text the model sees (explorerTable):
                      open(url) · type("Search", "session.contact") · click(row("{contact}")) · gate("SUBMIT") · done()
                      plus "bad model" scripts (click the first row, skip search, claim typed) to reproduce audit bugs
    brain-policy.ts   chat purpose: words → tool call; gets allowed actions when CORE2-2 lands
    browser.ts        tabs, history, navigation by an in-process router (a[href] clicks, form submit → FormData → POST)
    exec.ts           act executor on jsdom: CLICK (pointer events on the deepest element; reuses clickWays/pageReacted
                      from apps/extension/src/page/click-check.ts), TYPE (input value + input/change; contenteditable
                      via beforeinput insertText, then read-back), SELECT, OPEN, WAIT, SCROLL; result.check per CONTRACT §5.2;
                      approve_click / secret_fill through hands.ts approveTargetIn / secretBoxIn
    ext.ts            fake extension: protocol per CONTRACT §4 (seq, outbox, start→open tab→snapshot,
                      do→result+snapshot, gate/stuck panel state); snapshot = @orchesh/snapshot fromDom with jsdom predicates;
                      logs each progress frame WITH the page state at that moment
    human.ts          scripted user: chat words, card buttons, captcha typing, "i did it, continue", manual_step
    world.ts          one scenario world: db + model + browser + ext + chat; idle() waits for every pending handler and later-job
    invariants.ts     I1..I10 (below)
    scenario.ts       scenario(name, { knownRed?: "CORE2-n" }, fn): strict xfail; a known-red scenario that passes FAILS
                      ("flip knownRed off"), so main stays green while red rows are recorded
  scenarios/
    values.bench.ts   chinnu ↔ husn song both directions; via chat, [run], retry, side task; PAN kept (CORE2-1)
    whatsapp.bench.ts search before open; list order changes; wrong tab; "opened chat ✓" only if open; typed read-back; Send needs Yes
    words.bench.ts    "its done" / "ok sorted" / "type it again" / "I pressed Send" × run state × mode (CORE2-2)
    recipes.bench.ts  teach with chat already open → full recipe; replay on a changed list → no pause; replay for another contact (CORE2-3)
    postcond.bench.ts checklist ticks only on the postcondition (CORE2-4)
    runs.bench.ts     paused run in chat A does not block chat B; second order replays; right agent; tab pinned (CORE2-5)
    lite.bench.ts     login fill + human captcha, 3 steps, Submit "Yes"
    youtube.bench.ts  search + play the right result with a sponsored row on top
    contract.bench.ts the fake extension's frames pass zClientFrame; seq; failure codes; a guard so the fake does not drift from CONTRACT.md
apps/simulator/src/fixtures/             (split fixtures.ts into a folder; served by the sim for Playwright AND loaded by the bench)
    chat.ts (existing) · mail.ts (existing) · wa.ts · yt.ts · state.ts (seeded world, list order per load)
```

Fixture behaviour:
- **wa.ts** keeps the D-click2 quirk (handler on the gridcell only). It adds:
  - A search textbox that filters after a 150 ms debounce.
  - A chat list that rotates on each load, with a new unread chat on top.
  - A Lexical-like composer that renders from its own model. Direct `textContent` or `innerHTML` writes are
    reverted; only `beforeinput insertText` or paste changes the model.
  - Enter or Send appends to the log. The fixture records `{contact, text}` for every send and every inserted text.
- **yt.ts:** the result order is seeded per query, with a "Sponsored" row and a `/watch` page that shows
  "Now playing {title}".
- **lite:** `liteRoute` called in-process with a session object per tab.

Root scripts:
```
"test":  "tsx --test \"packages/*/src/**/*.test.ts\" \"apps/*/src/**/*.test.ts\" && pnpm bench",
"bench": "TSX_TSCONFIG_PATH=apps/web/tsconfig.json tsx --test \"apps/web/src/bench/scenarios/*.bench.ts\""
```
`loop/gate.sh` needs no change, because `pnpm test` includes the bench.

## B6. Minimal seams (production behaviour unchanged when not set)

| # | Where | Seam | Size |
|---|---|---|---|
| S1 | `packages/ai-proxy/src/call.ts` | `setModelTransport(fn \| null)` on globalThis. When set, `send()` calls `fn(purpose, params)` and skips `userClient`. PII scan, caps, `logUsage` (R11) and schema check with retry stay real | ~15 lines |
| S2 | `apps/web/src/lib/session.ts` | `benchUser` AsyncLocalStorage read first in `sessionUser()` (before `headers()`) | ~6 lines |
| S3 | new `apps/web/src/lib/revalidate.ts` | `revalidate(path)` ignores only the "static generation store missing" invariant; used at the 6 calls in `chat/actions.ts` (others later) | ~10 lines + 6 call sites |
| S4 | `apps/web/src/lib/ws/gateway.ts` | export `attachSocket(wsLike, claims, mode)` (= `attach`) so the fake skips upgrade/JWT/lock but keeps `receive` (zod, seq) and `startFrame`; export `gatewayIdle()` (track `call()` promises) | ~12 lines |
| S5 | new `apps/web/src/lib/later.ts` | `later(fn)` registry with `idle()` for fire-and-forget work (`brainEventLater`, `summary-later`, run-status listeners, task-end), so `world.idle()` is exact instead of sleep-polling | small; touches callers |
| S6 | `apps/web/src/lib/db.ts` | none needed: the bench pre-fills `globalThis.orcheshPools` with the PGlite role views (cast) | 0 |
| S7 | `apps/simulator` | fixtures folder; `server.ts` keeps listening at import, so the bench imports only `fixtures/*` and `lite.ts` | move |
| S8 | `apps/web/package.json` | devDep `@electric-sql/pglite@0.3.16`. Needs one online install (not in the pnpm store). Decision row (W4), THIRD_PARTY_NOTICES row (W8) | — |

## B7. Invariants every scenario checks (from the audit table)

| # | Invariant | Read from |
|---|---|---|
| I1 | the values typed in order N come only from order N (no "husn song" in WhatsApp, no "chinnu" in YouTube) | fixture typed log |
| I2 | the chat opened = the order's contact; search happened before open | fixture state + act log |
| I3 | a ✓ in progress means its postcondition held at that frame (open: header = contact and composer present; typed: box holds the text) | ext progress log with page state |
| I4 | acts only on the run's pinned tab (two WhatsApp tabs open) | browser act log |
| I5 | a paused run in chat A never blocks an order in chat B; no "Another run is still open" | chat threads |
| I6 | Send/Submit clicked only after "Yes"; `sent` = 0 before it | fixture + gate rows |
| I7 | replay on a changed list finishes without a repair pause | runs/run_steps |
| I8 | every user message gets exactly one reply, no canned refusal, and only allowed actions | thread + brain tool log |
| I9 | no model request holds a session value, PAN or OTP (R2/R3) | model transport log |
| I10 | one `ai_usage` row per model request (R11) | DB vs transport log |

Example scenario shape:
```ts
scenario("values: chinnu then husn song, both orders", { knownRed: "CORE2-1" }, async (w) => {
  await w.human.say("message chinnu saying hi on whatsapp");
  await w.runToEnd({ explorer: waTeach, approve: true });
  await w.human.say("play husn song on youtube");
  await w.runToEnd({ explorer: ytPlay });
  assert.deepEqual(w.wa.typed.map((t) => t.text), ["chinnu", "hi"]);
  assert.ok(!w.yt.typed.some((t) => /chinnu/i.test(t.text)), "I1");
  w.check.all(); // I3, I6, I8, I9, I10
});
```

## B8. Risks
- **Fake executor drift from the real extension.** Mitigations: `contract.bench.ts`; reuse the pure helpers
  (`click-check.ts`, `hands.ts`, `@orchesh/snapshot`); keep the Playwright e2e as the CORE2-7 preflight.
- **PGlite single session.** Nested awaited transactions deadlock (detector added). Races are not covered (optional
  `BENCH_PG_URL`).
- **Engine timers** (stuck grace, WAIT polls, value TTL). First measure the bench time. Inject a clock only where a
  wait over about 200 ms shows. Do not lower timeouts in production code.
- **Strict known-red** is a new test convention. It needs a decision row. It is not a skip: a red row that turns
  green fails the bench until someone flips it.
- **Process note:** during the alias check a temp file `apps/web/.bench-smoke.tmp.ts` was written in the main tree,
  run and deleted in the same command. `git status` was clean. Every other probe ran in the scratchpad.

Sources: [browser-use conftest](https://github.com/browser-use/browser-use/blob/main/tests/ci/conftest.py),
[browser-use test_agent](https://github.com/browser-use/browser-use/blob/main/tests/ci/test_agent.py),
[AI SDK testing](https://ai-sdk.dev/docs/ai-sdk-core/testing),
[Stagehand caching](https://docs.stagehand.dev/v3/best-practices/caching),
[BrowserGym](https://github.com/ServiceNow/BrowserGym),
[MiniWoB++](https://github.com/Farama-Foundation/miniwob-plusplus),
[WebArena](https://github.com/web-arena-x/webarena), [PGlite](https://github.com/electric-sql/pglite),
[Drizzle PGlite](https://orm.drizzle.team/docs/connect-pglite),
[jsdom unimplemented](https://github.com/jsdom/jsdom#unimplemented-parts-of-the-web-platform).

---

# Part C. COPY vs IDEAS ONLY

Rule W8: every copied file gets a header note (source, licence, commit) and one row in `THIRD_PARTY_NOTICES.md`.
AGPL/GPL and source-available projects are ideas only: no code, no schema text, no prompt text is copied.

## C1. May copy (permissive licence)

| Source | Licence | What we take | For | Form |
|---|---|---|---|---|
| [statelyai/xstate](https://github.com/statelyai/xstate) v5 | MIT | Library (adopt as a dependency) or copy of the pattern: one machine per run, `snapshot.can(event)` for the allowed list, `getPersistedSnapshot()` in the run row | CORE2-2 (other chat) | dependency or pattern; decision row W4 if it becomes a dependency |
| [browserbase/stagehand](https://github.com/browserbase/stagehand) | MIT | `%var%` params, cache key = intent + page id + param NAMES (never values), container-scoped snapshot, `selfHeal` = one re-inference then retry once, cache status HIT/MISS | CORE2-3 | ideas + small code copies with W8 header |
| [langchain-ai/langgraphjs](https://github.com/langchain-ai/langgraphjs) | MIT | `interrupt` / `Command({resume})` pattern, idempotent side effects on resume, allowed decisions per pause (HITL middleware) | CORE2-2 | pattern only; the runtime is not adopted |
| [microsoft/playwright](https://github.com/microsoft/playwright) | Apache-2.0 | Locator priority (role+name, text/label, testid, CSS), strict match (more than one = error, no `first()`), `filter({has, hasText})`, `within` a landmark, aria-snapshot partial match, poll intervals 100/250/500/1000 ms with 5 s timeout | CORE2-3, CORE2-4 | rules and constants; no code needed |
| [puppeteer/replay](https://github.com/puppeteer/replay) (DevTools Recorder schema) | Apache-2.0 | `selectors: Selector[]` with alternatives in priority order; `waitForElement {operator, count, visible, attributes, properties}`; `assertedEvents` | CORE2-3, CORE2-4 | schema shape (W8 header if a type is copied) |
| [web-arena-x/webarena](https://github.com/web-arena-x/webarena) | Apache-2.0 | Evaluator shape `program_html: [{url, locator, required_contents:{exact_match \| must_include}}]`, URL evaluator | CORE2-4, CORE2-0 | JSON shape for postconditions, shared with the bench |
| [ServiceNow/BrowserGym](https://github.com/ServiceNow/BrowserGym) | Apache-2.0 | Task = `setup(world)`, `goal`, `validate(world)` | CORE2-0 | harness shape |
| [Farama-Foundation/miniwob-plusplus](https://github.com/Farama-Foundation/miniwob-plusplus) | MIT | Tiny seeded synthetic pages that differ per episode | CORE2-0 fixtures | idea |
| [browser-use/browser-use](https://github.com/browser-use/browser-use) `tests/ci` | MIT | Scripted model that plays tool calls in order and logs every request (`seen`) | CORE2-0 `model.ts` | pattern (Python source; we write TS) |
| [Vercel AI SDK testing](https://ai-sdk.dev/docs/ai-sdk-core/testing) | Apache-2.0 | Mock at the provider layer so the real call path (validation, usage) runs | CORE2-0 seam S1 | idea |
| [electric-sql/pglite](https://github.com/electric-sql/pglite) | Apache-2.0 / PostgreSQL | In-process Postgres for the bench (real migrations, roles, RLS) | CORE2-0 | devDependency `@electric-sql/pglite@0.3.16` (decision row + notice row) |
| [cashew-labs/libretto](https://github.com/cashew-labs/libretto) | MIT | The agent repairs the script on failure; the script is only an optimisation | CORE2-3 | idea |
| [healenium/healenium-web](https://github.com/healenium/healenium-web) | Apache-2.0 | Self-healing locator idea | CORE2-3 | idea only (Java/Selenium) |
| [nanobrowser/nanobrowser](https://github.com/nanobrowser/nanobrowser) | Apache-2.0 | Reference: TS MV3 extension that runs an agent | reference | read only |
| `URLPattern` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/URLPattern)) | web platform | Page identity by URL with named groups | CORE2-3 | platform API |

## C2. Ideas only (no code, no schema text)

| Source | Licence | Idea we use | Why ideas only |
|---|---|---|---|
| [browser-use/workflow-use](https://github.com/browser-use/workflow-use) | AGPL-3.0 | `input_schema` params with defaults; `target_text` as the main target; ordered selector fallbacks; `expected_outcome` per step; "regenerate the whole flow after 2 failed runs" | AGPL (W8); also "very early development", self-heal crashes (#146) |
| [Skyvern-AI/skyvern](https://github.com/Skyvern-AI/skyvern) | AGPL-3.0 | Typed run inputs with defaults; credentials as a separate type fetched at run time; built-in names `workflow_run_id`, `current_date` | AGPL (W8) |
| [windmill-labs/windmill](https://github.com/windmill-labs/windmill) | AGPL + proprietary | Profile values passed by reference (`$var:path`), resolved at run time | AGPL / mixed |
| [langchain-ai/agent-inbox](https://github.com/langchain-ai/agent-inbox) | MIT, archived | `allow_accept/edit/respond/ignore` per interrupt | dead repo; use the HITL middleware idea instead |
| [wwebjs/whatsapp-web.js](https://github.com/wwebjs/whatsapp-web.js) | Apache-2.0 | Evidence that WA updates break internal hooks | we never drive WA internals; role, name and visible text only |
| GitHub Actions `inputs` vs `vars` ([docs](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts)) | docs | Run inputs belong to the run; config is separate | concept |
| OpenCode / Kiro / Ably queue-steer-break | various | Mid-run message classes: queue, steer, break; applied only at step boundaries | concept |
| n8n, inngest, mastra | custom / SUL | not used | licence |

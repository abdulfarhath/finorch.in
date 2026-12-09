STATUS: READY 39978e5

# lane/workflows — #5 WORKFLOWS + #14 EMAIL AND HTTP BLOCKS (cloud agent, 8 Dec 2026)

Base: `origin/lane/integ` 052c91d. Branch `lane/workflows`, code head **39978e5** (this file is committed after it).

**NOT PUSHED.** Every `git push` was refused by this session's permission settings (CLAUDE.md W3 also says never push).
The branch exists only in the cloud container's local repo. Someone with push rights must push `lane/workflows`.
Nothing was pushed to main and nothing was force-pushed.

## What was built

- **Workflow** (#5): an ordered list of blocks. The block kinds are skill, loop, extract, condition (on an outcome name), wait, email and http.
  - Blocks pass values by NAME only (`session.x` / `file.x`).
  - Each block has an `onFail` setting: stop or continue.
  - A condition can only jump forward to a LATER block.
  - A block may read only names made earlier, and the save checks this, including names that a `goto` can skip.
- **Runs** are started from the editor ([Run now]), on a cron schedule read in Asia/Kolkata (jobs tick every minute), or from chat ("run my monthly GST workflow", matched by meaning with no word list).
  - The run page shows a status per block and has a [Stop] button.
- **Versions are signed (R8)**: each save writes version n+1 with a sha256 hash of the definition and a KeyProvider signature.
  - The signature is verified before the run and before every block.
  - A version changed after signing is refused.
- **Interfaces for the lanes not in this base**: the loop and extract executors are stubs ("This block is not built yet.") behind `Executors` in `lib/workflows/types.ts`.
  - Wire the real ones with `wireExecutors({ loop, extract })` in `lib/workflows/executors.ts`. The state lives on `globalThis`, so the server.ts and Next copies both see it.
  - File outputs already pass by name through the run's own work session (`file.x`).
- **Email block** (#14):
  - It sends through the user's connected Gmail or Outlook, reusing the repo's connector token code. SMTP is an interface whose default refuses (SHORTCUTS 364).
  - Code fills recipients, `{session.x}` placeholders and attachments.
  - A template that already holds a real value is refused (R2).
  - CR/LF and secret names are refused.
- **HTTP block** (#14):
  - It calls only an owner-set https URL on the user's own allowlist (Settings > Sites, `/api/http-allowlist`).
  - SSRF guard: every resolved IP is checked (private, loopback, link-local and metadata ranges, IPv6 and IPv4-in-IPv6 forms) and the connection is pinned to the checked IP. Redirects are not followed and credentials in the URL are refused.
- **Free mode and the ask-once rule**:
  - Email and HTTP send without asking when the target is already allowed for THIS workflow.
  - A new target posts ONE card, and the answer is remembered per workflow as an HMAC hash, never the address.
  - Free mode off asks every send (D-cc2). Pay and gov submit are untouched.
  - Sends leave only after commit, at most once (an outbox in the block state).

## Files
- **Shared and data**
  - `packages/shared/src/workflow.ts` (+ test)
  - `packages/db/src/workflows.ts` (+ test)
  - `packages/db/src/client.ts` (`afterCommit`, + `after-commit.test.ts`)
  - `packages/db/src/work-sessions.ts`
  - `packages/db/src/schema.ts`
  - migrations `0035_workflows`, `0036_workflow_asks`, `0037_workflow_session_kind`, `0038_workflow_run_session_cascade`, `0039_workflow_ask_link`
    - All tables are covered by `SELECT orchesh_secure_tables()`, so RLS is on `user_id`.
    - The journal holds idx 24-28. Numbers 0024-0034 are left for the other lanes; the integrator must order the journal.
- **Engine** (`apps/web/src/lib/workflows/`): `types.ts`, `engine.ts`, `executors.ts`, `scope.ts`, `store.ts`, `listener.ts`, `cron.ts`, `chat.ts`, `api.ts`.
- **Email and HTTP** (`apps/web/src/lib/workflows/`): `email.ts`, `http.ts`, `ssrf.ts`, `targets.ts`, `owner-ask.ts`, `mail-senders.ts`.
- **Jobs**: `apps/web/src/lib/jobs/workflows.ts`, wired in `jobs/index.ts` (`JOB_WORKFLOWS_MINUTES`, default 1).
- **API**: `app/api/workflows/route.ts`, `[id]/route.ts`, `[id]/runs/route.ts`, `app/api/workflow-runs/[id]/route.ts`, `app/api/http-allowlist/route.ts`.
- **UI**
  - `app/(app)/workflows/**`: list, editor and run page.
  - `lib/workflows/editor-model.ts` and `run-json.ts`.
  - `settings/rules/HttpAllowlist*.tsx` and `settings/sites/page.tsx`.
  - Nav: `components/shell/nav.ts` and `icons.tsx`.
  - Words: `packages/shared/src/terms.ts` (`WORKFLOW_TERMS`, `WORKFLOW_UI_TERMS`, `EMAIL_HTTP_TERMS`, `HTTP_ALLOWLIST_TERMS`).
- **Screenshots**: `docs/review/shots/workflows-{editor,new,run}-{light,dark}.png`.
  - They came from a bundle of the real components with stubbed actions, because no database runs here.
  - The list page and the allowlist section have no screenshot.

## Call sites
| Where | What |
|---|---|
| `apps/web/server.ts` | imports `lib/workflows/listener.ts` (one `onRunStatus` listener resumes a block when its skill run ends) |
| `lib/jobs/index.ts` | runs `workflowsJob` every tick. It starts due schedules, wakes waits, sweeps missed run ends and half-done sends, and re-drives stranded asks. |
| `app/(app)/chat/actions.ts` | `tryWorkflowOrder` runs before `routeSkill` (chat trigger). The `wf_ask_answer` card action calls `answerOwnerAskLocked`, then `retryBlock` per run, each in its own savepoint. |
| `components/templates/actions.ts` | the `wf_ask_answer` button action |
| `lib/brain/context.ts` `cardLine` | the brain reads only the first line of the ask card (no address or URL) |
| `lib/workflows/executors.ts` | `emailExecutor` and `httpExecutor` are wired in; the skill executor starts a replay run via `afterCommit` |

## Tests and gate (run at 77ad62e; 39978e5 only changes one comment and the logs)
| Step | Result |
|---|---|
| `pnpm typecheck` | green |
| `pnpm lint` (eslint) | green |
| `node apps/extension/build.mjs` | green |
| Unit test files, each run alone | 230 of 231 green. The one red file is `apps/browser-host/src/smoke.test.ts` ("frames arrived: 0"). It fails the same way on the untouched base `origin/lane/integ`, and it does not import any code this lane changed (real Chrome screencast; environment). |
| Bench files, each run alone | 34 of 34 green, including the 3 new files |

Each of the 30 bench rows below was proved red without its fix: the builder reverted the key line, ran the row red, then restored it. The two exceptions are marked in the table.

| Required row | File |
|---|---|
| workflow-chains-two-skills-by-name | `workflows.bench.ts` (red when a started block moves on before its run ends) |
| workflow-output-feeds-next-block | `workflows.bench.ts` (red without `scope.put` of the declared output) |
| workflow-block-fail-stops-or-continues | `workflows.bench.ts` (red when `onFail: stop` is ignored) |
| workflow-signed-version | `workflows.bench.ts` (red with an unverified definition; tamper cases include a removed default field) |
| email-block-values-by-code-not-ai | `workflow-send.bench.ts` (red without the "template holds a value" check) |
| email-new-recipient-asks-once | `workflow-send.bench.ts` (red when the gate never asks, or when verdicts are not per workflow) |
| http-block-ssrf-refused | `workflow-send.bench.ts` (red without the private-address check or the allowlist check; `[::1]` asserts the guard alone) |
| http-other-users-workflow-refused | `workflow-send.bench.ts` (red without the workflow-visible check) |
| schedule-runs-workflow | `workflows.bench.ts` (red with the IST offset set to 0) |

Extra rows, each red without its fix:
- workflow-chat-order-starts-it
- every row in `workflow-resume.bench.ts`: owner Yes resumes and sends; send once after commit; sweep of a missed end; session delete with a run; No scope; plain chat start error; one card for many runs; archive stops runs; stop while sending; result write retried; sweep pages past 200; free-mode flip; stopped run's card not reused; skill start not called on rollback; one run throws and the others resume; stranded link swept; old card cannot answer a new question; skill hooks respect rollback

Two extra rows have **no** fail-without-fix proof (open item 6):
- workflow-wait-block-waits-then-goes-on
- workflow-other-owner-cannot-see-or-start-it

## Review loop (Opus, 5 rounds)
| Round | Found | Result |
|---|---|---|
| 1 | 1 HIGH, 5 MED, 11 LOW | Fixed (D-wf7). The HIGH: the owner's Yes never resumed the run in the real server, because separate module copies meant the hook never fired. |
| 2 | 0 HIGH, 1 MED, 6 LOW | Fixed (D-wf8). The MED: a new target was asked per run, not per workflow. |
| 3 | 0 HIGH, 1 MED, 3 LOW | Fixed (D-wf9). The MED: a free-mode flip between ask and answer looped on cards. |
| 4 | 0 HIGH, 1 MED, 5 LOW | Fixed (D-wf10). The MED: the via-link race. |
| 5 | 0 HIGH, 0 MED, 3 LOW | LOW-1 is documented (comment and SHORTCUTS 371). LOW-2 and LOW-3 are open items below. |

## Decisions (docs/log/DECISIONS_LOG.md, "decided by cloud agent, 8 Dec 2026", with reasons and sources)
- **D-wf1**: the block model, names only, forward-only jumps, and the tables. The idea is credited to Skyvern's docs; no code was copied.
- **D-wf2**: signed versions (R8).
- **D-wf3**: the cron parser in-house (POSIX OR rule, fixed IST offset, IANA tz source) and the chat trigger by meaning.
- **D-wf4**: email filled by code, Gmail and Graph sources, the HMAC target hash, and the ask-once rule.
- **D-wf5**: the SSRF guard (OWASP cheat sheet, IANA registries).
- **D-wf6**: two tests that were already red on the base were fixed without weakening them.
  - `terms.test.ts`: "version" in `SAVE_SUBAGENT_TERMS`, now "The old one is kept."
  - `unreachable.test.ts`: `host-client` now uses relative paths; the URL is the same.
  - Also, J4 now lists `workflows/scope.ts`, with a check that it refuses secrets.
- **D-wf7 to D-wf10**: the review-round fixes (afterCommit outbox, sweeps, cascade, per-workflow cards, free-mode flip, locks).

The decision log is `docs/log/DECISIONS_LOG.md`, the repo's only decision log; the task named `docs/DECISIONS_LOG.md`, which does not exist. Shortcut rows are 322 to 329 in `docs/log/SHORTCUTS.md`.

## Open items
1. **Push.** `lane/workflows` must be pushed by someone with push rights. This container is temporary.
2. **Loop, extract and downloads**:
   - Wire `wireExecutors({ loop, extract })` when lane/listloop and lane/extract merge.
   - Decide the loop item mapping (a loop's `itemAs` may already be used in that block's inputs).
3. **The user's own browser.** A skill block's replay run starts in the FINORCH server browser when that host is set up. Otherwise it stays queued and the block note says so; the run page link must start it in the user's extension.
4. **SMTP**: an interface only (SHORTCUTS 364).
5. **Review round 5 LOWs**:
   - **(a)** A rare deadlock between stop and answer (SHORTCUTS 371). Postgres aborts one and the owner presses again.
   - **(b)** A stale verdict read can post one extra, harmless card.
   - **(c)** The stranded re-drive reads one page per tick (SHORTCUTS 370).
6. **Proofs and checks not yet done**:
   - fail-without-fix proofs for the two extra rows listed above;
   - route-handler tests for `/api/http-allowlist`;
   - screenshots of the list page and the allowlist section;
   - a real-Postgres (non-PGlite) run of the new tables and of the lock order.
7. **Sessions list.** The work sessions that workflow runs create (kind `workflow`) may show in the sessions list unless it filters on kind.
8. **Pre-existing red, not from this lane**: `apps/browser-host/src/smoke.test.ts` in this container.
